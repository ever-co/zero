/**
 * 038 channel seam — the `ChannelBridge` into the UNCHANGED 003 pipeline SHAPE.
 * @ever-zero/core · packages/core/src/channels/bridge.ts
 *
 * Owns the `ChannelBridge` seam that threads a gate-cleared `InboundMessage` into the EXISTING
 * request pipeline (route -> ground -> constrain -> project) as ONE Agent turn and returns the
 * SAME structured `Output` for the channel to project. PRECONDITION: the message has ALREADY
 * cleared the policy gate (P6/FR-008). Channels add only the inbound front-half and reply
 * back-half — no second renderer, no cache re-key; the handled turn is bounded by the render
 * trajectory budget and degrades safely on exhaustion. Vendored from the authoritative spec
 * contract `docs/specs/038-channels/contracts/channels.ts` (that copy is authoritative).
 *
 * FR/CON: FR-006 (bridge gate-cleared message into the pipeline), FR-015 (reuse the runtime's
 *   agent facet); Constitution P3 (deterministic-at-projection reply), P7 (one source, every
 *   audience), P6 (precondition: gate cleared).
 *   Interface-only — NO messaging-product / guest-runtime name (CON-001, native-generic band).
 */

import type { Output } from "../agent/output.js";
import type { InboundMessage } from "./inbound-message.js";

/**
 * The seam that threads a gate-cleared `InboundMessage` into the EXISTING request pipeline and
 * returns the handled `Output` for the channel to project. The `handle` segment is the UNCHANGED
 * `003-runtime-lifecycle` render path (route -> ground -> constrain -> project) — channels add
 * only the inbound front-half and the reply back-half; they do not introduce a second renderer
 * and do not re-key the cache.
 */
export interface ChannelBridge {
  /**
   * Handle one inbound turn. PRECONDITION: `message` has ALREADY cleared the policy gate
   * (P6/FR-008). Returns the same structured `Output` a render produces (P7/P3); any tool/skill
   * the turn triggers clears the same gate. MUST be bounded by the render trajectory budget and
   * degrade safely on exhaustion (never an invalid structure, never a hang).
   */
  handle(message: InboundMessage): Promise<Output>;
}
