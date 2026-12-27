/**
 * @ever-zero/runtime · improve/loop — REAL, creds-free drive of the 013-self-improvement loop (M2).
 *
 * Drives the ACTUAL code path the `0 review` / `0 loop` surfaces consume (the canonical runtime
 * pipeline in packages/runtime/src/improve/loop/), with injected doubles + on-disk fixtures — NO
 * model, NO network, NO real git. It proves the load-bearing invariants the contract names
 * (improvement-loop.contract.ts, §52 Table 26, §76.4):
 *
 *   - OBSERVE (FR-014): {@link FsObserver}.observe() folds the committed `.ever/traffic|evals|traces`
 *     fixtures into the EXACT {@link LoopSignals} (per-route SHARE normalised, eval scores flattened,
 *     trace refs lowered) — a missing dir is a vacuous read, never an error.
 *   - REVIEW (FR-015/016/017/018): {@link DeliveryReviewer} emits ≥1 DELIVERY-ONLY proposal (write-set
 *     ⊆ {@link DeliveryWriteTarget}) AND its write-set GUARD rejects a synthetic content-touching write
 *     NON-VACUOUSLY (the guard bites on a `content/…` write — it does not slip through).
 *   - GATE (FR-022/023): {@link DeliveryEvalGate} BLOCKS a golden-regressing proposal and PASSES a clean
 *     one (a regression blocks the PR, not users).
 *   - PROMOTE/ROLLBACK (FR-024/025/026): {@link AliasPromoter} records the data/model/kit triple on
 *     promote and PINS the prior triple on rollback with `rebuilt:false` (no rebuild — alias re-point).
 *   - AUTONOMY (FR-027/D9): {@link DefaultAutonomyPolicy} defaults `human-approved` (a gated-pass
 *     proposal never auto-merges until a route earns it under an operator bar).
 *   - The assembled {@link driveLoop} / {@link runReview} bounded drive: a BOUNDED run produces gated
 *     DELIVERY-ONLY proposals and STOPS by `eval-bar` | `budget` ceiling — a TRACED stop (NFR-004) —
 *     and NEVER mutates production under the default human-approved autonomy.
 *
 * The injected "model" is the {@link RationaleSource} seam (a creds-free deterministic note here; a
 * live model leg implements the SAME seam, gated by the caller) + a mock {@link AgentProvider}-shaped
 * proposer fed through the reviewer's {@link DeliveryReviewer.guard} choke point — exactly the seam a
 * model-backed reviewer would feed, proving the guard defends an ARBITRARY proposed write-set.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  FsObserver,
  observeLoopSignals as observeSignals,
  DeliveryReviewer,
  assertDeliveryOnly,
  DeliveryEvalGate,
  AliasPromoter,
  inMemoryPromoterSeams,
  DefaultAutonomyPolicy,
  LoopBudgetGuard,
  // The assembled drive is re-exported from the runtime barrel under the `*Improve*` aliases (the
  // runtime already owns an unrelated durable-job `driveLoop`); these are the canonical surfaces the
  // CLI drivers consume.
  driveImproveLoop as driveLoop,
  runImproveReview as runReview,
  DELIVERY_WRITE_TARGETS,
  HARD_ITERATION_CAP,
} from "../src/index.js";
import type {
  AutonomyPolicy,
  DataModelKitTriple,
  EvalGateResult,
  ImprovementProposal,
  LoopSignals,
  Promoter,
  RationaleSource,
} from "../src/index.js";

/* -------------------------------------------------------------------------- */
/* Fixtures — seed the committed `.ever/{traffic,evals,traces}` signal sources  */
/* -------------------------------------------------------------------------- */

/** Write a JSON signal file under `.ever/<sub>/` of the fixture repo. */
async function writeSignal(root: string, sub: string, file: string, body: unknown): Promise<void> {
  const dir = path.join(root, ".ever", sub);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, file), JSON.stringify(body), "utf8");
}

