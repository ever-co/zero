/**
 * @ever-zero/compliance-sec · rules/sec-rules.ts — the SEC rule registry: the published SEC rules this
 * package encodes as declarative control DATA (047-compliance-sec; U3/T020). FR-011 (names ONLY the SEC
 * and ONLY these three rules), FR-012 (each control traces to its rule for the honest posture report),
 * NFR-006 (the ONLY place SEC rule data lives — no SEC string crosses @ever-zero/core or the 039 engine seam),
 * Principle 1 (the rules are DATA, never code/config that runs).
 *
 * This module is the single confinement point for the SEC rule descriptors. It maps each fixed
 * `SecRuleRef` token (the contract's authoritative set, vendored in ../contract.ts) onto a richer
 * descriptor — the human title, the published citation, and the control FAMILIES it grounds. The
 * registry is keyed by the SAME tokens the contract fixes, so it can NEVER drift from `SEC_RULES`. It is
 * frozen declarative data; it performs NO IO and contributes NO behavior — the families consume it for
 * provenance only. It names NO regulator other than the SEC and NO SEC rule beyond Reg BI / Reg S-P /
 * Rule 17a-4 (FR-011).
 *
 * SEC double-quote house style; pure (no IO).
 */

import { SEC_RULES } from "../contract.js";
import type { SecRuleRef } from "../contract.js";

/** The three SEC control families a rule may ground (the package's own families — no SEC string). */
export type SecFamily = "supervision" | "recordkeeping" | "disclosures";

/**
 * A richer descriptor for one published SEC rule — the provenance the honest posture report cites
 * (FR-012). Pure DATA: the token (the contract's `SecRuleRef`), a human title, the published citation,
 * and the families the rule grounds. NOT the rule text/legal interpretation — a declarative reference
 * the package's mechanical controls trace back to (the package certifies nothing, FR-012).
 */
export interface SecRule {
  /** The fixed token — exactly one of the contract's `SEC_RULES` (FR-011; no drift). */
  readonly ref: SecRuleRef;
  /** The human-readable rule title (for the posture report; bi-modal, P7). */
  readonly title: string;
  /** The published citation (CFR / regulation reference) — provenance only, never legal advice. */
  readonly citation: string;
  /** The control families this rule grounds in this package (provenance for the report, FR-012). */
  readonly families: readonly SecFamily[];
}

/**
 * The SEC rule registry — the package ships EXACTLY these three rules (FR-011). The ONLY place SEC rule
 * data lives (NFR-006). Frozen declarative data. Reg BI grounds Supervision + Disclosures; Reg S-P
 * grounds Disclosures; Rule 17a-4 grounds Recordkeeping. The richer data is the provenance the honest
 * `SecPostureReport` cites; it carries NO behavior and NO obligation beyond the mechanical controls.
 */
export const SEC_RULE_REGISTRY: readonly SecRule[] = Object.freeze([
  Object.freeze({
    ref: "reg-bi",
    title: "Regulation Best Interest (Reg BI)",
    citation: "17 CFR 240.15l-1",
    families: Object.freeze(["supervision", "disclosures"] as const),
  }),
  Object.freeze({
    ref: "reg-s-p",
    title: "Regulation S-P (Privacy of Consumer Financial Information)",
    citation: "17 CFR Part 248",
    families: Object.freeze(["disclosures"] as const),
  }),
  Object.freeze({
    ref: "rule-17a-4",
    title: "Rule 17a-4 (non-rewriteable books-and-records recordkeeping)",
    citation: "17 CFR 240.17a-4",
    families: Object.freeze(["recordkeeping"] as const),
  }),
] as const) as readonly SecRule[];

/**
 * Look up a rule descriptor by its `SecRuleRef` token. Throws if the token is not one of the three fixed
 * SEC rules (it never is, by the type — this guards against an out-of-band string only). Pure (no IO).
 */
export function secRule(ref: SecRuleRef): SecRule {
  const found = SEC_RULE_REGISTRY.find((r) => r.ref === ref);
  if (found === undefined) {
    // Unreachable for a well-typed `SecRuleRef`; a defensive guard for an out-of-band string (FR-011).
    throw new Error(`[compliance-sec] unknown SEC rule '${String(ref)}' (the package ships only ${SEC_RULES.join(", ")})`);
  }
  return found;
}
