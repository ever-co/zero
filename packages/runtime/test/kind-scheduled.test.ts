/**
 * T017 (038-channels) — the GENERIC scheduled kind consumes the cadence + shares the same bridge.
 * @ever-zero/runtime · packages/runtime/test/kind-scheduled.test.ts
 *
 * Drives the U2 `scheduled-tick.fixture.ts` golden against the `scheduled` `ChannelKind`:
 *   - on a tick it SYNTHESIZES an `InboundMessage` with `sender.kind = "scheduled"` (no human
 *     sender) and the cadence as conversation context (FR-012c);
 *   - it CONSUMES the existing cadence (the `schedule:` block / `0 schedule` verb, 005/034) — it does
 *     NOT redefine that verb or own cron infra (CON-002): the kind exposes no schedule verb + no mount;
 *   - it shares the SAME bridge (a scheduled turn is just an inbound message with no human sender).
 * Delivery/overlap/at-least-once semantics are an open [NEEDS CLARIFICATION] routed to 035 — skipped.
 *
 * Creds-free / offline-deterministic. Native-generic phrasing (CON-001 — "scheduled" is a shape).
 */

import { describe, it, expect } from "vitest";
import { createScheduledKind, synthesizeScheduledMessage } from "../src/channels/kinds/scheduled.js";
import { scheduledTickFixture } from "./fixtures/channels/scheduled-tick.fixture.js";

describe("038 channels — generic scheduled kind (T017, FR-012c/CON-002)", () => {
  it("synthesizes an InboundMessage with a scheduled sender on a tick", () => {
    const msg = synthesizeScheduledMessage(scheduledTickFixture.cadence, scheduledTickFixture.tickAt);
    expect(msg.channel).toBe("scheduled");
    expect(msg.sender.kind).toBe("scheduled");
    expect(msg.sender.verified).toBe(true);
    expect(msg.sender.id).toBeUndefined(); // no human sender
    expect(msg.conversation).toContain(scheduledTickFixture.cadence);
    expect(msg.receivedAt).toBe(scheduledTickFixture.tickAt);
  });

  it("carries the cadence as conversation context (a data part, not a human prompt)", () => {
    const msg = synthesizeScheduledMessage(scheduledTickFixture.cadence, scheduledTickFixture.tickAt);
    const dataPart = msg.parts.find((p) => p.type === "data");
    expect(dataPart).toBeDefined();
    if (dataPart && dataPart.type === "data") {
      expect(dataPart.data).toMatchObject({ cadence: scheduledTickFixture.cadence });
    }
  });

  it("does NOT redefine the schedule verb or own cron infra — no inbound route (mount omitted)", () => {
    const kind = createScheduledKind({
      authStrategies: [{ kind: "platform", authenticate: () => ({ result: "authenticated", principal: {} }) }],
    });
    expect(kind.name).toBe("scheduled");
    expect(kind.mount).toBeUndefined(); // no inbound route — it consumes the cadence
  });

  it("the synthesized scheduled message is normalize-compatible with the shared bridge", async () => {
    const kind = createScheduledKind({
      cadence: scheduledTickFixture.cadence,
      now: () => scheduledTickFixture.tickAt,
      authStrategies: [{ kind: "platform", authenticate: () => ({ result: "authenticated", principal: {} }) }],
    });
    const msg = await kind.normalize(undefined);
    expect(msg.channel).toBe("scheduled");
    expect(msg.sender.kind).toBe("scheduled");
  });

  // [NEEDS CLARIFICATION] routed to 035: durable / overlap / at-least-once delivery semantics are a
  // runtime concern owned by the runtime provider, not redefined by the scheduled kind. Skipped.
  it.skip("TODO(NEEDS-CLARIFICATION → 035): durable / overlap / at-least-once scheduled delivery", () => {
    // When resolved by 035, assert overlap suppression / at-least-once via the runtime provider.
  });
});
