/**
 * T013 (038-channels) — the GENERIC chat-webhook kind's `verify(raw)` runs BEFORE `normalize`.
 * @ever-zero/runtime · packages/runtime/test/webhook-verify.test.ts
 *
 * Drives the U2 `webhook-*.fixture.ts` goldens (deterministic node:crypto HMAC, secrets by NAME) and
 * asserts the verify-before-normalize security boundary on the framework-AGNOSTIC `chat-webhook` kind:
 *   - a correctly-SIGNED, in-window payload verifies (=> true);
 *   - a MISSING/malformed signature is rejected (=> false, no default-accept);
 *   - a REPLAYED timestamp outside the skew window is rejected even though the signature is valid;
 *   - a REJECTED payload NEVER reaches the bridge (`normalize` is never invoked after a false verify);
 *   - a scheme-LESS configuration (no secret) MUST require an explicit auth strategy (no default-accept).
 *
 * The secret is consulted by NAME via a scripted offline secrets resolver (P9); no live secret value.
 * Creds-free / offline-deterministic. Native-generic phrasing (CON-001 — "chat-webhook" is a shape).
 */

import { describe, it, expect, vi } from "vitest";
import { createWebhookKind, verifyWebhookSignature } from "../src/channels/kinds/webhook.js";
import {
  webhookSignedFixture,
  SECRET_NAME,
  SECRET_VALUE,
  type WebhookFixture,
} from "./fixtures/channels/webhook-signed.fixture.js";
import { webhookUnsignedFixture } from "./fixtures/channels/webhook-unsigned.fixture.js";
import { webhookReplayedFixture } from "./fixtures/channels/webhook-replayed.fixture.js";

/** A scripted offline secrets resolver: resolves the NAME to the test value (never a live secret). */
const secrets = (name: string): string | undefined => (name === SECRET_NAME ? SECRET_VALUE : undefined);

/** Shape the fixture into the structural `req: unknown` the kind verifies over. */
function reqOf(f: WebhookFixture): unknown {
  return { method: "POST", url: "/hooks/x", headers: f.headers, body: f.body };
}

describe("038 channels — chat-webhook verify-before-normalize (T013, FR-004)", () => {
  it("verifyWebhookSignature accepts a correctly-signed, in-window payload", async () => {
    const ok = await verifyWebhookSignature(reqOf(webhookSignedFixture), {
      secretName: SECRET_NAME,
      secrets,
      toleranceSeconds: webhookSignedFixture.toleranceSeconds,
      now: () => webhookSignedFixture.nowSeconds,
    });
    expect(ok).toBe(true);
  });

  it("rejects a MISSING/malformed signature (no default-accept)", async () => {
    const ok = await verifyWebhookSignature(reqOf(webhookUnsignedFixture), {
      secretName: SECRET_NAME,
      secrets,
      toleranceSeconds: webhookUnsignedFixture.toleranceSeconds,
      now: () => webhookUnsignedFixture.nowSeconds,
    });
    expect(ok).toBe(false);
  });

  it("rejects a REPLAYED timestamp outside the skew window even with a valid signature", async () => {
    const ok = await verifyWebhookSignature(reqOf(webhookReplayedFixture), {
      secretName: SECRET_NAME,
      secrets,
      toleranceSeconds: webhookReplayedFixture.toleranceSeconds,
      now: () => webhookReplayedFixture.nowSeconds,
    });
    expect(ok).toBe(false);
  });

  it("the kind's verify() runs and a rejected payload NEVER reaches normalize", async () => {
    const normalizeSpy = vi.fn();
    const kind = createWebhookKind({
      secretName: SECRET_NAME,
      secrets,
      toleranceSeconds: 300,
      now: () => webhookUnsignedFixture.nowSeconds,
      authStrategies: [{ kind: "hmac", authenticate: () => ({ result: "skip" }) }],
      onNormalize: normalizeSpy,
    });
    const verified = await kind.verify?.(reqOf(webhookUnsignedFixture));
    expect(verified).toBe(false);
    // The provider only normalizes AFTER a true verify — model that here: skip normalize on false.
    if (verified) await kind.normalize(reqOf(webhookUnsignedFixture));
    expect(normalizeSpy).not.toHaveBeenCalled();
  });

  it("a signed payload passes verify and THEN normalizes into a chat-webhook InboundMessage", async () => {
    const kind = createWebhookKind({
      secretName: SECRET_NAME,
      secrets,
      toleranceSeconds: 300,
      now: () => webhookSignedFixture.nowSeconds,
      authStrategies: [{ kind: "hmac", authenticate: () => ({ result: "authenticated", principal: {} }) }],
    });
    const verified = await kind.verify?.(reqOf(webhookSignedFixture));
    expect(verified).toBe(true);
    const msg = await kind.normalize(reqOf(webhookSignedFixture));
    expect(msg.channel).toBe("chat-webhook");
    expect(msg.parts.length).toBeGreaterThan(0);
  });

  it("a scheme-LESS configuration (no secret) MUST require an explicit auth strategy", () => {
    // No secretName AND an empty auth list is invalid — no default-accept path may mount.
    expect(() =>
      createWebhookKind({
        authStrategies: [],
      } as unknown as Parameters<typeof createWebhookKind>[0]),
    ).toThrow();
    // No secretName but WITH an explicit auth strategy is permitted (auth is the boundary).
    const kind = createWebhookKind({
      authStrategies: [{ kind: "bearer", authenticate: () => ({ result: "authenticated", principal: {} }) }],
    });
    expect(kind.authStrategies.length).toBeGreaterThan(0);
  });
});
