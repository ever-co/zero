/**
 * @ever-zero/plugin-opengap — T008 opt-in / off-by-default (045, FR-001, FR-017; acceptance #2).
 *
 * Offline-deterministic. The plugin is OFF unless selected: when its name-tokens are absent from the
 * `extensions:` selection, the OpenGap convention is NOT contributed and native behavior is
 * unchanged; when selected, the convention IS contributed. The plugin owns a self-contained
 * name-token matcher (`isOpenGapSelected`) mirroring the kernel's `Selection.isExtensionEnabledForPlugin`
 * tokens (`opengap` / `plugin-opengap` / `@ever-zero/plugin-opengap`); its `apply` predicate uses it.
 */

import { describe, expect, it } from "vitest";

import plugin, { convention, isOpenGapSelected } from "../src/index.js";

describe("T008 — opt-in / off-by-default (FR-001, FR-017)", () => {
  it("is NOT selected when another plugin is named and opengap is absent", () => {
    expect(isOpenGapSelected(["graphql"])).toBe(false);
    // an empty / absent extensions list is the kernel's "all enabled" default — handled by the host,
    // so the plugin's narrow matcher reports false for an empty explicit list (nothing named it).
    expect(isOpenGapSelected([])).toBe(false);
  });

  it("IS selected by any of its discriminating name-tokens", () => {
    expect(isOpenGapSelected(["opengap"])).toBe(true);
    expect(isOpenGapSelected(["plugin-opengap"])).toBe(true);
    expect(isOpenGapSelected(["@ever-zero/plugin-opengap"])).toBe(true);
    expect(isOpenGapSelected(["ever-plugin-opengap"])).toBe(true);
  });

  it("contributes the opengap convention only — gated behind selection by the host", () => {
    const conv = convention();
    expect(conv.id).toBe("opengap");
    expect(conv.pluginGated).toBe(true);
    expect(conv.fingerprint.requires).toEqual(["agent.yaml", "SOUL.md"]);
  });

  it("declares itself opt-in via an apply predicate (not always-on)", () => {
    expect(plugin.apply).toBeTypeOf("function");
    const applyFn = plugin.apply as (cfg: unknown, env: unknown) => boolean;
    expect(applyFn({ extensions: ["opengap"] }, {})).toBe(true);
    expect(applyFn({ extensions: ["graphql"] }, {})).toBe(false);
    expect(applyFn({}, {})).toBe(false);
  });
});
