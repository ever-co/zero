/** 058 FR-023. Real HTTP clients and an explicit write-side pause. */
import { once } from "node:events";
import { createServer, get, type ServerResponse } from "node:http";
import { setImmediate } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { writeNodeResponse } from "../../src/node.js";

type Handle = (signal: AbortSignal, output: ServerResponse) => Response | Promise<Response>;
async function check(handle: Handle, client: (origin: string) => Promise<void>) {
  const failed: boolean[] = [];
  const server = createServer(async (_, output) => {
    try {
      await writeNodeResponse(output, signal => handle(signal, output));
    } catch {
      failed.push(output.headersSent);
      if (!output.headersSent && !output.destroyed) output.writeHead(500).end("Unavailable");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test listener");
    await client("http://127.0.0.1:" + address.port);
  } finally {
    server.closeAllConnections();
    server.close();
    await once(server, "close");
  }
  return failed;
}

it("delivers an initial chunk without waiting for the end and preserves separate cookies", async () => {
  const release = Promise.withResolvers<void>();
  let request!: AbortSignal;
  const failures = await check(signal => {
    request = signal;
    return new Response(new ReadableStream({
      start(out) { out.enqueue(Buffer.from("first")); },
      async pull(out) {
        await release.promise;
        out.enqueue(Buffer.from("last"));
        out.close();
      },
    }, { highWaterMark: 0 }), { status: 201, headers: [
      ["set-cookie", "a=one; HttpOnly"], ["set-cookie", "b=two; HttpOnly"],
      ["cache-control", "private, no-store"], ["connection", "x-hop"], ["x-hop", "local"],
    ] });
  }, async origin => {
    const response = await fetch(origin);
    expect(response.status).toBe(201);
    expect(response.headers.getSetCookie()).toEqual(["a=one; HttpOnly", "b=two; HttpOnly"]);
    expect(response.headers.has("x-hop")).toBe(false);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const reader = response.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("first");
    release.resolve();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("last");
    expect((await reader.read()).done).toBe(true);
  });
  expect(failures).toEqual([]);
  expect(request.aborted).toBe(false);
});

it("does not pull the next chunk before the output drains", async () => {
  const writes = Promise.withResolvers<void>();
  let reads = 0, target!: ServerResponse;
  await check((_, output) => {
    target = output;
    const write = output.write.bind(output);
    vi.spyOn(output, "write").mockImplementationOnce(chunk => {
      write(chunk);
      writes.resolve();
      return false;
    });
    return new Response(new ReadableStream({
      pull(out) {
        reads++;
        if (reads === 2) out.close();
        else out.enqueue(Buffer.from("first"));
      },
    }, { highWaterMark: 0 }));
  }, async origin => {
    const result = fetch(origin);
    await writes.promise;
    await setImmediate();
    expect(reads).toBe(1);
    target.emit("drain");
    expect(await (await result).text()).toBe("first");
    expect(reads).toBe(2);
  });
});

it("cancels the unused HEAD body without evaluating it", async () => {
  const pull = vi.fn(), cancel = vi.fn();
  await check(() => new Response(new ReadableStream({ pull, cancel }, { highWaterMark: 0 }),
    { headers: { "content-length": "123" } }), async origin => {
    const response = await fetch(origin, { method: "HEAD" });
    expect(response.headers.get("content-length")).toBe("123");
    expect(await response.text()).toBe("");
  });
  expect(pull).not.toHaveBeenCalled();
  expect(cancel).toHaveBeenCalledOnce();
});

it.each(["before", "after"])("propagates disconnect %s headers to pending work and cancels the source", async phase => {
  const ready = Promise.withResolvers<void>(), cancelled = Promise.withResolvers<void>();
  let observed = false;
  const failures = await check(async signal => {
    signal.addEventListener("abort", () => { observed = true; }, { once: true });
    if (phase === "before") {
      ready.resolve();
      await once(signal, "abort");
    }
    return new Response(new ReadableStream({
      start(out) { out.enqueue(Buffer.from("first")); },
      pull() { return new Promise(() => {}); },
      cancel() { cancelled.resolve(); },
    }, { highWaterMark: 0 }));
  }, async origin => {
    const request = get(origin, res => { res.once("data", () => ready.resolve()); });
    request.on("error", () => {});
    await ready.promise;
    request.destroy();
    await cancelled.promise;
  });
  expect(observed).toBe(true);
  expect(failures).toEqual([]);
});

it("leaves pre-header failures to the application and closes a broken stream without another response", async () => {
  const early = await check(() => { throw new Error("private diagnostic"); }, async origin => {
    const result = await fetch(origin);
    expect(result.status).toBe(500);
    expect(await result.text()).toBe("Unavailable");
  });
  expect(early).toEqual([false]);
  const release = Promise.withResolvers<void>();
  const late = await check(() => new Response(new ReadableStream({
    start(out) { out.enqueue(Buffer.from("prefix")); },
    async pull(out) { await release.promise; out.error(new Error("private diagnostic")); },
  })), async origin => {
    const result = await fetch(origin);
    expect(result.status).toBe(200);
    const reader = result.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("prefix");
    release.resolve();
    await expect(reader.read()).rejects.toThrow();
  });
  expect(late).toEqual([true]);
});

it("keeps bodyless status framing with the server and drops connection-specific cookies", async () => {
  for (const status of [204, 205, 304]) {
    const failures = await check(() => new Response(null, { status, headers: {
      "connection": "close, Set-Cookie",
      "set-cookie": "temporary=1",
      "content-length": "123",
    } }), async origin => {
      const response = await fetch(origin);
      expect(response.status).toBe(status);
      expect(response.headers.has("set-cookie")).toBe(false);
      expect(response.headers.get("content-length")).toBe(status === 304 ? "123" : null);
      expect(await response.text()).toBe("");
    });
    expect(failures).toEqual([]);
  }
});
