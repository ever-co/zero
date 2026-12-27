/**
 * @ever-zero/plugin-self-building — ground-check: "can the real grounding data answer this?" (FR-005).
 *
 * THE decisive evaluation (§8.1): run the cluster's candidate intent against the ACTUAL grounding
 * data via the existing retrieval path, and have the faithfulness judge score whether the data can
 * answer it. The boolean outcome is the load-bearing guardrail (plan "Complexity & Risks"):
 *   - retrieval returns refs AND faithfulness >= floor ⇒ viable (→ a route proposal, FR-006).
 *   - retrieval empty, OR faithfulness < floor ⇒ unviable (→ a content gap, never a page; FR-007).
 *
 * This feature CONSUMES grounding (Principle 5) + the faithfulness judge (§9.1 / 017-eval-harnesses)
 * — it does NOT reimplement them. They are injected seams.
 *
 * Fail-CLOSED hardening: the grounding path / judge are INJECTED seams that may be real, fallible
 * backends. If `retrieve` throws or returns a non-array, or the judge throws or returns a non-finite
 * score, the check resolves to UNVIABLE (a content gap) rather than rejecting the run — the anti-thin
 * -page guardrail must never let an error become a shipped page (FR-007/017), and a failed grounding
 * pass is exactly "we couldn't establish the data can answer this".
 */

import type {
  DemandCluster,
  EvalHarness,
  GroundingCheck,
  GroundingPath,
} from '../contracts.js';

export interface GroundCheckDeps {
  grounding: GroundingPath;
  evals: EvalHarness;
  /** The faithfulness floor (§8.1, FR-017). At/above ⇒ viable; below ⇒ degrade to a gap. */
  faithfulnessFloor: number;
}

/** Retrieve grounding refs, treating any error / non-array result as "no backing data" (fail-closed). */
async function safeRetrieve(grounding: GroundingPath, query: string): Promise<readonly unknown[]> {
  try {
    const refs = await grounding.retrieve(query);
    return Array.isArray(refs) ? refs : [];
  } catch {
    // A retrieval failure is indistinguishable from "no data can back this" for the guardrail's
    // purposes — degrade to a content gap, never let the error surface as a shipped page (FR-007).
    return [];
  }
}

/** Judge faithfulness, treating any error / non-finite score as 0 (fail-closed below any floor). */
async function safeJudge(
  evals: EvalHarness,
  query: string,
  refs: readonly unknown[],
): Promise<number> {
  try {
    const score = await evals.judgeFaithfulness(query, refs);
    return Number.isFinite(score) ? score : 0;
  } catch {
    return 0;
  }
}

/**
 * Ground-check one cluster. Retrieves grounding refs for the candidate intent; if none come back
 * the data cannot answer it (no-backing-data → unviable). Otherwise the faithfulness judge scores
 * the intent against the refs; below the floor is also unviable (below-faithfulness-floor). A
 * viable check carries the grounding query (provenance) and the score.
 *
 * @param cluster the demand cluster whose candidate intent is checked against the grounding data
 * @param deps    the injected grounding path + eval judge + the faithfulness floor
 */
export async function groundCheckCluster(
  cluster: DemandCluster,
  deps: GroundCheckDeps,
): Promise<GroundingCheck> {
  const groundingQuery = cluster.candidateIntent;
  const refs = await safeRetrieve(deps.grounding, groundingQuery);

  // No backing data at all — the data demonstrably cannot answer this intent (FR-007).
  if (refs.length === 0) {
    return { cluster, canAnswerFaithfully: false };
  }

  // Data exists — let the faithfulness judge decide if it can answer the intent FAITHFULLY (§9.1).
  const faithfulness = await safeJudge(deps.evals, groundingQuery, refs);
  if (faithfulness < deps.faithfulnessFloor) {
    // Real demand, thin data — degrades to a content gap, never a shipped thin page (FR-017).
    return { cluster, canAnswerFaithfully: false, faithfulness };
  }

  return {
    cluster,
    canAnswerFaithfully: true,
    groundingQuery,
    faithfulness,
  };
}
