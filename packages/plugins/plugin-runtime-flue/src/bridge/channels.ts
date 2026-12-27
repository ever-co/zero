/**
 * @ever-zero/plugin-runtime-flue · bridge/channels.ts — the Flue Channels reachable-when-enabled stub.
 *
 * Role (044, FR-024; CL-5): surface Flue Channels (Slack/Teams/Discord/GitHub) as reachable through
 *   the proposed `ChannelProviderRef` when that seam + the v2 `AgentRuntimeRef` channel facet land.
 *   Until then this contributes NO active channel — a documented, reachable-when-enabled stub. The
 *   runtime's honest capabilities already report `channels: notProvided(...)` (provider.ts); this
 *   bridge is the documented set a host can see becoming reachable once the seam exists.
 *
 * TODO(NEEDS-CLARIFICATION, CL-5): channels timing — there is no active `ChannelProviderRef` seam yet;
 *   this bridge documents the reachable-when-enabled posture and binds nothing by default. When the
 *   seam lands the plugin registers these additively (no @ever-zero/* edit).
 *
 * Implemented (T033). Pure + deterministic; no @flue/* import (no vendor leak; NFR-003).
 */

/** The documented Flue channels reachable once the channel seam + v2 facet land (FR-024). */
export const FLUE_CHANNEL_NAMES = ["slack", "teams", "discord", "github"] as const;

/** The context the bridge inspects — `enabled` gates whether the documented set is surfaced. */
export interface FlueChannelsContext {
  /**
   * True only when the proposed `ChannelProviderRef` seam is present and the host opted channels in.
   * DEFAULT (absent / false): the bridge contributes NO active channel (the seam is not landed).
   */
  readonly enabled?: boolean;
}

/**
 * List the Flue channels reachable in `ctx`. By default (the seam not landed) this is EMPTY — the
 * plugin binds no active channel (the runtime's `channels` capability stays `notProvided`). When
 * explicitly enabled (the seam present), the full documented reachable-when-enabled set is returned so
 * a host can surface it. Pure: same context → same list, no side effects (no network, no @flue/*).
 */
export function reachableFlueChannels(ctx: FlueChannelsContext = {}): readonly string[] {
  return ctx.enabled === true ? [...FLUE_CHANNEL_NAMES] : [];
}
