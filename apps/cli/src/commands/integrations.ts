/** Optional integration discovery and explicit installation (057 FR-001/002). */
import { resolve } from "node:path";
import { Args, Flags } from "@oclif/core";
import { listIntegrations } from "@ever-zero/catalog";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { planIntegration, installIntegration, inspectRegistryFile } from "../integrations.js";

export default class Integrations extends EverCommand {
  static override summary = "List, check, plan or install optional integrations.";
  static override examples = [
    "0 integrations list memory",
    "0 integrations list tool/ --all",
    "0 integrations check ./registry.json",
    "0 integrations plan channel/slack",
    "0 integrations install channel/slack --project ../agent-build",
  ];
  static override args = {
    action: Args.string({ required: true, options: ["list", "check", "plan", "install"] }),
    id: Args.string({ description: "Full category/name, list query or local index path for check" }),
  };
  static override flags = {
    all: Flags.boolean({ description: "Include additional provider tools and setup variants in list", default: false }),
    project: Flags.string({ description: "Separate operator-owned provider workspace" }),
    json: Flags.boolean({ default: false }),
  };
  protected override requiresBoot = false;

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args, flags } = await this.parse(Integrations);
    if (args.action === "list") return this.ok({ items: listIntegrations(args.id, { all: flags.all }) });
    if (!args.id) return this.fail({ error: args.action === "check" ? "missing-index" : "missing-integration" }, 2);
    try {
      if (args.action === "check") {
        const report = await inspectRegistryFile(resolve(ctx.cwd, args.id));
        return report.status === "current" ? this.ok(report) : this.fail(report, 2);
      }
      if (args.action === "plan") return this.ok(planIntegration(args.id));
      if (!flags.project) return this.fail({ error: "missing-project" }, 2);
      const result = await installIntegration(args.id, ctx.cwd, flags.project);
      return result.status === "installed" ? this.ok(result) : this.fail(result, 2);
    } catch (error) {
      return this.fail({ error: error instanceof Error ? error.message : "Installation failed" }, 1);
    }
  }
}
