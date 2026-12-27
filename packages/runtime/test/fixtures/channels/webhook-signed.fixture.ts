/**
 * 038 channels fixture (T006) — a correctly-SIGNED chat-webhook delivery (verify => true).
 * @ever-zero/runtime · packages/runtime/test/fixtures/channels/webhook-signed.fixture.ts
 *
 * Role: a creds-free, offline golden the U8 `webhook-verify` test drives — a body + an HMAC-SHA256
 * signature over `${timestamp}.${body}` keyed by the (NAME-only) secret, with an in-window
 * timestamp. The generic `chat-webhook` kind's `verify(raw)` MUST accept it BEFORE normalization.
 * The signature is computed deterministically here (node:crypto), so no live secret is needed.
 *
 * FR/CON: FR-004 (verify-before-normalize), FR-011 (secrets by NAME). CON-001 native-generic.
 */

import { createHmac } from "node:crypto";
import type { InboundMessage } from "./_types.js";

/** Secret NAME only — never a literal value (P9 / FR-011). The test value lives in the fake env. */
export const SECRET_NAME = "INGEST_SIGNING_SECRET";
/** The offline test secret value the fake secrets provider resolves `SECRET_NAME` to. */
export const SECRET_VALUE = "test-signing-secret-0123456789";

const TOLERANCE_SECONDS = 300;
const BODY = JSON.stringify({ text: "summarize the attached report" });
/** A fixed, in-window timestamp (the verifier compares against an injected `now`, not wall-clock). */
const TIMESTAMP = "1750410000"; // 2025-06-20T09:00:00Z (epoch seconds)
const NOW_SECONDS = 1750410120; // 120s later — inside the 300s tolerance window

/** Deterministic HMAC over `${timestamp}.${body}` so the golden is reproducible offline. */
function sign(body: string, timestamp: string, secret: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

export interface WebhookFixture {
  readonly body: string;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly secretName: string;
  readonly secretValue: string;
  readonly toleranceSeconds: number;
  readonly nowSeconds: number;
  readonly expectVerify: boolean;
  readonly expected?: InboundMessage;
}

export const webhookSignedFixture: WebhookFixture = {
  body: BODY,
  headers: {
    "content-type": "application/json",
    "x-timestamp": TIMESTAMP,
    "x-signature": sign(BODY, TIMESTAMP, SECRET_VALUE),
  },
  secretName: SECRET_NAME,
  secretValue: SECRET_VALUE,
  toleranceSeconds: TOLERANCE_SECONDS,
  nowSeconds: NOW_SECONDS,
  expectVerify: true,
  expected: {
    channel: "chat-webhook",
    sender: { id: "svc-42", verified: true, kind: "service" },
    conversation: "conv-7f3a",
    parts: [{ type: "text", text: "summarize the attached report" }],
    raw: { text: "summarize the attached report" },
    receivedAt: "2026-06-20T09:00:00.000Z",
    deliveryId: "evt-0001",
  },
};
