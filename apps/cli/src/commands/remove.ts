/**
 * `0 remove <name>` — uninstall an extension and unwire its ever.yml entry (FR-007, FR-028;
 * §70.4: `0 remove` cleanly reverses `0 add`).
 */

import { Args } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { readEverYml, writeEverYml, withoutPlugin } from "../ever-yml.js";
import { resolvePluginPackage } from "../package-name.js";
import { detectPackageManager, runPackageManager } from "../package-manager.js";

export default class Remove extends EverCommand {
  static override summary = "Uninstall an extension and unwire its ever.yml entry.";
  static override description =
    "Cleanly reverses `0 add` (§70.4): drops the extension's `plugins:` entry from ever.yml as a " +
    "reviewable data diff so its `0 <topic>:<cmd>` disappears from --help on next load.";
  static override examples = [
    "0 remove ui   # unwire ever-plugin-ui",
    "0 remove mcp  # unwire ever-plugin-mcp",
  ];
  static override aliases = ["rm", "uninstall"];
  static override args = {
    name: Args.string({ description: "the extension name to remove", required: true }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Remove);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    // Reverse both halves of `0 add`:
    //   1. the DECLARATIVE half — drop `pkg` from ever.yml `plugins:` (the reviewable data diff);
    //   2. the PACKAGE half — uninstall `pkg` from node_modules so its `0 <topic>:<cmd>` disappears
    //      from --help. Guarded: a missing PM / offline box reports `unavailable` (the ever.yml diff
    //      still landed) rather than failing the verb (FR-013).
    const pkg = resolvePluginPackage(args.name);
    const doc = await readEverYml(ctx.cwd);
    const next = withoutPlugin(doc, pkg);
    await writeEverYml(ctx.cwd, next);
    const pm = await detectPackageManager(ctx.cwd);
    const uninstall = await runPackageManager(ctx.cwd, pm, "uninstall", pkg);
    return this.ok({ phase: "remove", package: pkg, plugins: next.plugins, uninstall });
  }
}
