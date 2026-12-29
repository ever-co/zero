/** 068 FR-001–002. Controlled peer, public card and private task boundaries. */
import { expect, it, vi } from "vitest";
import { unwrap } from "@ever-zero/core";
import { connectTaskPeer, type TaskRequest, type TaskAccess } from "../src/index.js";

const endpoint = "https://desk.example/agent";
const start = { action: "start", messageId: "one", text: "private question" } as const;
const advertised = { url: endpoint, protocolVersion: "1.0", protocolBinding: "JSONRPC" };

function provider() {
  const credential = vi.fn(async () => "fixture");
  const calls: TaskRequest[] = [];
  const task = {
    id: "number", contextId: "conversation", status: { state: "TASK_STATE_COMPLETED" },
    artifacts: [{ parts: [{ text: "first" }, { text: " answer" }] }],
    history: [{ text: "private history" }],
  };
  const host = {
    endpoint, principal: "owner", granted: true, card: advertised,
    respond: (id: string, method: string) => Response.json({
      jsonrpc: "2.0", id, result: method === "SendMessage" ? { task } : task,
    }),
    async authorize(url: string, input: TaskRequest): Promise<TaskAccess | undefined> {
      expect(url).toBe(endpoint);
      expect(Object.isFrozen(input)).toBe(true);
      calls.push(input);
      if (!host.granted) return;
      return { application: "desk", tenant: "north", principal: host.principal, credential };
    },
    fetch: vi.fn<typeof fetch>(async (url, opts): Promise<Response> => {
      expect(opts).toMatchObject({ redirect: "error", cache: "no-store", credentials: "omit" });
      const headers = new Headers(opts?.headers);
      if (opts?.method !== "POST") {
        expect(String(url)).toBe("https://desk.example/.well-known/agent-card.json");
        expect(headers.has("authorization")).toBe(false);
        return Response.json({ supportedInterfaces: [host.card] });
      }
      expect(url).toBe(endpoint);
      expect(headers.get("a2a-version")).toBe("1.0");
      expect(headers.get("authorization")).toBe("Bearer fixture");
      const rpc = JSON.parse(String(opts.body));
      return host.respond(rpc.id, rpc.method);
    }),
  };
  return { host, calls, task, credential };
}

it("negotiates the exact destination and version without credentials", async () => {
  for (const patch of [{ url: endpoint + "/new" }, { protocolVersion: "0.3" }, { protocolBinding: "GRPC" }]) {
    const { host, credential } = provider();
    host.card = { ...advertised, ...patch };
    await expect(connectTaskPeer(host)).rejects.toMatchObject({ code: "invalid" });
    expect(credential).not.toHaveBeenCalled();
  }
  for (const url of ["http://desk.example/agent", "http://127.0.0.1:3000", endpoint + "?x=1", endpoint + "#fragment"]) {
    const { host } = provider();
    await expect(connectTaskPeer({ ...host, endpoint: url })).rejects.toMatchObject({ code: "configuration" });
    expect(host.fetch).not.toHaveBeenCalled();
  }
});

it("resumes through a fresh peer, binds both remote IDs, and excludes other data", async () => {
  const { host, calls, task, credential } = provider();
  const client = await connectTaskPeer(host);
  const completed = await client.request(start);
  expect(unwrap(completed.text!)).toBe("first answer");
  expect(JSON.stringify(completed)).not.toContain("private history");
  expect(calls).toEqual([start, start, start]);
  const read = { action: "get" as const, task: completed.ref };
  expect(await (await connectTaskPeer(host)).request(read)).toEqual(completed);
  host.principal = "guest";
  await expect(client.request(read)).rejects.toMatchObject({ code: "denied" });
  host.principal = "owner";
  await expect(client.request({ ...read, task: { ...read.task, id: "other" } })).rejects.toMatchObject({ code: "denied" });
  expect(credential).toHaveBeenCalledTimes(2);
  task.contextId = "other";
  await expect(client.request(read)).rejects.toMatchObject({ code: "invalid" });
  task.contextId = completed.ref.context;
  task.status.state = "TASK_STATE_FAILED";
  expect((await client.request(read)).text).toBeUndefined();
});

it("withholds a revoked result and never retries a submission", async () => {
  const { host, credential } = provider();
  const client = await connectTaskPeer(host);
  const reply = host.respond;
  host.respond = (id, method) => {
    host.granted = false;
    return reply(id, method);
  };
  await expect(client.request(start)).rejects.toMatchObject({ code: "denied" });
  await expect(client.request(start)).rejects.toMatchObject({ code: "denied" });
  expect(credential).toHaveBeenCalledOnce();
  expect(host.fetch).toHaveBeenCalledTimes(2);
});

it("bounds input, transport and output and never publishes wire diagnostics", async () => {
  for (const response of [
    () => Response.json({ secret: "provider detail" }, { status: 401 }),
    () => Response.json({ id: "wrong", jsonrpc: "2.0", error: { message: "provider detail" } }),
    () => Response.json({ data: "x".repeat(132000) }),
    () => Response.redirect("https://unapproved.example"),
    (id: string) => Response.json({ jsonrpc: "2.0", id, result: { task: {
      id: "task", contextId: "context", status: { state: "TASK_STATE_COMPLETED" },
      artifacts: [{ parts: [{ text: "x".repeat(17000) }] }],
    } } }),
  ]) {
    const { host } = provider();
    host.respond = response;
    const client = await connectTaskPeer(host);
    await expect(client.request({ ...start, text: "€".repeat(3000) })).rejects.toMatchObject({ code: "invalid" });
    await expect(client.request(start)).rejects.toThrow(/^Agent protocol failed \((denied|invalid|unavailable)\)\.$/);
    expect(host.fetch).toHaveBeenCalledTimes(2);
  }
});

it("interrupts a stalled credential resolver before any submission", async () => {
  const { host, credential } = provider();
  const peer = await connectTaskPeer(host);
  const caller = new AbortController();
  let release!: (value: string) => void;
  credential.mockImplementation(async () => new Promise(resolve => {
    release = resolve;
    caller.abort();
  }));
  await expect(peer.request(start, caller.signal)).rejects.toMatchObject({ code: "aborted" });
  release("late");
  await Promise.resolve();
  expect(host.fetch).toHaveBeenCalledOnce();
});

it("rechecks the caller after awaiting a credential", async () => {
  const { host, credential } = provider();
  const client = await connectTaskPeer(host);
  credential.mockImplementation(async () => { host.principal = "other"; return "fixture"; });
  await expect(client.request(start)).rejects.toMatchObject({ code: "denied" });
  expect(host.fetch).toHaveBeenCalledOnce();
});
