/**
 * R15 · FR-017 / FR-020 / NFR-005 / NFR-007 (015) — the migration BENCHMARK's content-parity + latency
 * scorer. Before R15 `0 eval --migration` ran only file-presence assertions; this is the REAL scorer
 * that compares a migrated route's output to the ORIGINAL on content parity (content diff + coverage)
 * and on cold-vs-warm latency. Pure + deterministic, so every assertion is exact (no creds, no clock
 * flakiness — the latency leg takes an injected clock).
 */

import { describe, expect, it } from "vitest";

import {
  scoreContentParity,
  scoreParityCorpus,
  parityCorpusPasses,
  measureLatency,
  factCoverage,
  diffAgreement,
  factTokens,
  MIGRATION_PARITY_BAR_DEFAULT,
} from "../src/parity-scorer.js";

describe("scoreContentParity — content diff + coverage (FR-017)", () => {
  it("scores a BYTE-IDENTICAL render at exactly 1.0 (the same facts as the original)", () => {
    const html = "<section><h1>Careers</h1><p>3 open roles in engineering</p></section>";
    const s = scoreContentParity("/careers", html, html);
    expect(s.method).toBe("content-diff+coverage");
    expect(s.route).toBe("/careers");
    expect(s.score).toBe(1);
  });

  it("scores a render that DROPS a fact BELOW 1.0 (coverage falls — the load-bearing half)", () => {
    const origin = "<p>3 open roles in engineering and design</p>";
    // The migrated page omits "design" — a fact the original showed → parity must drop below 1.0.
    const ever = "<p>3 open roles in engineering</p>";
    const s = scoreContentParity("/careers", ever, origin);
    expect(s.score).toBeGreaterThan(0);
    expect(s.score).toBeLessThan(1);
    // and a render that drops MORE facts scores even lower (monotone in coverage).
    const worse = scoreContentParity("/careers", "<p>roles</p>", origin);
    expect(worse.score).toBeLessThan(s.score);
  });

  it("ignores MARKUP differences — parity is about the information, not the HTML shape (NFR-005)", () => {
    // Same facts, totally different markup → still full parity (the projection is recovered to
    // determinism at the CONTENT layer; tags are stripped before comparison).
    const origin = "<section><h1>Pricing</h1><p>$29 per seat monthly</p></section>";
    const ever = "<article><header><h2>Pricing</h2></header><div>$29 per seat monthly</div></article>";
    expect(scoreContentParity("/pricing", ever, origin).score).toBe(1);
  });

  it("PENALIZES hallucinated extra content via the symmetric diff term", () => {
    const origin = "<p>two plans: basic and pro</p>";
    // Covers every original fact BUT pads the page with unrelated invented content → diff term < 1 →
    // overall parity < 1 (a faithful render cannot pad the page with facts the original never had).
    const padded =
      "<p>two plans: basic and pro</p><p>also enterprise quantum blockchain synergy webinar</p>";
    const s = scoreContentParity("/plans", padded, origin);
    expect(factCoverage(padded, origin)).toBe(1); // all original facts present…
    expect(s.score).toBeLessThan(1); // …but the extra content drags the blended score down.
  });

  it("is a vacuous 1.0 when BOTH sides are empty (nothing to render, nothing to verify)", () => {
    expect(scoreContentParity("/x", "", "").score).toBe(1);
  });

  it("covers all (zero) facts of an EMPTY original, but the diff still penalizes ungrounded extras", () => {
    // origin empty ⇒ coverage is vacuously 1.0, but Ever Zero emitting content with NO ground truth is a
    // divergence the symmetric diff term rightly flags → the blended parity is below 1.0.
    const s = scoreContentParity("/x", "anything", "");
    expect(factCoverage("anything", "")).toBe(1);
    expect(s.score).toBeLessThan(1);
  });
});

describe("factTokens / factCoverage / diffAgreement — the parity primitives", () => {
  it("factTokens strips tags + entities and counts word/number facts (a multiset)", () => {
    const m = factTokens("<p>Roles: 3 &amp; growing — 3 teams</p>");
    expect(m.get("roles")).toBe(1);
    expect(m.get("3")).toBe(2); // repeated fact counted twice (multiset)
    expect(m.get("teams")).toBe(1);
    expect([...m.keys()]).not.toContain("p"); // the <p> tag is NOT a fact token
  });

  it("factCoverage is the fraction of ORIGINAL facts reproduced (multiplicity-aware)", () => {
    expect(factCoverage("a b c", "a b c")).toBe(1);
    expect(factCoverage("a b", "a b c d")).toBe(0.5); // 2 of 4 original tokens covered
    expect(factCoverage("anything", "")).toBe(1); // empty original ⇒ vacuously covered
  });

  it("diffAgreement is symmetric and penalizes EITHER-side extras (Jaccard on multisets)", () => {
    expect(diffAgreement("a b c", "a b c")).toBe(1);
    expect(diffAgreement("a b c", "a b c d e")).toBeLessThan(1); // origin has extras
    expect(diffAgreement("a b c d e", "a b c")).toBe(diffAgreement("a b c", "a b c d e")); // symmetric
    expect(diffAgreement("", "")).toBe(1);
  });
});

