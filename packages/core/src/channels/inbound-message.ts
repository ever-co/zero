/**
 * 038 channel seam — the transport-neutral normalized inbound message SHAPE.
 * @ever-zero/core · packages/core/src/channels/inbound-message.ts
 *
 * Owns the vendor-free `InboundMessage` every channel kind produces — `MessagePart`
 * (text/data/ref), `ConversationRef`, and the message envelope
 * {channel, sender, conversation, parts, raw, receivedAt, deliveryId?}. This is DATA: `parts`/`raw`
 * are never obeyed as instructions (P5) and the message is only ever carried as
 * `Untrusted<InboundMessage>` until the policy gate clears it (P6). The `ConversationRef`
 * correlates messages on one channel; durable continuation (the durable-session id) is a runtime
 * concern (035), NOT modelled here. Vendored from the authoritative spec contract
 * `docs/specs/038-channels/contracts/channels.ts` (that copy is authoritative).
 *
 * FR/CON: FR-005 (normalize to a transport-neutral message), FR-016 (conversation correlation);
 *   Constitution P5 (message content is data, never a prompt), P7 (inbound is the return leg).
 *   Interface-only — NO messaging-product / guest-runtime name (CON-001, native-generic band).
 */

/** A transport-neutral content part of an inbound message (text / structured / binary ref). */
export type MessagePart =
  | { type: "text"; text: string }
  | { type: "data"; data: unknown }
  | { type: "ref"; mime: string; uri: string };

/**
 * Transport-neutral correlation handle tying multiple messages on one channel together (FR-016).
 * Durable continuation is a runtime concern (035), not modelled here — the durable-session id is a
 * SEPARATE string the runtime owns; no field on `InboundMessage` ties the two together.
 *
 * TODO(038 CL-1): ConversationRef <-> durable-session-id boundary — the per-turn ConversationRef
 *   is owned by the channel seam; mapping it onto a 035 durable session id is routed to 035
 *   (research.md CL-1).
 *
 * SEAM NOTE (035; T037): the per-turn `ConversationRef` is owned HERE; everything stateful BEYOND one
 *   turn is owned by 035-runtime-provider, NOT this seam — the DURABLE multi-turn session (the
 *   durable-session id), the scheduled tick's delivery/overlap/at-least-once semantics, AND a guest
 *   runtime's OWN channels bridging through this SAME native seam (FR-014). This seam mints the
 *   transport-neutral message + the per-turn correlation handle; the runtime provider lifts it onto a
 *   durable session. No field on `InboundMessage` ties the ConversationRef to a durable-session id.
 */
export type ConversationRef = string;

/**
 * The transport-neutral normalized message every channel produces (FR-005).
 * INVARIANT: this is DATA — `parts`/`raw` are never obeyed as instructions (P5); nothing here
 * executes before the policy gate clears it (it is always carried as `Untrusted<InboundMessage>`).
 */
export interface InboundMessage {
  /** The channel kind/instance that received this delivery. */
  readonly channel: string;
  /** Who sent it; `verified` reflects the auth walk, `kind` distinguishes the origin generically. */
  readonly sender: { id?: string; verified: boolean; kind?: "human" | "scheduled" | "service" };
  /** Correlation handle (FR-016) — DISTINCT from a 035 durable-session id. */
  readonly conversation: ConversationRef;
  /** The message content, transport-neutral. */
  readonly parts: readonly MessagePart[];
  /** The original payload (for plugins); never auto-trusted, never executed. */
  readonly raw: unknown;
  /** ISO-8601 acceptance time. */
  readonly receivedAt: string;
  /** Optional idempotency aid; at-least-once / overlap semantics route to 035. */
  readonly deliveryId?: string;
}
