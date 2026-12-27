/**
 * 038 channels fixture (T006) — an UNSIGNED chat-webhook delivery (verify => false, rejected).
 * @ever-zero/runtime · packages/runtime/test/fixtures/channels/webhook-unsigned.fixture.ts
 *
 * Role: a creds-free, offline golden the U8 `webhook-verify` test drives — a body with a
 * MISSING/malformed signature header. The generic `chat-webhook` kind's `verify(raw)` MUST reject
 * it BEFORE normalization; it MUST NOT reach the bridge (no default-accept).
 *
 * FR/CON: FR-004 (verify-before-normalize rejects a missing/malformed signature). CON-001 generic.
 */

import type { WebhookFixture } from "./webhook-signed.fixture.js";
import { SECRET_NAME, SECRET_VALUE } from "./webhook-signed.fixture.js";

const BODY = JSON.stringify({ text: "summarize the attached report" });

export const webhookUnsignedFixture: WebhookFixture = {
  body: BODY,
  headers: {
    "content-type": "application/json",
    "x-timestamp": "1750410000",
    // no `x-signature` header at all — the verifier MUST reject (fail closed).
  },
  secretName: SECRET_NAME,
  secretValue: SECRET_VALUE,
  toleranceSeconds: 300,
  nowSeconds: 1750410120,
  expectVerify: false,
};
