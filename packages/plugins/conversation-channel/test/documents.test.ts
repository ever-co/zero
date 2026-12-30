/** 066 T009. Admission and recovery across a private document delivery. */
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { createMemoryActionLedger } from "@ever-zero/runtime";
import { createChannelDelivery, type ChannelDocument } from "../src/index.js";

const event = {
  channel: "local", audience: "library", room: "one", thread: "two",
  sender: "member", event: "entry", text: "Please read",
};
function setup(enableFiles = true) {
  const grant = { tenant: "org", principal: "reader", binding: "session", mode: "reply" as "reply" | "listen" };
  const manifest = { reference: "opaque", filename: "a.txt", mediaType: "text/plain", size: 3 };
  const read = vi.fn(async () => Buffer.from("abc"));
  const doc = { ...manifest, read };
  const decision = { allowed: true };
  const approve = vi.fn(async () => decision.allowed);
  const post = vi.fn(async () => {});
  const result = { status: "completed" as const, receipt: "one", ended: false, interactions: [], text: "Received" };
  const plain = vi.fn(async () => result);
  const send = vi.fn(async () => result);
  const conversation = vi.fn(async () => ({
    send: plain, respond: plain, async cancel() {}, attachments: { send, mediaTypes: ["text/plain"] },
  }));
  const delivery = createChannelDelivery({
    application: "desk", channel: event.channel, audience: event.audience,
    ledger: createMemoryActionLedger(), authorize: async () => grant,
    project: text => text, conversation, ...(enableFiles ? { authorizeDocuments: approve } : {}),
  });
  const ingest = (documents: readonly ChannelDocument[] = [doc]) => delivery.verified({ ...event, documents }, post);
  return { ingest, read, approve, plain, post, send, conversation, doc, grant, decision, manifest };
}

it("does no work for silent or unapproved delivery and checks metadata before transfer", async () => {
  const { ingest, decision, grant, read, conversation, approve, manifest } = setup();
  decision.allowed = false;
  expect(await ingest()).toBe("denied");
  expect(approve).toHaveBeenCalledWith(expect.objectContaining({ sender: "member" }), grant, [manifest]);
  grant.mode = "listen";
  expect(await ingest()).toBe("silent");
  expect(read).not.toHaveBeenCalled();
  expect(conversation).not.toHaveBeenCalled();
});

it("retires the exact event once and detects changed references without refetching", async () => {
  const { ingest, read, send, post, plain, doc, decision } = setup();
  expect(await ingest()).toBe("posted");
  expect(await ingest()).toBe("posted");
  expect(await ingest([{ ...doc, reference: "new" }])).toBe("conflict");
  decision.allowed = false;
  expect(await ingest()).toBe("denied");
  expect(read).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledOnce();
  expect(plain).not.toHaveBeenCalled();
  expect(post).toHaveBeenCalledOnce();
});

it("rejects malformed, oversized, duplicate or unsupported files before touching a loader", async () => {
  const { ingest, doc, read, plain } = setup();
  for (const documents of [
    [], [doc, doc], [{ ...doc, filename: "../private" }], [{ ...doc, size: 0 }],
    [{ ...doc, size: 2097153 }], [{ ...doc, mediaType: "image/png" }],
    [doc, { ...doc, filename: "A.txt", reference: "b" }], [{ ...doc, mediaType: "text/csv" }],
  ]) expect(await ingest(documents)).toBe("invalid");
  expect(read).not.toHaveBeenCalled();
  expect(plain).not.toHaveBeenCalled();
});

it("rejects malformed bytes and never falls back to a plain caption", async () => {
  for (const data of [Buffer.of(1), Buffer.of(65,0,66), Buffer.of(255,255,255)]) {
    const { ingest, read, send, plain } = setup();
    read.mockResolvedValueOnce(data);
    expect(await ingest()).toBe("invalid");
    expect(send).not.toHaveBeenCalled();
    expect(plain).not.toHaveBeenCalled();
  }
});

it("stops a batch when permission changes between reads", async () => {
  const { ingest, doc, read, decision, send, post } = setup();
  read.mockImplementationOnce(async () => { decision.allowed = false; return Buffer.from("abc"); });
  expect(await ingest([doc, { ...doc, filename: "b.txt", reference: "b" }])).toBe("denied");
  expect(read).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

it("does not automatically repeat an uncertain download or echo provider details", async () => {
  const { ingest, read, post } = setup();
  read.mockRejectedValueOnce(new Error("private provider details"));
  expect(await ingest()).toBe("indeterminate");
  expect(await ingest()).toBe("indeterminate");
  expect(read).toHaveBeenCalledOnce();
  expect(post).not.toHaveBeenCalled();
});

it("denies import when there is no file-specific policy", async () => {
  const { ingest, read, conversation } = setup(false);
  expect(await ingest()).toBe("denied");
  expect(conversation).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
});

it("checks file permission after the last read and before publishing the response", async () => {
  const a = setup();
  a.read.mockImplementationOnce(async () => { a.decision.allowed = false; return Buffer.from("abc"); });
  expect(await a.ingest()).toBe("denied");
  expect(a.send).not.toHaveBeenCalled();
  const b = setup();
  b.send.mockImplementationOnce(async () => {
    b.decision.allowed = false;
    return { status: "completed", receipt: "one", ended: false, interactions: [], text: "Received" };
  });
  expect(await b.ingest()).toBe("denied");
  expect(b.send).toHaveBeenCalledOnce();
  expect(b.post).not.toHaveBeenCalled();
});

it("matches the native Rust channel manifest rules", async () => {
  const cases: { name: string; size: number; count: number; sample: string; accepted: boolean }[] =
    JSON.parse(readFileSync(new URL("../../../../docs/specs/066-conversation-channels/documents-v1.json", import.meta.url), "utf8"));
  for (const test of cases) {
    const { ingest, read, doc } = setup();
    read.mockResolvedValue(Buffer.alloc(test.size, 65));
    const batch = Array.from({ length: test.count }, (_, i) => ({
      ...doc, size: test.size,
      reference: test.sample === "reference" ? "v" : test.sample === "blank" ? " " : "v" + i,
      filename: test.sample === "filename" ? (i ? "A.txt" : "a.txt") : test.sample === "path" ? "../x" : "note" + i + ".txt",
      mediaType: test.sample === "type" ? "image/png" : "text/plain",
    }));
    expect(await ingest(batch), test.name).toBe(test.accepted ? "posted" : "invalid");
    expect(read).toHaveBeenCalledTimes(test.accepted ? test.count : 0);
  }
});
