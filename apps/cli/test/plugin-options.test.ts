/**
 * The GENERIC per-plugin options bridge (053 T014; FR-009/FR-017; census GAP 4; invariant I8).
 *
 * Pins that the host bridge threads `plugins.<name>.options` → `pluginOptions[<name>]` for EVERY
 * plugin (not just the eve alias), reads the top-level `<package-name>:` back-compat alias with
 * the canonical block winning a collision, is a no-op when absent, and composes ADDITIVELY beside
 * the existing eve-specific threading in kernel-bridge.
 */

import { describe, expect, it } from "vitest";
import { genericPluginOptionsFromEverYml, PLUGIN_OPTIONS_PATH } from "../src/config/plugin-options.js";
import { pluginOptionsFromEverYml as eveOptions } from "../src/config/eve-options.js";

describe("genericPluginOptionsFromEverYml (053 FR-009)", () => {
  it("threads plugins.<name>.options for EVERY plugin uniformly", () => {
    const config = {
      plugins: {
        "@ever-zero/proto-mcp-apps": { options: { port: 8080 } },
        "@ever-zero/git-github": { options: { defaultBranch: "main" } },
        "@ever-zero/deploy-cloudflare": null, // installed, unconfigured — contributes nothing.
      },
    };
    expect(genericPluginOptionsFromEverYml(config)).toEqual({
      "@ever-zero/proto-mcp-apps": { port: 8080 },
      "@ever-zero/git-github": { defaultBranch: "main" },
    });
  });

  it("reads the top-level <package-name>: alias; the canonical block wins a collision", () => {
    const config = {
      "@ever-zero/proto-mcp-apps": { port: 1111 }, // the back-compat alias…
      plugins: { "@ever-zero/proto-mcp-apps": { options: { port: 8080 } } }, // …canonical wins.
      "ever-plugin-widgets": { theme: "dark" },
    };
    expect(genericPluginOptionsFromEverYml(config)).toEqual({
      "@ever-zero/proto-mcp-apps": { port: 8080 },
      "ever-plugin-widgets": { theme: "dark" },
    });
  });

  it("is a no-op for a project with no options block (additive, I8)", () => {
    expect(genericPluginOptionsFromEverYml({})).toBeUndefined();
    expect(genericPluginOptionsFromEverYml({ plugins: ["@ever-zero/git-github"] })).toBeUndefined();
    expect(genericPluginOptionsFromEverYml(undefined)).toBeUndefined();
  });

  it("never mistakes ordinary top-level keys (git:, deploy:, eve:) for an options alias", () => {
    const config = { git: "github", deploy: { target: "node" }, eve: { model: "x" } };
    // The eve: SHORT alias stays the eve-options module's job (keyed by the package name there).
    expect(genericPluginOptionsFromEverYml(config)).toBeUndefined();
    expect(eveOptions(config)).toEqual({ "@ever-zero/plugin-runtime-eve": { model: "x" } });
  });

  it("composes additively with the eve threading as kernel-bridge merges them", () => {
    const config = {
      eve: { model: "alias" },
      plugins: { "@ever-zero/plugin-runtime-eve": { options: { model: "canonical" } } },
    };
    const merged = { ...eveOptions(config), ...genericPluginOptionsFromEverYml(config) };
    // The canonical plugins.<name>.options block wins over the eve: alias (the bridge order).
    expect(merged).toEqual({ "@ever-zero/plugin-runtime-eve": { model: "canonical" } });
  });

  it("PLUGIN_OPTIONS_PATH names the canonical dot-path (FR-007)", () => {
    expect(PLUGIN_OPTIONS_PATH("@ever-zero/x")).toBe("plugins.@ever-zero/x.options");
  });
});
