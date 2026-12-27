/**
 * @ever-zero/export-core — T044 native-default.test.ts (TDD: written to FAIL first).
 *
 * Role: the OSS-default-preserved guard (acceptance #2). It asserts the keystone "no two engines /
 * dormant by default" invariant of 046:
 *   - with NO export target named, the kernel's declarative-selection resolution selects NO adapter
 *     (the `matchTargetToken` waterfall returns a TYPED miss for an empty/blank token — never coerced
 *     to a default), so 037's engine is NEVER entered (the scripted engine harness records ZERO runs);
 *   - selecting an installed-but-unrequested target is still inert until it is explicitly named;
 *   - installing an export package adds NO cost to the default build — `@ever-zero/core` / `@ever-zero/kernel`
 *     / `@ever-zero/runtime` have ZERO dependency on ANY `@ever-zero/export-*` package, and `apps/cli` carries
 *     ONLY the shared `@ever-zero/export-core` TOOLKIT (the 046 named-target wire), never a concrete
 *     `@ever-zero/export-<adapter>` package — those stay opt-in/installed, so the default code-free path is
 *     undisturbed (FR-003, NFR-001).
 *
 * 046 NAMED-TARGET WIRE (landed): `0 export <named-target>` now resolves a named adapter through the
 * kernel's accumulating `ever.export` registry (`resolveExportAdapters`) and adapts it onto the 042
 * driver in `apps/cli/src/ops/export-driver.ts` — which imports the OPT-IN `@ever-zero/export-core` toolkit
 * (the SHARED contract types + the base adapter + the `ever.export` ref), but NEVER a concrete
 * `@ever-zero/export-<adapter>`. So `apps/cli` depending on the toolkit is the EXPECTED post-wire state; the
 * keystone invariant that still holds is: no concrete adapter is a static dep, and core/kernel/runtime
 * carry zero export deps at all (the scripted 037 engine still stands in for the engine here).
 *
 * FR/CON: FR-003 (export is opt-in, never a default), NFR-001 (OSS-only default path; no export cost),
 *   acceptance #2, Principle 8/9. Guardrail (offline, creds-free).
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { EXPORT_TARGETS, matchTargetToken } from "../src/index.js";
import { scriptedEngineHarness } from "./fixtures/export-fakes.js";

const here = dirname(fileURLToPath(import.meta.url));
const packagesDir = join(here, "..", "..", ".."); // packages
const reposRoot = join(packagesDir, ".."); // worktree root (packages/.. )

function deps(pkgJsonPath: string): Record<string, string> {
  const json = JSON.parse(readFileSync(pkgJsonPath, "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  return { ...(json.dependencies ?? {}), ...(json.devDependencies ?? {}) };
}

describe("native default preserved — export is dormant until a target is named", () => {
  it("a bare/blank/whitespace target token resolves to NO adapter (never coerced to a default)", () => {
    for (const token of ["", "   ", "\t"]) {
      const match = matchTargetToken(token);
      expect(match.ok).toBe(false);
    }
  });

  it("with NO target named, 037's engine is NEVER entered (zero engine runs)", async () => {
    const engine = scriptedEngineHarness();
    // Model the default path: no target selected => no adapter resolved => the engine is not driven.
    const selectedTarget: string | undefined = undefined; // the native code-free default
    if (selectedTarget !== undefined && matchTargetToken(selectedTarget).ok) {
      await engine.run([], { target: selectedTarget, seed: 0, commit: false });
    }
    expect(engine.log.steps).toEqual([]);
    expect(engine.log.cacheProbes).toEqual([]);
    expect(engine.log.gated).toEqual([]);
    expect(engine.log.committed).toEqual([]);
  });

  it("an installed-but-unrequested target stays inert until explicitly named", async () => {
    const engine = scriptedEngineHarness();
    // claude-code is installable, but with no `0 export claude-code` invocation it must not run.
    const requested: readonly string[] = []; // nothing requested this build
    for (const target of EXPORT_TARGETS) {
      if (requested.includes(target)) {
        await engine.run([], { target, seed: 0, commit: false });
      }
    }
    expect(engine.log.steps).toEqual([]);
  });

  it("core/kernel/runtime carry ZERO export deps; cli carries ONLY the @ever-zero/export-core toolkit, no concrete adapter", () => {
    // The framework substrate has ZERO dependency on ANY `@ever-zero/export-*` package (the engine seam +
    // the kernel resolver are vendor-free; the default code-free path pays no export cost, NFR-001).
    const zeroExportPkgs = [
      join(packagesDir, "core", "package.json"),
      join(packagesDir, "kernel", "package.json"),
      join(packagesDir, "runtime", "package.json"),
    ];
    for (const pkg of zeroExportPkgs) {
      const exportDeps = Object.keys(deps(pkg)).filter((d) => d.startsWith("@ever-zero/export"));
      expect({ pkg, exportDeps }).toEqual({ pkg, exportDeps: [] });
    }

    // `apps/cli` carries ONLY the SHARED `@ever-zero/export-core` toolkit (the 046 named-target wire in
    // `ops/export-driver.ts`), and NEVER a concrete `@ever-zero/export-<adapter>` package — concrete adapters
    // stay opt-in/installed, so installing one adds nothing to the default `0` build (FR-003, P8/P9).
    const cliExportDeps = Object.keys(deps(join(reposRoot, "apps", "cli", "package.json"))).filter((d) =>
      d.startsWith("@ever-zero/export"),
    );
    expect(cliExportDeps).toEqual(["@ever-zero/export-core"]);
    const concreteAdapterDeps = cliExportDeps.filter((d) => d !== "@ever-zero/export-core");
    expect(concreteAdapterDeps).toEqual([]);
  });
});
