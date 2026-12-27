/**
 * T036 — PURE `assembleProjectLayout(scan, overrides)`: runs merge -> precedence -> assembly,
 * returning a FROZEN `ProjectLayout` with working `locate()`/`resolve()`
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/project-layout.test.ts
 *
 * `assembleProjectLayout` is the pure heart of the seam: it takes an in-memory recognition `scan`
 * (the per-concept candidate `Location`s an fs walk found — the walk itself is U4 in the kernel)
 * plus the host-parsed `ever.yml` `layout:` overrides, applies UNION merge to set-shaped concepts
 * and exclusive precedence to the rest, and returns the frozen per-concept view.
 *
 * PURE / offline / deterministic: in-memory fixtures only, no fs (Principle 8).
 * Covers T012 (dual-memory), T017 (partial layout map), T024 (determinism), T045 (additive).
 */

import { describe, it, expect } from "vitest";
import {
  assembleProjectLayout,
  type LayoutScan,
} from "../../src/onramp/layout/project-layout.js";
import type { Location, LayoutOverrides } from "../../src/onramp/layout/index.js";

const ROOT = "/repo";

/** A scan of a repo that has BOTH a `.ever/` tree and a repo-root convention. */
const dualScan: LayoutScan = {
  root: ROOT,
  detected: ["ever", "repo-root"],
  candidates: {
    instructions: [
      { convention: "ever", path: ".ever/instructions.md", source: "detected" },
      { convention: "repo-root", path: "SOUL.md", source: "detected" },
    ],
    memory: [
      { convention: "ever", path: ".ever/memory/", source: "detected" },
      { convention: "repo-root", path: "memory/", source: "detected" },
    ],
    skills: [
      { convention: "ever", path: ".ever/skills/", source: "detected" },
      { convention: "repo-root", path: "skills/", source: "detected" },
    ],
  },
};

describe("T036 · assembleProjectLayout returns a frozen per-concept view", () => {
  it("is frozen, carries root + detected, and exposes locate()/resolve()", () => {
    const layout = assembleProjectLayout(dualScan);
    expect(Object.isFrozen(layout)).toBe(true);
    expect(layout.root).toBe(ROOT);
    expect(layout.detected).toEqual(["ever", "repo-root"]);
    expect(typeof layout.locate).toBe("function");
    expect(typeof layout.resolve).toBe("function");
  });

  it("resolve(concept) on a concept with NO .ever/ default + no candidates is undefined", () => {
    // `channels` has no native `.ever/` default path -> nothing to bind on a greenfield repo.
    const layout = assembleProjectLayout({ root: ROOT, detected: [], candidates: {} });
    expect(layout.resolve("channels")).toBeUndefined();
    expect(layout.locate("channels")).toEqual([]);
  });
});

describe("T012 · dual-memory recognition (exclusive: .ever/ wins, but locate sees the alternative)", () => {
  it("memory is EXCLUSIVE: resolve() picks .ever/ over root memory/", () => {
    const layout = assembleProjectLayout(dualScan);
    const memory = layout.resolve("memory");
    expect(memory?.convention).toBe("ever");
    expect(memory?.source).toBe("dotever");
    expect(memory?.paths).toEqual([".ever/memory/"]);
  });

  it("instructions is EXCLUSIVE: .ever/ wins over the repo-root SOUL.md", () => {
    const layout = assembleProjectLayout(dualScan);
    expect(layout.resolve("instructions")?.convention).toBe("ever");
  });
});

describe("T036 · skills/knowledge are UNION (both read, .ever/-first)", () => {
  it("skills resolve() is one dual binding listing BOTH paths, .ever/-first", () => {
    const layout = assembleProjectLayout(dualScan);
    const skills = layout.resolve("skills");
    expect(skills?.paths).toEqual([".ever/skills/", "skills/"]);
    expect(skills?.paths.length).toBe(2);
  });

  it("locate(skills) returns the dual binding (never truncated by precedence)", () => {
    const layout = assembleProjectLayout(dualScan);
    expect(layout.locate("skills").length).toBeGreaterThanOrEqual(1);
    expect(layout.locate("skills")[0]?.paths).toEqual([".ever/skills/", "skills/"]);
  });
});

