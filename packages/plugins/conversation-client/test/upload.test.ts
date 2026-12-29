/** 058 FR-010–012, 067 FR-006. End-to-end private upload policy and retries. */
import { expect, it, vi } from "vitest";
import { makeOutput, type ConversationControls, type ConversationFile, type Prompt } from "@ever-zero/core";
import { createConversationAction, createMemoryActionLedger } from "@ever-zero/runtime";
import { makeNativeRuntime, memorySessionStore } from "@ever-zero/runtime-native";
import { actionTransport, createConversationStore } from "../src/index.js";

const origin = "https://library.test";
const url = origin + "/ask";
const note = (text = "Private entry", name = "diary.txt", type = "text/plain") => new File([text], name, { type });

async function setup() {
  const store = memorySessionStore();
  const generate = vi.fn(async (_prompt: Prompt) => makeOutput({
    plan: { type: "text", props: { text: "done" } },
    schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
  }));
  const runtime = makeNativeRuntime({ generate, async *stream() {} }, {
    store, scope: () => ({ application: "app", principal: "reader", tenant: "org" }),
  });
  const session = await runtime.sessions.openSession({ kind: "in-process" });
  const access = { principalId: "reader", tenantId: "org", grants: ["ask", "ask.upload"] };
  const host = { csrf: "valid", session: session.conversation as ConversationControls };
  const audit = vi.fn();
  const accepted = vi.fn();
  const scan = vi.fn((_files: readonly ConversationFile[]) => true);
  const resolve = vi.fn(async () => host.session);
  const endpoint = createConversationAction({
    url, binding: "desk", action: "ask", ledger: createMemoryActionLedger(),
    authenticate: () => access, verifyCsrf: token => token === "valid",
    uploads: { maxBytes: 1024, mediaTypes: ["text/plain", "image/png"], verify: (_, files) => scan(files) },
    resolve, audit, accepted, invalidate() {},
  });
  const transport = actionTransport({
    url, csrf: () => host.csrf, controls: ["upload"],
    async fetch(request) {
      request.headers.set("origin", origin);
      const response = await endpoint(request);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      return response;
    },
  });
  const client = createConversationStore(transport);
  async function send(files = [note()], key = "op-1") {
    await client.upload!("Read", files, key);
    return client.getSnapshot().status;
  }
  return { send, client, access, host, resolve, scan, audit, accepted, generate, endpoint };
}

it("binds ordered evidence to one operation across new browser boundaries", async () => {
  const { send, client, scan, audit, accepted, generate, access } = await setup();
  const a = note(), b = note("Second", "two.txt");
  scan.mockImplementation(files => { files[0]!.data.fill(0); return true; });
  expect(await send([a, b])).toBe("completed");
  expect(JSON.stringify(generate.mock.calls[0])).toContain("Private entry");
  expect(JSON.stringify([audit.mock.calls, accepted.mock.calls, client.getSnapshot()])).not.toMatch(/Private entry|diary.txt/);
  expect(await send([a, b])).toBe("completed");
  expect(scan).toHaveBeenCalledTimes(2);
  expect(await send([b, a])).toBe("conflict");
  expect(await send([note("Changed"), b])).toBe("conflict");
  expect(await send([note(undefined, "new.txt"), b])).toBe("conflict");
  await client.send("Read", "op-1");
  expect(client.getSnapshot().status).toBe("conflict");
  access.grants.pop();
  expect(await send([a, b])).toBe("denied");
  expect(accepted).toHaveBeenCalledTimes(1);
  expect(generate).toHaveBeenCalledTimes(1);
  await client.send("Next", "op-2");
  expect(client.getSnapshot().status).toBe("completed");
  expect(JSON.stringify(generate.mock.calls[1])).not.toMatch(/Private entry|diary.txt/);
});

it("checks proof, grants, file policy and session support before delivery", async () => {
  const { send, generate, host, scan, access, resolve } = await setup();
  host.csrf = "expired";
  expect(await send()).toBe("denied");
  host.csrf = "valid";
  access.grants = ["ask.upload"];
  expect(await send()).toBe("denied");
  access.grants = ["ask"];
  expect(await send()).toBe("denied");
  access.grants.push("ask.upload");
  expect(await send([note("bad", "entry.csv", "text/csv")])).toBe("invalid");
  expect(await send([note("X".repeat(1025))])).toBe("invalid");
  expect(scan).not.toHaveBeenCalled();
  scan.mockReturnValueOnce(false);
  expect(await send()).toBe("denied");
  expect(resolve).not.toHaveBeenCalled();
  expect(await send([note("bad", "image.png", "image/png")])).toBe("denied");
  host.session = { ...host.session, attachments: undefined };
  expect(await send([note()], "op-2")).toBe("denied");
  expect(generate).not.toHaveBeenCalled();
});

it("rechecks the same principal after verification and immediately before dispatch", async () => {
  const { send, generate, host, scan, access, resolve } = await setup();
  scan.mockImplementationOnce(() => { access.principalId = "other"; return true; });
  expect(await send()).toBe("denied");
  expect(resolve).not.toHaveBeenCalled();
  access.principalId = "reader";
  resolve.mockImplementationOnce(async () => { access.grants.pop(); return host.session; });
  expect(await send()).toBe("denied");
  expect(generate).not.toHaveBeenCalled();
});

it("does not deliver an upload cancelled during verification", async () => {
  const { client, scan, resolve, generate } = await setup();
  const started = Promise.withResolvers<void>();
  scan.mockImplementation(() => { client.detach(); started.resolve(); return true; });
  const pending = client.upload!("Read", [note()], "op-1");
  await started.promise;
  await pending;
  expect(client.getSnapshot().status).toBe("detached");
  expect(resolve).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
});

it("refuses hidden form proofs unless HTML is explicitly enabled", async () => {
  const { endpoint, scan } = await setup();
  const form = new FormData();
  form.set("message", "Read");
  form.set("file", note());
  form.set("csrf", "valid");
  form.set("key", "op-1");
  const response = await endpoint(new Request(url, { method: "POST", headers: { origin }, body: form }));
  expect(response.status).toBe(400);
  expect(scan).not.toHaveBeenCalled();
});

it("delivers verified binary bytes only to a declared media capability", async () => {
  const { send, host, scan, accepted, generate } = await setup();
  const bytes = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 0, 255);
  const hits: Uint8Array[] = [];
  scan.mockImplementation(files => files.length === 1 && files[0]!.data.every((b, i) => bytes[i] === b));
  host.session = {
    ...host.session,
    attachments: {
      mediaTypes: ["image/png"],
      async send(message, files, options) {
        expect(message).toBe("Read");
        hits.push(files[0]!.data);
        await options!.onAccepted!("receipt");
        return { receipt: "receipt", status: "completed", ended: true, text: "OK", interactions: [] };
      },
    },
  };
  const file = new File([bytes], "preview.png", { type: "image/png" });
  expect(await send([note("wrong", "preview.png", "image/png")])).toBe("denied");
  expect(await send([file])).toBe("completed");
  expect(await send([file])).toBe("completed");
  expect(hits).toEqual([bytes]);
  expect(accepted).toHaveBeenCalledTimes(1);
  expect(generate).not.toHaveBeenCalled();
});
