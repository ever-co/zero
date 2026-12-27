/**
 * Read-side layout consumer (036 T042) — skills/instructions/data-repo roots from a `ProjectLayout`.
 *
 * COMPLEMENTS the sibling `memory-layout-root.test.ts` (which owns the `memoryRootFromLayout` /
 * `memoryRootsFromLayout` / `memoryBackendFromLayout` memory surface). This suite proves the rest of
 * the read-side consumer seam — the skills + instructions location resolvers and the data-repo memory
 * options helper — sourcing roots from the always-on 036 `ProjectLayout` while keeping the existing
 * `.ever/` defaults BYTE-IDENTICAL when no layout (or no binding) is present:
 *
 *   - DEFAULT (no layout, agent-less boot): skills/instructions fall back to the `.ever/` paths;
 *     `dataRepoMemoryOptionsForLayout()` carries the `.ever/memory/` default root.
 *   - present `.ever/` layout: the resolved roots are STILL the `.ever/` paths (additivity guarantee).
 *   - repo-root convention: skills→`skills/`, instructions→`SOUL.md`, data-repo root→`memory/`.
 *   - UNION skills (`.ever/skills/` + `skills/`): `resolveSkillsRoots` reads BOTH via `locate()`.
 *   - a layout with NO binding for a concept falls back to that concept's `.ever/` default (defensive).
 *
 * Creds-free + deterministic: the `ProjectLayout` is assembled in-memory via @ever-zero/core's pure
 * `assembleProjectLayout` over a scripted recognition scan — no filesystem, no network, no model.
 */

import { describe, it, expect } from "vitest";
import {
  resolveSkillsRoots,
  resolveInstructionsPaths,
  dataRepoMemoryOptionsForLayout,
  DEFAULT_MEMORY_DATA_ROOT,
} from "../src/index.js";
import { assembleProjectLayout } from "@ever-zero/core";
import type { ProjectLayout, LayoutScan } from "@ever-zero/core";

const ROOT = "/repo";

/** A default-shaped `.ever/` layout — the byte-identical-to-today case. */
const doteverLayout = (): ProjectLayout =>
  assembleProjectLayout({
    root: ROOT,
    detected: ["ever"],
    candidates: {
      instructions: [{ convention: "ever", path: ".ever/instructions.md", source: "detected" }],
      memory: [{ convention: "ever", path: ".ever/memory/", source: "detected" }],
      skills: [{ convention: "ever", path: ".ever/skills/", source: "detected" }],
    },
  } satisfies LayoutScan);

/** A repo-root convention layout — memory at `memory/`, instructions at `SOUL.md`, skills at `skills/`. */
const repoRootLayout = (): ProjectLayout =>
  assembleProjectLayout({
    root: ROOT,
    detected: ["repo-root"],
    candidates: {
      instructions: [{ convention: "repo-root", path: "SOUL.md", source: "detected" }],
      memory: [{ convention: "repo-root", path: "memory/", source: "detected" }],
      skills: [{ convention: "repo-root", path: "skills/", source: "detected" }],
    },
  } satisfies LayoutScan);

/** A dual/union layout: `.ever/skills/` AND `skills/` (union concept). */
const dualSkillsLayout = (): ProjectLayout =>
  assembleProjectLayout({
    root: ROOT,
    detected: ["ever", "repo-root"],
    candidates: {
      skills: [
        { convention: "ever", path: ".ever/skills/", source: "detected" },
        { convention: "repo-root", path: "skills/", source: "detected" },
      ],
    },
  } satisfies LayoutScan);

describe("036 T042 — read-side consumer default fallback (byte-identical)", () => {
  it("resolveSkillsRoots() / resolveInstructionsPaths() with NO layout fall back to `.ever/` paths", () => {
    expect(resolveSkillsRoots(undefined)).toEqual([".ever/skills/"]);
    expect(resolveSkillsRoots()).toEqual([".ever/skills/"]);
    expect(resolveInstructionsPaths(undefined)).toEqual([".ever/instructions.md"]);
  });

  it("dataRepoMemoryOptionsForLayout() with NO layout carries the `.ever/memory/` default root", () => {
    expect(dataRepoMemoryOptionsForLayout(undefined).root).toBe(DEFAULT_MEMORY_DATA_ROOT);
  });

  it("dataRepoMemoryOptionsForLayout() preserves a supplied base options object additively", () => {
    const opts = dataRepoMemoryOptionsForLayout(undefined, { siteId: "blog" });
    expect(opts.siteId).toBe("blog");
    expect(opts.root).toBe(DEFAULT_MEMORY_DATA_ROOT);
  });
});

describe("036 T042 — present `.ever/` layout resolves byte-identical to today", () => {
  it("a default-shaped `.ever/` layout resolves the SAME roots the runtime hard-coded", () => {
    const layout = doteverLayout();
    expect(resolveSkillsRoots(layout)).toEqual([".ever/skills/"]);
    expect(resolveInstructionsPaths(layout)).toEqual([".ever/instructions.md"]);
    expect(dataRepoMemoryOptionsForLayout(layout).root).toBe(".ever/memory/");
  });
});

describe("036 T042 — repo-root convention is sourced from the layout", () => {
  it("skills/instructions/data-repo are sourced from the repo-root convention", () => {
    const layout = repoRootLayout();
    expect(resolveSkillsRoots(layout)).toEqual(["skills/"]);
    expect(resolveInstructionsPaths(layout)).toEqual(["SOUL.md"]);
    expect(dataRepoMemoryOptionsForLayout(layout).root).toBe("memory/");
  });
});

describe("036 T042 — union recognition: merging consumers read every path", () => {
  it("resolveSkillsRoots() reads BOTH union skill roots (`.ever/skills/` first)", () => {
    const roots = resolveSkillsRoots(dualSkillsLayout());
    expect(roots).toContain(".ever/skills/");
    expect(roots).toContain("skills/");
    expect(roots[0]).toBe(".ever/skills/");
  });
});

describe("036 T042 — defensive fallback for an unbound concept", () => {
  it("a layout with NO skills/instructions binding falls back to the `.ever/` defaults", () => {
    const empty = assembleProjectLayout({ root: ROOT, detected: [], candidates: {} } satisfies LayoutScan);
    expect(resolveSkillsRoots(empty)).toEqual([".ever/skills/"]);
    expect(resolveInstructionsPaths(empty)).toEqual([".ever/instructions.md"]);
  });
});
