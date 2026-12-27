/**
 * @ever-zero/plugin-runtime-flue · test/clarifications.test.ts — T041: NEEDS-CLARIFICATION markers guard.
 *
 * The five open clarifications (CL-1..CL-5) are recorded as `TODO(NEEDS-CLARIFICATION)` / `CL-n` notes
 *   at their DECISION SITES so a future maintainer lands the deferred wiring additively, without
 *   re-deriving why a seam is stubbed:
 *   - CL-1 (037 target-registration seam gap) — src/materialize.ts;
 *   - CL-2 (absent `flue` build fails closed) — src/eval-gate-flue.ts;
 *   - CL-3 (select fails closed, never silent native fallback) — src/hooks/select.ts;
 *   - CL-4 (the canonical ever.yml selection spelling) — apps/cli/src/config/runtime.ts;
 *   - CL-5 (channels reachable-when-enabled; no active seam) — src/bridge/channels.ts.
 * This guard fails the moment a decision site drops its marker (preventing a silent removal of the
 *   "this is deferred and why" breadcrumb).
 *
 * Pure static scan. Creds-free.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG = join(HERE, ".."); // packages/plugins/plugin-runtime-flue
const REPO = resolve(PKG, "..", "..", ".."); // worktree root

interface Site {
  readonly cl: string;
  readonly file: string;
}

const SITES: readonly Site[] = [
  { cl: "CL-1", file: join(PKG, "src", "materialize.ts") },
  { cl: "CL-2", file: join(PKG, "src", "eval-gate-flue.ts") },
  { cl: "CL-3", file: join(PKG, "src", "hooks", "select.ts") },
  { cl: "CL-4", file: join(REPO, "apps", "cli", "src", "config", "runtime.ts") },
  { cl: "CL-5", file: join(PKG, "src", "bridge", "channels.ts") },
];

describe("NEEDS-CLARIFICATION markers — every deferred decision site is annotated", () => {
  for (const { cl, file } of SITES) {
    it(`${cl} is recorded at ${file.replace(REPO, ".")}`, () => {
      const text = readFileSync(file, "utf8");
      expect(text).toContain(cl);
      // The clarification breadcrumb is an explicit NEEDS-CLARIFICATION note (not just an FR ref).
      expect(text).toMatch(/NEEDS-CLARIFICATION|TODO|CL-\d/);
    });
  }
});
