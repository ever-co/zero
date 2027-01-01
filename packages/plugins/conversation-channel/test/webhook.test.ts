/** 066 FR-001–004. Signed private ingress and one scoped effect through a local host. */
import { createHmac, randomUUID } from "node:crypto";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { makeOutput, type Prompt, type SecretName } from "@ever-zero/core";
import { createMemoryActionLedger, createSqliteActionLedger } from "@ever-zero/runtime";
import { makeNativeRuntime, memorySessionStore } from "@ever-zero/runtime-native";
import { createChannelDelivery, createSignedChannel, type ChannelAddress, type ChannelGrant } from "../src/index.js";

const key = randomUUID();
const endpoint = "https://desk.example.com/events";
const event = {
  channel: "local", audience: "desk", room: "one", thread: "thread", sender: "alice", text: "Read", event: "42",
};
const access: ChannelGrant = { tenant: "org", principal: "alice", binding: "session-v1", mode: "reply" };

function signed(input: unknown = event, timestamp = 1800000000, signing: string = key) {
  const body = typeof input === "string" ? input : JSON.stringify(input);
  const mac = createHmac("sha256", signing).update(timestamp + "." + body).digest("hex");
  return new Request(endpoint, { method: "POST", body, headers: {
    "content-type": "application/json", "x-timestamp": String(timestamp), "x-signature": mac,
  } });
}

async function setup(file?: string) {
  const memory = memorySessionStore();
  const ledger = file ? await createSqliteActionLedger({ filename: file }) : createMemoryActionLedger();
  let grant: ChannelGrant | undefined = access;
  const authorize = vi.fn(async (address: ChannelAddress) => address.room === "one" ? grant : undefined);
  const post = vi.fn(async (_address: ChannelAddress, _text: string) => {});
  const generate = vi.fn(async (_prompt: Prompt) => makeOutput({
    plan: { type: "text", props: { text: "answer" } },
    schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
  }));
  const runtime = makeNativeRuntime({ generate, async *stream() {} }, {
    scope: () => ({ application: "desk", tenant: "org", principal: "alice" }), store: memory,
  });
  const session = await runtime.sessions.openSession({ kind: "in-process" });
  const conversation = vi.fn(async () => session.conversation);
  const project = vi.fn((text: string) => text);
  const delivery = createChannelDelivery({
    application: "desk", channel: event.channel, audience: event.audience,
    ledger, authorize, conversation, project,
  });
  const receive = createSignedChannel({
    url: endpoint, channel: event.channel, audience: event.audience,
    verification: { secretName: "WEBHOOK_KEY" as SecretName, secrets: () => key, now: () => 1800000000 },
    delivery, post,
  });
  return { receive, post, generate, project, conversation, authorize, session,
    allow(value?: ChannelGrant) { grant = value; },
    close() { memory.close(); if ("close" in ledger && typeof ledger.close === "function") ledger.close(); },
  };
}

it("checks signature, timestamp, audience and room before opening a conversation", async () => {
  const h = await setup();
  expect(await h.receive(signed("not-json", undefined, "wrong"))).toBe("denied");
  expect(await h.receive(signed(event, 1799999699))).toBe("denied");
  expect(await h.receive(signed({ ...event, audience: "elsewhere" }))).toBe("denied");
  expect(await h.receive(signed({ ...event, url: endpoint }))).toBe("invalid");
  expect(await h.receive(signed("x".repeat(65537)))).toBe("invalid");
  expect(h.authorize).not.toHaveBeenCalled();
  expect(await h.receive(signed({ ...event, room: "foreign" }))).toBe("denied");
  expect(h.conversation).not.toHaveBeenCalled();
  expect(h.post).not.toHaveBeenCalled();
  h.close();
});

it("persists one reply and blocks a changed destination or body while allowing an edit", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "zero-channel-"));
  const file = join(dir.path, "db");
  const h = await setup(file);
  const statuses = await Promise.all([h.receive(signed()), h.receive(signed())]);
  expect(statuses).toContain("posted");
  expect(h.generate).toHaveBeenCalledOnce();
  expect(h.post).toHaveBeenCalledExactlyOnceWith({
    audience: "desk", channel: "local", room: "one", thread: "thread", sender: "alice",
  }, "answer");
  h.close();
  const next = await setup(file);
  try {
    expect(await next.receive(signed())).toBe("posted");
    expect(next.post).not.toHaveBeenCalled();
    expect(next.generate).not.toHaveBeenCalled();
    expect(await next.receive(signed({ ...event, text: "new" }))).toBe("conflict");
    expect(await next.receive(signed({ ...event, thread: "foreign" }))).toBe("conflict");
    expect(await next.receive(signed({ ...event, revision: "v2", text: "revised" }))).toBe("posted");
    expect(next.post).toHaveBeenCalledOnce();
    next.allow();
    expect(await next.receive(signed())).toBe("denied");
  } finally { next.close(); }
});

it("never opens a session for a listener and rechecks the grant before posting", async () => {
  const h = await setup();
  h.allow({ ...access, mode: "listen" });
  expect(await h.receive(signed())).toBe("silent");
  expect(h.conversation).not.toHaveBeenCalled();
  h.allow(access);
  h.project.mockImplementationOnce(text => { h.allow(); return text; });
  expect(await h.receive(signed({ ...event, event: "43" }))).toBe("denied");
  expect(h.generate).toHaveBeenCalledOnce();
  expect(h.post).not.toHaveBeenCalled();
  h.close();
});

it("retains uncertain publication without another attempt or private error text", async () => {
  const h = await setup();
  h.post.mockRejectedValueOnce(new Error("private provider failure"));
  expect(await h.receive(signed())).toBe("indeterminate");
  expect(await h.receive(signed())).toBe("indeterminate");
  expect(h.post).toHaveBeenCalledOnce();
  expect(h.generate).toHaveBeenCalledOnce();
  h.close();
});
