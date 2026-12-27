/**
 * `0 plugin <list|enable|disable|config> [name]` — per-project plugin ADMINISTRATION over the ONE
 * shared `@ever-zero/plugin-admin` seam (053-plugin-management T032; FR-001/FR-005..FR-009/FR-014/
 * FR-020/FR-025; §32, §70.4, §75.3).
 *
 * DISTINCT from the neighbors (additive, none replaced):
 *   - `0 add`/`0 remove` INSTALL/UNINSTALL a package (feature 001) — this verb ACTIVATES/
 *     CONFIGURES an already-installed one (deactivate ≠ uninstall, FR-014);
 *   - `0 plugins` is the oclif command-plugin manager; `0 providers` is the read-only resolved-
 *     seam mirror. `0 plugin list` is the CENSUS: every installed plugin's category/kind/enabled/
 *     layers/needs, derived from `Selection` + the boot `ResolvedRuntime` — never the descriptive
 *     `plugins:` array (FR-003).
 *
 * The verb BOOTS once (the FR-030 rule: the toggle path supplies a `ResolvedRuntime`, so
 * code-declaring plugins stay selectable) and passes `ctx.resolved` into the shared enumerator.
 * Every write reports its `RestartRequirement` — changes apply on the NEXT boot (no hot-toggle,
 * §75.3). One-shot, deterministic, machine-readable (FR-013 discipline of 034).
 */

import { Args, Flags } from "@oclif/core";
import {
  createLocalPluginAdmin,
  isPluginAdminError,
  type InstalledPlugin,
  type ResolvedRuntimeView,
} from "@ever-zero/plugin-admin";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";

const ACTIONS = ["list", "enable", "disable", "config"] as const;
type PluginAction = (typeof ACTIONS)[number];

/** Actions that require a <name> argument. */
const NEEDS_NAME: readonly PluginAction[] = ["enable", "disable", "config"];

/** Project one descriptor into the stable machine-readable row `0 plugin list` reports. */
function projectRow(p: InstalledPlugin): Record<string, unknown> {
  return {
    name: p.name,
    category: p.category,
    kind: p.kind,
    enabled: p.enabled,
    layers: p.selectedForLayers,
    ...(p.selectionKey !== undefined ? { selectionKey: p.selectionKey } : {}),
    provides: p.provides,
    contributes: p.contributes,
    needs: {
      network: p.needs.network,
      filesystem: p.needs.filesystem,
      secrets: p.needs.secrets, // NAMES only — never a value (NFR-002).
      legs: Object.keys(p.needs.legs),
    },
    ...(p.configSchema !== undefined ? { configSchema: p.configSchema } : {}),
    ...(p.degraded !== undefined ? { degraded: p.degraded } : {}),
    staticOnly: p.staticOnly,
    ...(p.unvalidated !== undefined ? { unvalidated: p.unvalidated } : {}),
  };
}

export default class Plugin extends EverCommand {
  static override summary =
    "Administer the project's plugins: list the census, enable/disable activation, configure options.";
  static override description =
    "The 053 plugin-management surface over the shared @ever-zero/plugin-admin seam: `list` is the " +
    "manifest-only (no-exec) census with enabled/layers derived from the selection surface; " +
    "`enable` writes a provider's selection layer (one wins per ref) or adds an extension token " +
    "(accumulating); `disable` clears activation WITHOUT uninstalling; `config` validates options " +
    "against the plugin's configSchema BEFORE writing the generic plugins.<name>.options block. " +
    "Every change applies on the NEXT kernel boot — there is no hot-toggle (§75.3).";
  static override examples = [
    "0 plugin list",
    "0 plugin enable @ever-zero/deploy-cloudflare",
    "0 plugin enable graphql",
    "0 plugin disable @ever-zero/deploy-cloudflare",
    '0 plugin config @ever-zero/proto-mcp-apps --options \'{"port":8080}\'',
  ];
  static override args = {
    action: Args.string({ description: ACTIONS.join(" | "), required: true, options: [...ACTIONS] }),
    name: Args.string({ description: "the plugin name (enable|disable|config)", required: false }),
  };
  static override flags = {
    json: Flags.boolean({ description: "machine-readable output", default: false }),
    options: Flags.string({ description: "JSON options object for `config`", required: false }),
    layer: Flags.string({
      description: "the selection layer for `enable` when a plugin serves more than one",
      required: false,
    }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args, flags } = await this.parse(Plugin);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    const action = args.action as PluginAction;
    const name = args.name ?? null;
    if (NEEDS_NAME.includes(action) && (name === null || name.trim().length === 0)) {
      return this.fail({ error: "usage", hint: `0 plugin ${action} <name>` }, 2);
    }

    // Boot-once enrichment (FR-030): the toggle path hands the kernel's ResolvedRuntime into the
    // shared enumerator so code-declaring plugins stay selectable; a failed boot still yields the
    // honest staticOnly census (never a crash).
    const admin = createLocalPluginAdmin({
      root: ctx.cwd,
      ...(ctx.resolved !== null
        ? { resolved: ctx.resolved as unknown as ResolvedRuntimeView }
        : {}),
    });

    try {
      switch (action) {
        case "list": {
          const plugins = await admin.list();
          return this.ok({
            phase: "plugin",
            action: "list",
            count: plugins.length,
            plugins: plugins.map(projectRow),
          });
        }
        case "enable": {
          const result = await admin.enable(
            name!,
            flags.layer !== undefined ? { layer: flags.layer } : undefined,
          );
          return this.ok({ phase: "plugin", action: "enable", ...result });
        }
        case "disable": {
          const result = await admin.disable(name!);
          return this.ok({ phase: "plugin", action: "disable", ...result });
        }
        case "config": {
          if (flags.options === undefined) {
            return this.fail(
              { error: "usage", hint: `0 plugin config ${name} --options '<json>'` },
              2,
            );
          }
          let options: Record<string, unknown>;
          try {
            const parsed = JSON.parse(flags.options) as unknown;
            if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
              return this.fail({ error: "invalid-options-json", hint: "--options must be a JSON object" }, 2);
            }
            options = parsed as Record<string, unknown>;
          } catch (err) {
            return this.fail({ error: "invalid-options-json", message: String(err) }, 2);
          }
          const result = await admin.configure(name!, options);
          return this.ok({ phase: "plugin", action: "config", ...result });
        }
        default:
          return this.fail({ error: "unknown-action", action }, 2);
      }
    } catch (err) {
      if (isPluginAdminError(err)) {
        // The typed admin rejection (FR-008/FR-022/NFR-002) — machine-readable, never a stack.
        return this.fail(
          {
            error: "plugin-admin-rejected",
            reason: err.reason,
            plugin: err.plugin,
            message: err.message,
            ...(err.issues !== undefined ? { issues: err.issues } : {}),
          },
          1,
        );
      }
      return this.fail({ error: "plugin-admin-failed", action, name, message: String(err) }, 1);
    }
  }
}
