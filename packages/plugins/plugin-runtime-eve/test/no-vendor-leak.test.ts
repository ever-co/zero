/**
 * @ever-zero/plugin-runtime-eve · test/no-vendor-leak.test.ts — T016 (RED-first core-purity guard).
 *
 * Role under test: the integration boundary (NFR-005, Principle 8). The `eve`/`eve/client` surface is
 *   confined to THIS package's `src/**` and is NEVER statically imported (only lazy-loaded via
 *   `await import("eve/client")` behind the narrow type-shadow); no Eve type crosses @ever-zero/core's
 *   `AgentRuntimeRef`/`AgentProvider` contracts (the facets expose only @ever-zero/core shapes); and
 *   @ever-zero/core depends on no runtime plugin.
 *
 * FR/CON: NFR-005 (no Eve type crosses @ever-zero/core; Eve named ONLY here as an integration),
 *   Constitution P8 (a swappable plugin — selecting it touches no core).
 *
 * TDD: the guard reads the SOURCE of this package + @ever-zero/core. It is RED until the runtime/plugin units
 *   keep the boundary intact (e.g. a stray `import ... from "eve"` would fail it). Creds-free + offline.
 */

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_SRC = resolve(HERE, "..", "src");
const CORE_SRC = resolve(HERE, "..", "..", "..", "core", "src");

/** Recursively list `.ts` files under a directory (skips `dist`/`node_modules`). */
function listTs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...listTs(full));
    } else if (entry.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

/** Strip line + block comments so doc-comment mentions of "eve" never trip the static-import guard. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

// --- 1. eve/eve-client are NEVER statically imported (only lazy `import()`) ------

describe("no-vendor-leak — eve is never a STATIC import in this package (NFR-005)", () => {
  it("no runtime `import ... from \"eve\"` / `\"eve/client\"` anywhere in src/** (lazy import() only)", () => {
    const offenders: string[] = [];
    for (const file of listTs(PKG_SRC)) {
      const code = stripComments(readFileSync(file, "utf8"));
      // A STATIC value import/export of eve (the `import()` dynamic form is allowed; it is the integration seam).
      if (/\b(?:import|export)\b(?!\s+type\b)[^\n]*\bfrom\s*["']eve(?:\/client)?["']/.test(code)) {
        offenders.push(file);
      }
      // A bare `import "eve"` side-effect import is also forbidden.
      if (/\bimport\s+["']eve(?:\/client)?["']/.test(code)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the lazy dynamic import of eve/client lives ONLY in service/eve-client.ts", () => {
    const withDynamic: string[] = [];
    for (const file of listTs(PKG_SRC)) {
      const code = stripComments(readFileSync(file, "utf8"));
      if (/import\s*\(\s*[^)]*\bclient\b/.test(code) || /\["eve",\s*"client"\]/.test(code)) {
        withDynamic.push(resolve(file));
      }
    }
    // Exactly one source file performs the lazy load (the narrow adapter); never the runtime/plugin.
    expect(withDynamic).toEqual([resolve(PKG_SRC, "service", "eve-client.ts")]);
  });
});

// --- 2. @ever-zero/core carries no Eve edge -----------------------------------------

describe("no-vendor-leak — @ever-zero/core depends on no runtime plugin (Principle 8)", () => {
  it("no @ever-zero/core source mentions eve or @ever-zero/plugin-runtime-eve", () => {
    const offenders: string[] = [];
    for (const file of listTs(CORE_SRC)) {
      const code = stripComments(readFileSync(file, "utf8"));
      if (/\bfrom\s*["']eve(?:\/client)?["']/.test(code)) offenders.push(file);
      if (/@ever-zero\/plugin-runtime-eve/.test(code)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  it("@ever-zero/core's package.json does not depend on this plugin (core is plugin-agnostic)", () => {
    const corePkg = JSON.parse(
      readFileSync(resolve(CORE_SRC, "..", "package.json"), "utf8"),
    ) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const allDeps = { ...(corePkg.dependencies ?? {}), ...(corePkg.devDependencies ?? {}) };
    expect(allDeps["@ever-zero/plugin-runtime-eve"]).toBeUndefined();
    expect(allDeps["eve"]).toBeUndefined();
  });
});

// --- 3. the facet exposes only @ever-zero/core shapes (no Eve type crosses core) -----

describe("no-vendor-leak — the facet exposes only @ever-zero/core shapes (NFR-005)", () => {
  it("request-facet.ts imports its provider/output shapes from @ever-zero/core (never eve)", () => {
    const code = stripComments(readFileSync(resolve(PKG_SRC, "request-facet.ts"), "utf8"));
    expect(/from\s*["']@ever-zero\/core["']/.test(code)).toBe(true);
    expect(/from\s*["']eve(?:\/client)?["']/.test(code)).toBe(false);
  });

  it("the narrow Eve type-shadow lives locally in service/eve-client.ts (not imported from eve)", () => {
    const code = stripComments(readFileSync(resolve(PKG_SRC, "service", "eve-client.ts"), "utf8"));
    // EveClientApi is DEFINED here (a local shadow), not imported from the eve package.
    expect(/export\s+interface\s+EveClientApi/.test(code)).toBe(true);
    expect(/import\s+type[^\n]*from\s*["']eve/.test(code)).toBe(false);
  });
});
