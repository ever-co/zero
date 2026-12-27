/**
 * @ever-zero/export-core — T041 no-vendor-family.test.ts (TDD: written to FAIL first).
 *
 * Role: the FAMILY-WIDE no-vendor / no-cross-adapter-dependency audit (the per-adapter `no-vendor`
 * guards check one package; this one sweeps the WHOLE `@ever-zero/export-*` family at once). It asserts the
 * load-bearing additive invariants of 046:
 *   - nothing under packages/plugins/export-* /src/ IMPORTS another export package, a guest-runtime
 *     package, or a deep @ever-zero/core implementation module — only the public seam surface
 *     (the @ever-zero/core, @ever-zero/plugin, @ever-zero/runtime package roots), @ever-zero/export-core,
 *     ./contracts.js, and that target's own public tooling (relative imports) are permitted;
 *   - no @ever-zero/export-* package depends (package.json) on another @ever-zero/export-* adapter — the
 *     only permitted intra-family dep is the shared @ever-zero/export-core toolkit (leaf adapters);
 *   - @ever-zero/core, @ever-zero/kernel, @ever-zero/runtime depend on NO export package, nor IMPORT one.
 *
 * FR/CON: CON-001 (integration confinement), FR-013 (one-way/opt-in), NFR-005 (no vendor edge crosses
 *   @ever-zero/core), Principle 8 (swap a seam, never fork the core). Guardrail (offline, creds-free).
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const pluginsDir = join(here, "..", ".."); // packages/plugins
const packagesDir = join(pluginsDir, ".."); // packages

/** Every shipped `@ever-zero/export-*` package directory under packages/plugins (the family). */
function exportPackageDirs(): readonly string[] {
  return readdirSync(pluginsDir)
    .filter((name) => name.startsWith("export-"))
    .map((name) => join(pluginsDir, name))
    .filter((dir) => {
      try {
        return statSync(dir).isDirectory();
      } catch {
        return false;
      }
    });
}

/** Merge a package.json's runtime + dev deps into one name set. */
function deps(dir: string): Record<string, string> {
  const json = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  return { ...(json.dependencies ?? {}), ...(json.devDependencies ?? {}) };
}

/** Recursively collect every `.ts` file under a directory (skips missing dirs). */
function tsFiles(dir: string): readonly string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of entries) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      out.push(...tsFiles(full));
    } else if (name.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

/** Extract every module specifier from `import … from "X"` / `import("X")` / `export … from "X"`. */
function importSpecifiers(src: string): readonly string[] {
  const out: string[] = [];
  const re = /(?:from\s*|import\s*\(\s*)["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    if (m[1]) out.push(m[1]);
  }
  return out;
}

/** The guest-runtime / opt-in runtime packages an export adapter must NOT reach into (NFR-005). */
const GUEST_RUNTIME_PREFIXES: readonly string[] = [
  "@ever-zero/plugin-runtime-",
  "@ever-zero/runtime-eve",
  "@ever-zero/runtime-flue",
];

describe("export family — no vendor edge / no cross-adapter dependency (family sweep)", () => {
  const pkgs = exportPackageDirs();

  it("ships the export-core toolkit + the eight named adapters (sanity)", () => {
    const names = pkgs.map((d) => JSON.parse(readFileSync(join(d, "package.json"), "utf8")).name).sort();
    expect(names).toContain("@ever-zero/export-core");
    for (const t of ["claude-code", "openai", "gemini", "crewai", "cursor", "copilot", "codex", "github"]) {
      expect(names).toContain(`@ever-zero/export-${t}`);
    }
  });

  it("no adapter package depends on another @ever-zero/export-* adapter (only export-core is allowed)", () => {
    for (const dir of pkgs) {
      const name = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name as string;
      if (name === "@ever-zero/export-core") continue; // the toolkit is the only permitted intra-family dep
      const exportDeps = Object.keys(deps(dir)).filter((d) => d.startsWith("@ever-zero/export-"));
      // INVARIANT (no-cross-adapter, FR-013/NFR-005): the ONLY @ever-zero/export-* dep any family member may
      // carry is the shared toolkit @ever-zero/export-core — never another adapter. A leaf CODE adapter (it
      // has src/) MUST depend on export-core; the docs-only family-overview package (@ever-zero/export-adapters
      // — `files: ["README.md"]`, no src/) ships no code and therefore correctly carries zero deps. Assert
      // the subset invariant for all, plus the export-core requirement for the code adapters; this keeps
      // a cross-adapter dep failing while not demanding a code dep from the docs-only package.
      const hasCode = (() => {
        try {
          return statSync(join(dir, "src")).isDirectory();
        } catch {
          return false;
        }
      })();
      for (const d of exportDeps) {
        expect({ pkg: name, dep: d }).toMatchObject({ pkg: name, dep: "@ever-zero/export-core" });
      }
      if (hasCode) {
        expect({ pkg: name, dependsOnExportCore: exportDeps.includes("@ever-zero/export-core") }).toEqual({
          pkg: name,
          dependsOnExportCore: true,
        });
      }
    }
  });

  it("no export src imports another export package, a guest runtime, or a deep @ever-zero/core module", () => {
    const offenders: string[] = [];
    for (const dir of pkgs) {
      const selfName = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name as string;
      const selfBare = selfName.replace("@ever-zero/", ""); // e.g. export-claude-code
      for (const file of tsFiles(join(dir, "src"))) {
        const src = readFileSync(file, "utf8");
        for (const spec of importSpecifiers(src)) {
          // another @ever-zero/export-* package (never its own name — that would be a self-import too).
          if (spec.startsWith("@ever-zero/export-")) {
            if (spec !== "@ever-zero/export-core" && spec !== selfName) {
              offenders.push(`${file}: cross-adapter import "${spec}"`);
            }
          }
          // a guest-runtime package.
          if (GUEST_RUNTIME_PREFIXES.some((p) => spec.startsWith(p))) {
            offenders.push(`${file}: guest-runtime import "${spec}"`);
          }
          // a DEEP @ever-zero/core path (only the package root "@ever-zero/core" is the public seam surface).
          if (/^@ever-zero\/core\//.test(spec)) {
            offenders.push(`${file}: deep @ever-zero/core implementation import "${spec}"`);
          }
          // self-reference via the bare package name (should use relative imports inside src).
          if (spec === selfName || spec.startsWith(`${selfName}/`)) {
            offenders.push(`${file}: self-import via package name "${spec}" (use a relative import)`);
          }
          // sanity: the bare name without scope should not appear either.
          if (spec === selfBare) {
            offenders.push(`${file}: self-import via bare name "${spec}"`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("@ever-zero/core / @ever-zero/kernel / @ever-zero/runtime depend on NO export package", () => {
    for (const native of ["core", "kernel", "runtime"]) {
      const dir = join(packagesDir, native);
      for (const dep of Object.keys(deps(dir))) {
        expect({ native, dep }).not.toMatchObject({ native, dep: expect.stringMatching(/^@ever-zero\/export/) });
      }
    }
  });

  it("no native package (@ever-zero/core/@ever-zero/kernel/@ever-zero/runtime) IMPORTS an @ever-zero/export-* package", () => {
    const offenders: string[] = [];
    for (const native of ["core", "kernel", "runtime"]) {
      for (const file of tsFiles(join(packagesDir, native, "src"))) {
        const src = readFileSync(file, "utf8");
        if (importSpecifiers(src).some((s) => s.startsWith("@ever-zero/export"))) {
          offenders.push(file);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
