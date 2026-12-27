/**
 * `0 review` now RUNS the runtime Reviewer over the repo's LOCAL signals (re-audit #10): it
 * previously returned `proposals: []` (the body was deferred to M2). These tests assert REAL
 * effects, creds-free (the deterministic OFFLINE-style echo agent; no network):
 *
 *   - OBSERVE: it reads the LOCAL loop signals (traffic/evals/traces) under `.ever/`;
 *   - PROPOSE: it emits REAL delivery-only ImprovementProposals (never an empty list when there are
 *     hot routes) — the offline provider supplies the rationale;
 *   - DELIVERY-ONLY: every proposal's write-set ⊆ DeliveryWriteTarget — content is read-only to it
 *     (FR-017); a low-eval hot route distills instructions, a high-error route blocks autonomy;
 *   - PROPOSE-NEVER-PUSH: the review mutates NOTHING (`mutated: false`) — proposals are reviewable PRs;
 *   - a fresh repo (no signals) honestly proposes NOTHING (not a fabricated proposal).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { driveReview, observeSignals } from "../../src/review-driver.js";
import { makeOfflineEchoAgent, makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

/** Write a JSON signal file under `.ever/<dir>/`. */
async function writeSignal(dir: string, sub: string, file: string, body: unknown): Promise<void> {
  const root = path.join(dir, ".ever", sub);
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, file), JSON.stringify(body), "utf8");
}

describe("observeSignals — read-only local signal observation (re-audit #10)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("reads traffic + eval + trace signals from .ever/", async () => {
    await writeSignal(dir, "traffic", "rollup.json", { routes: [{ route: "/pricing", share: 0.4 }] });
    await writeSignal(dir, "evals", "scores.json", { scores: [{ route: "/pricing", score: 0.6 }] });
    await writeSignal(dir, "traces", "t1.json", { route: "/pricing", errors: 0, tier: 2 });
    const signals = await observeSignals(dir);
    expect(signals.traffic).toEqual([{ route: "/pricing", share: 0.4 }]);
    expect(signals.evals).toEqual([{ route: "/pricing", score: 0.6 }]);
    expect(signals.traces[0]).toMatchObject({ route: "/pricing", errors: 0, tier: 2 });
  });

  it("a repo with no signal dirs observes nothing (a vacuous read)", async () => {
    const signals = await observeSignals(dir);
    expect(signals.traffic).toEqual([]);
    expect(signals.evals).toEqual([]);
    expect(signals.traces).toEqual([]);
  });
});

describe("driveReview — Reviewer over local signals → delivery-only proposals (re-audit #10)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("produces REAL proposals for hot routes (never an empty list when there is signal)", async () => {
    await writeSignal(dir, "traffic", "rollup.json", {
      routes: [
        { route: "/pricing", share: 0.5 },
        { route: "/about", share: 0.2 },
      ],
    });
    await writeSignal(dir, "evals", "scores.json", {
      scores: [{ route: "/pricing", score: 0.6 }, { route: "/about", score: 0.95 }],
    });
    const run = await driveReview(dir, makeOfflineEchoAgent());
    expect(run.proposals.length).toBe(2);
    // every proposal is a reviewable PR ref + an eval justification.
    for (const p of run.proposals) {
      expect(p.prRef).toMatch(/^review\//);
      expect(p.status).toBe("proposed");
      expect(typeof p.justification.note).toBe("string");
    }
  });

  it("is DELIVERY-ONLY: every write-set ⊆ DeliveryWriteTarget (content is read-only to it)", async () => {
    await writeSignal(dir, "traffic", "rollup.json", { routes: [{ route: "/pricing", share: 0.5 }] });
    await writeSignal(dir, "evals", "scores.json", { scores: [{ route: "/pricing", score: 0.6 }] });
    const allowed = new Set([
      ".ever/instructions.md",
      ".ever/kit/",
      ".ever/state.json",
      "ever.yml#cache",
      "ever.yml#models",
      "ever.yml#improve",
    ]);
    const run = await driveReview(dir, makeOfflineEchoAgent());
    for (const p of run.proposals) {
      for (const w of p.writes) {
        expect(allowed.has(w)).toBe(true);
        // no content/ path ever appears in a review write-set.
        expect(w.startsWith("content/")).toBe(false);
      }
    }
  });

  it("a LOW-eval hot route distills instructions; a HIGH-error route blocks autonomy", async () => {
    await writeSignal(dir, "traffic", "rollup.json", {
      routes: [{ route: "/pricing", share: 0.5 }, { route: "/checkout", share: 0.3 }],
    });
    await writeSignal(dir, "evals", "scores.json", {
      scores: [{ route: "/pricing", score: 0.6 }, { route: "/checkout", score: 0.9 }],
    });
    await writeSignal(dir, "traces", "t.json", { route: "/checkout", errors: 5 });
    const run = await driveReview(dir, makeOfflineEchoAgent());
    const pricing = run.proposals.find((p) => p.route === "/pricing")!;
    const checkout = run.proposals.find((p) => p.route === "/checkout")!;
    expect(pricing.action).toBe("distill");
    expect(pricing.writes).toContain(".ever/instructions.md");
    expect(checkout.action).toBe("block");
    expect(checkout.writes).toContain("ever.yml#improve");
  });

  it("PROPOSES NEVER PUSHES: the review mutates nothing", async () => {
    await writeSignal(dir, "traffic", "rollup.json", { routes: [{ route: "/pricing", share: 0.5 }] });
    const run = await driveReview(dir, makeOfflineEchoAgent());
    expect(run.mutated).toBe(false);
    // no content/ dir was created by the review (it never writes — proposals are reviewable PRs).
    await expect(fs.access(path.join(dir, "content"))).rejects.toBeTruthy();
  });

  it("a fresh repo (no signals) honestly proposes NOTHING", async () => {
    const run = await driveReview(dir, makeOfflineEchoAgent());
    expect(run.proposals).toEqual([]);
    expect(run.signals.traffic).toEqual([]);
  });
});