describe("measureLatency — cold vs origin SSR, warm once cached (FR-017 / NFR-007)", () => {
  it("reports warm < cold as smaller-is-better ratios, via an INJECTED clock (deterministic)", () => {
    // A scripted clock: cold render spans 100ms, warm render spans 10ms, against an 80ms SSR baseline.
    const ticks = [
      1000, // coldStart
      1100, // after cold  → coldMs = 100
      1100, // warmStart
      1110, // after warm  → warmMs = 10
    ];
    let i = 0;
    const now = () => ticks[i++]!;
    const lat = measureLatency("/home", { cold: () => {}, warm: () => {} }, { ssrMs: 80 }, now);
    expect(lat.route).toBe("/home");
    expect(lat.coldVsOriginSsr).toBeCloseTo(100 / 80, 6);
    expect(lat.warmVsOrigin).toBeCloseTo(10 / 80, 6);
    // The NFR-007 expectation: Ever Zero WINS on warm (warm cheaper than cold) — asserted as a ratio, not ms.
    expect(lat.warmVsOrigin).toBeLessThan(lat.coldVsOriginSsr);
  });

  it("actually CALLS both render thunks (the compute is what is timed)", () => {
    let cold = 0;
    let warm = 0;
    const ticks = [0, 5, 5, 7];
    let i = 0;
    measureLatency("/r", { cold: () => (cold += 1), warm: () => (warm += 1) }, { ssrMs: 5 }, () => ticks[i++]!);
    expect(cold).toBe(1);
    expect(warm).toBe(1);
  });

  it("defends a zero SSR baseline (undefined ratio → 0, never NaN/Infinity)", () => {
    const lat = measureLatency("/r", { cold: () => {}, warm: () => {} }, { ssrMs: 0 }, () => 0);
    expect(lat.coldVsOriginSsr).toBe(0);
    expect(lat.warmVsOrigin).toBe(0);
  });
});

describe("scoreParityCorpus + parityCorpusPasses — the FR-020 roll-up", () => {
  it("rolls up per-route parity + latency into the contract's MigrationEvalResult", () => {
    const ticks = [0, 50, 50, 55, 0, 40, 40, 44];
    let i = 0;
    const now = () => ticks[i++]!;
    const result = scoreParityCorpus(
      [
        {
          route: "/a",
          everOutput: "<p>same facts here</p>",
          originOutput: "<p>same facts here</p>",
          latency: { probe: { cold: () => {}, warm: () => {} }, baseline: { ssrMs: 50 } },
        },
        {
          route: "/b",
          everOutput: "<p>missing</p>",
          originOutput: "<p>missing a fact or two</p>",
          latency: { probe: { cold: () => {}, warm: () => {} }, baseline: { ssrMs: 40 } },
        },
      ],
      now,
    );
    expect(result.routes).toHaveLength(2);
    expect(result.routes[0]!.parity.score).toBe(1); // /a is faithful
    expect(result.routes[1]!.parity.score).toBeLessThan(1); // /b dropped facts
    // latency present for both, warm < cold on each.
    for (const r of result.routes) {
      expect(r.latency.warmVsOrigin).toBeLessThan(r.latency.coldVsOriginSsr);
    }
  });

  it("a route WITHOUT a latency probe reports parity only (latency 0/0)", () => {
    const result = scoreParityCorpus([{ route: "/x", everOutput: "a b", originOutput: "a b" }]);
    expect(result.routes[0]!.latency).toEqual({ route: "/x", coldVsOriginSsr: 0, warmVsOrigin: 0 });
    expect(result.routes[0]!.parity.score).toBe(1);
  });

  it("parityCorpusPasses gates on the bar: a sub-bar route must NOT pass (NFR-006)", () => {
    const passing = scoreParityCorpus([{ route: "/a", everOutput: "a b c", originOutput: "a b c" }]);
    expect(parityCorpusPasses(passing)).toBe(true); // 1.0 >= default bar
    const failing = scoreParityCorpus([{ route: "/b", everOutput: "a", originOutput: "a b c d e f g h i j" }]);
    expect(failing.routes[0]!.parity.score).toBeLessThan(MIGRATION_PARITY_BAR_DEFAULT);
    expect(parityCorpusPasses(failing)).toBe(false); // a route below the bar fails the corpus
    // a permissive bar lets the same low-parity route through (owner-set bar).
    expect(parityCorpusPasses(failing, 0.05)).toBe(true);
  });
});
