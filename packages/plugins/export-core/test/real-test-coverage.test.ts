/**
 * @ever-zero/export-core — T043 real-test-coverage.test.ts (TDD: written to FAIL first).
 *
 * Role: the per-adapter REAL-test coverage GATE (NFR-010; CLAUDE.md "Creds-free by design"). For each
 * of the eight `@ever-zero/export-*` adapters it asserts the adapter ships BOTH halves of the honest test
 * matrix:
 *   - a CREDS-FREE deterministic-export suite (export-deterministic.test.ts) — the export is validated
 *     against the target's public format + the emitted fidelity report, and it runs GREEN with NO
 *     credentials/network/secrets (the default CI path);
 *   - a CRED-GATED live-validator suite (live-validator.test.ts) that SKIPS CLEANLY when the target's
 *     tooling/credential is absent (a `*.skipIf(!HAVE_*)` guard) — it NEVER fails offline and NEVER
 *     fabricates an always-ok result; when a real validator/credential is present it exercises the
 *     framework's OWN public surface (037's L2), honest about the reduced floor when absent.
 *
 * This guard is a STATIC audit (it reads the adapter test directories — it does not run the live
 * suites), so it stays creds-free and deterministic itself.
 *
 * FR/CON: NFR-010 (REAL tests, creds-free green + cred-gated clean skip), FR-009 (validated against
 *   the public format + fidelity report), Principle 5 (no fabricated validator). Guardrail.
 */

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const pluginsDir = join(here, "..", "..");

const TARGETS: readonly string[] = [
  "claude-code",
  "openai",
  "gemini",
  "crewai",
  "cursor",
  "copilot",
  "codex",
  "github",
];

function testFile(target: string, name: string): string {
  return join(pluginsDir, `export-${target}`, "test", name);
}

describe("export family — per-adapter REAL-test coverage gate (creds-free + cred-gated skip)", () => {
  for (const target of TARGETS) {
    describe(`export-${target}`, () => {
      it("ships a creds-free deterministic-export suite", () => {
        expect(existsSync(testFile(target, "export-deterministic.test.ts"))).toBe(true);
      });

      it("ships a cred-gated live-validator suite", () => {
        expect(existsSync(testFile(target, "live-validator.test.ts"))).toBe(true);
      });

      it("the live-validator suite skips cleanly when the credential/tooling is absent (skipIf guard)", () => {
        const src = readFileSync(testFile(target, "live-validator.test.ts"), "utf8");
        // It MUST gate the live case behind a skipIf (never run unconditionally offline)…
        expect(/\.skipIf\(/.test(src)).toBe(true);
        // …keyed on an absence flag derived from a credential/tooling probe via process.env…
        expect(/\.skipIf\(\s*!(?:HAVE_|HAS_)/.test(src)).toBe(true);
        expect(/process\.env\./.test(src)).toBe(true);
        // …and it MUST carry an always-on, creds-free assertion of the honest floor (the absent L2
        // hook) so it proves the honest gate even with NO credential (Principle 5; never a faked stub).
        expect(/toBeUndefined\(\)/.test(src)).toBe(true);
      });
    });
  }
});
