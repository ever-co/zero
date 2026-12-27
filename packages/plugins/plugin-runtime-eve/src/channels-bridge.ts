/**
 * @ever-zero/plugin-runtime-eve · channels-bridge.ts — Eve's channels via the 035 ChannelFacet (043).
 *
 * Role: declare Eve's eight inbound channels (HTTP/Slack/Discord/Telegram/Twilio/Teams/Linear/GitHub)
 *   through the runtime's OWN 035 `ChannelFacet.list()` (LANDED), and bridge them onto the host
 *   inbound-channel seam. 038 (`ChannelProviderRef` + the runtime `ChannelBridge`) has NOW LANDED in
 *   `@ever-zero/core`; per the spec CL-3 working assumption this still maps Eve's named channels through a
 *   MINIMAL LOCAL registrar seam ({@link ChannelProviderBridge}) because 038 mounts GENERIC transport
 *   KINDS (`ChannelProvider.register(kinds, bridge)`), a DIFFERENT abstraction from Eve's eight NAMED
 *   035 `ChannelDescriptor`s — so the per-descriptor registrar is kept as Eve's adapter surface and
 *   wired to a real `ChannelProviderRef` mount additively-later (no signature collision; both coexist).
 *   A channel not configured/available is reported ABSENT (`notProvided`), NEVER faked.
 *
 * FR/CON: FR-009/FR-013 (declare channels honestly; bridge onto the seam where it exists; report
 *   absent honestly), CL-3 (channel bridge vs Eve-native serving — local registrar adapter over 038).
 *
 * THIS UNIT (U6 — channels/schedules/connections): `eveChannelDescriptors` derives the 035
 *   `ChannelDescriptor`s for the channels ENABLED by config (the full eight by default, narrowed by an
 *   optional allow-list; a name not in Eve's eight is dropped as ABSENT — never faked). `bridgeEveChannels`
 *   registers exactly those descriptors onto the local registrar bridge (a thin adapter that a real
 *   `ChannelProviderRef` mount drives additively — 038 has landed). Both are PURE over the resolved
 *   {@link EveConfig} (creds-free, deterministic).
 */

import type { ChannelDescriptor, InboundVerb } from "@ever-zero/core";
import type { EveConfig } from "./config.js";

/** Eve's eight inbound channel names (the integration's fixed set; FR-009). */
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

/** One of Eve's eight inbound channel names. */
export type EveChannelName = (typeof EVE_CHANNEL_NAMES)[number];

/**
 * The inbound HTTP verb(s) each Eve channel listens on. `http` is the general inbound endpoint
 * (GET + POST); the seven platform channels are webhook receivers (POST). Inbound messages are
 * normalized into the Ever Zero pipeline as DATA (P6) — this map is the transport shape only.
 */
const CHANNEL_VERBS: Readonly<Record<EveChannelName, readonly InboundVerb[]>> = Object.freeze({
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
 * (`ChannelProvider.register(kinds, bridge)`) — a different abstraction from Eve's eight NAMED 035
 * `ChannelDescriptor`s — so this per-descriptor registrar stays Eve's adapter surface (no signature
 * collision with the real seam; a real `ChannelProviderRef` mount drives it additively). In tests a
 * scripted fake implements it. A channel not configured/available is reported absent via the runtime's
 * ChannelFacet, never faked here.
 */
export interface ChannelProviderBridge {
  /** Register one of Eve's inbound channels onto the host channel seam (Eve's adapter surface). */
  register(descriptor: ChannelDescriptor): void;
}

/**
 * The 035 `ChannelFacet`-shaped descriptors for the channels ENABLED by config (root-only; opt-in).
 * Omitting `config.channels` enables ALL eight (Eve serves its full inbound set). An explicit list
 * narrows the set, preserving Eve's canonical channel ORDER (deterministic); a name not in Eve's
 * eight is DROPPED (reported absent), never faked (FR-009/FR-013). Returns a frozen array.
 */
export function eveChannelDescriptors(config: EveConfig): readonly ChannelDescriptor[] {
  const allowed: ReadonlySet<string> | undefined =
    config.channels === undefined ? undefined : new Set(config.channels);
  const descriptors: ChannelDescriptor[] = [];
  // Iterate Eve's canonical order so output is deterministic regardless of the allow-list order.
  // An allow-list entry not in Eve's eight is simply never matched here — reported absent (the parser
  // already rejects unknown names at config time), never faked (FR-009/FR-013).
  for (const name of EVE_CHANNEL_NAMES) {
    if (allowed !== undefined && !allowed.has(name)) continue;
    descriptors.push(Object.freeze({ name, verbs: CHANNEL_VERBS[name] }));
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
  //   (`ChannelProvider.register(kinds, bridge)`) — a different abstraction from Eve's eight NAMED 035
  //   `ChannelDescriptor`s — so this keeps a MINIMAL LOCAL per-descriptor registrar
  //   `ChannelProviderBridge` as Eve's adapter surface, which a real `ChannelProviderRef` mount drives
  //   additively (no signature collision; the descriptor mapping below is unchanged). Revisit to wire
  //   the descriptor→KIND mapping onto the real mount when Eve's named channels map to 038 kinds.
  for (const descriptor of eveChannelDescriptors(config)) {
    bridge.register(descriptor);
  }
}