describe("T017 · the ever.yml layout: override map (partial, additive)", () => {
  it("a set key overrides that concept; unset keys fall back to default precedence", () => {
    const overrides: LayoutOverrides = {
      instructions: "SOUL.md", // override -> repo-root SOUL.md
      // memory/skills omitted -> default precedence (.ever/ wins)
    };
    const layout = assembleProjectLayout(dualScan, overrides);
    expect(layout.resolve("instructions")?.source).toBe("config");
    expect(layout.resolve("instructions")?.paths).toEqual(["SOUL.md"]);
    // unset memory still resolves by precedence
    expect(layout.resolve("memory")?.source).toBe("dotever");
  });

  it("a named-convention override resolves to that concept's convention path", () => {
    const overrides: LayoutOverrides = { skills: "repo-root" };
    const layout = assembleProjectLayout(dualScan, overrides);
    const skills = layout.resolve("skills");
    expect(skills?.source).toBe("config");
    expect(skills?.convention).toBe("repo-root");
    expect(skills?.paths).toEqual(["skills/"]);
  });

  it("a { from, path } override carries the explicit convention + nonstandard path", () => {
    const overrides: LayoutOverrides = { tools: { from: "repo-root", path: "tooling/" } };
    const layout = assembleProjectLayout(dualScan, overrides);
    const tools = layout.resolve("tools");
    expect(tools?.source).toBe("config");
    expect(tools?.convention).toBe("repo-root");
    expect(tools?.paths).toEqual(["tooling/"]);
  });

  it("an ordered-list override on a union concept reads both, in the author's order", () => {
    const overrides: LayoutOverrides = { knowledge: [".ever/", "knowledge/"] };
    const layout = assembleProjectLayout(dualScan, overrides);
    const knowledge = layout.resolve("knowledge");
    expect(knowledge?.source).toBe("config");
    expect(knowledge?.paths).toEqual([".ever/", "knowledge/"]);
  });
});

describe("T024 · determinism — same scan + same overrides => structurally identical layout", () => {
  it("repeated assembly yields identical per-concept bindings", () => {
    const overrides: LayoutOverrides = { instructions: "SOUL.md" };
    const a = assembleProjectLayout(dualScan, overrides);
    const b = assembleProjectLayout(dualScan, overrides);
    for (const c of ["instructions", "memory", "skills"] as const) {
      expect(a.resolve(c)).toEqual(b.resolve(c));
      expect(a.locate(c)).toEqual(b.locate(c));
    }
    expect(a.detected).toEqual(b.detected);
  });
});

describe("T045 · additive — no overrides behaves exactly as default precedence", () => {
  it("assembling with no overrides equals assembling with an empty overrides map", () => {
    const withNone = assembleProjectLayout(dualScan);
    const withEmpty = assembleProjectLayout(dualScan, {});
    for (const c of ["instructions", "memory", "skills"] as const) {
      expect(withNone.resolve(c)).toEqual(withEmpty.resolve(c));
    }
  });

  it("setting a single key changes ONLY that concept (every other concept unchanged)", () => {
    const base = assembleProjectLayout(dualScan);
    const overridden = assembleProjectLayout(dualScan, { instructions: "SOUL.md" });
    expect(overridden.resolve("instructions")).not.toEqual(base.resolve("instructions"));
    expect(overridden.resolve("memory")).toEqual(base.resolve("memory"));
    expect(overridden.resolve("skills")).toEqual(base.resolve("skills"));
  });

  it("a greenfield scan (nothing on disk, no overrides) falls back to .ever/ defaults", () => {
    const layout = assembleProjectLayout({ root: ROOT, detected: [], candidates: {} });
    // memory + instructions have .ever/ defaults -> tier-4 'default'
    expect(layout.resolve("memory")?.source).toBe("default");
    expect(layout.resolve("memory")?.paths).toEqual([".ever/memory/"]);
    expect(layout.resolve("instructions")?.paths).toEqual([".ever/instructions.md"]);
  });
});

// Sanity: a single-path Location import compiles (keeps the type surface honest).
const _loc: Location = { convention: "ever", path: ".ever/", source: "default" };
void _loc;
