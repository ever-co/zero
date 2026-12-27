/**
 * @ever-zero/export-openai — T024 no-vendor.test.ts (TDD: written to FAIL first).
 *
 * Role: the integration-confinement guard. Only the OpenAI Agents SDK's public project surface is used
 * here; NO external/framework type crosses the @ever-zero/core seam (the adapter consumes only @ever-zero/core
 * seam types + the @ever-zero/export-core toolkit), and this package depends on NO other `@ever-zero/export-*`
 * adapter. The "OpenAI Agents SDK" framework name appears ONLY inside this package (the integration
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

describe("export-openai — no vendor edge crosses @ever-zero/core (integration confinement)", () => {
  it("depends on no other @ever-zero/export-* adapter (leaf adapter)", () => {
    const everDeps = Object.keys(deps(pkgDir)).filter((d) => d.startsWith("@ever-zero/export-"));
    expect(everDeps.sort()).toEqual(["@ever-zero/export-core"]);
  });

  it("@ever-zero/core does not depend on this (nor any) export package (NFR-005)", () => {
    for (const dep of Object.keys(deps(coreDir))) {
      expect(dep.startsWith("@ever-zero/export")).toBe(false);
    }
  });

  it("no native package (@ever-zero/core/@ever-zero/kernel/@ever-zero/runtime) IMPORTS an @ever-zero/export-* package", async () => {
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
