/**
 * @ever-zero/deploy-node — REAL local-start tests for `serve.ts` (re-audit gap #6, NFR-006).
 *
 * These assert the local start is GENUINE: `startLocalNitroServer` spawns a real child process that
 * actually binds a port, the helper reads the REAL `Listening on …` URL the process logs, that URL
 * actually answers an HTTP request, and `close()` truly stops the process. They use a tiny stand-in
 * server (a few lines that mimic the Nitro node-server runtime's NITRO_PORT/HOST + log contract) so
 * the spawn/listen/parse/serve/close loop is exercised WITHOUT the heavy Rollup bake — the full
 * bake→spawn→serve path is covered end-to-end in `target.test.ts`.
 */

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { findFreePort, parseListeningUrl, startLocalNitroServer } from "./serve.js";

describe("parseListeningUrl", () => {
  it("extracts the bound URL from the Nitro 'Listening on …' line", () => {
    expect(parseListeningUrl("Listening on http://127.0.0.1:54123")).toBe(
      "http://127.0.0.1:54123",
    );
    expect(parseListeningUrl("noise\nListening on https://[::1]:3000/base\nmore")).toBe(
      "https://[::1]:3000/base",
    );
  });
  it("returns undefined when the process has not reported listening yet", () => {
    expect(parseListeningUrl("starting up…")).toBeUndefined();
  });
});

describe("findFreePort", () => {
  it("returns a real, currently-free TCP port on the loopback host", async () => {
    const port = await findFreePort("127.0.0.1");
    expect(port).toBeGreaterThan(0);
    expect(port).toBeLessThan(65_536);
  });
});

describe("startLocalNitroServer — spawns a REAL process that actually serves + stops", () => {
  let dir: string;
  let entry: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ever-serve-test-"));
    entry = join(dir, "server.mjs");
    // A faithful stand-in for the baked Nitro node-server entry: it reads NITRO_PORT/NITRO_HOST the
    // same way and prints the SAME "Listening on <url>" line once bound — so this exercises the real
    // spawn/parse/serve contract `startLocalNitroServer` relies on.
    await writeFile(
      entry,
      [
        "import { createServer } from 'node:http';",
        "const port = Number(process.env.NITRO_PORT || process.env.PORT) || 3000;",
        "const host = process.env.NITRO_HOST || process.env.HOST || '0.0.0.0';",
        "const server = createServer((req, res) => {",
        "  res.writeHead(200, { 'content-type': 'text/html' });",
        "  res.end('<!doctype html><title>served</title>');",
        "});",
        "server.listen(port, host, () => {",
        "  const a = server.address();",
        "  console.log(`Listening on http://${a.address}:${a.port}`);",
        "});",
        "",
      ].join("\n"),
      "utf8",
    );
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("binds a real free port, returns the REAL url, serves HTTP, then close() stops it", async () => {
    const handle = await startLocalNitroServer(entry, { host: "127.0.0.1", readyTimeoutMs: 15_000 });
    try {
      // A REAL process is running on a REAL bound port (not a constant).
      expect(handle.pid).toBeGreaterThan(0);
      expect(handle.host).toBe("127.0.0.1");
      expect(handle.port).toBeGreaterThan(0);
      expect(handle.url).toBe(`http://127.0.0.1:${handle.port}`);
      expect(handle.process.exitCode).toBeNull(); // still alive

      // THE LOAD-BEARING ASSERTION: the listening process answers a real HTTP request.
      const res = await fetch(handle.url);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("<!doctype html><title>served</title>");
    } finally {
      await handle.close();
    }

    // close() truly stopped the process and the port is no longer served.
    expect(handle.process.killed || handle.process.exitCode !== null).toBe(true);
    await expect(fetch(handle.url)).rejects.toBeDefined();
  });

  it("honors an explicit port and binds exactly there", async () => {
    const port = await findFreePort("127.0.0.1");
    const handle = await startLocalNitroServer(entry, { host: "127.0.0.1", port });
    try {
      expect(handle.port).toBe(port);
      expect(handle.url).toBe(`http://127.0.0.1:${port}`);
      const res = await fetch(handle.url);
      expect(res.status).toBe(200);
    } finally {
      await handle.close();
    }
  });

  it("rejects (and leaks no child) when the process exits before listening", async () => {
    const badEntry = join(dir, "crash.mjs");
    await writeFile(badEntry, "process.exit(7);\n", "utf8");
    await expect(
      startLocalNitroServer(badEntry, { readyTimeoutMs: 10_000 }),
    ).rejects.toThrow(/exited before listening/i);
  });
});