/**
 * Seed a fixture repo with three routes' worth of committed signals (the SHAPE the 012 traffic rollup
 * + the eval surfaces + the trace writer already emit):
 *   - `/pricing` — HOT (60% share), LOW eval (0.6 < floor) → warrants a DISTILL.
 *   - `/checkout` — HOT (36% share), healthy eval but ERRORS observed → warrants a BLOCK (safety).
 *   - `/about` — COLD (4% share) → below the 5% hot bar, no proposal.
 */
async function seedFixture(root: string): Promise<void> {
  await writeSignal(root, "traffic", "latest.json", {
    version: "1",
    generatedAt: "2026-06-16T00:00:00.000Z",
    routes: [
      { route: "/pricing", requestCount: 600, lastSeen: "2026-06-16T00:00:00.000Z", tierHits: {}, generationCostMs: 0 },
      { route: "/checkout", requestCount: 360, lastSeen: "2026-06-16T00:00:00.000Z", tierHits: {}, generationCostMs: 0 },
      { route: "/about", requestCount: 40, lastSeen: "2026-06-16T00:00:00.000Z", tierHits: {}, generationCostMs: 0 },
    ],
  });
  await writeSignal(root, "evals", "scores.json", {
    scores: [
      { scenario: "/pricing — faithfulness", score: 0.6, baseline: 0.8 },
      { scenario: "/checkout — faithfulness", score: 0.9 },
      { scenario: "/about — faithfulness", score: 0.95 },
    ],
  });
  // One trace per route; `/checkout` carries errors (the BLOCK trigger).
  await writeSignal(root, "traces", "t-pricing.json", {
    resolvedIntent: "/pricing", groundingSnapshot: "d1", dataVersion: "d1", modelVersion: "m1",
    kitVersion: "k1", seed: 1, tier: 3, cache: "miss",
  });
  await writeSignal(root, "traces", "t-checkout.json", {
    resolvedIntent: "/checkout", groundingSnapshot: "d1", dataVersion: "d1", modelVersion: "m1",
    kitVersion: "k1", seed: 2, tier: 3, cache: "miss", errors: 4,
  });
}

let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "ever-rt-improve-"));
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

/* -------------------------------------------------------------------------- */
/* Observer — read committed signals → the EXACT LoopSignals (FR-014)           */
/* -------------------------------------------------------------------------- */

