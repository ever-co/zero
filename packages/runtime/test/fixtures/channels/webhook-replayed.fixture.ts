/**
 * 038 channels fixture (T006) — a REPLAYED chat-webhook delivery (stale timestamp, rejected).
 * @ever-zero/runtime · packages/runtime/test/fixtures/channels/webhook-replayed.fixture.ts
 *
 * Role: a creds-free, offline golden the U8 `webhook-verify` test drives — a body whose signature
 * is itself VALID over `${timestamp}.${body}`, but whose timestamp is OUTSIDE the allowed skew
 * window relative to the injected `now`. The generic `chat-webhook` kind's `verify(raw)` MUST
 * reject the replay BEFORE normalization (replay defense, FR-004).
 *
 * FR/CON: FR-004 (verify rejects a replayed timestamp outside the tolerance window). CON-001 generic.
 */

import { createHmac } from "node:crypto";
import type { WebhookFixture } from "./webhook-signed.fixture.js";
import { SECRET_NAME, SECRET_VALUE } from "./webhook-signed.fixture.js";

const BODY = JSON.stringify({ text: "summarize the attached report" });
const STALE_TIMESTAMP = "1750400000"; // ~2.7h before `now` — well outside the 300s window
const NOW_SECONDS = 1750410120;

function sign(body: string, timestamp: string, secret: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

export const webhookReplayedFixture: WebhookFixture = {
  body: BODY,
  headers: {
    "content-type": "application/json",
    "x-timestamp": STALE_TIMESTAMP,
    // the signature is cryptographically VALID — only the timestamp is stale (a replay).
    "x-signature": sign(BODY, STALE_TIMESTAMP, SECRET_VALUE),
  },
  secretName: SECRET_NAME,
  secretValue: SECRET_VALUE,
  toleranceSeconds: 300,
  nowSeconds: NOW_SECONDS,
  expectVerify: false,
};
