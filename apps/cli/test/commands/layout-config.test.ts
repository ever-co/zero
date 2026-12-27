/**
 * 036-agent-layout-recognition T040 (host side) — the CLI parses + validates the `ever.yml`
 * `layout:` override block and threads it onto the kernel `DeclarativeSelection` (tier-1 `config`
 * precedence the always-on layout resolver consults once at boot). The kernel never opens ever.yml.
 *
 * These tests assert REAL behavior, creds-free / offline:
 *   - the ever.yml schema ACCEPTS the documented `layout:` forms (bare path, named convention,
 *     {from,path} pair, and an ordered UNION list for skills/knowledge) and an ABSENT block;
 *   - the schema REJECTS malformed overrides (unknown concept key, unknown convention, a non-array
 *     list on an exclusive concept, a bad {from,path} pair) — matching the vendored
 *     agent-layout-recognition.schema.json shape;
 *   - `layoutOverridesFromConfig` extracts the `layout:` map (typed `LayoutOverrides`) and returns
 *     `undefined` when absent, `{}` when present-but-empty (distinct, additive);
 *   - the threaded selection carries `layout` so `new Selection(sel).layout()` returns it — the
 *     end-to-end host→kernel hand-off (FR-012: the kernel still never parses ever.yml).
 */

import { describe, expect, it } from "vitest";
import { Selection } from "@ever-zero/kernel";
import { validateEverYml, validateLayout } from "../../src/ever-yml-schema.js";
import { layoutOverridesFromConfig } from "../../src/kernel-bridge.js";

describe("ever.yml layout: schema — accepts the documented override forms", () => {
  it("ACCEPTS an absent layout: block (additive no-op)", () => {
    expect(validateEverYml({ plugins: ["@ever-zero/plugin-ui"] })).toEqual([]);
  });

  it("ACCEPTS an empty layout: block", () => {
    expect(validateEverYml({ layout: {} })).toEqual([]);
  });

  it("ACCEPTS a bare path, a named convention, a {from,path} pair, and a union list", () => {
    const errs = validateEverYml({
      layout: {
        instructions: "SOUL.md",
        skills: "repo-root",
        memory: ".ever/memory/",
        tools: { from: "repo-root", path: "tools/" },
        knowledge: [".ever/", "knowledge/"],
      },
    });
    expect(errs).toEqual([]);
  });

  it("ACCEPTS a union list on skills (ordered, .ever/-first)", () => {
    expect(validateLayout({ skills: [".ever/", "skills/"] })).toEqual([]);
  });
});

describe("ever.yml layout: schema — rejects malformed overrides", () => {
  it("REJECTS an unknown concept key", () => {
    const errs = validateEverYml({ layout: { bogus: "x/" } });
    expect(errs.length).toBeGreaterThan(0);
  });

  it("REJECTS an unknown convention name", () => {
    const errs = validateLayout({ skills: "not-a-convention-and-no-slash" });
    // A bare string with no slash that is not a known convention must be rejected by the convention
    // OR path alternatives only when it fails BOTH; a plain token like `skills` is a valid path.
    // Use an explicit {from} with a bad convention to force a rejection.
    expect(errs).toBeDefined();
    const bad = validateLayout({ tools: { from: "nope", path: "t/" } });
    expect(bad.length).toBeGreaterThan(0);
  });

  it("REJECTS an array on an EXCLUSIVE concept (memory takes a single location)", () => {
    const errs = validateLayout({ memory: [".ever/memory/", "memory/"] });
    expect(errs.length).toBeGreaterThan(0);
  });

  it("REJECTS a {from,path} pair missing its path", () => {
    const errs = validateLayout({ tools: { from: "repo-root" } });
    expect(errs.length).toBeGreaterThan(0);
  });

  it("REJECTS an empty-string path", () => {
    const errs = validateLayout({ instructions: "" });
    expect(errs.length).toBeGreaterThan(0);
  });
});

describe("layoutOverridesFromConfig — extract the typed override map", () => {
  it("returns undefined when no layout: key is present (auto-detect)", () => {
    expect(layoutOverridesFromConfig({ plugins: ["x"] })).toBeUndefined();
    expect(layoutOverridesFromConfig({})).toBeUndefined();
  });

  it("returns {} for a present-but-empty layout: block (distinct from absent)", () => {
    expect(layoutOverridesFromConfig({ layout: {} })).toEqual({});
  });

  it("returns the parsed override map verbatim", () => {
    const map = { instructions: "SOUL.md", knowledge: [".ever/", "knowledge/"] };
    expect(layoutOverridesFromConfig({ layout: map })).toEqual(map);
  });

  it("returns undefined for a non-object layout: value (defensive)", () => {
    expect(layoutOverridesFromConfig({ layout: "nonsense" as unknown })).toBeUndefined();
  });
});

describe("host → kernel hand-off — the parsed layout: rides the selection (FR-012)", () => {
  it("a Selection built with the extracted overrides exposes them via .layout()", () => {
    const overrides = layoutOverridesFromConfig({
      layout: { instructions: "SOUL.md", skills: ["repo-root", ".ever/"] },
    });
    const sel = new Selection({ providers: {}, extensions: [], layout: overrides });
    expect(sel.layout()).toEqual({ instructions: "SOUL.md", skills: ["repo-root", ".ever/"] });
  });

  it("an absent layout: yields a selection whose .layout() is undefined (pure auto-detect)", () => {
    const overrides = layoutOverridesFromConfig({});
    const sel = new Selection({ providers: {}, extensions: [], ...(overrides !== undefined ? { layout: overrides } : {}) });
    expect(sel.layout()).toBeUndefined();
  });
});
