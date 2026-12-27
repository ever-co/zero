/**
 * T007 — contract-type fixtures for the vendored `ProjectLayoutRef` layout surface
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/contract-types.test.ts
 *
 * Asserts the VENDORED authoritative type names (ProjectLayout / LayoutBinding / Convention /
 * Concept / LocationSource / LayoutResolution / LayoutOverrides / LayoutValue / Location /
 * LayoutEntry / LayoutDecision / ChosenTier / LayoutBindingEvent / DetectResult / DetectOptions /
 * LayoutResolver) compile + carry their load-bearing invariants, with `// @ts-expect-error`
 * negatives proving the shape is NOT a flat path map and that a `LayoutBinding` MUST carry its
 * `convention`. Pure / IO-free: types + frozen-token surface only (Principle 8).
 */

import { describe, it, expect } from "vitest";
import {
  ProjectLayoutRef,
  layoutResolverCapability,
  LAYOUT_CONCEPTS,
  LAYOUT_CONVENTIONS,
  conceptDefaultPath,
} from "../../src/onramp/layout/index.js";
import type {
  ProjectLayout,
  LayoutBinding,
  Convention,
  Concept,
  LocationSource,
  LayoutResolution,
  LayoutOverrides,
  LayoutValue,
  Location,
  LayoutEntry,
  LayoutDecision,
  ChosenTier,
  LayoutBindingEvent,
  DetectResult,
  DetectOptions,
  LayoutResolver,
  LayoutResolverCapability,
} from "../../src/onramp/layout/index.js";

describe("T007 · vendored layout contract types compile + carry their invariants", () => {
  it("ProjectLayoutRef is a frozen, phantom-typed token under the @ever-zero/core: id convention", () => {
    expect(ProjectLayoutRef).toBeDefined();
    expect(ProjectLayoutRef.id).toBe("@ever-zero/core:project-layout");
    expect(Object.isFrozen(ProjectLayoutRef)).toBe(true);
  });

  it("LayoutBinding carries concept + convention + paths + source + reason (NOT a flat path)", () => {
    const binding: LayoutBinding = {
      concept: "memory",
      root: "/repo",
      convention: "ever",
      paths: [".ever/memory/"],
      source: "default",
      reason: "greenfield .ever/ default",
    };
    expect(binding.convention).toBe("ever");
    expect(binding.paths.length).toBe(1);
  });

  it("ProjectLayout is a frozen per-concept VIEW with locate()/resolve(), not a flat map", () => {
    const binding: LayoutBinding = {
      concept: "skills",
      root: "/repo",
      convention: "repo-root",
      paths: ["skills/"],
      source: "detected",
      reason: "single present convention",
    };
    const layout: ProjectLayout = {
      root: "/repo",
      detected: ["repo-root"],
      locate: (c: Concept) => (c === "skills" ? [binding] : []),
      resolve: (c: Concept) => (c === "skills" ? binding : undefined),
    };
    expect(layout.locate("skills")).toEqual([binding]);
    expect(layout.resolve("skills")).toEqual(binding);
    expect(layout.resolve("tools")).toBeUndefined();
    expect(layout.detected).toContain("repo-root");
  });

  it("the LayoutResolver iface + DetectResult/DetectOptions/LayoutResolution shapes type-check", () => {
    const layout: ProjectLayout = {
      root: "/repo",
      detected: [],
      locate: () => [],
      resolve: () => undefined,
    };
    const resolver: LayoutResolver = {
      detect: async (root: string, opts?: DetectOptions): Promise<DetectResult> => ({
        root,
        detected: [],
        chosen: layout,
      }),
    };
    const opts: DetectOptions = { runtimePluginEnabled: false };
    const resolution: LayoutResolution = {
      layout,
      configName: "ever.yml",
      overridden: [],
    };
    expect(typeof resolver.detect).toBe("function");
    expect(opts.runtimePluginEnabled).toBe(false);
    expect(resolution.configName).toBe("ever.yml");
  });

  it("the override + normalized + decision shapes (LayoutOverrides/Location/LayoutEntry/...) type-check", () => {
    const overrides: LayoutOverrides = {
      instructions: "SOUL.md",
      skills: "repo-root",
      knowledge: [".ever/", "knowledge/"],
      tools: { from: "repo-root", path: "tools/" },
    };
    const value: LayoutValue = overrides.instructions!;
    const location: Location = { convention: "repo-root", path: "SOUL.md", source: "override" };
    const entry: LayoutEntry = { concept: "instructions", locations: [location] };
    const tier: ChosenTier = "override";
    const decision: LayoutDecision = {
      concept: "instructions",
      chosen: tier,
      locations: [location],
      considered: [location],
    };
    const event: LayoutBindingEvent = {
      name: "ever.layout.binding",
      concept: "instructions",
      convention: "repo-root",
      path: "SOUL.md",
      source: "config",
      alternatives: [],
      overridden: true,
    };
    expect(value).toBe("SOUL.md");
    expect(entry.locations[0]?.convention).toBe("repo-root");
    expect(decision.chosen).toBe("override");
    expect(event.name).toBe("ever.layout.binding");
  });

  it("the enum value spaces are the generic native names (Convention/Concept/LocationSource)", () => {
    const conv: Convention[] = [...LAYOUT_CONVENTIONS];
    expect(conv).toEqual(["ever", "repo-root", "filesystem"]);
    expect(LAYOUT_CONCEPTS).toContain("instructions");
    expect(LAYOUT_CONCEPTS).toContain("memory");
    expect(LAYOUT_CONCEPTS.length).toBe(10);
    const sources: LocationSource[] = ["config", "dotever", "detected", "default"];
    expect(sources.length).toBe(4);
  });

  it("the 'ever' convention default paths reuse dotever precedent, never redefine .ever/", () => {
    expect(conceptDefaultPath("instructions")).toBe(".ever/instructions.md");
    expect(conceptDefaultPath("memory")).toBe(".ever/memory/");
  });

  it("layoutResolverCapability is the strictest P9 posture: read-only over root, no net/secrets", () => {
    const cap: LayoutResolverCapability = layoutResolverCapability;
    expect(cap.filesystem.write).toEqual([]);
    expect(cap.network).toEqual([]);
    expect(cap.secrets).toEqual([]);
    expect(cap.filesystem.read.length).toBeGreaterThan(0);
  });
});

describe("T007 · negative type fixtures (@ts-expect-error) — the shape is load-bearing", () => {
  it("a ProjectLayout is NOT a flat path map", () => {
    // @ts-expect-error ProjectLayout is a view (locate/resolve), not a flat record of paths.
    const bad: ProjectLayout = { memory: ".ever/memory/", root: "/repo" };
    expect(bad).toBeDefined();
  });

  it("a LayoutBinding MUST carry its winning convention", () => {
    // @ts-expect-error `convention` is required — provenance is load-bearing for the audit record.
    const bad: LayoutBinding = {
      concept: "memory",
      root: "/repo",
      paths: [".ever/memory/"],
      source: "default",
      reason: "missing convention",
    };
    expect(bad).toBeDefined();
  });

  it("a Concept value is closed (no arbitrary strings)", () => {
    // @ts-expect-error 'made-up' is not a member of the closed Concept set.
    const bad: Concept = "made-up";
    expect(bad).toBeDefined();
  });

  it("a Convention value is closed to the three generic native names", () => {
    // @ts-expect-error 'github' is not a Convention — no product/foreign names in the enum.
    const bad: Convention = "github";
    expect(bad).toBeDefined();
  });
});
