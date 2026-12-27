/**
 * 038 channel seam — the single-winner `ChannelProvider` SHAPE.
 * @ever-zero/core · packages/core/src/channels/channel-provider.ts
 *
 * Owns the implementation contract behind the (core-owned) token `ChannelProviderRef` — ONE
 * `ChannelProvider` wins per environment, selected by token in `ever.yml` and resolved ONCE at
 * boot. It MOUNTS enabled kinds (`register`), and `accept`s one delivery end-to-end:
 * receive -> authenticate (ordered, FAIL-CLOSED) -> verify -> normalize -> (brand `Untrusted` +
 * clear the policy GATE) -> bridge.handle -> reply. For chat-webhook: acknowledge immediately and
 * reply OUT-OF-BAND; reject with 401 when the auth walk yields `{ ok: false }`. Vendored from the
 * authoritative spec contract `docs/specs/038-channels/contracts/channels.ts` (authoritative).
 *
 * FR/CON: FR-002 (single-winner provider, resolved once at boot), FR-004/FR-008/FR-009
 *   (mount + the auth/verify/normalize/gate/bridge/reply accept path); Constitution P8 (swappable
 *   seam; no built-in product), P9 (least privilege; secrets by name).
 *   Interface-only — NO messaging-product / guest-runtime name (CON-001, native-generic band).
 */

import type { ChannelKind } from "./channel-kind.js";
import type { ChannelBridge } from "./bridge.js";
import type { ChannelAuthResult } from "./auth.js";

/**
 * The implementation behind `ChannelProviderRef`. ONE wins per environment. It MOUNTS the enabled
 * channel kinds, runs AUTH + VERIFICATION, NORMALIZES payloads into `Untrusted<InboundMessage>`,
 * enforces the GATE, hands them to the `ChannelBridge`, and projects the reply via the kind's
 * `ChannelReply`.
 */
export interface ChannelProvider {
  /** NEVER a messaging-product name in the core (P8, FR-013, CON-001). */
  readonly name: string;

  /** Mount the enabled kinds under the configured prefix during `server:setup` (FR-004). */
  register(kinds: readonly ChannelKind[], bridge: ChannelBridge): Promise<void> | void;

  /**
   * Accept one transport delivery for a kind end-to-end (FR-004/FR-008/FR-009):
   *   receive -> authenticate (ordered, FAIL-CLOSED) -> verify -> normalize ->
   *   (brand Untrusted + clear the policy GATE) -> bridge.handle -> reply.
   * For chat-webhook: acknowledge the inbound request immediately and reply OUT-OF-BAND.
   * MUST reject with 401 when the auth walk yields `{ ok: false }` (no handle created).
   */
  accept(kind: string, req: unknown): Promise<ChannelAuthResult>;
}
