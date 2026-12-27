/**
 * @ever-zero/compliance-sec — T020: the SEC rule registry is the ONLY place SEC rule DATA lives (NFR-006).
 *
 * Creds-free / offline-deterministic. Asserts `src/rules/sec-rules.ts` is the single confinement point
 * for the declarative SEC rule data: the fixed three-rule set (Reg BI / Reg S-P / Rule 17a-4), a richer
 * per-rule descriptor (token + human title + the published citation + the families it grounds), and that
 * it names NO regulator other than the SEC and NO SEC rule beyond these three (FR-011). The richer
 * registry is keyed by the SAME `SecRuleRef` tokens the contract fixes, so it can never drift from
 * `SEC_RULES`.
 */

import { describe, expect, it } from "vitest";

import { SEC_RULES } from "../src/contract.js";
import { SEC_RULE_REGISTRY, secRule, type SecRule } from "../src/rules/sec-rules.js";

describe("@ever-zero/compliance-sec — the SEC rule registry (T020, NFR-006/FR-011)", () => {
  it("registers exactly the three fixed SEC rules — and no others", () => {
    const tokens = SEC_RULE_REGISTRY.map((r) => r.ref).sort();
    expect(tokens).toEqual(["reg-bi", "reg-s-p", "rule-17a-4"]);
  });

  it("the registry tokens are EXACTLY the contract's SEC_RULES set (no drift)", () => {
    const registryTokens = [...SEC_RULE_REGISTRY.map((r) => r.ref)].sort();
    const contractTokens = [...SEC_RULES].sort();
    expect(registryTokens).toEqual(contractTokens);
  });

  it("each rule carries a human title + the published citation + the families it grounds", () => {
    for (const rule of SEC_RULE_REGISTRY) {
      expect(typeof rule.title).toBe("string");
      expect(rule.title.length).toBeGreaterThan(0);
      expect(typeof rule.citation).toBe("string");
      expect(rule.citation.length).toBeGreaterThan(0);
      expect(Array.isArray(rule.families)).toBe(true);
      expect(rule.families.length).toBeGreaterThan(0);
      for (const fam of rule.families) {
        expect(["supervision", "recordkeeping", "disclosures"]).toContain(fam);
      }
    }
  });

  it("maps each rule to the families it grounds (Reg BI -> supervision+disclosures; 17a-4 -> recordkeeping)", () => {
    expect(secRule("reg-bi").families).toContain("supervision");
    expect(secRule("reg-bi").families).toContain("disclosures");
    expect(secRule("reg-s-p").families).toContain("disclosures");
    expect(secRule("rule-17a-4").families).toContain("recordkeeping");
  });

  it("`secRule` looks up a descriptor by its SecRuleRef token", () => {
    const r: SecRule = secRule("rule-17a-4");
    expect(r.ref).toBe("rule-17a-4");
    expect(r.citation).toMatch(/17a-4/);
  });

  it("names NO regulator other than the SEC and NO rule beyond the three (FR-011)", () => {
    const serialized = JSON.stringify(SEC_RULE_REGISTRY).toLowerCase();
    for (const other of ["finra", "cftc", "occ", "cfpb", "federal reserve", "fdic", "gdpr", "hipaa"]) {
      expect(serialized).not.toContain(other);
    }
    // No SEC rule beyond the three fixed ones leaks into the registry tokens.
    for (const r of SEC_RULE_REGISTRY) {
      expect(["reg-bi", "reg-s-p", "rule-17a-4"]).toContain(r.ref);
    }
  });

  it("the registry is frozen (immutable declarative data)", () => {
    expect(Object.isFrozen(SEC_RULE_REGISTRY)).toBe(true);
    for (const r of SEC_RULE_REGISTRY) expect(Object.isFrozen(r)).toBe(true);
  });
});
