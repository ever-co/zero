/** 067 FR-001–004. Recovery never sends a question. */
import { expect, it, vi } from "vitest";
import { createConversationStore, actionTransport, type ConversationView } from "../src/index.js";

it("drops a late reply from an old transport, including when it ignores cancellation", async () => {
  const old = Promise.withResolvers<ConversationView>();
  const send = vi.fn(() => old.promise);
  const view = vi.fn(async () => ({ status: "completed" as const, text: "restored" }));
  const cancel = vi.fn();
  const client = createConversationStore({ send, view, cancel });
  const first = client.send("hello", "one");
  await expect(client.send("again")).rejects.toMatchObject({ code: "conflict" });
  client.detach();
  await first;
  expect(client.getSnapshot()).toEqual({ status: "detached", operation: "one" });
  await client.resume("one");
  old.resolve({ status: "completed", text: "late" });
  await Promise.resolve();
  expect(client.getSnapshot()).toEqual({ status: "completed", text: "restored", operation: "one" });
  expect(send).toHaveBeenCalledOnce();
  expect(cancel).not.toHaveBeenCalled();
  client.dispose();
  expect(client.getSnapshot()).toEqual({ status: "idle" });
  await expect(client.resume("one")).rejects.toMatchObject({ code: "unavailable" });
});

const url = "https://desk.test/ask";
const csrf = () => "private";
it("limits endpoints, sends credentials only to the chosen host and refreshes the CSRF proof", async () => {
  for (const bad of ["http://example.test/ask", url + "?x=y", url + "#secret", "https://a:b@desk.test/ask"]) {
    expect(() => actionTransport({ url: bad, csrf })).toThrow();
  }
  let n = 0;
  const transport = actionTransport({
    url, controls: ["view"], csrf: () => String(++n),
    async fetch(request) {
      expect(request.credentials).toBe("same-origin");
      expect(request.redirect).toBe("error");
      expect(request.mode).toBe("same-origin");
      expect(request.cache).toBe("no-store");
      expect(request.headers.get("x-csrf-token")).toBe(String(n));
      expect(request.url).toBe(n === 1 ? url : url + "/view");
      expect(await request.json()).toEqual(n === 1 ? { message: "hello" } : { operation: "one" });
      return Response.json({ data: { status: "completed", text: "ok", secret: "private" } });
    },
  });
  const client = createConversationStore(transport);
  await client.send("hello", "one");
  await client.resume("one");
  expect(n).toBe(2);
  expect(client.getSnapshot()).toEqual({ status: "completed", text: "ok", operation: "one" });
  expect(Object.isFrozen(client.getSnapshot())).toBe(true);
});

it.each([
  () => Response.json({ status: "completed", text: ["private"] }),
  () => Response.json({ status: "completed", text: "x".repeat(65_536) }),
  () => Response.json({ status: "awaiting-input", prompts: [{ id: "p", kind: "approval", allowFreeform: true }] }),
  () => new Response(new Uint8Array([0xff]), { headers: { "content-type": "application/json" } }),
])("rejects malformed or oversized answers %#", async fixture => {
  const client = createConversationStore(actionTransport({ url, csrf, fetch: async () => fixture() }));
  await client.send("hello", "one");
  expect(client.getSnapshot()).toEqual({ operation: "one", status: "invalid" });
});

it("rejects an untrusted destination in a browser", () => {
  vi.stubGlobal("location", new URL("https://other.test/"));
  try { expect(() => actionTransport({ url, csrf })).toThrow(); }
  finally { vi.unstubAllGlobals(); }
});

it("does not submit after detach during anti-forgery token refresh", async () => {
  const late = Promise.withResolvers<string>();
  const fetch = vi.fn();
  const client = createConversationStore(actionTransport({ url, csrf: () => late.promise, fetch }));
  const request = client.send("hello", "one");
  client.detach();
  late.resolve("private");
  await request;
  expect(fetch).not.toHaveBeenCalled();
});
