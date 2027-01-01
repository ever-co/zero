/**
 * 043 FR-009, 057 FR-001. Preserve the legacy default descriptors. Named optional
 * transports are exposed only when the host declares their service-side bindings.
 * Browser clients use the HTTP transport and do not register additional webhooks.
 */

import type { ChannelDescriptor, InboundVerb } from "@ever-zero/core";
import type { EveConfig } from "./config.js";

/** Legacy default descriptors (FR-009). */
export const EVE_CHANNEL_NAMES = [
  "http",
  "slack",
  "discord",
  "telegram",
  "twilio",
  "teams",
  "linear",
  "github",
] as const;

/** Additional named adapters require an explicit declaration in the service project. */
export const OPTIONAL_CHANNELS = [
  "blooio",
  "chat-sdk-agentphone",
  "chat-sdk-beeper",
  "chat-sdk-dial",
  "chat-sdk-gchat",
  "chat-sdk-gmail",
  "chat-sdk-inkbox",
  "chat-sdk-kapso",
  "chat-sdk-lark",
  "chat-sdk-liveblocks",
  "chat-sdk-messenger",
  "chat-sdk-novu",
  "chat-sdk-resend",
  "chat-sdk-sendblue",
  "chat-sdk-velt",
  "chat-sdk-whatsapp",
  "chat-sdk-x",
  "chat-sdk-zernio",
  "linq",
  "photon-imessage",
  "recall",
  "a2a",
  "mcp",
] as const;
export type EveChannelName = (typeof EVE_CHANNEL_NAMES)[number] | (typeof OPTIONAL_CHANNELS)[number];
export const SUPPORTED_CHANNELS = [...EVE_CHANNEL_NAMES, ...OPTIONAL_CHANNELS] as const;

/**
 * The inbound HTTP verb(s) each Eve channel listens on. `http` is the general inbound endpoint
 * (GET + POST); the seven platform channels are webhook receivers (POST). Inbound messages are
 * normalized into the Ever Zero pipeline as DATA (P6) — this map is the transport shape only.
 */
const CHANNEL_VERBS: Readonly<Partial<Record<EveChannelName, readonly InboundVerb[]>>> = Object.freeze({
  http: Object.freeze(["GET", "POST"] as InboundVerb[]),
  slack: Object.freeze(["POST"] as InboundVerb[]),
  discord: Object.freeze(["POST"] as InboundVerb[]),
  telegram: Object.freeze(["POST"] as InboundVerb[]),
  twilio: Object.freeze(["POST"] as InboundVerb[]),
  teams: Object.freeze(["POST"] as InboundVerb[]),
  linear: Object.freeze(["POST"] as InboundVerb[]),
  github: Object.freeze(["POST"] as InboundVerb[]),
});

/**
 * MINIMAL LOCAL registrar adapter for Eve's named channels onto the host inbound-channel seam (CL-3).
 * 038's `ChannelProviderRef` has LANDED, but it mounts GENERIC transport KINDS
 * (`ChannelProvider.register(kinds, bridge)`) — a different abstraction from service-specific 035
 * `ChannelDescriptor`s — so this per-descriptor registrar stays Eve's adapter surface (no signature
 * collision with the real seam; a real `ChannelProviderRef` mount drives it additively). In tests a
 * scripted fake implements it. A channel not configured/available is reported absent via the runtime's
 * ChannelFacet, never faked here.
 */
export interface ChannelProviderBridge {
  /** Register one of Eve's inbound channels onto the host channel seam (Eve's adapter surface). */
  register(descriptor: ChannelDescriptor): void;
}

/** Describe the configured transports in stable order. */
export function eveChannelDescriptors(config: EveConfig): readonly ChannelDescriptor[] {
  const allowed: ReadonlySet<string> | undefined =
    config.channels === undefined ? undefined : new Set(config.channels);
  const descriptors: ChannelDescriptor[] = [];
  // Iterate Eve's canonical order so output is deterministic regardless of the allow-list order.
  for (const name of allowed ? SUPPORTED_CHANNELS : EVE_CHANNEL_NAMES) {
    if (allowed !== undefined && !allowed.has(name)) continue;
    const verbs = CHANNEL_VERBS[name] ?? Object.freeze(["POST"] as InboundVerb[]);
    descriptors.push(Object.freeze({ name, verbs }));
  }
  return Object.freeze(descriptors);
}

/**
 * Bridge the enabled Eve channels onto the host inbound-channel registrar — register exactly the
 * descriptors {@link eveChannelDescriptors} yields. An empty allow-list registers nothing (honest
 * absence). 038's `ChannelProviderRef` mount drives this adapter additively; the descriptor mapping
 * here is unchanged (additive rewire).
 */
export function bridgeEveChannels(
  config: EveConfig,
  bridge: ChannelProviderBridge,
): void {
  // TODO(CL-3, docs/specs/043-plugin-runtime-eve/research.md, channel-bridge mechanics — revisitable):
  //   channel bridge vs Eve-native serving. 038's `ChannelProviderRef` + runtime `ChannelBridge` have
  //   NOW LANDED in @ever-zero/core, but 038 mounts GENERIC transport KINDS
  //   (`ChannelProvider.register(kinds, bridge)`) — a different abstraction from service-specific 035
  //   `ChannelDescriptor`s — so this keeps a MINIMAL LOCAL per-descriptor registrar
  //   `ChannelProviderBridge` as Eve's adapter surface, which a real `ChannelProviderRef` mount drives
  //   additively (no signature collision; the descriptor mapping below is unchanged). Revisit to wire
  //   the descriptor→KIND mapping onto the real mount when Eve's named channels map to 038 kinds.
  for (const descriptor of eveChannelDescriptors(config)) {
    bridge.register(descriptor);
  }
}
