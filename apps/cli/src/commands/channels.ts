/**
 * `0 channels <list|inspect>` — read-only listing/inspection of the declared inbound channel kinds
 * (038-channels FR-017; §70.3). DETERMINISTIC, one-shot, CREDS-FREE: it surfaces the `channels:` block
 * already declared in ever.yml (data, never code — Principle 1) and binds NO new inbound capability.
 *
 *   0 channels list                 # one-shot listing of every declared kind (CI-safe, never a prompt)
 *   0 channels inspect <kind>       # the one named kind's least-privilege manifest
 *
 * For each kind it prints the NAME, the mount route(s), the network host(s) the out-of-band reply leg
 * may reach, and the secret NAMES it needs — NAMES ONLY, never values (Principle 9). The verb is the
 * SURFACE only; the native channel seam (`ChannelProviderRef` + the generic kinds) lives in @ever-zero/core
 * /@ever-zero/runtime and is GENERIC — this verb names NO messaging product (CON-001).
 *
 * UX follows the 005/034 `EverCommand` one-shot pattern (like `0 agents list`): machine-readable
 * output + a status-code exit, never an interactive prompt (FR-002).
 */

import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { readEverYml } from "../ever-yml.js";
// The declarative `channels:` reader now lives in ONE shared module so the `0 dev` inbound runtime
// reads the SAME declaration this verb surfaces (FR-017; no drift). Re-exported for back-compat — any
// prior importer of `ChannelSummary` / `summarizeKind` / `asStringArray` from this command still works.
import {
  readChannels,
  summarizeKind,
  asStringArray,
  type ChannelSummary,
} from "../channels-config.js";

export { summarizeKind, asStringArray };
export type { ChannelSummary };

const ACTIONS = ["list", "inspect"] as const;
type ChannelsAction = (typeof ACTIONS)[number];

export default class Channels extends EverCommand {
  static override summary = "List or inspect the declared inbound channel kinds (names only).";
  static override description =
    "Read-only, one-shot listing/inspection of the `channels:` kinds declared in ever.yml (FR-017). " +
    "Prints each generic kind (http | chat-webhook | scheduled) with its routes, network hosts, and " +
    "secret NAMES — names only, never values (Principle 9). Creds-free and CI-safe; never opens a " +
    "prompt. The native channel seam is generic — no messaging product is named (CON-001).";
  static override examples = ["0 channels list", "0 channels inspect chat-webhook"];
  static override args = {
    action: Args.string({ description: ACTIONS.join(" | "), required: true, options: [...ACTIONS] }),
    name: Args.string({ description: "the channel kind to inspect (inspect)", required: false }),
  };
  static override flags = {
    json: Flags.boolean({ description: "machine-readable output", default: false }),
  };

  /** Read-only diagnostic — no kernel boot needed (it reads ever.yml directly). */
  protected override requiresBoot = false;

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Channels);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    const action = args.action as ChannelsAction;
    const config = await readEverYml(ctx.cwd);
    const { prefix, channels } = readChannels(config);

    if (action === "list") {
      return this.ok({ action: "list", prefix, channels });
    }

    // inspect <kind>
    if (!args.name) {
      return this.fail({ error: "usage", hint: "0 channels inspect <kind>" }, 2);
    }
    const channel = channels.find((c) => c.kind === args.name);
    if (!channel) {
      return this.fail(
        { error: "unknown-channel", name: args.name, available: channels.map((c) => c.kind) },
        2,
      );
    }
    return this.ok({ action: "inspect", prefix, channel });
  }
}
