/**
 * 038 channels fixture (T006) — a scheduled cadence tick synthesized into an `InboundMessage`.
 * @ever-zero/runtime · packages/runtime/test/fixtures/channels/scheduled-tick.fixture.ts
 *
 * Role: a creds-free, offline golden the U8 `kind-scheduled` test drives — a cron cadence the
 * generic `scheduled` kind CONSUMES (it does NOT redefine the schedule verb, CON-002) to synthesize
 * an `InboundMessage` with `sender.kind = "scheduled"` (no human sender, verified by the platform)
 * and the cadence as conversation context. The synthesized message shares the SAME bridge.
 *
 * FR/CON: FR-012c (scheduled consumes the cadence), CON-002 (do not redefine the schedule verb).
 *   CON-001 native-generic.
 */

import type { InboundMessage } from "./_types.js";

export interface ScheduledTickFixture {
  readonly cadence: string;
  readonly tickAt: string;
  readonly expected: InboundMessage;
}

export const scheduledTickFixture: ScheduledTickFixture = {
  cadence: "0 9 * * *",
  tickAt: "2026-06-20T09:00:00.000Z",
  expected: {
    channel: "scheduled",
    sender: { verified: true, kind: "scheduled" },
    conversation: "scheduled:0 9 * * *",
    parts: [{ type: "data", data: { cadence: "0 9 * * *", firedAt: "2026-06-20T09:00:00.000Z" } }],
    raw: { cadence: "0 9 * * *", firedAt: "2026-06-20T09:00:00.000Z" },
    receivedAt: "2026-06-20T09:00:00.000Z",
  },
};
