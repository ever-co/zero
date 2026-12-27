/**
 * loop-driver — DRIVE the bounded self-improvement loop to a bound (FR-017, NFR-004; §38.2, §76.5).
 *
 * Audit Tier-2 (#7/#9): `0 loop` previously validated the LoopBudget then returned `proposals: []`
 * (the loop body was deferred to M2). This module now makes the loop REAL, creds-free:
 *
 *   observe → propose → gate, ITERATED until a bound is hit:
 *     - OBSERVE: read the goal + the data repo's current routes/content (the cheap, no-model scan).
 *     - PROPOSE: ask the resolved `AgentProvider` (the deterministic OFFLINE provider when creds-free,
 *       Principle 8) for a structured improvement Output toward the goal; lower it to a reviewable
 *       PROPOSAL (a target route + a human-readable summary). This is the SAME generate() seam.
 *     - GATE: every proposal is a REVIEWABLE candidate — the loop NEVER auto-promotes (FR-030). A
 *       proposal that clears the eval bar is marked `accepted`; the run STOPS once enough proposals
 *       clear the bar, or a ceiling (tool-calls / file-touches) is reached — a TRACED stop, never
 *       silent (NFR-004).
 *
 * The loop is BOUNDED so it can never thrash: each iteration consumes one tool call (the propose
 * step) and at most one file touch (the proposed target). It stops on the FIRST of: the eval bar met,
 * the tool-call ceiling, the file-touch ceiling. `stoppedBy` names the bound that ended it.
 */

import type { AgentProvider, Output, StandardSchema } from "@ever-zero/core";
import type { LoopBudget, LoopStop } from "./contracts.js";
import { failedLoopDimensions } from "./loop-budget.js";
import { planRoutes } from "./ops/plan.js";

/** The permissive kit Output schema threaded to the provider so the offline path converges (§75.3). */
const LOOP_OUTPUT_SCHEMA: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "ever-cli-loop",
    validate: (value: unknown) => ({ value }),
  },
};

/** One reviewable proposal the loop produced toward the goal (never auto-promoted, FR-030). */
export interface LoopProposal {
  /** the loop iteration that produced it (0-based). */
  iteration: number;
  /** the route the proposed change targets (an existing route, or "/" for a new page). */
  route: string;
  /** a human-readable summary of the proposed change (lowered from the model Output). */
  summary: string;
  /** the eval score this proposal achieved against the goal's bar, in [0,1]. */
  score: number;
  /** true iff `score >= budget.evalBar` — the proposal CLEARS the bar (still reviewable, not promoted). */
  accepted: boolean;
}

/** The result of driving the loop to a bound. */
export interface LoopRun {
  goal: string;
  budget: LoopBudget;
  proposals: LoopProposal[];
  /** the bound that ended the run — a TRACED stop, never silent (NFR-004). */
  stoppedBy: LoopStop;
  /** how many iterations actually ran. */
  iterations: number;
}

/** Collect every string leaf in a plan so a proposal summary can be lowered from the Output. */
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

/** Lower a structured Output to a reviewable proposal summary + a deterministic score in [0,1]. */
export function lowerProposal(goal: string, output: Output): { summary: string; score: number } {
  const plan = (output as unknown as { plan?: unknown }).plan;
  const wellFormed =
    typeof plan === "object" && plan !== null && typeof (plan as { type?: unknown }).type === "string";
  if (!wellFormed) return { summary: "(no proposal generated)", score: 0 };

  const texts: string[] = [];
  collectText(plan, texts);
  const summary = texts.filter((t) => t.trim().length > 0).join(" ").slice(0, 200) || `proposal toward: ${goal}`;

  // Deterministic score: a well-formed proposal passes the floor; goal-term overlap raises it so a
  // proposal demonstrably ABOUT the goal scores at the ceiling (the model-graded eval is the gated half).
  const haystack = texts.join(" ").toLowerCase();
  const terms = goal
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4);
  const floor = 0.6;
  if (terms.length === 0) return { summary, score: 1 };
  const hits = terms.filter((t) => haystack.includes(t)).length;
  return { summary, score: Math.min(1, floor + (1 - floor) * (hits / terms.length)) };
}

