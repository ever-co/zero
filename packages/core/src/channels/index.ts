/**
 * 038 inbound-channel seam — the public barrel for `@ever-zero/core/src/channels/*`.
 * @ever-zero/core · packages/core/src/channels/index.ts
 *
 * Re-exports the vendor-free SHAPES of the native inbound-channel seam so the @ever-zero/core root
 * index, the @ever-zero/plugin `ChannelKindPoint` + token mirror, the @ever-zero/runtime `ChannelBridge`
 * impl, the kernel selection, and the apps/cli `0 channels` verb all reference ONE contract.
 * Vendored from the authoritative spec contract `docs/specs/038-channels/contracts/channels.ts`
 * (that copy is authoritative) over the REAL core primitives (`Untrusted`, `Output`) — no fresh
 * dependency, interface-only. The provider TOKEN itself (`ChannelProviderRef`) is minted in
 * `../tokens.ts` alongside the other seam refs and re-exported from the root barrel.
 *
 * FR/CON: FR-001 (the one native inbound seam), FR-002/FR-003 (provider single-winner +
 *   kind contributions), FR-005/FR-006/FR-009 (normalize / bridge / fail-closed auth);
 *   Constitution P5/P6 (Untrusted data, gate before execute), P8 (swappable seam, no product).
 *   Interface-only — NO messaging-product / guest-runtime name (CON-001, native-generic band).
 */

export type {
  MessagePart,
  ConversationRef,
  InboundMessage,
} from "./inbound-message.js";

export type {
  SecretName,
  ChannelManifest,
} from "./manifest.js";

export type {
  ChannelPrincipal,
  AuthOutcome,
  AuthStrategy,
  ChannelAuthResult,
} from "./auth.js";

export type {
  ChannelKindName,
  HttpMethod,
  ChannelReply,
  ChannelKind,
} from "./channel-kind.js";

export type { ChannelBridge } from "./bridge.js";

export type { ChannelProvider } from "./channel-provider.js";

export type {
  UntrustedInboundMessage,
  ChannelGuards,
} from "./untrusted-inbound.js";
