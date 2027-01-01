/** Optional integration discovery and explicit installation (057 FR-001/002). */
import { resolve } from "node:path";
import { Args, Flags } from "@oclif/core";
import { listHostProviders, listIntegrations, type HostLanguage } from "@ever-zero/catalog";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { planIntegration, installIntegration, inspectRegistryFile } from "../integrations.js";

export default class Integrations extends EverCommand {
  static override summary = "Find host providers and list, check, plan or install optional integrations.";
  static override examples = [
    "0 integrations providers sandbox",
    "0 integrations providers memory --host rust --local",
    "0 integrations plan host/recall/mem0 --host typescript",
    "0 integrations list memory",
    "0 integrations list tool/ --all",
    "0 integrations check ./registry.json",
    "0 integrations check ./registry.json --runtime-version 1.32.0",
    "0 integrations plan channel/slack",
    "0 integrations install channel/slack --project ../agent-build",
  ];
  static override args = {
    action: Args.string({ required: true, options: ["list", "providers", "check", "plan", "install"] }),
    id: Args.string({ description: "Full category/name, list query or local index path for check" }),
  };
  static override flags = {
    host: Flags.string({ options: ["typescript", "rust"], description: "Language for providers or a host binding plan" }),
    local: Flags.boolean({ description: "Show only host components usable locally", default: false }),
    all: Flags.boolean({ description: "Include additional provider tools and setup variants in list", default: false }),
    "runtime-version": Flags.string({ description: "Check declared requirements against this stable runtime version" }),
    "registry-index": Flags.string({ description: "Check the selected item against this local index before install" }),
    project: Flags.string({ description: "Separate operator-owned provider workspace" }),
    json: Flags.boolean({ default: false }),
  };
  protected override requiresBoot = false;

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args, flags } = await this.parse(Integrations);
    const version = flags["runtime-version"];
    const index = flags["registry-index"];
    if ((version !== undefined && args.action !== "check") || (index !== undefined && args.action !== "install")) {
      return this.fail({ error: "Use --runtime-version with check and --registry-index with install." }, 2);
    }
    const filter = { ...(flags.host && { host: flags.host as HostLanguage }), local: flags.local };
    if (args.action === "providers") return this.ok({ items: listHostProviders(args.id, filter) });
    if ((flags.host || flags.local) && !(args.action === "plan" && args.id?.startsWith("host/"))) {
      return this.fail({ error: "Host filters apply only to providers and host plans." }, 2);
    }
    if (args.action === "list") return this.ok({ items: listIntegrations(args.id, { all: flags.all }) });
    if (!args.id) return this.fail({ error: args.action === "check" ? "missing-index" : "missing-integration" }, 2);
    try {
      if (args.action === "check") {
        const report = await inspectRegistryFile(resolve(ctx.cwd, args.id), version);
        return report.status === "current" ? this.ok(report) : this.fail(report, 2);
      }
      if (args.action === "plan") return this.ok(planIntegration(args.id, filter));
      if (!flags.project) return this.fail({ error: "missing-project" }, 2);
      const result = await installIntegration(args.id, ctx.cwd, flags.project, undefined,
        index === undefined ? undefined : resolve(ctx.cwd, index));
      return result.status === "installed" ? this.ok(result) : this.fail(result, 2);
    } catch (error) {
      return this.fail({ error: error instanceof Error ? error.message : "Installation failed" }, 1);
    }
  }
}
