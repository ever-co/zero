/**
 * @ever-zero/export-claude-code — T017 no-vendor.test.ts (TDD: written to FAIL first).
 *
 * Role: the integration-confinement guard. Only Claude Code's public project surface is touched here;
 * NO external/framework type crosses the @ever-zero/core seam (the adapter consumes only @ever-zero/core seam
 * types + the @ever-zero/export-core toolkit), and this package depends on NO other `@ever-zero/export-*`
 * adapter. The "Claude Code" framework name appears ONLY inside this package (the integration-plugin
 * phrasing exception); it must NOT have leaked into @ever-zero/core/@ever-zero/kernel/@ever-zero/runtime.
 *
 * FR/CON: NFR-005 (no vendor edge crosses @ever-zero/core), FR-001 (leaf adapter), CON-001 (integration
 *   phrasing — the framework named only here).
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const pkgDir = join(here, "..");
const coreDir = join(here, "..", "..", "..", "core");

function deps(dir: string): Record<string, string> {
  const json = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  return { ...(json.dependencies ?? {}), ...(json.devDependencies ?? {}) };
}

describe("export-claude-code — no vendor edge crosses @ever-zero/core (integration confinement)", () => {
  it("depends on no other @ever-zero/export-* adapter (leaf adapter)", () => {
    const everDeps = Object.keys(deps(pkgDir)).filter((d) => d.startsWith("@ever-zero/export-"));
    // Only @ever-zero/export-core (the shared toolkit) is permitted.
    expect(everDeps.sort()).toEqual(["@ever-zero/export-core"]);
  });

  it("@ever-zero/core does not depend on this (nor any) export package (NFR-005)", () => {
    for (const dep of Object.keys(deps(coreDir))) {
      expect(dep.startsWith("@ever-zero/export")).toBe(false);
    }
  });

  it("no native package (@ever-zero/core/@ever-zero/kernel/@ever-zero/runtime) IMPORTS an @ever-zero/export-* package", async () => {
    // The real vendor-edge invariant: an export adapter is opt-in and additive, so NO native package
    // may statically import this (or any) export plugin. (A pre-existing GENERIC mention of the open
    // Agent-Skills format's portability in 027-agentic-primitives is NOT a vendor edge — it predates
    // 046 and names the open standard, not this integration plugin; only an IMPORT edge would be.)
    const { readdirSync, statSync } = await import("node:fs");
    const roots = [
      join(here, "..", "..", "..", "core", "src"),
      join(here, "..", "..", "..", "kernel", "src"),
      join(here, "..", "..", "..", "runtime", "src"),
    ];
    const offenders: string[] = [];
    const walk = (d: string): void => {
      let entries: string[];
      try {
        entries = readdirSync(d);
      } catch {
        return;
      }
      for (const name of entries) {
        const full = join(d, name);
        if (statSync(full).isDirectory()) {
          walk(full);
        } else if (/\.ts$/.test(name)) {
          const txt = readFileSync(full, "utf8");
          if (/from\s+["']@ever-zero\/export/.test(txt) || /import\(["']@ever-zero\/export/.test(txt)) {
            offenders.push(full);
          }
        }
      }
    };
    for (const r of roots) walk(r);
    expect(offenders).toEqual([]);
  });
});
