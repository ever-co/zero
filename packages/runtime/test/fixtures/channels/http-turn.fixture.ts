/**
 * 038 channels fixture (T006) — a GENERIC http delivery paired with its expected `InboundMessage`.
 * @ever-zero/runtime · packages/runtime/test/fixtures/channels/http-turn.fixture.ts
 *
 * Role: a creds-free, offline golden the U8 `kind-http` test drives — a raw POST request the
 * generic `http` kind normalizes into a transport-neutral `InboundMessage`, then replies on the
 * same request. The zero-config OSS-default path: no per-product plugin, no third-party creds.
 *
 * FR/CON: FR-005 (normalize), FR-012a/FR-013 (zero-config OSS default). CON-001 native-generic.
 */

import type { InboundMessage, RawRequest } from "./_types.js";

export interface HttpTurnFixture {
  readonly request: RawRequest;
  readonly expected: InboundMessage;
}

const RECEIVED_AT = "2026-06-20T09:00:00.000Z";

export const httpTurnFixture: HttpTurnFixture = {
  request: {
    method: "POST",
    url: "/channels/ping",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "what is the current status?" }),
  },
  expected: {
    channel: "http",
    sender: { verified: true, kind: "human" },
    conversation: "http:ping:0001",
    parts: [{ type: "text", text: "what is the current status?" }],
    raw: { text: "what is the current status?" },
    receivedAt: RECEIVED_AT,
  },
};
