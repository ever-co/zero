/**
 * T009 · `InboundMessage` transport-neutral shape test (038-channels, FR-005/FR-016).
 * @ever-zero/core · packages/core/test/channels/inbound-message.test.ts
 *
 * Pins the vendor-free normalized message every channel kind produces: the six required fields
 * {channel, sender, conversation, parts, raw, receivedAt}, the closed `MessagePart` union
 * (text/data/ref), and the `ConversationRef` correlation handle (FR-016) — which is a transport
 * correlation string, DISTINCT from a 035 durable-session id (durable continuation is a runtime
 * concern, not modelled here). The shapes are GENERIC: no messaging product is named. Creds-free,
 * offline-deterministic — every value is a literal.
 */

import { describe, it, expect } from "vitest";
import type {
  InboundMessage,
  MessagePart,
  ConversationRef,
} from "../../src/index.js";

describe("InboundMessage transport-neutral shape (FR-005)", () => {
  it("carries the six required transport-neutral fields", () => {
    const msg: InboundMessage = {
      channel: "http",
      sender: { id: "anon", verified: false, kind: "human" },
      conversation: "conv-1",
      parts: [{ type: "text", text: "hello" }],
      raw: { body: "hello" },
      receivedAt: "2026-06-21T00:00:00.000Z",
    };
    expect(msg.channel).toBe("http");
    expect(msg.sender.verified).toBe(false);
    expect(msg.conversation).toBe("conv-1");
    expect(msg.parts).toHaveLength(1);
    expect(msg.raw).toEqual({ body: "hello" });
    expect(msg.receivedAt).toBe("2026-06-21T00:00:00.000Z");
  });

  it("MessagePart is the closed text|data|ref union (transport-neutral content)", () => {
    const text: MessagePart = { type: "text", text: "hi" };
    const data: MessagePart = { type: "data", data: { k: 1 } };
    const ref: MessagePart = { type: "ref", mime: "image/png", uri: "blob://x" };
    expect([text.type, data.type, ref.type]).toEqual(["text", "data", "ref"]);
  });

  it("ConversationRef correlates messages on one channel (FR-016) and is a plain string", () => {
    const c1: ConversationRef = "thread-7";
    const c2: ConversationRef = "thread-7";
    // same handle => same conversation; correlation is by value (transport-neutral).
    expect(c1).toBe(c2);
    expect(typeof c1).toBe("string");
  });

  it("the conversation handle is DISTINCT from a 035 durable-session id (correlation only)", () => {
    // The InboundMessage owns a per-channel ConversationRef; the durable-session id is a separate
    // runtime concern (035). They are modelled as independent strings — no field ties them.
    const conversation: ConversationRef = "conv-A";
    const durableSessionId = "session-A"; // NOT a field on InboundMessage — 035 owns it.
    const msg: InboundMessage = {
      channel: "scheduled",
      sender: { verified: true, kind: "scheduled" },
      conversation,
      parts: [{ type: "data", data: { tick: 1 } }],
      raw: null,
      receivedAt: "2026-06-21T00:00:01.000Z",
      deliveryId: "tick-1",
    };
    expect(msg.conversation).toBe("conv-A");
    expect(msg.conversation).not.toBe(durableSessionId);
    // deliveryId is the OPTIONAL idempotency aid (at-least-once routes to 035), not the session.
    expect(msg.deliveryId).toBe("tick-1");
  });
});
