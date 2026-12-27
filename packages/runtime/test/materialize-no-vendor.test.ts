/**
 * T042 — the no-vendor-dependency audit guard for the 037 materialization engine.
 * @ever-zero/runtime · packages/runtime/test/materialize-no-vendor.test.ts
 *
 * Role: a STATIC-source guardrail. It asserts that NOTHING under
 * `packages/runtime/src/materialize/` imports a guest-runtime package, a specific model SDK, the
 * policy-gate impl, or the cache impl directly — the engine depends ONLY on the `@ever-zero/core` seam
 * interfaces, the vendored `./contracts.js` design reference, sibling `./*.js` engine modules, and the
 * already-present structural-validation dep (`zod`) + `node:` builtins. Plus a behavioral assertion
 * that the L2 `runtime-validator.ts` reaches the runtime's OWN validator through its PUBLIC surface
 * only (`validate(built) -> ValidationReport`) — never by reimplementing or importing a runtime rule.
 *
 * This is the CON-001 / NFR-007 / Principle 8 honest-seam line in test form: the keystone seam stays
 * vendor-free so "even a code-shaped runtime is just an opt-in plugin" holds without the core engine
 * ever pulling in a concrete guest, model SDK, gate, or cache. Editing one module to import a forbidden
 * vendor turns this RED (the negative-control proof that the guard is not vacuous).
 *
 * FR/CON: CON-001 (the seam carries no vendor), NFR-007 (interfaces only; L2 via public surface),
 *   Principle 8 (modularity-first). tasks.md T042. Edge case / guardrail.
 */

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { adaptRuntimeValidator } from "../src/materialize/runtime-validator.js";
import type { BuiltArtifact, ValidationReport } from "@ever-zero/core";

const MATERIALIZE_SRC = fileURLToPath(new URL("../src/materialize/", import.meta.url));

/** Every `.ts` source file under `src/materialize/` (the audited surface). */
function materializeSourceFiles(): readonly string[] {
  return readdirSync(MATERIALIZE_SRC)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => `${MATERIALIZE_SRC}${name}`);
}

/**
 * Strip line (`// …`) and block (`/* … *\/`) comments so prose that happens to contain `from "x"` or
 * `import "x"` (e.g. a TODO discussing module spelling) is NOT mistaken for a real import. A coarse but
 * sufficient stripper for our own well-formed sources (no comment markers inside string literals here).
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

/**
 * Extract every module specifier the file imports / re-exports. Catches the three forms a forbidden
 * vendor could enter through (over the COMMENT-STRIPPED source):
 *  - `import ... from "x"` / `export ... from "x"` (named/default/namespace);
 *  - `import "x"` (a BARE side-effect import — the sneaky one, no `from` clause);
 *  - `import("x")` (a dynamic import).
 */
function importSpecifiers(source: string): readonly string[] {
  const code = stripComments(source);
  const specs: string[] = [];
  const fromRe = /\bfrom\s*["']([^"']+)["']/g;
  const sideEffectRe = /(?:^|\n)\s*import\s+["']([^"']+)["']/g;
  const dynRe = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const re of [fromRe, sideEffectRe, dynRe]) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(code)) !== null) specs.push(m[1]!);
  }
  return specs;
}

/**
 * The ONLY module specifiers the materialize engine is allowed to import:
 *  - the `@ever-zero/core` seam (the contract interfaces + `Untrusted`/`brandUntrusted`/`unwrap`);
 *  - sibling `./*.js` engine modules (the engine composes itself);
 *  - `node:` builtins (e.g. `node:crypto`, `node:fs` for nothing here — but builtins are not a vendor);
 *  - `zod` — the already-present STRUCTURAL validator (not a model SDK / guest / gate / cache).
 */
function isAllowedSpecifier(spec: string): boolean {
  if (spec === "@ever-zero/core") return true;
  if (spec.startsWith("./") || spec.startsWith("../")) return true;
  if (spec.startsWith("node:")) return true;
  if (spec === "zod") return true;
  return false;
}

