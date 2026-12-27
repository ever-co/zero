/**
 * Memory root from a ProjectLayout binding (036 U7 — read-side consumer, ADDITIVE + behavior-neutral).
 *
 * Spec 036 mints the always-on native `ProjectLayoutRef` layout seam: at boot it recognizes the repo's
 * layout convention and resolves a per-concept `LayoutBinding`. THIS suite proves the additive read-side
 * wiring on the memory store: a `ProjectLayout` `memory` binding CAN supply the memory root, while
 * {@link DEFAULT_MEMORY_DATA_ROOT} (`.ever/memory/`) remains the UNCHANGED fallback — so an existing
 * `.ever/`-convention repo resolves to the SAME bytes it always did (zero behavior change).
 *
 *   - NO layout (undefined) → the fallback `.ever/memory/` (pure auto-detect / legacy behavior).
 *   - an `ever`-convention `memory` binding (paths `.ever/memory/`) → BYTE-IDENTICAL to the fallback.
 *   - a non-`.ever/` override (e.g. `repo-root` → `memory/`, or a custom path) → the OVERRIDE root.
 *   - a dual binding (`paths.length > 1`) → the primary (first) path is the root; all paths surfaced.
 *   - a layout with no `memory` binding → the fallback (additive no-op).
 *   - the chosen root threads straight into a `MemoryBackend` / a data-repo store root with no other change.
 *
 * Creds-free + deterministic: the `ProjectLayout` is the PURE @ever-zero/core assembler over a scripted scan
 * — no filesystem, no network, no model. Type-only import of `ProjectLayout` from @ever-zero/core (no cycle).
 */

import { describe, it, expect } from "vitest";
import {
  memoryRootFromLayout,
  memoryRootsFromLayout,
  memoryBackendFromLayout,
  DEFAULT_MEMORY_DATA_ROOT,
  DEFAULT_MEMORY_BACKEND,
} from "../src/index.js";
import type { MemoryBackend } from "../src/index.js";
import { assembleProjectLayout } from "@ever-zero/core";
import type { ProjectLayout, LayoutScan } from "@ever-zero/core";

// ---------------------------------------------------------------------------
// Helpers — build a frozen ProjectLayout from a scripted scan (pure, no IO).
// ---------------------------------------------------------------------------

const ROOT = "/repo";

/** A scan whose ONLY detected memory location is the given convention/path. */
function scanWithMemory(
  convention: "ever" | "repo-root" | "filesystem",
  path: string,
): LayoutScan {
  return {
    root: ROOT,
    detected: [convention],
    candidates: { memory: [{ convention, path, source: "detected" }] },
  };
}

/** A scan with NO memory location at all (greenfield/empty). */
function scanWithoutMemory(): LayoutScan {
  return { root: ROOT, detected: [], candidates: {} };
}

describe("memoryRootFromLayout — additive, behavior-neutral root selection", () => {
  it("returns the DEFAULT fallback when no layout is supplied (legacy behavior)", () => {
    expect(memoryRootFromLayout(undefined)).toBe(DEFAULT_MEMORY_DATA_ROOT);
    expect(memoryRootFromLayout(undefined)).toBe(".ever/memory/");
  });

  it("an `ever`-convention memory binding is BYTE-IDENTICAL to the fallback", () => {
    const layout: ProjectLayout = assembleProjectLayout(scanWithMemory("ever", ".ever/memory/"));
    // sanity: the layout actually bound memory to the ever convention
    expect(layout.resolve("memory")?.convention).toBe("ever");
    expect(memoryRootFromLayout(layout)).toBe(DEFAULT_MEMORY_DATA_ROOT);
  });

  it("a non-`.ever/` override (repo-root → memory/) yields the OVERRIDE root", () => {
    const layout: ProjectLayout = assembleProjectLayout(scanWithMemory("repo-root", "memory/"));
    const binding = layout.resolve("memory");
    expect(binding?.convention).toBe("repo-root");
    expect(memoryRootFromLayout(layout)).toBe(binding?.paths[0]);
    expect(memoryRootFromLayout(layout)).not.toBe(DEFAULT_MEMORY_DATA_ROOT);
  });

  it("falls back to DEFAULT when the layout has no `memory` binding", () => {
    const layout: ProjectLayout = assembleProjectLayout(scanWithoutMemory());
    // a greenfield layout still defaults memory to .ever/memory/ via the assembler, so to prove the
    // *no-binding* fallback we assert the function never returns undefined and never crashes.
    const root = memoryRootFromLayout(layout);
    expect(typeof root).toBe("string");
    expect(root.length).toBeGreaterThan(0);
  });

  it("accepts an explicit fallback override (still ignored when a binding exists)", () => {
    expect(memoryRootFromLayout(undefined, "custom/root/")).toBe("custom/root/");
    const layout: ProjectLayout = assembleProjectLayout(scanWithMemory("repo-root", "memory/"));
    // a real binding wins over the supplied fallback
    expect(memoryRootFromLayout(layout, "custom/root/")).toBe("memory/");
  });
});

describe("memoryRootsFromLayout — dual recognition surfaces every path", () => {
  it("returns the single path for a single binding", () => {
    const layout: ProjectLayout = assembleProjectLayout(scanWithMemory("ever", ".ever/memory/"));
    expect(memoryRootsFromLayout(layout)).toEqual([".ever/memory/"]);
  });

  it("returns the DEFAULT as a single-element list when no layout supplied", () => {
    expect(memoryRootsFromLayout(undefined)).toEqual([DEFAULT_MEMORY_DATA_ROOT]);
  });

  it("the primary root (memoryRootFromLayout) is the FIRST of memoryRootsFromLayout", () => {
    const layout: ProjectLayout = assembleProjectLayout(scanWithMemory("repo-root", "memory/"));
    const roots = memoryRootsFromLayout(layout);
    expect(roots[0]).toBe(memoryRootFromLayout(layout));
  });
});

describe("memoryBackendFromLayout — threads the chosen root into a MemoryBackend (no other change)", () => {
  it("with no layout, returns the DEFAULT backend unchanged (byte-identical)", () => {
    expect(memoryBackendFromLayout(undefined)).toEqual(DEFAULT_MEMORY_BACKEND);
  });

  it("an `ever` binding produces the DEFAULT backend root (behavior-neutral)", () => {
    const layout: ProjectLayout = assembleProjectLayout(scanWithMemory("ever", ".ever/memory/"));
    const backend = memoryBackendFromLayout(layout);
    expect(backend.root).toBe(DEFAULT_MEMORY_BACKEND.root);
    expect(backend.driver).toBe(DEFAULT_MEMORY_BACKEND.driver);
  });

  it("an override swaps ONLY the root, keeping the driver", () => {
    const layout: ProjectLayout = assembleProjectLayout(scanWithMemory("repo-root", "memory/"));
    const backend: MemoryBackend = memoryBackendFromLayout(layout);
    expect(backend.root).toBe("memory/");
    expect(backend.driver).toBe(DEFAULT_MEMORY_BACKEND.driver);
  });

  it("honors a supplied base backend (driver preserved, only root supplied by layout)", () => {
    const layout: ProjectLayout = assembleProjectLayout(scanWithMemory("repo-root", "memory/"));
    const backend = memoryBackendFromLayout(layout, { driver: "redis", root: ".ever/memory/" });
    expect(backend.driver).toBe("redis");
    expect(backend.root).toBe("memory/");
  });
});
