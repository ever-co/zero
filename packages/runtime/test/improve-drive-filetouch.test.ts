/**
 * improve/loop/drive.ts — the post-loop `file-touch` ceiling attribution.
 *
 * After the bounded review→gate loop exhausts its iteration budget WITHOUT clearing the eval bar
 * (`stoppedBy` still the generic `'budget'`), `driveLoop` attributes the bound to the TIGHTER explicit
 * ceiling: if `maxFileTouches` was hit it reports `'file-touch'` (NFR-004/FR-028 — a traced stop, never
 * silent). The existing suite covers the IN-loop tool-call breach + the eval-bar stop; this drives the
 * file-touch attribution arm:
 *
 *   - inject a Reviewer that returns EXACTLY `maxFileTouches` candidates, and a gate that BLOCKS every
 *     one (so the eval-bar stop never fires) → the loop runs to `maxIterations === maxFileTouches`,
 *     each iteration spends one file touch, and `fileTouches >= maxFileTouches` at the end → the
 *     post-loop check reports `'file-touch'`. `maxToolCalls` is set HIGH so the tool-call arm is not
 *     the tighter bound (proving the file-touch branch, not the tool-call one).
 *
 * All injected doubles — no fs, no model, no network.
 */

import { describe, it, expect } from "vitest";
import { driveLoop } from "../src/improve/loop/drive.js";
import { DefaultAutonomyPolicy } from "../src/improve/loop/autonomy.js";
import type {
  AutonomyPolicy,
  EvalGate,
  EvalGateResult,
  ImprovementProposal,
  LoopSignals,
  Observer,
  Reviewer,
} from "../src/improve/loop/contracts.js";

/** A delivery-only proposal double for a route (a pure-delivery write-set, so no guard rejection). */
function proposalFor(route: string): ImprovementProposal {
  return {
    prRef: `review/promote-${route.replace(/\//g, "_")}`,
    action: "promote",
    route,
    writes: ["ever.yml#cache"],
    justification: {
      before: [{ scenario: `${route} (observed)`, score: 0.5 }],
      // an after-floor BELOW any plausible evalBar so the eval-bar stop never fires.
      after: [{ scenario: `${route} (proposed)`, score: 0.5 }],
      note: "promote",
    },
    preview: { url: `https://preview.local/${route}`, immutable: true, review: { humanHtml: "", agentDiff: "" } },
    status: "proposed",
  };
}

describe("driveLoop — post-loop file-touch ceiling attribution (NFR-004/FR-028)", () => {
  it("attributes the bound to 'file-touch' when maxFileTouches is the tighter exhausted ceiling", async () => {
    const signals: LoopSignals = {
      traffic: { path: ".ever/traffic/", routes: [] },
      evals: { path: ".ever/evals/", scores: [] },
      traces: [],
    };
    const observer: Observer = { observe: async () => signals };
    // exactly TWO candidates so maxIterations === min(maxFileTouches=2, candidates=2) === 2.
    const reviewer: Reviewer = { review: async () => [proposalFor("/a"), proposalFor("/b")] };
    // a gate that BLOCKS every proposal → verdict.result !== 'pass' → the eval-bar stop never fires,
    // so the loop runs all the way to maxIterations and exits with stoppedBy still 'budget'.
    const blockingGate: EvalGate = {
      async evaluate(): Promise<EvalGateResult> {
        return { goldenSnapshotDiff: [], faithfulnessRegressed: true, policyRegressed: false, result: "block" };
      },
    };
    const autonomy: AutonomyPolicy = new DefaultAutonomyPolicy();

    const run = await driveLoop("/unused", "exhaust the file-touch budget", {
      observer,
      reviewer,
      gate: blockingGate,
      autonomy,
      // maxFileTouches is the tighter ceiling; maxToolCalls is HIGH so it is NOT the bound reported.
      budget: { evalBar: 1, maxFileTouches: 2, maxToolCalls: 99 },
    });

    // the loop ran both iterations (each gated + blocked), spending both file touches.
    expect(run.iterations).toBe(2);
    expect(run.proposals).toHaveLength(2);
    expect(run.proposals.every((p) => p.gate.result === "block")).toBe(true);
    // the bound is attributed to the file-touch ceiling (the tighter explicit cap), NOT tool-calls.
    expect(run.stoppedBy).toBe("file-touch");
    // no production mutation (default autonomy never auto-merges).
    expect(run.mutatedProduction).toBe(false);
  });
});
