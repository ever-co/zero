/**
 * T033 — the channels bridge stub (`src/bridge/channels.ts`), reachable-when-enabled (FR-024; CL-5).
 *
 * Asserts:
 *   - until the proposed `ChannelProviderRef` seam + the v2 channel facet land, the bridge contributes
 *     NO active channel (the default/disabled list is EMPTY — the plugin binds nothing);
 *   - the bridge DOCUMENTS the reachable-when-enabled set (Slack/Teams/Discord/GitHub) so a host can
 *     see what becomes reachable once the seam lands — without those channels being active today;
 *   - it stays creds-free + side-effect-free (pure list; no network, no @flue/* import).
 *
 * RED first (TDD): drives `reachableFlueChannels` before it is real.
 */

import { describe, expect, it } from "vitest";
import { reachableFlueChannels, FLUE_CHANNEL_NAMES } from "../src/bridge/channels.js";

describe("channels bridge — reachable-when-enabled (FR-024; CL-5)", () => {
  it("contributes NO active channel by default (the seam is not landed — empty active list)", () => {
    const active = reachableFlueChannels({ enabled: false });
    expect(active).toEqual([]);
  });

  it("the documented reachable set names the Flue channels (Slack/Teams/Discord/GitHub)", () => {
    expect(FLUE_CHANNEL_NAMES).toContain("slack");
    expect(FLUE_CHANNEL_NAMES).toContain("teams");
    expect(FLUE_CHANNEL_NAMES).toContain("discord");
    expect(FLUE_CHANNEL_NAMES).toContain("github");
  });

  it("when enabled (the seam present) it surfaces the documented reachable channels", () => {
    const reachable = reachableFlueChannels({ enabled: true });
    // Reachable, not active-by-default: the full documented set is returned when explicitly enabled.
    expect(reachable).toEqual([...FLUE_CHANNEL_NAMES]);
  });

  it("is pure — calling it twice yields equal results and no defaulting drift", () => {
    expect(reachableFlueChannels({})).toEqual(reachableFlueChannels({}));
    // No-arg / empty-ctx default is the safe disabled (empty) list.
    expect(reachableFlueChannels({})).toEqual([]);
  });
});
