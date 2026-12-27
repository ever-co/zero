/**
 * 046-export-adapters U2 / T003 — the dependency-graph invariant guard (FR-001, CON-001, NFR-005).
 *
 * Role: assert the load-bearing scaffold invariants that keep the export family additive and
 * leaf-shaped: (1) NO `@ever-zero/export-<target>` adapter depends on ANOTHER adapter — each is a leaf that
 * depends only on `@ever-zero/core` + `@ever-zero/plugin` + `@ever-zero/runtime` + the shared `@ever-zero/export-core`
 * (plus its own framework tooling); (2) NONE of the export packages is a dependency of `@ever-zero/core`
 * (no vendor edge crosses core, NFR-005). This guards Phase B against accidentally coupling adapters
 * or pulling an integration plugin into the native core.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const pluginsDir = join(here, "..", ".."); // packages/plugins
const coreDir = join(here, "..", "..", "..", "core"); // packages/core

const ADAPTERS = [
  "export-claude-code",
  "export-openai",
  "export-gemini",
  "export-crewai",
  "export-cursor",
  "export-copilot",
  "export-codex",
  "export-github",
] as const;

/** The only `@ever-zero/*` workspace deps an adapter may declare (its own name is the registry entry). */
const ALLOWED_EVER_DEPS = new Set<string>([
  "@ever-zero/core",
  "@ever-zero/plugin",
  "@ever-zero/runtime",
  "@ever-zero/export-core",
]);

function depsOf(pkgDir: string): Record<string, string> {
  const raw = readFileSync(join(pluginsDir, pkgDir, "package.json"), "utf8");
  const json = JSON.parse(raw) as { dependencies?: Record<string, string> };
  return json.dependencies ?? {};
}

describe("export-adapters dependency-graph invariants (T003)", () => {
  it("no adapter depends on another adapter (each is a leaf, FR-001)", () => {
    for (const adapter of ADAPTERS) {
      const deps = Object.keys(depsOf(adapter));
      const everDeps = deps.filter((d) => d.startsWith("@ever-zero/"));
      for (const d of everDeps) {
        // An adapter may declare only the four allowed @ever-zero/* deps; any other @ever-zero/export-* would be
        // a forbidden cross-adapter edge.
        expect(ALLOWED_EVER_DEPS.has(d)).toBe(true);
      }
    }
  });

  it("no export package is a dependency of @ever-zero/core (no vendor edge crosses core, NFR-005)", () => {
    const coreRaw = readFileSync(join(coreDir, "package.json"), "utf8");
    const core = JSON.parse(coreRaw) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const all = { ...(core.dependencies ?? {}), ...(core.devDependencies ?? {}) };
    for (const dep of Object.keys(all)) {
      expect(dep.startsWith("@ever-zero/export")).toBe(false);
    }
  });
});
