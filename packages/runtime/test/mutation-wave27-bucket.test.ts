/**
 * cohort bucketing resolution (032 §56, FR-006/015, NFR-009).
 *
 * These tests close mutants that SURVIVED the existing cohort-cache-key suite — each asserts the
 * EXACT broken behavior a representative single mutation introduced:
 *
 *  - B1: `bucketReferrer` catch-branch — the bare-token coarseness guard `/^[a-z-]{1,20}$/`. A
 *        non-coarse bare token (digits / uppercase / >20 chars) MUST NOT leak verbatim into a cohort
 *        dimension. A mutant that returned the token unconditionally (`return referrer`) survived.
 *  - B2: `bucketStage` `/mid/` → 'mid'. A "mid-level" seniority signal must land in the `mid` bucket,
 *        not collapse to `unknown-stage`. A mutant that dropped the `/mid/` arm survived.
 *  - B3: `bucketRole` `/design/` → 'designer'. A "design"-family hint that is NOT the literal token
 *        "designer" (so the closed-set keyword loop misses it) must still map to `designer`. A mutant
 *        that dropped the `/design/` arm survived.
 *
 * Cohort isolation invariant: every emitted value is a MEMBER of the closed policy bucket set — a
 * coarse bucket, never a raw/verbatim signal (the cache-key coarseness floor).
 */

import { describe, it, expect } from "vitest";
import {
  DEFAULT_COHORT_POLICY,
  UNKNOWN_ROLE,
  isKnownRole,
  isKnownStage,
  bucketRole,
  bucketStage,
  bucketReferrer,
} from "../src/index.js";

const p = DEFAULT_COHORT_POLICY;

describe("bucketReferrer bare-token coarseness guard (NFR-009)", () => {
  it("keeps an already-coarse bare token (lowercase/hyphen, ≤20 chars)", () => {
    // The non-URL fallback path: a value that is ALREADY a coarse cohort token is preserved.
    expect(bucketReferrer("social")).toBe("social");
    expect(bucketReferrer("paid-search")).toBe("paid-search");
  });

  it("DROPS a bare token that is not coarse — digits, uppercase, or too long (never verbatim)", () => {
    // B1: these are NOT valid coarse cohorts and must NOT pass through verbatim into a cache dimension.
    expect(bucketReferrer("user12345")).toBeUndefined(); // digits → not coarse
    expect(bucketReferrer("CampaignName")).toBeUndefined(); // uppercase → not coarse
    expect(bucketReferrer("a".repeat(21))).toBeUndefined(); // >20 chars → not coarse
    expect(bucketReferrer("has space")).toBeUndefined(); // whitespace → not coarse
  });

  it("the 20-char boundary is exact: 20 passes, 21 is dropped", () => {
    expect(bucketReferrer("a".repeat(20))).toBe("a".repeat(20)); // boundary inclusive
    expect(bucketReferrer("a".repeat(21))).toBeUndefined(); // one past → dropped
  });
});

describe("bucketStage maps a mid-level hint to the 'mid' bucket", () => {
  it("a 'mid-level engineer' hint lands in 'mid', NOT 'unknown-stage'", () => {
    expect(bucketStage(p, "mid-level engineer")).toBe("mid");
    expect(bucketStage(p, "midweight developer")).toBe("mid");
    // still a member of the closed stage set.
    expect(isKnownStage(p, bucketStage(p, "mid")!)).toBe(true);
  });

  it("a hint with no seniority signal still degrades to unknown-stage (the documented floor)", () => {
    expect(bucketStage(p, "purple monkey")).toBe("unknown-stage");
  });
});

describe("bucketRole maps a 'design'-family hint to 'designer'", () => {
  it("a 'design'-family hint that is NOT the literal token 'designer' still maps to designer", () => {
    // The closed-set keyword loop only catches the literal "designer"; the /design/ regex arm catches
    // these broader phrasings. A mutant dropping that arm would degrade them to unknown-role.
    expect(bucketRole(p, "I do product design")).toBe("designer");
    expect(bucketRole(p, "UX design lead")).toBe("designer");
    // still a member of the closed role set, never verbatim.
    expect(isKnownRole(p, bucketRole(p, "visual design"))).toBe(true);
  });

  it("a hint with no role signal at all is the unknown-role catch-all", () => {
    expect(bucketRole(p, "xyzzy")).toBe(UNKNOWN_ROLE);
  });
});
