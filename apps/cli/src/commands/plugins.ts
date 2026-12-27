/**
 * `0 plugins <action>` — lower-level management of third-party command plugins (oclif)
 * (FR-008; §70.4). This is the oclif plugin-manager surface; `0 add/remove` is the higher-level
 * extension verb that ALSO wires ever.yml.
 *
 * action ∈ install | list | remove
 *
 * REAL delegation (M2, gap CR-1): the body delegates to `@oclif/plugin-plugins`' programmatic
 * `Plugins` service (`new Plugins({ config })`), which exposes `install(name)`, `uninstall(name)`,
 * and `list()` over the oclif user-plugins store. `@oclif/plugin-plugins` is a declared dependency
 * (package.json `dependencies` + `oclif.plugins`) and is installed, so a contributed
 * `0 <topic>:<cmd>` surface appears in `--help` the moment a plugin installs (the FR-028 link). The
 * happy path returns REAL data (the installed plugin list / the installed-or-removed name); the
 * `installed: []` empty shape is kept ONLY as a degrade-not-crash fallback for an environment where
 * the plugin core is unavailable (e.g. the dependency is absent), so the verb never crashes (FR-013).
 */

import { Args } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";

const ACTIONS = ["install", "list", "remove"] as const;

/**
 * The minimal slice of the `@oclif/plugin-plugins` `Plugins` service we drive. Declared structurally
 * (not by importing the concrete class type) so the dynamic import stays vendor-light and a missing
 * dependency degrades gracefully rather than being a hard compile/runtime coupling.
 */
interface PluginsService {
  install(name: string, opts?: { force?: boolean; tag?: string }): Promise<unknown>;
  uninstall(name: string): Promise<void>;
  list(): Promise<ReadonlyArray<{ name: string; version?: string; type?: string }>>;
}

/** The constructor shape `@oclif/plugin-plugins` default-exports (`new Plugins({ config })`). */
type PluginsCtor = new (options: { config: unknown }) => PluginsService;

/**
 * Resolve the `@oclif/plugin-plugins` programmatic `Plugins` service for THIS command's oclif config,
 * or `null` when the plugin core is unavailable (so the verb degrades, never crashes). The import is
 * dynamic so a box without the optional dependency still loads the rest of the CLI.
 */
async function resolvePluginsService(config: unknown): Promise<PluginsService | null> {
  try {
    const mod = (await import("@oclif/plugin-plugins")) as unknown as {
      default?: PluginsCtor;
      Plugins?: PluginsCtor;
    };
    const Ctor = mod.default ?? mod.Plugins;
    if (typeof Ctor !== "function") return null;
    return new Ctor({ config });
  } catch {
    // The plugin core is not installed / failed to load — degrade to the empty fallback (FR-013).
    return null;
  }
}

/** Project a `@oclif/plugin-plugins` plugin record to the stable `{ name, version }` shape we report. */
function projectInstalled(
  plugins: ReadonlyArray<{ name: string; version?: string }>,
): Array<{ name: string; version: string }> {
  return plugins.map((p) => ({ name: p.name, version: p.version ?? "" }));
}

export default class Plugins extends EverCommand {
  static override summary = "Lower-level management of third-party command plugins (oclif).";
  static override description =
    "The oclif plugin-manager surface (install | list | remove). `0 add`/`0 remove` is the " +
    "higher-level extension verb that ALSO wires ever.yml; use `0 plugins` for direct plugin " +
    "management (FR-008, §70.4).";
  static override examples = [
    "0 plugins list",
    "0 plugins install ever-plugin-ui",
    "0 plugins remove ever-plugin-ui",
  ];
  static override strict = false;
  static override args = {
    action: Args.string({ description: "install | list | remove", required: true, options: [...ACTIONS] }),
    name: Args.string({ description: "the plugin name (for install|remove)", required: false }),
  };

  protected override requiresBoot = false; // pure oclif plugin management; no kernel boot needed.

  protected async oneShot(_ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Plugins);
    const action = args.action;
    const name = args.name ?? null;

    // `install`/`remove` need a plugin name; reject a missing one with a clear, machine-readable error
    // (a one-shot verb is deterministic + scriptable, FR-002) BEFORE touching the plugin store.
    if ((action === "install" || action === "remove") && (name === null || name.trim().length === 0)) {
      return this.fail(
        { error: "missing-plugin-name", action, hint: `0 plugins ${action} <name>` },
        2,
      );
    }

    // Delegate to the REAL `@oclif/plugin-plugins` service so install/remove actually touch the oclif
    // user-plugins store and a contributed `0 <topic>:<cmd>` appears in --help on install (FR-028).
    const service = await resolvePluginsService(this.config);
    if (service === null) {
      // Degrade-not-crash: the plugin core is unavailable. Report the empty fallback shape (the verb
      // never crashes) and that the manager could not be resolved (FR-013).
      return this.ok({ phase: "plugins", action, name, installed: [] as string[], pluginManager: false });
    }

    try {
      switch (action) {
        case "list": {
          const plugins = await service.list();
          return this.ok({
            phase: "plugins",
            action: "list",
            name,
            installed: projectInstalled(plugins),
            pluginManager: true,
          });
        }
        case "install": {
          await service.install(name!);
          // Re-list so the caller sees the post-install store (the contributed surface is now wired).
          const installed = projectInstalled(await service.list());
          return this.ok({ phase: "plugins", action: "install", name, installed, pluginManager: true });
        }
        case "remove": {
          await service.uninstall(name!);
          const installed = projectInstalled(await service.list());
          return this.ok({ phase: "plugins", action: "remove", name, removed: name, installed, pluginManager: true });
        }
        default:
          // Unreachable: oclif's `options` constraint rejects any other action before we get here.
          return this.fail({ error: "unknown-action", action }, 2);
      }
    } catch (err) {
      // A real plugin-manager failure (network for a registry install, a bad package, etc.) surfaces
      // as a typed, machine-readable failure rather than a thrown stack (FR-002/FR-013).
      return this.fail({ error: "plugins-failed", action, name, message: String(err) }, 1);
    }
  }
}
