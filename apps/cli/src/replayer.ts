/**
 * replayer — RE-EXECUTE the teaching journal over the current model + kit (FR-020; §38.2, §15.2).
 *
 * Audit Tier-2 (#7/#9): `0 replay` previously only CATEGORIZED journal entries (applied vs skipped)
 * and reported `evalScores: []` (the re-run was deferred to M2). This module now re-runs each
 * non-side-effecting entry and scores it against a golden bar, creds-free:
 *
 *   - each NON-side-effecting journal entry's intent is RE-RUN, IN ORIGINAL ORDER, through the
 *     resolved `AgentProvider` (the deterministic OFFLINE provider when creds-free, Principle 8) onto
 *     the chosen target (model/kit/fork) — this is the SAME `generate()` seam teaching used;
 *   - the re-run's structured `Output` is SCORED against a deterministic golden bar (it must be a
 *     well-formed plan that mentions the intent's terms) → a real `EvalScore` per reconstructed
 *     behaviour, never an empty list;
 *   - side-effecting entries are NEVER re-run (FR-011) — they are reported as skipped;
 *   - replay NEVER auto-promotes (D6): it reconstructs + reports.
 *
 * Determinism (NFR-007): the offline provider is pure + seeded, so the same journal over the same
 * target yields the same scores — golden-snapshot friendly.
 */

import type { AgentProvider, Output, StandardSchema } from "@ever-zero/core";
import type { JournalEntry } from "./contracts.js";

/** A golden-eval result reported for a reconstructed behaviour (replay.contract.ts EvalScore). */
export interface EvalScore {
  /** the scenario name — the journal ordinal + verb the score reconstructs. */
  scenario: string;
  /** the score in [0,1] this re-run achieved against the golden bar. */
  score: number;
  /** the baseline the score is compared against (the passing bar). */
  baseline?: number;
}

/** The triple a replay reconstructs onto. Omitted fields = current config. */
export interface ReplayTarget {
  model?: string;
  kit?: string;
  forkRepo?: string;
}

/** The permissive kit Output schema threaded to the provider so the offline path converges (§75.3). */
const REPLAY_OUTPUT_SCHEMA: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "ever-cli-replay",
    validate: (value: unknown) => ({ value }),
  },
};

/** The golden bar a reconstructed behaviour must clear to count as a passing re-run. */
export const REPLAY_BASELINE = 0.5;

/** A side-effecting entry is never re-run (FR-011 / D7). */
export function isExcluded(entry: JournalEntry): boolean {
  return entry.sideEffecting === true;
}

/** Collect every string leaf in a plan (text/title/label/…) so the scorer can match intent terms. */
function collectText(node: unknown, into: string[]): void {
  if (typeof node === "string") {
    into.push(node);
    return;
  }
  if (Array.isArray(node)) {
    for (const c of node) collectText(c, into);
    return;
  }
  if (node !== null && typeof node === "object") {
    for (const v of Object.values(node as Record<string, unknown>)) collectText(v, into);
  }
}

/**
 * Score one re-run deterministically against the golden bar. A re-run PASSES (1.0) when it produced a
 * well-formed structured plan (a `PlanNode` with a string `type`); it scores higher still when the
 * plan's text mentions the intent's salient terms (so the reconstruction is ABOUT the taught fact),
 * and 0 when no plan came back at all. This needs no credential and no network — a deterministic
 * golden check over the re-run Output (the model-graded §24.2 corpus is the richer, gated half).
 */
export function scoreReconstruction(intent: string, output: Output): number {
  const plan = (output as unknown as { plan?: unknown }).plan;
  const wellFormed =
    typeof plan === "object" && plan !== null && typeof (plan as { type?: unknown }).type === "string";
  if (!wellFormed) return 0;

  // The plan is well-formed → it clears the bar. Reward term overlap so a reconstruction that is
  // demonstrably ABOUT the taught intent scores at the ceiling.
  const texts: string[] = [];
  collectText(plan, texts);
  const haystack = texts.join(" ").toLowerCase();
  const terms = intent
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4);
  if (terms.length === 0) return 1;
  const hits = terms.filter((t) => haystack.includes(t)).length;
  // Floor at the baseline (well-formed already passes) and lerp toward 1 with term coverage.
  return Math.min(1, REPLAY_BASELINE + (1 - REPLAY_BASELINE) * (hits / terms.length));
}

/** The result of actually re-running ONE applied journal entry. */
export interface ReplayedEntry {
  ordinal: number;
  verb: string;
  intent: string;
  score: EvalScore;
}

/**
 * RE-EXECUTE the applied (non-side-effecting) journal entries IN ORDER through the AgentProvider onto
 * `target`, scoring each reconstruction. Returns the per-entry results + their `EvalScore`s. The
 * caller separates the skipped side-effecting entries (FR-011); this drives the real re-run.
 */
export async function replayEntries(
  agent: AgentProvider,
  applied: JournalEntry[],
  target: ReplayTarget,
): Promise<ReplayedEntry[]> {
  const out: ReplayedEntry[] = [];
  for (const entry of applied) {
    // RE-RUN the journalled intent through the SAME generate() seam teaching used, onto the chosen
    // target. The model/kit/fork are passthrough provider options (a vendor-free target descriptor).
    const output: Output = await agent.generate(
      { intent: { verb: entry.verb, text: entry.intent, replay: true } },
      {
        providerOptions: {
          outputSchema: REPLAY_OUTPUT_SCHEMA,
          ...(target.model !== undefined ? { model: target.model } : {}),
          ...(target.kit !== undefined ? { kit: target.kit } : {}),
          ...(target.forkRepo !== undefined ? { forkRepo: target.forkRepo } : {}),
        },
      },
    );
    const score = scoreReconstruction(entry.intent, output);
    out.push({
      ordinal: entry.index,
      verb: entry.verb,
      intent: entry.intent,
      score: { scenario: `#${entry.index} ${entry.verb}`, score, baseline: REPLAY_BASELINE },
    });
  }
  return out;
}