/** Forbidden-vendor substrings — a model SDK, a known guest runtime, a policy-gate/cache impl. */
const FORBIDDEN_VENDOR = [
  "openai",
  "@anthropic",
  "anthropic",
  "langchain",
  "@ai-sdk",
  "ai-sdk",
  "eve",
  "opengap",
  "gitagent",
  "flue",
  "unstorage",
  "policy-gate-impl",
  "@ever-zero/plugin", // the token package — the engine depends on the core seam, never the plugin
];

/**
 * True when the specifier names the vendor. `eve` (the Eve guest runtime) must stand as its own word,
 * so this framework's own `@ever-zero/*` scope is not read as Eve; every other vendor is a substring.
 */
function namesVendor(lower: string, vendor: string): boolean {
  if (vendor === "eve") return /(^|[^a-z])eve([^a-z]|$)/.test(lower);
  return lower.includes(vendor);
}

describe("materialize engine — no-vendor audit (T042, CON-001/NFR-007/Principle 8)", () => {
  it("imports ONLY the @ever-zero/core seam, sibling ./ modules, node: builtins, and zod", () => {
    const offenders: string[] = [];
    for (const file of materializeSourceFiles()) {
      const source = readFileSync(file, "utf8");
      for (const spec of importSpecifiers(source)) {
        if (!isAllowedSpecifier(spec)) {
          offenders.push(`${file.split(/[\\/]/).pop()}: imports "${spec}"`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("imports NO guest-runtime package, model SDK, policy-gate impl, or cache impl (forbidden-vendor scan)", () => {
    const hits: string[] = [];
    for (const file of materializeSourceFiles()) {
      const source = readFileSync(file, "utf8");
      for (const spec of importSpecifiers(source)) {
        const lower = spec.toLowerCase();
        for (const vendor of FORBIDDEN_VENDOR) {
          if (namesVendor(lower, vendor)) hits.push(`${file.split(/[\\/]/).pop()}: imports forbidden "${spec}"`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it("audits the WHOLE subsystem — at least the known engine modules are covered (the guard is not empty)", () => {
    const names = materializeSourceFiles().map((f) => f.split(/[\\/]/).pop()!);
    // A non-empty audited surface, with the load-bearing modules present.
    expect(names.length).toBeGreaterThan(10);
    for (const required of ["driver.ts", "eval-gate.ts", "runtime-validator.ts", "cache.ts", "materialize-write.ts"]) {
      expect(names).toContain(required);
    }
  });

  it("the L2 runtime-validator reaches the target's OWN validator through its PUBLIC surface only (no reimplemented rule)", async () => {
    // The adapter ONLY forwards to the supplied public `validate(built) -> ValidationReport` — it
    // implements no validity rule of its own. Prove it forwards the call + normalizes the report.
    let received: readonly BuiltArtifact[] | undefined;
    const publicSurface = {
      async validate(built: readonly BuiltArtifact[]): Promise<ValidationReport> {
        received = built;
        return { ok: false, diagnostics: "E_FROM_TARGET_PUBLIC_VALIDATOR" };
      },
    };
    const adapter = adaptRuntimeValidator(publicSurface);
    const built: readonly BuiltArtifact[] = [];
    const result = await adapter.validate(built);
    // It forwarded to the public surface (received the call) and surfaced the target's own verdict verbatim.
    expect(received).toBe(built);
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toBe("E_FROM_TARGET_PUBLIC_VALIDATOR");
    expect(result.layer).toBe("runtime-validate");
  });

  it("an ABSENT target validator is an always-ok adapter (a target may have nothing of its own to check)", async () => {
    const adapter = adaptRuntimeValidator(undefined);
    const result = await adapter.validate([]);
    expect(result.ok).toBe(true);
    expect(result.layer).toBe("runtime-validate");
  });
});
