/**
 * Branch coverage for the self-improving loop family (012/improve).
 *
 * Drives the REAL FsObserver over a temp `.ever/` seeded with the FULL-trace shape (structured
 * Intent + GroundingSnapshot + CacheHit objects) — exercising intentToString / isIntent / the
 * structured-grounding + cacheHit-object arms the flattened-ref fixtures never hit — plus a
 * `summary@<date>.json` traffic file (no `latest.json`) and a malformed JSON file (the tolerant-read
 * catch). Also covers: the reviewer's PROMOTE arm (a healthy hot route), the eval-gate's fail-closed
 * arms (a throwing faithfulness seam, a throwing advisory judge), the golden new-scenario diff arm,
 * autonomy.cyclesFor, and the drive loop's budget-breach stop + plain-Reviewer path.
 *
 * Real temp dirs under the OS temp root (cleaned up); no model, no network, no creds.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { promises as fs } from "node:fs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  observeLoopSignals as observeSignals,
  DeliveryReviewer,
  DeliveryEvalGate,
  DefaultAutonomyPolicy,
  FsObserver,
  driveImproveLoop as driveLoop,
  runImproveReview as runReview,
} from "../src/index.js";
import type { ImprovementProposal, LoopSignals, Reviewer } from "../src/index.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ever-rt-loop-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

async function write(sub: string, file: string, body: unknown): Promise<void> {
  const dir = join(root, ".ever", sub);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(join(dir, file), typeof body === "string" ? body : JSON.stringify(body), "utf8");
}

// ── observer.ts — full-trace shape + summary-file + malformed-read arms ─────────

describe("FsObserver / observeSignals — full-trace shape and tolerant reads", () => {
  it("renders a structured Intent + GroundingSnapshot + CacheHit object trace to a flat ref", async () => {
    // a `summary@<date>.json` traffic file (NO latest.json) → the authoritativeTrafficFile summary arm.
    await write("traffic", "summary@2026-06-01.json", {
      version: "1",
      routes: [{ route: "/jobs", requestCount: 100, lastSeen: "t", tierHits: {}, generationCostMs: 0 }],
    });
    // a FULL trace: structured intent (collection + filters) + grounding object + cacheHit object.
    await write("traces", "t-full.json", {
      intent: { collection: "jobs", filters: { team: "robotics" }, locale: "en" },
      groundingSnapshot: { dataVersion: "d-snap" },
      dataVersion: "d-snap",
      modelVersion: "m1",
      kitVersion: "k1",
      seed: 3,
      tier: 1,
      cacheHit: { hit: true, layer: "l1" },
      engagement: 0.5,
      errors: 0,
      latencyMs: 42,
      userSignal: 1,
    });
    // a malformed JSON file under evals → the readJson catch (tolerant null) arm.
    await write("evals", "broken.json", "{ this is : not json");
    await write("evals", "scores.json", { scores: [{ scenario: "/jobs — faithfulness", score: 0.9 }] });

    const signals = await observeSignals(root);
    // the structured trace flattened: intentToString rendered "jobs?team=robotics".
    const t = signals.traces.find((x) => x.resolvedIntent.startsWith("jobs"));
    expect(t).toBeDefined();
    expect(t!.resolvedIntent).toBe("jobs?team=robotics");
    expect(t!.groundingSnapshot).toBe("d-snap"); // pulled from the snapshot object's dataVersion
    expect(t!.cache).toBe("hit"); // the cacheHit object's `hit` flag mapped to 'hit'
    expect(t!.engagement).toBe(0.5);
    // the malformed eval file was tolerated (null) — only the valid one contributed.
    expect(signals.evals.scores.map((s) => s.scenario)).toContain("/jobs — faithfulness");
    // the summary@ traffic file was the authoritative source.
    expect(signals.traffic.routes.find((r) => r.route === "/jobs")?.share).toBe(1);
  });

  it("accepts the bare-array and single-object eval document shapes", async () => {
    await write("evals", "arr.json", [{ scenario: "/a", score: 0.7 }]);
    await write("evals", "single.json", { name: "/b", score: 0.8, baseline: 0.6 });
    const signals = await observeSignals(root);
    const scenarios = signals.evals.scores.map((s) => s.scenario);
    expect(scenarios).toContain("/a");
    expect(scenarios).toContain("/b");
  });

  it("an absent .ever/ yields empty signals (the tolerant listJson/readJson arms)", async () => {
    const signals = await new FsObserver(root).observe();
    expect(signals.traffic.routes).toEqual([]);
    expect(signals.evals.scores).toEqual([]);
    expect(signals.traces).toEqual([]);
  });
});

// ── reviewer.ts — the PROMOTE arm (a healthy hot route) ────────────────────────

describe("DeliveryReviewer — a healthy hot route proposes a PROMOTE (cheaper cache tier)", () => {
  it("emits a promote proposal for a hot route with no errors and a healthy eval", async () => {
    const signals: LoopSignals = {
      traffic: { path: ".ever/traffic/", routes: [{ route: "/pricing", share: 0.9 }] },
      evals: { path: ".ever/evals/", scores: [{ scenario: "/pricing — faithfulness", score: 0.95 }] },
      traces: [],
    };
    const proposals = await new DeliveryReviewer().review(signals);
    const pricing = proposals.find((p) => p.route === "/pricing");
    expect(pricing).toBeDefined();
    expect(pricing!.action).toBe("promote");
    expect(pricing!.writes).toContain("ever.yml#cache");
    expect(pricing!.justification.note).toContain("promote");
  });
});

// ── gate.ts — fail-closed arms + the golden new-scenario diff ──────────────────

function proposal(over: Partial<ImprovementProposal["justification"]> = {}): ImprovementProposal {
  return {
    prRef: "review/promote-x",
    route: "/x",
    action: "promote",
    writes: ["ever.yml#cache"],
    justification: {
      before: [{ scenario: "/x (observed)", score: 0.8 }],
      after: [{ scenario: "/x (proposed)", score: 0.9 }],
      note: "promote /x",
      ...over,
    },
    preview: { url: "ever-preview://x", immutable: true, review: { humanHtml: "", agentDiff: "" } },
    status: "proposed",
  } as ImprovementProposal;
}

describe("DeliveryEvalGate — fail-closed seams + golden new-scenario diff", () => {
  it("a throwing faithfulness seam is treated as a regression (fail-closed) → block", async () => {
    const gate = new DeliveryEvalGate({
      faithfulness: { judge: async () => { throw new Error("judge down"); } },
    });
    const result = await gate.evaluate(proposal());
    expect(result.result).toBe("block");
  });

  it("a throwing ADVISORY judge is swallowed (advice never load-bearing) — still passes", async () => {
    const gate = new DeliveryEvalGate({
      advisory: { advise: async () => { throw new Error("advisor down"); } },
    });
    const result = await gate.evaluate(proposal());
    // the deterministic seams pass; the advisory throw is swallowed → not a block.
    expect(result.result).toBe("pass");
  });

  it("a NEW after-scenario absent from before is recorded in the golden diff without a baseline", async () => {
    const gate = new DeliveryEvalGate();
    const result = await gate.evaluate(
      proposal({
        before: [{ scenario: "/x (observed)", score: 0.8 }],
        after: [
          { scenario: "/x (proposed)", score: 0.9 },
          { scenario: "/x (new-scenario)", score: 0.95 }, // no `before[i]` counterpart
        ],
      }),
    );
    expect(result.result).toBe("pass");
  });
});

// ── autonomy.ts — cyclesFor ────────────────────────────────────────────────────

describe("DefaultAutonomyPolicy.cyclesFor", () => {
  it("returns the recorded cycles for a route (and an empty list for an unseen one)", () => {
    const policy = new DefaultAutonomyPolicy();
    policy.recordCycle("/a", { goldenMin: 0.9, regressed: false });
    policy.recordCycle("/a", { goldenMin: 0.95, regressed: false });
    expect(policy.cyclesFor("/a")).toHaveLength(2);
    expect(policy.cyclesFor("/a")[0]!.goldenMin).toBe(0.9);
    expect(policy.cyclesFor("/never")).toEqual([]);
  });
});

// ── drive.ts — plain-Reviewer path + budget breach stop ────────────────────────

describe("driveImproveLoop — budget breach stop + a non-DeliveryReviewer reviewer", () => {
  it("stops with a budget breach when the per-iteration ceiling is hit, using a plain Reviewer", async () => {
    // a plain (non-DeliveryReviewer) reviewer → the `review()` contract branch (not reviewDetailed).
    const plainReviewer: Reviewer = {
      async review(): Promise<ImprovementProposal[]> {
        return [proposal(), proposal(), proposal()];
      },
    };
    const observer = {
      async observe(): Promise<LoopSignals> {
        return { traffic: { path: "", routes: [] }, evals: { path: "", scores: [] }, traces: [] };
      },
    };
    // driveLoop(repoRoot, goal, deps); a ceiling of zero tool-calls forces the mid-loop budget
    // breach (breachOf returns 'tool-calls' on the first iteration's tally).
    const result = await driveLoop("/unused-root", "make it faster", {
      observer,
      reviewer: plainReviewer,
      gate: new DeliveryEvalGate(),
      autonomy: new DefaultAutonomyPolicy(),
      budget: { maxToolCalls: 0 },
    });
    expect(result.stoppedBy).toBe("tool-calls");
    expect(result.mutatedProduction).toBe(false); // default autonomy never auto-merges
  });

  it("runReview with a non-DeliveryReviewer uses the bare review() contract branch", async () => {
    const plainReviewer: Reviewer = {
      async review(): Promise<ImprovementProposal[]> {
        return [proposal()];
      },
    };
    const observer = {
      async observe(): Promise<LoopSignals> {
        return { traffic: { path: "", routes: [] }, evals: { path: "", scores: [] }, traces: [] };
      },
    };
    const { result } = await runReview("/unused-root", { observer, reviewer: plainReviewer });
    expect(result.proposals).toHaveLength(1);
    expect(result.rejected).toEqual([]); // the bare branch carries no rejections
    expect(result.mutated).toBe(false);
  });
});
