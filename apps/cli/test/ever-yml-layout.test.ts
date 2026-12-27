/**
 * ever.yml `layout:` host-side parse (036; T040) — the CLI (the host), not the kernel, parses the
 * declarative `layout:` block from ever.yml and threads it into the kernel `DeclarativeSelection`
 * as `selection.layout` (the kernel never opens ever.yml, FR-012). ADDITIVE: an ever.yml with no
 * `layout:` block is a no-op (the parse returns `undefined`, leaving pure auto-detection unchanged).
 *
 * Generic native phrasing (no product names) — conventions are `ever`/`repo-root`/`filesystem`.
 */

import { describe, expect, it } from "vitest";
import { parseLayoutOverrides } from "../src/kernel-bridge.js";
import { validateEverYml } from "../src/ever-yml-schema.js";
import type { LayoutOverrides } from "@ever-zero/core";

describe("parseLayoutOverrides — host-side ever.yml layout: intake (T040)", () => {
  it("returns undefined when the config has no layout: block (ADDITIVE no-op)", () => {
    expect(parseLayoutOverrides({})).toBeUndefined();
    expect(parseLayoutOverrides({ plugins: ["a"] })).toBeUndefined();
  });

  it("returns undefined when layout: is null/non-object (defensive: pure auto-detect)", () => {
    expect(parseLayoutOverrides({ layout: null as unknown as LayoutOverrides })).toBeUndefined();
    expect(parseLayoutOverrides({ layout: "oops" as unknown as LayoutOverrides })).toBeUndefined();
    expect(parseLayoutOverrides({ layout: [] as unknown as LayoutOverrides })).toBeUndefined();
  });

  it("returns an empty override map for an explicit empty layout: {} (distinct from absent)", () => {
    expect(parseLayoutOverrides({ layout: {} })).toEqual({});
  });

  it("passes through a bare-path override (exclusive concept)", () => {
    const overrides = parseLayoutOverrides({ layout: { memory: ".ever/memory/" } });
    expect(overrides).toEqual({ memory: ".ever/memory/" });
  });

  it("passes through a named-convention override", () => {
    const overrides = parseLayoutOverrides({ layout: { instructions: "repo-root" } });
    expect(overrides).toEqual({ instructions: "repo-root" });
  });

  it("passes through a {from,path} override", () => {
    const overrides = parseLayoutOverrides({
      layout: { tools: { from: "repo-root", path: "tools/" } },
    });
    expect(overrides).toEqual({ tools: { from: "repo-root", path: "tools/" } });
  });

  it("passes through an ordered-list (union) override for skills/knowledge", () => {
    const overrides = parseLayoutOverrides({
      layout: { knowledge: [".ever/", "knowledge/"] },
    });
    expect(overrides).toEqual({ knowledge: [".ever/", "knowledge/"] });
  });

  it("drops unknown layout keys (only the closed concept set is honored)", () => {
    const overrides = parseLayoutOverrides({
      layout: { memory: "memory/", bogus: "x" } as unknown as LayoutOverrides,
    });
    expect(overrides).toEqual({ memory: "memory/" });
    expect(overrides && "bogus" in overrides).toBe(false);
  });

  it("does not mutate the input config object", () => {
    const config = { layout: { memory: "memory/" } };
    parseLayoutOverrides(config);
    expect(config).toEqual({ layout: { memory: "memory/" } });
  });
});

describe("EVER_YML_SCHEMA — layout: validation (T040)", () => {
  it("accepts an absent layout: block", () => {
    expect(validateEverYml({ plugins: ["a"] })).toEqual([]);
  });

  it("accepts an empty layout: {}", () => {
    expect(validateEverYml({ layout: {} })).toEqual([]);
  });

  it("accepts every documented value form", () => {
    expect(
      validateEverYml({
        layout: {
          instructions: "SOUL.md",
          memory: ".ever/memory/",
          skills: "repo-root",
          tools: { from: "repo-root", path: "tools/" },
          knowledge: [".ever/", "knowledge/"],
        },
      }),
    ).toEqual([]);
  });

  it("rejects a non-object layout: value", () => {
    const errs = validateEverYml({ layout: "nope" });
    expect(errs.length).toBeGreaterThan(0);
  });

  it("rejects an unknown layout concept key", () => {
    const errs = validateEverYml({ layout: { bogus: "x" } });
    expect(errs.length).toBeGreaterThan(0);
  });

  it("rejects a {from,path} with an unknown convention", () => {
    const errs = validateEverYml({ layout: { tools: { from: "elsewhere", path: "t/" } } });
    expect(errs.length).toBeGreaterThan(0);
  });

  it("rejects a list override on an exclusive concept (memory)", () => {
    const errs = validateEverYml({ layout: { memory: [".ever/", "memory/"] } });
    expect(errs.length).toBeGreaterThan(0);
  });

  it("leaves the rest of ever.yml validation intact (additive)", () => {
    // a malformed plugins: is still caught alongside a valid layout:
    const errs = validateEverYml({ plugins: "not-an-array", layout: { memory: "memory/" } });
    expect(errs.length).toBeGreaterThan(0);
  });
});
