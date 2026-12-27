/**
 * @ever-zero/compliance-sec — T024: the Rule 17a-4 audit PROFILE named module (FR-005).
 *
 * Creds-free / offline-deterministic. The named family module `src/recordkeeping/rule-17a4.ts` is the
 * canonical Rule 17a-4 profile definition (the file tasks.md T024 fixes by path): the
 * write-once / tamper-evident / retention-tagged / reproducible FORM over the engine's existing
 * GovernanceEvent + AuditSink, plus the retention floor. Asserts the named exports + the by-construction
 * `true` axes + a retention >= the rule floor.
 */

import { describe, expect, it } from "vitest";

import {
  RULE_17A4_REF,
  RULE_17A4_RETENTION_FLOOR_YEARS,
  rule17a4Profile,
} from "../src/recordkeeping/rule-17a4.js";

describe("@ever-zero/compliance-sec — Rule 17a-4 profile module (T024, FR-005)", () => {
  it("exposes the rule ref token 'rule-17a-4'", () => {
    expect(RULE_17A4_REF).toBe("rule-17a-4");
  });

  it("the retention floor is the proposed books-and-records floor (>= 1 year)", () => {
    expect(RULE_17A4_RETENTION_FLOOR_YEARS).toBeGreaterThanOrEqual(1);
  });

  it("the default profile asserts all four 17a-4 axes by construction (WORM form)", () => {
    const p = rule17a4Profile();
    expect(p.writeOnce).toBe(true);
    expect(p.tamperEvident).toBe(true);
    expect(p.retentionTagged).toBe(true);
    expect(p.reproducible).toBe(true);
    expect(p.rule).toBe("rule-17a-4");
  });

  it("the default profile carries a retention >= the rule floor", () => {
    const p = rule17a4Profile();
    if ("years" in p.retention) {
      expect(p.retention.years).toBeGreaterThanOrEqual(RULE_17A4_RETENTION_FLOOR_YEARS);
    } else {
      const years = Object.values(p.retention.byRecordClass).map((c) => c.years);
      for (const y of years) expect(y).toBeGreaterThanOrEqual(RULE_17A4_RETENTION_FLOOR_YEARS);
    }
  });

  it("honors an operator-supplied (longer) retention window", () => {
    const p = rule17a4Profile({ years: 10 });
    if ("years" in p.retention) expect(p.retention.years).toBe(10);
  });
});
