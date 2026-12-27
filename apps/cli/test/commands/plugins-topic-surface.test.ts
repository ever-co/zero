/**
 * `0 plugins` TOPIC-SURFACE ownership (bug `plugins-oclif-list`): with `oclif.plugins` listing
 * `@oclif/plugin-plugins` AND `topicSeparator: " "`, oclif registered the PLUGIN'S own space-form
 * subcommands (`plugins install`, `plugins uninstall`, …), which COLLIDED with Ever Zero's `plugins`
 * command — oclif routes `0 plugins install` to the plugin's more-specific `plugins install`, so
 * Ever Zero's own install-guard (`missing-plugin-name`, exit 2) was DEAD at the binary level.
 *
 * The design intent (see `apps/cli/src/commands/plugins.ts` docblock) is that Ever Zero's `plugins` command
 * OWNS the topic and delegates PROGRAMMATICALLY via `import('@oclif/plugin-plugins')`. The fix removes
 * `@oclif/plugin-plugins` from `oclif.plugins` (keeping it as a DEPENDENCY for that programmatic import)
 * so the plugin's space-form subcommands no longer register and Ever Zero's single `plugins` command wins.
 *
 * This suite asserts that manifest contract (the root cause of the collision), plus that Ever Zero's own
 * `plugins` command class still declares the topic-owning arg shape (install|list|remove) that its
 * install-guard depends on — the guard is now REACHABLE because no plugin subcommand shadows it.
 */

import { describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import { fileURLToPath } from "node:url";
import * as path from "node:path";
import PluginsCommand from "../../src/commands/plugins.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI_PKG_JSON = path.join(HERE, "..", "..", "package.json");

interface CliManifest {
  oclif?: { plugins?: string[]; topicSeparator?: string };
  dependencies?: Record<string, string>;
}

async function readManifest(): Promise<CliManifest> {
  return JSON.parse(await fs.readFile(CLI_PKG_JSON, "utf8")) as CliManifest;
}

describe("0 plugins — topic-surface ownership (Ever Zero's command owns the topic, no oclif collision)", () => {
  it("does NOT register @oclif/plugin-plugins as a command plugin (its space-form subcommands would collide)", async () => {
    const pkg = await readManifest();
    const registered = pkg.oclif?.plugins ?? [];
    // The collision root cause: with this in `oclif.plugins` + `topicSeparator: " "`, oclif registers
    // `plugins install`/`uninstall`/… and shadows Ever Zero's `plugins` command. It MUST NOT be registered.
    expect(registered).not.toContain("@oclif/plugin-plugins");
  });

  it("keeps @oclif/plugin-plugins as a runtime DEPENDENCY for the programmatic Plugins service", async () => {
    const pkg = await readManifest();
    // The command still delegates via `import('@oclif/plugin-plugins')`, so the package must stay a dep
    // (only its COMMAND-PLUGIN registration is removed — the programmatic import is intact).
    expect(pkg.dependencies?.["@oclif/plugin-plugins"]).toBeTruthy();
  });

  it("keeps the space topicSeparator (the CLI's `0 <verb>` surface) unchanged", async () => {
    const pkg = await readManifest();
    // The fix removed the colliding plugin, NOT the space-form CLI surface — `0 plugins list` etc. stay.
    expect(pkg.oclif?.topicSeparator).toBe(" ");
  });

  it("Ever Zero's `plugins` command owns the topic: it declares the install|list|remove action arg + the guard is reachable", () => {
    const Plugins = PluginsCommand as unknown as {
      args?: Record<string, { options?: readonly string[]; required?: boolean }>;
      strict?: boolean;
    };
    // Ever Zero's command declares the `action` arg (install|list|remove) — it, not a shadowing oclif
    // subcommand, handles `0 plugins install`, so its `missing-plugin-name` guard is now reachable.
    const action = Plugins.args?.["action"];
    expect(action).toBeTruthy();
    expect(action!.options).toEqual(expect.arrayContaining(["install", "list", "remove"]));
    // `strict:false` lets the single topic-owning command accept the passthrough arg shape.
    expect(Plugins.strict).toBe(false);
  });
});