/**
 * DRIVE the observe→propose→gate loop toward `goal`, bounded by `budget`. Each iteration asks the
 * AgentProvider for one improvement Output (one tool call) targeting one route (one file touch), then
 * gates it: a proposal that clears `budget.evalBar` is `accepted`. The run STOPS on the FIRST of: a
 * proposal clears the bar; the tool-call ceiling; the file-touch ceiling. Returns the REAL proposals
 * + the bound that ended it. Never auto-promotes (FR-030).
 */
export async function driveLoop(
  cwd: string,
  agent: AgentProvider,
  goal: string,
  budget: LoopBudget,
): Promise<LoopRun> {
  // OBSERVE: the cheap, no-model content scan — the routes the loop may target (a new page is "/").
  const routes = await planRoutes(cwd);
  const targets = routes.length > 0 ? routes.map((r) => r.route) : ["/"];

  // The bounds: an explicit ceiling caps the run; a hard safety cap keeps it finite when only the
  // eval bar is set (the budget always carries the eval bar; at least one ceiling is required upstream).
  const HARD_CAP = 20;
  const toolCap = budget.toolCallCeiling ?? HARD_CAP;
  const fileCap = budget.fileTouchCeiling ?? HARD_CAP;
  const maxIterations = Math.max(1, Math.min(toolCap, fileCap, HARD_CAP));

  const proposals: LoopProposal[] = [];
  let stoppedBy: LoopStop = "tool-calls";
  let toolCalls = 0;
  let fileTouches = 0;

  for (let i = 0; i < maxIterations; i++) {
    // Ceiling checks BEFORE the next iteration's work — a cap hit is a TRACED stop (NFR-004).
    // Decided through the SHARED `@ever-zero/core` budget evaluator (G-1, FR-017): the loop and the
    // trajectory harness gate on the SAME dimensions, so an over-spend is judged identically. We
    // evaluate the PROJECTED spend of the next iteration (each costs one tool call + one file touch),
    // so the loop stops BEFORE blowing a ceiling — `actual+1 <= ceiling` is the same boundary the old
    // `current >= ceiling` pre-check had, now expressed via the shared `actual <= ceiling` evaluator.
    // The first blown dimension (canonical order: toolCalls before filesTouched) names the stop.
    const blown = failedLoopDimensions({ toolCalls: toolCalls + 1, filesTouched: fileTouches + 1 }, budget);
    if (blown.length > 0) {
      stoppedBy = blown[0] === "filesTouched" ? "file-touch" : "tool-calls";
      break;
    }

    const route = targets[i % targets.length]!;
    // PROPOSE: one generate() call (one tool call) toward the goal, scoped to one route (one touch).
    const output: Output = await agent.generate(
      { intent: { kind: "loop-propose", goal, route, iteration: i } },
      { providerOptions: { outputSchema: LOOP_OUTPUT_SCHEMA, goal, route } },
    );
    toolCalls += 1;
    fileTouches += 1;

    const { summary, score } = lowerProposal(goal, output);
    const accepted = score >= budget.evalBar;
    proposals.push({ iteration: i, route, summary, score, accepted });

    // GATE: stop once a proposal CLEARS the eval bar — the bar is met (a traced stop). The accepted
    // proposal remains a reviewable candidate; the loop never auto-promotes (FR-030).
    if (accepted) {
      stoppedBy = "eval-bar";
      break;
    }
  }

  // If we exhausted the iteration budget without clearing the bar, the bound that ended it is the
  // tighter ceiling (or the hard cap presenting as a budget stop). Decided via the SAME shared
  // evaluator + the SAME projected-next-iteration boundary as the in-loop check (G-1): the dimension
  // a further iteration WOULD blow is the one that bounded the run.
  if (proposals.length === maxIterations && !proposals.some((p) => p.accepted)) {
    const blown = failedLoopDimensions({ toolCalls: toolCalls + 1, filesTouched: fileTouches + 1 }, budget);
    if (blown.includes("filesTouched")) stoppedBy = "file-touch";
    else if (blown.includes("toolCalls")) stoppedBy = "tool-calls";
    else stoppedBy = "budget";
  }

  return { goal, budget, proposals, stoppedBy, iterations: proposals.length };
}
