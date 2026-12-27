/**
 * T016 (038-channels) — the GENERIC http kind: request → InboundMessage, reply on the same request.
 * @ever-zero/runtime · packages/runtime/test/kind-http.test.ts
 *
 * Drives the U2 `http-turn.fixture.ts` golden against the framework-AGNOSTIC `http` `ChannelKind`:
 *   - `normalize(req)` turns a raw POST into a transport-neutral `InboundMessage` (channel "http",
 *     a human sender, a text part carrying the request body's text) (FR-005);
 *   - the kind is the ZERO-CONFIG OSS default — `createHttpKind()` works with NO secret and NO
 *     third-party credential (only a declared auth strategy is required) (FR-012a/FR-013, NFR-007);
 *   - it replies INLINE on the same request (`replier(req).reply`).
 *
 * Structural over `req: unknown` — no HTTP framework dependency. Creds-free / offline-deterministic.
 * Native-generic phrasing (CON-001 — "http" is a transport shape).
 */

import { describe, it, expect } from "vitest";
import { createHttpKind } from "../src/channels/kinds/http.js";
import { httpTurnFixture } from "./fixtures/channels/http-turn.fixture.js";

const anonStrategy = { kind: "anon", authenticate: () => ({ result: "authenticated" as const, principal: {} }) };

describe("038 channels — generic http kind (T016, FR-012a/FR-013)", () => {
  it("normalizes a raw request into a transport-neutral InboundMessage", async () => {
    const kind = createHttpKind({ authStrategies: [anonStrategy] });
    const msg = await kind.normalize(httpTurnFixture.request);
    expect(msg.channel).toBe("http");
    expect(msg.sender.kind).toBe("human");
    const textPart = msg.parts.find((p) => p.type === "text");
    expect(textPart).toBeDefined();
    if (textPart && textPart.type === "text") {
      expect(textPart.text).toBe("what is the current status?");
    }
    expect(typeof msg.receivedAt).toBe("string");
  });

  it("is the ZERO-CONFIG OSS default — no secret, no third-party credential needed", () => {
    const kind = createHttpKind({ authStrategies: [anonStrategy] });
    expect(kind.name).toBe("http");
    // No secrets declared in the default manifest (zero-config; OSS default).
    expect(kind.manifest.secrets ?? []).toHaveLength(0);
  });

  it("declares a non-empty auth walk (a kind with no auth MUST NOT mount)", () => {
    expect(() => createHttpKind({ authStrategies: [] } as unknown as Parameters<typeof createHttpKind>[0])).toThrow();
    const kind = createHttpKind({ authStrategies: [anonStrategy] });
    expect(kind.authStrategies.length).toBeGreaterThan(0);
  });

  it("replies INLINE on the same request", async () => {
    let replied: unknown;
    const kind = createHttpKind({ authStrategies: [anonStrategy], onReply: (out) => (replied = out) });
    const reply = kind.replier(httpTurnFixture.request);
    const payload = { plan: { type: "Page", props: {}, children: [] } };
    await reply.reply(payload as never);
    expect(replied).toBe(payload);
  });

  it("mounts under a configured prefix (a stable inbound route)", () => {
    const kind = createHttpKind({ authStrategies: [anonStrategy] });
    expect(typeof kind.mount).toBe("function");
    const mounted = kind.mount?.("/channels");
    expect(mounted?.route).toContain("/channels");
  });
});
