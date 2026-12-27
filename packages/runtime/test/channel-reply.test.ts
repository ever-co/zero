/**
 * T015 (038-channels) — the reply is the SAME structured `Output`, projected bi-modally.
 * @ever-zero/runtime · packages/runtime/test/channel-reply.test.ts
 *
 * Asserts the reply back-half of the seam reuses the existing projection — a channel reply is the
 * SAME structured `Output` the bridge returns (P7/P3), NEVER a free-form output path:
 *   - the http kind's `replier(req).reply(output)` receives the EXACT `Output` the bridge produced;
 *   - the reply is the structured `Output` (a typed plan carrier), not free-form text;
 *   - `stream` (where the kind supports it) yields the same `Output` incrementally.
 * The reply-modality SELECTION signal is an open [NEEDS CLARIFICATION] — encoded as a skipped TODO.
 *
 * Creds-free / offline-deterministic. Native-generic phrasing (CON-001).
 */

import { describe, it, expect } from "vitest";
import { makeOutput, isOutputPayload, type Output } from "@ever-zero/core";
import { createHttpKind } from "../src/channels/kinds/http.js";

const SCHEMA = { "~standard": { version: 1 as const, vendor: "test", validate: (v: unknown) => ({ value: v }) } };
function scriptedOutput(label: string): Output {
  return makeOutput({ plan: { type: "Page", props: { label }, children: [] }, schema: SCHEMA });
}

const REQ = { method: "POST", url: "/channels/ping", headers: {}, body: "{}" };

describe("038 channels — channel reply is the same structured Output (T015, FR-007)", () => {
  it("the http kind's replier receives the EXACT Output the bridge produced", async () => {
    let received: Output | undefined;
    const kind = createHttpKind({
      authStrategies: [{ kind: "anon", authenticate: () => ({ result: "authenticated", principal: {} }) }],
      onReply: (out) => {
        received = out as Output;
      },
    });
    const out = scriptedOutput("reply");
    const reply = kind.replier(REQ);
    await reply.reply(out);
    expect(received).toBe(out);
  });

  it("the reply payload is a structured Output (typed plan), NOT free-form text", async () => {
    let received: Output | undefined;
    const kind = createHttpKind({
      authStrategies: [{ kind: "anon", authenticate: () => ({ result: "authenticated", principal: {} }) }],
      onReply: (out) => {
        received = out as Output;
      },
    });
    const out = scriptedOutput("structured");
    await kind.replier(REQ).reply(out);
    expect(received).toBeDefined();
    expect(isOutputPayload(received)).toBe(true);
    expect(typeof received).not.toBe("string");
  });

  it("stream (where supported) yields the SAME Output incrementally", async () => {
    const kind = createHttpKind({
      authStrategies: [{ kind: "anon", authenticate: () => ({ result: "authenticated", principal: {} }) }],
    });
    const out = scriptedOutput("streamed");
    const reply = kind.replier(REQ);
    expect(typeof reply.stream).toBe("function");
    const seen: unknown[] = [];
    if (reply.stream) {
      for await (const ev of reply.stream(out)) seen.push(ev);
    }
    // The stream carries the SAME Output toward the consumer — at minimum the terminal Output.
    expect(seen.some((e) => e === out || isOutputPayload(e))).toBe(true);
  });

  // [NEEDS CLARIFICATION] (spec Clarifications): the reply-modality SELECTION signal (which audience a
  // channel reply targets) is not yet decided. Tracked at @ever-zero/core channel-kind.ts; skipped here.
  it.skip("TODO(NEEDS-CLARIFICATION): reply-modality selection signal (human vs agent-md/json)", () => {
    // When resolved, assert the kind selects the projection audience from a declared signal.
  });
});
