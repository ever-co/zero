/**
 * ever.yml `compliance_sec:` + `compliance.frameworks: [sec]` host-side recognition (047; T004).
 *
 * The CLI (the HOST) recognizes the opt-in SEC framework selection and its package-owned options
 * block from ever.yml and threads them, verbatim, into the kernel selection surface — exactly as it
 * passes the 039 `compliance:` block through `parseCompliancePolicy`. The CLI does NOT validate the SEC
 * options (that is `@ever-zero/compliance-sec`'s `parseSecConfig` job); it is a pure, additive pass-through,
 * and the kernel still never opens ever.yml (FR-012, NFR-006).
 *
 * ADDITIVE: an ever.yml with no `compliance_sec:` block and no `sec` framework selection is a no-op
 * (the parse returns `undefined` / `false`), so every pre-047 config boots unchanged (FR-002).
 */

import { describe, expect, it } from "vitest";
import { parseSecCompliance, secFrameworkSelected } from "../src/kernel-bridge.js";

describe("secFrameworkSelected — host-side SEC framework selection detection (T004)", () => {
  it("is false when there is no compliance block (ADDITIVE no-op)", () => {
    expect(secFrameworkSelected({})).toBe(false);
    expect(secFrameworkSelected({ plugins: ["a"] })).toBe(false);
  });

  it("is false when compliance.frameworks omits SEC", () => {
    expect(secFrameworkSelected({ compliance: { risk_tier: "high" } })).toBe(false);
    expect(secFrameworkSelected({ compliance: { frameworks: ["other"] } })).toBe(false);
    expect(secFrameworkSelected({ compliance: { frameworks: [] } })).toBe(false);
  });

  it("is true for the short token form (frameworks: ['sec'])", () => {
    expect(secFrameworkSelected({ compliance: { frameworks: ["sec"] } })).toBe(true);
  });

  it("is true for the package-name token form (frameworks: ['@ever-zero/compliance-sec'])", () => {
    expect(
      secFrameworkSelected({ compliance: { frameworks: ["@ever-zero/compliance-sec"] } }),
    ).toBe(true);
  });

  it("is defensive against a non-array frameworks value (no throw, false)", () => {
    expect(secFrameworkSelected({ compliance: { frameworks: "sec" } })).toBe(false);
    expect(secFrameworkSelected({ compliance: { frameworks: null } })).toBe(false);
  });
});

describe("parseSecCompliance — host-side compliance_sec: options intake (T004)", () => {
  it("returns undefined when there is no compliance_sec block (ADDITIVE no-op)", () => {
    expect(parseSecCompliance({})).toBeUndefined();
    expect(parseSecCompliance({ compliance: { frameworks: ["sec"] } })).toBeUndefined();
  });

  it("returns undefined when compliance_sec is null/non-object (defensive)", () => {
    expect(parseSecCompliance({ compliance_sec: null })).toBeUndefined();
    expect(parseSecCompliance({ compliance_sec: "oops" })).toBeUndefined();
    expect(parseSecCompliance({ compliance_sec: [] })).toBeUndefined();
  });

  it("returns an empty object for an explicit empty compliance_sec: {} (distinct from absent)", () => {
    expect(parseSecCompliance({ compliance_sec: {} })).toEqual({});
  });

  it("passes the SEC options block through VERBATIM (no host-side validation)", () => {
    const block = {
      minTier: "critical",
      audit: { sink: "@acme/audit-worm", retention: { years: 6 }, transportSecret: "SEC_WORM_TOKEN" },
      disclosures: { present: ["relationship", "conflicts", "privacy-notice"] },
    };
    expect(parseSecCompliance({ compliance_sec: block })).toEqual(block);
  });

  it("does not mutate the input (a reviewable data read, Principle 1)", () => {
    const config = { compliance_sec: { disclosures: { present: ["relationship"] } } };
    const snapshot = JSON.parse(JSON.stringify(config));
    parseSecCompliance(config);
    expect(config).toEqual(snapshot);
  });
});
