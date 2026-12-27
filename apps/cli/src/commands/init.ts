/**
 * `0 init` — initialize Ever Zero in place in the current repo (FR-024, FR-025, FR-016; §24.7, §71.2).
 *
 * Routes to the SAME create-only in-place writer as the standalone on-ramp and the bare-`0`
 * detected-app choice (a): the engine `initInPlace()` from `create-ever-zero` (FR-025/FR-038). That writer
 * adds ONLY `.ever/` (the full skeleton: instructions.md + state.json + kit/ + journal/ + evals/) and a
 * root `ever.yml` to THIS repo, never edits or deletes a pre-existing file (NFR-004), and lands the
 * change as ONE reviewable commit through the injected GitProvider seam. Converging on one writer is
 * what makes `0 init` and bare-`0` choice (a) produce the IDENTICAL result (they cannot diverge). The
 * CLI never writes a component (Principle 1).
 *
 * Idempotent (CL-2): an already-initialized repo (`ever.yml` + `.ever/`) is left untouched and reports
 * "already an Ever Zero repo" rather than re-running the writer.
 */

import { initInPlace } from "create-ever-zero";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";

/**
 * The two verbatim in-place success lines (§71.2; contracts/cli-surface.md §3; FR-016). Kept as a
 * named constant so the exact wording lives in one place and the acceptance test can assert it.
 */
export const IN_PLACE_SUCCESS_REPORT: readonly string[] = [
  "+ added .ever/ + ever.yml to THIS repo · your app untouched",
  "✓ Ever Zero now renders alongside what you have",
];

export default class Init extends EverCommand {
  static override summary = "Initialize Ever Zero in place in the current repo.";
  static override description =
    "Adds the full .ever/ skeleton (instructions.md + state.json + kit/ + journal/ + evals/) and a " +
    "root ever.yml to THIS repo as ONE reviewable commit, leaving any existing app untouched " +
    "(NFR-004). Routes through the same engine initInPlace() writer as bare-`0` choice (a) so the two " +
    "paths cannot diverge (FR-025). Idempotent: an already-initialized repo is left untouched. The " +
    "CLI never writes a component (FR-024).";
  static override examples = ["0 init"];

  protected override requiresBoot = false; // there is no kernel to boot before init.

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    if (ctx.isEverRepo) {
      return this.ok({ phase: "init", already: true, note: "this is already an Ever Zero repo" });
    }
    // Route to the SAME create-only in-place writer as the standalone on-ramp + bare-`0` choice (a):
    // the engine `initInPlace()` writes the full `.ever/` skeleton + a root `ever.yml` and lands them
    // as one commit through the GitProvider seam (FR-025/FR-038, non-destructive per NFR-004).
    const result = await initInPlace(ctx.cwd);
    // Report the paths RELATIVE to the repo root so the machine output is portable (the engine returns
    // absolute paths). The set is the exact non-destructiveness witness (NFR-004; OnRampResult).
    const created = result.createdPaths.map((abs) => toRepoRelative(ctx.cwd, abs));
    return this.ok({
      phase: "init",
      created,
      configPath: toRepoRelative(ctx.cwd, result.configPath),
      inPlace: true,
      // The engine landed the skeleton + ever.yml as ONE reviewable commit through the GitProvider
      // seam (OnRampResult.committed is always true).
      committed: result.committed,
      // The verbatim §71.2 success lines (FR-016) — surfaced so `0 init` reports that Ever Zero renders
      // alongside the existing app, identical to bare-`0` choice (a).
      report: IN_PLACE_SUCCESS_REPORT,
    });
  }
}

/** Make an absolute path relative to the repo root using POSIX separators (portable machine output). */
function toRepoRelative(root: string, abs: string): string {
  const norm = (p: string): string => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const r = norm(root);
  const a = norm(abs);
  return a.startsWith(r + "/") ? a.slice(r.length + 1) : a;
}
