/**
 * create-ever-zero — the scaffolder orchestrator (contract `cli-surface.md §1`, FR-001/FR-003).
 *
 * Runs prompts → seed → `scaffold()` → the verbatim success line. Bare `0` in an empty dir reaches
 * the same `scaffold()` (FR-009) via the shared on-ramp engine, so the two cannot drift (D10).
 */

import { relative } from "node:path";
import { runOnboarding } from "./prompts.js";
import { scaffold } from "./onramp/index.js";
import type { OnRampResult, ScaffoldOnboardingInputs } from "./onramp/index.js";
import type { OnRampDeps } from "./onramp/scaffold.js";

export interface RunScaffolderOptions extends OnRampDeps {
  /** From `npx create-ever-zero <name>` — pre-fills the name prompt. */
  name?: string;
  /** Skip the TTY and use documented defaults (CI / tests). */
  nonInteractive?: boolean;
  /** Pre-collected inputs (tests / bare `0` adapter) — bypasses prompts entirely. */
  inputs?: ScaffoldOnboardingInputs;
  /** Override the target directory (defaults to `<cwd>/<name>`). */
  targetDir?: string;
  /** Sink for the success line (defaults to `console.log`). */
  log?: (line: string) => void;
}

/**
 * Drive the full scaffold on-ramp and return the result. Pure of process side effects except the
 * file writes/commit performed by `scaffold()` and the success line emitted via `log`.
 */
export async function runScaffolder(opts: RunScaffolderOptions = {}): Promise<OnRampResult> {
  const log = opts.log ?? ((line: string) => console.log(line));

  const inputs =
    opts.inputs ??
    (await runOnboarding({
      ...(opts.name !== undefined ? { defaultName: opts.name } : {}),
      ...(opts.nonInteractive !== undefined ? { nonInteractive: opts.nonInteractive } : {}),
    }));

  const result = await scaffold(inputs, {
    ...(opts.targetDir !== undefined ? { targetDir: opts.targetDir } : {}),
    ...(opts.git !== undefined ? { git: opts.git } : {}),
    ...(opts.author !== undefined ? { author: opts.author } : {}),
  });

  // §71.1 verbatim: "✓ created <name>/ · ever.yml + .ever/ committed"
  const shown = relative(process.cwd(), result.root) || inputs.name;
  log(`✓ created ${shown}/  ·  ever.yml + .ever/  committed`);

  return result;
}
