/**
 * PROPERTY tests for governance/risk-tier.ts compareRiskTier.
 *
 * The governance engine gates EVERY action against a tier ordering (039 FR-009 monotonicity). If the
 * comparator is not a genuine TOTAL ORDER, a stricter tier could compare as laxer and the engine would
 * under-gate a critical action — a real safety bug. These properties assert the total-order axioms over
 * the closed four-tier set AND over fast-check-generated tier pairs/triples:
 *
 *   - reflexivity:    compare(a, a) === 0
 *   - antisymmetry:   sign(compare(a, b)) === -sign(compare(b, a))
 *   - transitivity:   a ≤ b ≤ c ⇒ a ≤ c   (and the strict + sort-consistency forms)
 *   - totality:       any two tiers are comparable (no NaN / no incomparable pair)
 *   - consistency w/ the canonical RISK_TIER_ORDER (laxer < stricter)
 *   - isRiskTier guards: exactly the four strings, nothing else (FR-016 — unknown rejected)
 */

import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  compareRiskTier,
  isRiskTier,
  RISK_TIER_ORDER,
  DEFAULT_RISK_TIER,
  type RiskTier,
} from "../src/governance/risk-tier.js";

const arbTier = fc.constantFrom(...RISK_TIER_ORDER) as fc.Arbitrary<RiskTier>;
/** Math.sign normalized so `-0` collapses to `0` (Object.is(-0,0) is false; toBe would reject it). */
const sign = (n: number) => Math.sign(n) || 0;

describe("compareRiskTier — total-order properties", () => {
  it("REFLEXIVITY: compare(a, a) === 0", () => {
    fc.assert(
      fc.property(arbTier, (a) => {
        expect(compareRiskTier(a, a)).toBe(0);
      }),
    );
  });

  it("ANTISYMMETRY: sign(compare(a,b)) === -sign(compare(b,a))", () => {
    fc.assert(
      fc.property(arbTier, arbTier, (a, b) => {
        expect(sign(compareRiskTier(a, b))).toBe(sign(-compareRiskTier(b, a)));
      }),
    );
  });

  it("ANTISYMMETRY (strong): compare(a,b)===0 IFF a===b (distinct tiers never tie)", () => {
    fc.assert(
      fc.property(arbTier, arbTier, (a, b) => {
        expect(compareRiskTier(a, b) === 0).toBe(a === b);
      }),
    );
  });

  it("TRANSITIVITY: a<=b and b<=c ⇒ a<=c (and strict <)", () => {
    fc.assert(
      fc.property(arbTier, arbTier, arbTier, (a, b, c) => {
        if (compareRiskTier(a, b) <= 0 && compareRiskTier(b, c) <= 0) {
          expect(compareRiskTier(a, c)).toBeLessThanOrEqual(0);
        }
        if (compareRiskTier(a, b) < 0 && compareRiskTier(b, c) < 0) {
          expect(compareRiskTier(a, c)).toBeLessThan(0);
        }
      }),
    );
  });

  it("TOTALITY: any two tiers are comparable (finite, never NaN)", () => {
    fc.assert(
      fc.property(arbTier, arbTier, (a, b) => {
        const r = compareRiskTier(a, b);
        expect(Number.isFinite(r)).toBe(true);
      }),
    );
  });

  it("CONSISTENCY with RISK_TIER_ORDER: index order === strictness order", () => {
    fc.assert(
      fc.property(arbTier, arbTier, (a, b) => {
        const ia = RISK_TIER_ORDER.indexOf(a);
        const ib = RISK_TIER_ORDER.indexOf(b);
        expect(sign(compareRiskTier(a, b))).toBe(sign(ia - ib));
      }),
    );
  });

  it("SORT CONSISTENCY: sorting by the comparator reproduces the canonical order", () => {
    fc.assert(
      fc.property(fc.array(arbTier, { minLength: 1, maxLength: 12 }), (tiers) => {
        const sorted = [...tiers].sort(compareRiskTier);
        // Each adjacent pair is non-decreasing AND in canonical-index order.
        for (let i = 1; i < sorted.length; i++) {
          expect(compareRiskTier(sorted[i - 1]!, sorted[i]!)).toBeLessThanOrEqual(0);
          expect(RISK_TIER_ORDER.indexOf(sorted[i - 1]!)).toBeLessThanOrEqual(
            RISK_TIER_ORDER.indexOf(sorted[i]!),
          );
        }
      }),
    );
  });

  it("MAX/MIN via the comparator is associative & order-independent (gate fold)", () => {
    // The engine folds many declared tiers into the strictest one; that fold must be the canonical max
    // regardless of input order.
    const maxOf = (xs: RiskTier[]) => xs.reduce((m, x) => (compareRiskTier(x, m) > 0 ? x : m));
    fc.assert(
      fc.property(fc.array(arbTier, { minLength: 1, maxLength: 10 }), (tiers) => {
        const forward = maxOf(tiers);
        const reverse = maxOf([...tiers].reverse());
        const canonicalMax = tiers.reduce((m, x) =>
          RISK_TIER_ORDER.indexOf(x) > RISK_TIER_ORDER.indexOf(m) ? x : m,
        );
        expect(forward).toBe(reverse);
        expect(forward).toBe(canonicalMax);
      }),
    );
  });
});

describe("isRiskTier — guard properties (FR-016: unknown rejected, never defaulted)", () => {
  it("accepts EXACTLY the four canonical tiers", () => {
    fc.assert(
      fc.property(arbTier, (t) => {
        expect(isRiskTier(t)).toBe(true);
      }),
    );
  });

  it("rejects any arbitrary value that is not one of the four tier strings", () => {
    fc.assert(
      fc.property(fc.anything(), (v) => {
        const expected = typeof v === "string" && (RISK_TIER_ORDER as readonly string[]).includes(v);
        expect(isRiskTier(v)).toBe(expected);
      }),
    );
  });

  it("rejects near-miss strings (case / whitespace / superset) — no silent coercion", () => {
    fc.assert(
      fc.property(
        arbTier,
        fc.constantFrom((s: string) => s.toUpperCase(), (s: string) => ` ${s}`, (s: string) => `${s} `, (s: string) => `${s}x`),
        (tier, mangle) => {
          const mangled = mangle(tier);
          // a mangled variant equals a canonical tier only if mangle was a no-op (it never is here).
          expect(isRiskTier(mangled)).toBe((RISK_TIER_ORDER as readonly string[]).includes(mangled));
          expect(isRiskTier(mangled)).toBe(false);
        },
      ),
    );
  });

  it("the safe DEFAULT tier is itself a valid tier", () => {
    expect(isRiskTier(DEFAULT_RISK_TIER)).toBe(true);
  });
});
