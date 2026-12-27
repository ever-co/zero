/**
 * 038 channels — the GENERIC `scheduled` channel kind (consumes the existing cadence).
 * @ever-zero/runtime · packages/runtime/src/channels/kinds/scheduled.ts
 *
 * The `scheduled` `ChannelKind` — a TRANSPORT SHAPE that CONSUMES the existing cadence (the
 * `schedule:` ever.yml block / the schedule verb, 005/034); it does NOT redefine that verb or own
 * cron infra (CON-002). On a tick it SYNTHESIZES an `InboundMessage` with `sender.kind = "scheduled"`
 * (no human sender) and the cadence as conversation context, and shares the SAME `ChannelBridge` as
 * the other kinds (a scheduled turn is just an inbound message). It has no inbound route (`mount`
 * omitted) — the cadence is the trigger, not an HTTP request.
 *
 * TODO(T017/T048, routed to 035): durable / overlap / at-least-once delivery semantics are a runtime
 *   concern owned by the runtime provider (035), not redefined here.
 *
 * FR/CON: FR-012 / FR-012c (scheduled is a generic transport shape consuming the cadence), CON-002
 *   (do not redefine the schedule verb / cron infra). CON-001 native-generic.
 */

import type {
  AuthStrategy,
  ChannelKind,
  ChannelReply,
  InboundMessage,
  MessagePart,
  Output,
} from "@ever-zero/core";
import { assertAuthDeclared } from "../auth-walk.js";

/**
 * Synthesize the `InboundMessage` for a cadence tick (FR-012c). The sender is `scheduled` (no human
 * sender), the conversation is keyed by the cadence, and the cadence is carried as a DATA part (never a
 * human prompt). Shared by `createScheduledKind().normalize` and callable directly by a tick driver.
 */
export function synthesizeScheduledMessage(cadence: string, firedAt: string): InboundMessage {
  const parts: MessagePart[] = [{ type: "data", data: { cadence, firedAt } }];
  return {
    channel: "scheduled",
    sender: { verified: true, kind: "scheduled" },
    conversation: `scheduled:${cadence}`,
    parts,
    raw: { cadence, firedAt },
    receivedAt: firedAt,
  };
}

/** Options for the generic scheduled kind. */
export interface ScheduledKindOptions {
  /** The ordered, fail-closed auth walk (FR-009). MUST be non-empty (the platform authenticates ticks). */
  readonly authStrategies: readonly AuthStrategy[];
  /** The cadence this kind consumes (the `schedule:` block); used by `normalize` to synthesize a tick. */
  readonly cadence?: string;
  /** Clock for the tick time (ISO); default a fresh ISO timestamp. */
  readonly now?: () => string;
  /** Test/observability hook fired on each `normalize` (additive; absent-safe). */
  readonly onNormalize?: () => void;
  /** Test/observability hook fired on each `reply` (additive; absent-safe). */
  readonly onReply?: (output: Output) => void;
}

/**
 * Construct the GENERIC `scheduled` channel kind. It has NO inbound route (`mount` omitted) — it
 * consumes the cadence. `normalize` synthesizes the tick `InboundMessage` (ignoring `req`, which a tick
 * driver passes as undefined). Throws on an empty auth walk.
 */
export function createScheduledKind(options: ScheduledKindOptions): ChannelKind {
  const cadence = options.cadence ?? "";
  const now = options.now ?? (() => new Date().toISOString());

  const kind: ChannelKind = {
    name: "scheduled",
    // No inbound HTTP routes — the cadence is the trigger (CON-002: not redefining the schedule verb).
    manifest: {},
    authStrategies: options.authStrategies,
    // `mount` deliberately omitted — `scheduled` has no inbound route.
    normalize(_req: unknown): InboundMessage {
      options.onNormalize?.();
      return synthesizeScheduledMessage(cadence, now());
    },
    replier(_req: unknown): ChannelReply {
      return {
        // A scheduled turn's reply is projected OUT-OF-BAND (no inbound request to answer).
        reply(output: Output): void {
          options.onReply?.(output);
        },
      };
    },
  };

  assertAuthDeclared(kind);
  return kind;
}