describe("FsObserver.observe — committed signals → LoopSignals (FR-014, read-only)", () => {
  it("folds traffic (share-normalised) + evals + trace refs into the exact LoopSignals", async () => {
    await seedFixture(root);
    const signals = await new FsObserver(root).observe();

    // Traffic: per-route requestCount → SHARE in [0,1] (each route's fraction of total demand).
    expect(signals.traffic.path).toBe(".ever/traffic/");
    const shares = Object.fromEntries(signals.traffic.routes.map((r) => [r.route, r.share]));
    expect(shares["/pricing"]).toBeCloseTo(0.6, 10);
    expect(shares["/checkout"]).toBeCloseTo(0.36, 10);
    expect(shares["/about"]).toBeCloseTo(0.04, 10);
    // The shares sum to 1 (a complete normalisation, no demand invented or dropped).
    expect(signals.traffic.routes.reduce((s, r) => s + r.share, 0)).toBeCloseTo(1, 10);

    // Evals: flattened EvalScore rows, baselines preserved.
    expect(signals.evals.path).toBe(".ever/evals/");
    const pricingEval = signals.evals.scores.find((s) => s.scenario.startsWith("/pricing"))!;
    expect(pricingEval.score).toBe(0.6);
    expect(pricingEval.baseline).toBe(0.8);

    // Traces: lowered GenerationTraceRef rows; the `/checkout` error signal survives.
    expect(signals.traces).toHaveLength(2);
    const checkoutTrace = signals.traces.find((t) => t.resolvedIntent === "/checkout")!;
    expect(checkoutTrace.errors).toBe(4);
    expect(checkoutTrace.tier).toBe(3);
    expect(checkoutTrace.cache).toBe("miss");
  });

  it("a fresh repo with NO signal dirs observes nothing (a vacuous read, never an error)", async () => {
    const signals = await observeSignals(root); // the functional form of FsObserver
    expect(signals.traffic.routes).toEqual([]);
    expect(signals.evals.scores).toEqual([]);
    expect(signals.traces).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* Reviewer — ≥1 delivery-only proposal + the write-set guard bites (FR-016/17/18)*/
/* -------------------------------------------------------------------------- */

describe("DeliveryReviewer.review — delivery-only proposals + the write-set guard (FR-016/017/018)", () => {
  it("emits ≥1 DELIVERY-ONLY proposal whose write-set ⊆ DeliveryWriteTarget (delivery-not-truth)", async () => {
    await seedFixture(root);
    const signals = await new FsObserver(root).observe();
    const proposals = await new DeliveryReviewer().review(signals);

    // Hot routes (/pricing, /checkout) get a proposal; the cold /about does not.
    expect(proposals.length).toBeGreaterThanOrEqual(1);
    const routes = proposals.map((p) => p.route).sort();
    expect(routes).toEqual(["/checkout", "/pricing"]);
    expect(routes).not.toContain("/about");

    // EVERY write target is a member of the closed delivery surface — no content path ever appears.
    for (const p of proposals) {
      expect(p.writes.length).toBeGreaterThan(0);
      for (const w of p.writes) {
        expect(DELIVERY_WRITE_TARGETS.has(w)).toBe(true);
        expect(String(w).startsWith("content/")).toBe(false);
        expect(String(w).startsWith(".ever/journal/")).toBe(false);
      }
      // Each proposal is a reviewable PR ref + an eval justification + an immutable preview (FR-016/020).
      expect(p.prRef).toMatch(/^review\//);
      expect(p.status).toBe("proposed");
      expect(p.preview.immutable).toBe(true);
      expect(p.preview.url).not.toContain("<iframe"); // a LINK, never an iframe (NFR-006)
    }

    // The signal → action mapping: a LOW-eval hot route DISTILLS instructions; an ERRORING hot route
    // BLOCKS its autonomy (both delivery-only, never content).
    const pricing = proposals.find((p) => p.route === "/pricing")!;
    const checkout = proposals.find((p) => p.route === "/checkout")!;
    expect(pricing.action).toBe("distill");
    expect(pricing.writes).toContain(".ever/instructions.md");
    expect(checkout.action).toBe("block");
    expect(checkout.writes).toContain("ever.yml#improve");
  });

  it("REJECTS a synthetic content-touching write NON-VACUOUSLY (the guard bites, FR-017)", async () => {
    const reviewer = new DeliveryReviewer();

    // The single choke point a model-backed reviewer feeds: an ARBITRARY proposed write-set. A write
    // that escapes the delivery surface (a `content/…` edit — changing WHAT the site says) is rejected
    // PRE-PR; it never becomes a proposal.
    const escaped = reviewer.guard({
      route: "/pricing",
      action: "distill",
      writes: ["content/pricing.md", ".ever/instructions.md"], // one content-touching write mixed in
    });
    expect("rejected" in escaped).toBe(true);
    if ("rejected" in escaped) {
      expect(escaped.rejected.reason).toBe("content-touching-write-rejected-pre-pr");
      expect(escaped.rejected.writes).toContain("content/pricing.md");
    }

    // NON-VACUOUS counter-proof: a PURE delivery write-set passes the SAME guard → a well-formed
    // delivery-only proposal (so the rejection above was a real discrimination, not a guard that
    // rejects everything).
    const clean = reviewer.guard({ route: "/pricing", action: "distill", writes: [".ever/instructions.md"] });
    expect("proposal" in clean).toBe(true);
    if ("proposal" in clean) {
      expect(clean.proposal.writes).toEqual([".ever/instructions.md"]);
      expect(assertDeliveryOnly(clean.proposal.writes)).toEqual([]); // ⊆ the delivery surface
    }
  });

  it("reviewDetailed surfaces the pre-PR rejections so the guard is observable (never silent)", async () => {
    await seedFixture(root);
    const signals = await new FsObserver(root).observe();
    // The deterministic floor only ever produces delivery targets → 0 rejections, but the field exists
    // and `mutated` is the propose-never-push invariant.
    const detailed = await new DeliveryReviewer().reviewDetailed(signals);
    expect(detailed.mutated).toBe(false);
    expect(Array.isArray(detailed.rejected)).toBe(true);
    expect(detailed.proposals.length).toBeGreaterThanOrEqual(1);
  });

  it("a model-supplied rationale seam enriches the NOTE only — never the write-set (delivery-not-truth)", async () => {
    await seedFixture(root);
    const signals = await new FsObserver(root).observe();
    // A mock "model" rationale source (the SAME seam a live AI-Gateway leg implements). It returns a
    // distinctive note; it cannot change which paths the proposal writes.
    const modelRationale: RationaleSource = {
      rationale: ({ route, action }) => `MODEL-RATIONALE: ${action} ${route} (enriched prose).`,
    };
    const proposals = await new DeliveryReviewer({ rationale: modelRationale }).review(signals);
    for (const p of proposals) {
      expect(p.justification.note).toContain("MODEL-RATIONALE");
      for (const w of p.writes) expect(DELIVERY_WRITE_TARGETS.has(w)).toBe(true); // write-set unchanged
    }
  });
});

/* -------------------------------------------------------------------------- */
/* Gate — block a golden-regressing proposal + pass a clean one (FR-022/023)     */
/* -------------------------------------------------------------------------- */

/** A minimal well-formed proposal carrying the given before/after golden scores (the gate's input). */
function proposalWith(before: number, after: number): ImprovementProposal {
  return {
    prRef: "review/test",
    action: "distill",
    route: "/pricing",
    writes: [".ever/instructions.md"],
    justification: {
      before: [{ scenario: "/pricing (observed)", score: before }],
      after: [{ scenario: "/pricing (proposed)", score: after }],
      note: "test",
    },
    preview: {
      url: "ever-preview://improve/distill-pricing",
      immutable: true,
      review: { humanHtml: "<section/>", agentDiff: "# distill" },
    },
    status: "proposed",
  };
}

describe("DeliveryEvalGate.evaluate — the four-eval bar (FR-022/023)", () => {
  it("BLOCKS a golden-REGRESSING proposal (a proposed score below its observed baseline)", async () => {
    const gate = new DeliveryEvalGate();
    // after (0.5) < before (0.8): the delivery change made the golden scenario WORSE → block the PR.
    const verdict = await gate.evaluate(proposalWith(0.8, 0.5));
    expect(verdict.result).toBe("block");
    expect(verdict.goldenSnapshotDiff[0]!.score).toBe(0.5);
    expect(verdict.goldenSnapshotDiff[0]!.baseline).toBe(0.8);
    // The faithfulness seam (after-vs-before) ALSO flags the regression (it dropped below the bar).
    expect(verdict.faithfulnessRegressed).toBe(true);
  });

  it("PASSES a clean proposal (a proposed score at/above its observed baseline)", async () => {
    const gate = new DeliveryEvalGate();
    // after (0.9) ≥ before (0.8): the delivery change improves (or holds) every golden → pass.
    const verdict = await gate.evaluate(proposalWith(0.8, 0.9));
    expect(verdict.result).toBe("pass");
    expect(verdict.faithfulnessRegressed).toBe(false);
    expect(verdict.policyRegressed).toBe(false);
  });

  it("FAIL-CLOSED: a throwing seam is treated as a regression and BLOCKS (an unscoreable proposal never lands)", async () => {
    const gate = new DeliveryEvalGate({
      policy: { check: () => { throw new Error("policy seam unavailable"); } },
    });
    const verdict = await gate.evaluate(proposalWith(0.8, 0.9)); // a clean proposal…
    expect(verdict.policyRegressed).toBe(true); // …but the throwing policy seam blocks it.
    expect(verdict.result).toBe("block");
  });

  it("the LLM judge is ADVISORY only — it can neither rescue a block nor sink a pass (FR-022)", async () => {
    // A clean proposal with an advisory judge that votes "block" stays PASS (advice is never the gate).
    const gatePass = new DeliveryEvalGate({
      advisory: { advise: async () => ({ verdict: "block", confidence: 0.99 }) },
    });
    const passVerdict = await gatePass.evaluate(proposalWith(0.8, 0.9));
    expect(passVerdict.result).toBe("pass");
    expect(passVerdict.llmJudgeAdvisory).toEqual({ verdict: "block", confidence: 0.99 });

    // A regressing proposal with an advisory judge that votes "pass" stays BLOCK.
    const gateBlock = new DeliveryEvalGate({
      advisory: { advise: async () => ({ verdict: "pass", confidence: 0.99 }) },
    });
    const blockVerdict = await gateBlock.evaluate(proposalWith(0.8, 0.4));
    expect(blockVerdict.result).toBe("block");
  });
});

/* -------------------------------------------------------------------------- */
/* Promote / Rollback — record the triple + pin prior, no rebuild (FR-024/25/26) */
/* -------------------------------------------------------------------------- */

describe("AliasPromoter.promote/rollback — alias re-point, no rebuild (FR-024/025/026)", () => {
  it("promote LANDS a versioned commit + RECORDS the data/model/kit triple it pins", async () => {
    const seams = inMemoryPromoterSeams({ dataVersion: "d-100", modelVersion: "m@1", kitVersion: "k@1" });
    const promoter = new AliasPromoter({ commit: seams.commit, alias: seams.alias, now: () => "2026-06-16T00:00:00.000Z" });

    const { landedCommit, triple } = await promoter.promote(proposalWith(0.8, 0.9));
    // A REAL (deterministic) commit ref lands, and the triple is recorded in the rollback history.
    expect(landedCommit).toMatch(/^[0-9a-f]{40}$/);
    expect(triple).toEqual({ dataVersion: "d-100", modelVersion: "m@1", kitVersion: "k@1" });
    expect(promoter.history).toHaveLength(1);
    expect(promoter.history[0]!.triple).toEqual(triple);
    expect(promoter.history[0]!.commit).toBe(landedCommit);
    // The alias was re-pointed at the landed triple (no rebuild — the deploy `repointTo` seam fired).
    expect(seams.pointers).toEqual([triple]);
  });

  it("rollback PINS a prior triple and reports rebuilt:false (a rollback NEVER rebuilds)", async () => {
    const seams = inMemoryPromoterSeams();
    const promoter = new AliasPromoter({ commit: seams.commit, alias: seams.alias });

    // Two promotions establish a history; the immediately-prior triple is the bare-rollback target.
    const first = await promoter.promote(proposalWith(0.8, 0.85));
    await promoter.promote(proposalWith(0.85, 0.9));
    const priorTriple: DataModelKitTriple = promoter.previousTriple()!;
    expect(priorTriple).toEqual(first.triple);

    const result = await promoter.rollback(priorTriple);
    // NO rebuild — a rollback restores an EXISTING artifact by re-pointing the alias.
    expect(result.rebuilt).toBe(false);
    // The alias was re-pointed at the pinned prior triple (the last pointer recorded).
    expect(seams.pointers.at(-1)).toEqual(priorTriple);
    // The rollback is recorded in the history (pinning the prior triple, an empty commit ref).
    expect(promoter.history.at(-1)!.triple).toEqual(priorTriple);
    expect(promoter.history.at(-1)!.proposalRef).toBe("rollback");
  });
});

/* -------------------------------------------------------------------------- */
/* Autonomy — defaults human-approved (FR-027, D9)                              */
/* -------------------------------------------------------------------------- */

describe("DefaultAutonomyPolicy.mayAutoMerge — graduated autonomy defaults human-approved (FR-027/D9)", () => {
  const pass: EvalGateResult = {
    goldenSnapshotDiff: [],
    faithfulnessRegressed: false,
    policyRegressed: false,
    result: "pass",
  };

  it("defaults to human-approved — a gated-PASS proposal does NOT auto-merge out of the box", () => {
    const policy = new DefaultAutonomyPolicy();
    expect(policy.default).toBe("human-approved");
    // No operator dial, no bar, no history ⇒ NEVER auto-merge (production stays human-reviewed).
    expect(policy.mayAutoMerge("/pricing", pass)).toBe(false);
  });

  it("does NOT auto-merge a route dialled to auto-merge when NO operator bar is set (no bar ⇒ never)", () => {
    const policy = new DefaultAutonomyPolicy({ perRoute: { "/pricing": "auto-merge" } });
    expect(policy.mayAutoMerge("/pricing", pass)).toBe(false); // (b) an operator bar is required
  });

  it("auto-merges ONLY a dialled route under an operator bar with a clean earned history (all of a–d)", () => {
    const policy = new DefaultAutonomyPolicy({
      perRoute: { "/pricing": "auto-merge" },
      autoBar: { goldenMin: 0.9, faithfulnessNonRegressionCycles: 2 },
    });
    // Insufficient history → still human-approved.
    policy.recordCycle("/pricing", { goldenMin: 0.95, regressed: false });
    expect(policy.mayAutoMerge("/pricing", pass)).toBe(false);
    // A second clean cycle meets the bar → NOW it may auto-merge.
    policy.recordCycle("/pricing", { goldenMin: 0.92, regressed: false });
    expect(policy.mayAutoMerge("/pricing", pass)).toBe(true);
    // A blocked gate NEVER auto-merges regardless of history.
    expect(policy.mayAutoMerge("/pricing", { ...pass, result: "block" })).toBe(false);
    // A different, undialled route stays human-approved.
    expect(policy.mayAutoMerge("/checkout", pass)).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* BudgetGuard — the at-runtime ceiling (NFR-008)                               */
/* -------------------------------------------------------------------------- */

describe("LoopBudgetGuard.breachOf — the at-runtime tool/file ceiling (NFR-008)", () => {
  it("names the first ceiling a running tally crosses (a TRACED stop the driver surfaces)", () => {
    const guard = new LoopBudgetGuard({ maxToolCalls: 3, maxFileTouches: 5 });
    expect(guard.breachOf({ toolCalls: 0, fileTouches: 0 })).toBeNull();
    expect(guard.breachOf({ toolCalls: 3, fileTouches: 1 })).toBe("tool-calls");
    expect(guard.breachOf({ toolCalls: 1, fileTouches: 5 })).toBe("file-touch");
    // On breach it degrades to the cheap tier + traces — never a silent stop.
    expect(guard.onBreach()).toBe("degrade-to-cheap-tier-and-trace");
  });
});

/* -------------------------------------------------------------------------- */
/* The assembled bounded drive — observe → review → gate, stop traced (FR-013/28/30)*/
/* -------------------------------------------------------------------------- */

describe("driveLoop / runReview — the assembled bounded drive over the fixtures (FR-013/028/030)", () => {
  it("runReview observes the fixtures and emits delivery-only proposals — propose, never push", async () => {
    await seedFixture(root);
    const { signals, result } = await runReview(root);
    expect(signals.traffic.routes.length).toBe(3);
    expect(result.mutated).toBe(false);
    expect(result.proposals.length).toBeGreaterThanOrEqual(1);
    for (const p of result.proposals) {
      for (const w of p.writes) expect(DELIVERY_WRITE_TARGETS.has(w)).toBe(true);
    }
    // The repo was NOT mutated by the read-only review (no content dir conjured).
    await expect(fs.access(path.join(root, "content"))).rejects.toBeTruthy();
  });

  it("driveLoop produces GATED delivery-only proposals and STOPS on the eval-bar (a traced stop)", async () => {
    await seedFixture(root);
    // evalBar 0 ⇒ any gated-PASS proposal clears the bar → stop on eval-bar at the first pass.
    const run = await driveLoop(root, "tighten delivery on the hot routes", {
      budget: { evalBar: 0, maxToolCalls: 10 },
    });
    expect(run.goal).toBe("tighten delivery on the hot routes");
    expect(run.proposals.length).toBeGreaterThanOrEqual(1);
    expect(run.stoppedBy).toBe("eval-bar");
    // INVARIANT: the default human-approved autonomy means NO promotion happened — production is NOT
    // mutated; every proposal stays a reviewable candidate.
    expect(run.mutatedProduction).toBe(false);
    for (const gp of run.proposals) {
      expect(gp.autoMerged).toBe(false);
      expect(gp.landedCommit).toBeNull();
      for (const w of gp.proposal.writes) expect(DELIVERY_WRITE_TARGETS.has(w)).toBe(true);
      // Each carries a gate verdict (the production-affecting change routed through the gate, FR-030).
      expect(["pass", "block"]).toContain(gp.gate.result);
    }
  });

  it("STOPS on the tool-call ceiling when the bar is unmet (a budget-bounded TRACED stop, NFR-004)", async () => {
    await seedFixture(root);
    // An UNREACHABLE eval bar (1.0, above any proposal's projected after-floor) forces the run to the
    // ceiling. maxToolCalls 1 ⇒ exactly one gate, then the tool-call ceiling stops it.
    const run = await driveLoop(root, "g", { budget: { evalBar: 1, maxToolCalls: 1 } });
    expect(run.iterations).toBe(1);
    expect(run.stoppedBy).toBe("tool-calls");
    expect(run.mutatedProduction).toBe(false);
  });

  it("AUTO-MERGES a gated-pass proposal ONLY when an operator autonomy + promoter permit it (FR-027/030)", async () => {
    await seedFixture(root);
    // Wire an operator autonomy that has earned auto-merge on /checkout (the BLOCK action holds the
    // golden score → the gate passes), plus a recording promoter. The drive should promote exactly the
    // gated-pass /checkout proposal — proving the promote leg is reachable, while /pricing (distill)
    // stays human-approved (undialled).
    const autonomy = new DefaultAutonomyPolicy({
      perRoute: { "/checkout": "auto-merge" },
      autoBar: { goldenMin: 0.8, faithfulnessNonRegressionCycles: 1 },
    });
    autonomy.recordCycle("/checkout", { goldenMin: 0.9, regressed: false });
    const seams = inMemoryPromoterSeams();
    const promoter: Promoter = new AliasPromoter({ commit: seams.commit, alias: seams.alias });

    const run = await driveLoop(root, "improve checkout safety", {
      budget: { evalBar: 0.85, maxToolCalls: 10 },
      autonomy,
      promoter,
    });
    const checkout = run.proposals.find((gp) => gp.proposal.route === "/checkout");
    const pricing = run.proposals.find((gp) => gp.proposal.route === "/pricing");
    // /checkout: a gated-pass on an earned route → auto-merged + a landed commit (production mutated).
    expect(checkout?.gate.result).toBe("pass");
    expect(checkout?.autoMerged).toBe(true);
    expect(checkout?.landedCommit).toMatch(/^[0-9a-f]{40}$/);
    expect(run.mutatedProduction).toBe(true);
    // /pricing: undialled → stays human-approved even if gated-pass.
    if (pricing) expect(pricing.autoMerged).toBe(false);
  });

  it("a fresh repo (no signals) drives to a clean empty pass — honestly proposes nothing", async () => {
    const run = await driveLoop(root, "anything", { budget: { evalBar: 0.9, maxToolCalls: 5 } });
    expect(run.proposals).toEqual([]);
    expect(run.mutatedProduction).toBe(false);
    // With no candidates the run completes immediately on the eval-bar branch (nothing more to gate).
    expect(run.stoppedBy).toBe("eval-bar");
    expect(run.iterations).toBe(0);
    expect(HARD_ITERATION_CAP).toBeGreaterThan(0); // the hard safety cap is exported + positive
  });

  it("a custom Observer/Reviewer/gate (injected doubles) drives the SAME pipeline (the seams are real)", async () => {
    // Prove the drive runs entirely on injected doubles — no fixture, no fs — exercising the contract
    // seams a host/model implementation would supply.
    const signals: LoopSignals = {
      traffic: { path: ".ever/traffic/", routes: [{ route: "/r", share: 1 }] },
      evals: { path: ".ever/evals/", scores: [{ scenario: "/r", score: 0.5 }] },
      traces: [],
    };
    const observer = { observe: async () => signals };
    const reviewer = new DeliveryReviewer();
    const autonomy: AutonomyPolicy = new DefaultAutonomyPolicy();
    const run = await driveLoop("/unused", "g", { observer, reviewer, autonomy, budget: { evalBar: 0, maxToolCalls: 4 } });
    expect(run.signals).toEqual(signals);
    expect(run.proposals.length).toBeGreaterThanOrEqual(1);
    expect(run.mutatedProduction).toBe(false);
  });
});
