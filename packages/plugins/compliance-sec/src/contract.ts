/**
 * VENDORED CONTRACT — @ever-zero/compliance-sec (047-compliance-sec; U1/T002).
 *
 * AUTHORITATIVE SOURCE: docs/specs/047-compliance-sec/contracts/compliance-sec.ts. This is a vendored
 * copy (the spec copy governs; spec contracts are vendored, not imported). It is byte-faithful to the
 * spec copy EXCEPT the single 039-engine-types import below, whose illustrative path `./risk-tier.js`
 * is rebound to the REAL `@ever-zero/core/governance` subpath so the surface compiles in-package — TYPE-ONLY,
 * with no SEC type crossing the seam (NFR-006). This file is the SOURCE OF TRUTH for all SEC shapes the
 * U2-U4 supervision/recordkeeping/disclosures modules implement against; they import the engine's 039
 * types (RiskTier/GovernancePosture/GovernanceProvider/GovernanceContext/GovernanceEvent/AuditSink) from
 * @ever-zero/core/governance and never redefine them. The package names NO regulator other than the SEC and
 * NO SEC rule beyond Reg BI / Reg S-P / Rule 17a-4 (integration phrasing).
 *
 * ---------------------------------------------------------------------------------------------------
 * Contract: the SEC compliance-framework PACKAGE — `@ever-zero/compliance-sec`.
 *
 * Feature: 047-compliance-sec · Product: framework · Status: Draft.
 * Spec ../spec.md · Plan ../plan.md · Data model ../data-model.md.
 *
 * `@ever-zero/compliance-sec` is an OPT-IN compliance-framework package that maps the U.S. SEC regulatory
 * framework onto Ever Zero's native risk-tier governance ENGINE (039-risk-tiers). It mints NO new
 * governance primitive: it registers SEC-specific, TIER-CONDITIONAL controls BEHIND the engine's
 * existing `GovernanceProvider` seam, where they compose with — and may only TIGHTEN — the posture
 * the declared `risk_tier` already selects (the kernel floor-guard, 039 FR-014). Selected by a
 * `frameworks` token in `ever.yml`, resolved once at boot by `@ever-zero/kernel`; swap it, never fork the
 * core (Principle 8). It is the FIRST and (v1) ONLY compliance-framework package; the registry is the
 * extensible SET of such packages, not a separate component (CON-002).
 *
 * INTEGRATION PRODUCT (named, framed as integration — the ONE exception): the U.S.
 * Securities and Exchange Commission (SEC) regulatory framework — specifically Regulation Best
 * Interest (Reg BI), Regulation S-P (Reg S-P), and Rule 17a-4 (the Exchange Act recordkeeping rule).
 * The SEC is a regulator, so it is named directly. Ever Zero INTEGRATES the SEC
 * framework by encoding its PUBLISHED RULE TEXT as declarative control data — it never claims to *be*
 * SEC-compliant for the operator and never substitutes for counsel; it provides mechanical controls
 * and reports honestly where a control is the operator's responsibility (FR-012). The SEC name, the
 * named rules, and all SEC rule data + control shapes appear ONLY in this package (NFR-006); the
 * generic 039 engine names no regulator.
 *
 * The three SEC-anchored control families, each binding to a control the engine ALREADY owns:
 *   - Supervision (Reg BI / Exchange Act supervisory duty) -> a MINIMUM RiskTier (039 FR-018 handshake)
 *     + the supervised permission-mode default / gate disposition; raise-only (FR-004).
 *   - Recordkeeping (Rule 17a-4 / WORM) -> a PROFILE over the engine's GovernanceEvent/AuditSink
 *     (write-once, tamper-evident, retention-tagged, reproducible); a profile, never a new sink (FR-005/006).
 *   - Disclosures (Reg BI disclosure + Reg S-P privacy/safeguards) -> a boot-time PRESENCE validation
 *     of the required disclosures; presence, never content (FR-007).
 *
 * Design refs: the design (the compliance row — "risk-tier module maps to permission
 *   modes; the SEC framework ships as a separate package"), Part IX (compliance = risk tiers + SEC only;
 *   keep the mechanism extensible), Part X the design (engine core; frameworks separate opt-in
 *   PACKAGES), (defer full SOD; ship the tier->mode/gate/scope mapping), I26 (the shipped set
 *   includes `@ever-zero/compliance-sec`). Sits ON 039-risk-tiers (`RiskTier`, `GovernanceProvider`,
 *   `GovernancePosture`, `GovernanceEvent`, `AuditSink`, the kernel floor-guard, the minimum-tier
 *   handshake), which it CONSUMES and never forks. Constitution: Principle 6 (the policy gate runs
 *   before anything executes; the SEC controls ride the EXISTING gate), Principle 9 (opt-in, token-
 *   selected, least privilege, secrets by name), Principle 10 (reviewable, reversible, eval-gated; the
 *   SEC floor is invariant under self-improvement), Principle 1 (the SEC posture is declarative ever.yml
 *   data, never code), Principle 5 spirit (honest coverage — never a fabricated disclosure/record/status).
 *
 * LOAD-BEARING INVARIANT: every SEC control is a TIGHTENING that registers BEHIND the 039
 *   `GovernanceProvider` seam and rides the 039 kernel floor-guard — it may only RAISE the floor (a
 *   higher minimum tier, a stricter 17a-4 audit profile, an added disclosure presence-check) and MUST
 *   NEVER set any axis the declared `risk_tier` set LAXER; a loosening contribution is rejected, and a
 *   self-improvement commit can never lower the SEC floor (Principle 10). The package mints NO
 *   governance primitive, forks NO gate, and ships NO audit sink — Recordkeeping is a PROFILE over the
 *   existing `AuditSink` (a non-conforming or absent 17a-4 sink FAILS CLOSED), Supervision is a minimum
 *   over the existing `RiskTier`, Disclosures is a boot-time presence check. It names NO regulator other
 *   than the SEC and behaves as ONE citizen of an extensible registry (never assumes exclusivity). No
 *   SEC type crosses `@ever-zero/core`/the 039 seam (NFR-006); the package is opt-in and NEVER a default.
 *
 * Illustrative TypeScript, not an implementation. Shapes fix the WHAT of the SEC package's contribution
 * surface; the HOW (the registered plugin, the encoded Reg BI/Reg S-P/Rule 17a-4 control data, the
 * conforming-sink handshake, the `0 compliance` report rendering) lives in
 * `packages/plugins/compliance-sec/src`. Signatures lean on the REAL 039 governance types — `RiskTier`,
 * `GovernancePosture`, `GovernanceProvider`, `GovernanceContext`, `GovernanceEvent`, `AuditSink` — which
 * are REFERENCED, not redefined here.
 */

// ── Referenced from 039-risk-tiers / @ever-zero/core (owned there; NOT redefined) ──────────────────────
// RiskTier              "low" | "standard" | "high" | "critical" (ordered).                  (039)
// compareRiskTier       (a,b) => number — strictness comparison; the minimum handshake basis. (039)
// GovernancePosture     the resolved coordinated posture a tier maps to.                      (039)
// GovernanceContext     { auditSink?, resolveSecret? } — what `resolve` is given at boot.     (039)
// GovernanceProvider    resolve(tier, ctx) -> GovernancePosture — the seam SEC registers behind. (039)
// GovernanceEvent       { actor, capability, decision, reason, at } — the audited record.      (039)
// AuditSink             write(event) — the swappable sink the 17a-4 profile CONSTRAINS.        (039)
import type {
  RiskTier,
  GovernancePosture,
  GovernanceContext,
  GovernanceProvider,
  GovernanceEvent,
  AuditSink,
} from "@ever-zero/core/governance"; // 039 engine seam TYPES only (the spec copy's illustrative `./risk-tier.js` is rebound to the real @ever-zero/core/governance subpath — type-only, NFR-006)

/* ─────────────────────────────────────────── the named SEC rules (integration scope; SEC-only) */

/**
 * The published SEC rules this package encodes — and the ONLY regulator/rules it names (FR-011). The
 * package names NO regulator other than the SEC and NO SEC rule beyond these three. Each control
 * carries its rule for an honest control->rule trace in the posture report (FR-012). The rule TEXT is
 * encoded as declarative control DATA inside this package (P1; the only place SEC data lives, NFR-006).
 */
export type SecRuleRef =
  | "reg-bi" //      Regulation Best Interest — supervisory duty + disclosure obligation
  | "reg-s-p" //     Regulation S-P — privacy notice + safeguards rule
  | "rule-17a-4"; // Rule 17a-4 — non-rewriteable (WORM) books-and-records recordkeeping

/** The fixed SEC rule set (informational order). The package ships exactly these (FR-011). */
export const SEC_RULES: readonly SecRuleRef[] = ["reg-bi", "reg-s-p", "rule-17a-4"] as const;

/** The registry token for this framework — SEC-only; behaves as one citizen of many (FR-011). */
export type SecFrameworkToken = "sec";

/* ─────────────────────────────────────────── Supervision (Reg BI): the minimum tier (FR-004) */

/**
 * The supervisory floor (Reg BI). Not a new type — a USE of 039's `RiskTier` as a required minimum so
 * the supervised posture cannot be configured away. PROPOSED `"high"`: it couples Supervision to
 * Recordkeeping — `high`/`critical` are exactly the tiers the engine mandates audit at, so the 17a-4
 * profile is never requested where no governance events are emitted (Acceptance #5b). The framework may
 * only RAISE this; below it, the engine errors via the 039 FR-018 minimum-tier handshake (FR-004).
 * [NEEDS CLARIFICATION: raise-the-effective-tier-automatically vs require-and-error; the exact value.]
 */
export const SEC_MINIMUM_TIER: RiskTier = "high";

/**
 * The minimum-tier handshake (039 FR-018): the active tier MUST be >= the SEC minimum. Below it is a
 * configuration error — SEC is never enabled under an insufficient tier (FR-004). RAISE-ONLY: this
 * function never lowers; it only reports whether the floor is met.
 */
export declare function meetsSecMinimum(activeTier: RiskTier, min?: RiskTier): boolean;

/* ─────────────────────────────────────────── Recordkeeping (Rule 17a-4): the audit PROFILE (FR-005/006) */

/**
 * A retention declaration — each window MUST be >= the Rule 17a-4 floor for its record class; a shorter
 * window is non-conforming (fail closed, Edge case). [NEEDS CLARIFICATION: the concrete period(s) per
 * record class + whether operator-configurable above the rule's floor — the spec fixes the REQUIREMENT
 * (retention-tagged, >= floor, reproducible), not the numbers.]
 */
export type RetentionDeclaration =
  | { readonly years: number }
  | { readonly byRecordClass: Readonly<Record<string, { readonly years: number }>> };

/**
 * The Rule 17a-4 audit PROFILE: the FORM the engine's already-written `GovernanceEvent`s + the
 * configured `AuditSink` MUST satisfy at audit-mandated tiers (FR-005). A profile OVER the existing
 * audit — NOT a new sink, NOT a new record type (it constrains, never replaces — 039 FR-010/NFR-004).
 * The booleans are `true` by construction (the profile asserts the requirement); a sink that cannot
 * satisfy any of them is non-conforming and FAILS CLOSED (FR-006, NFR-002).
 */
export interface Sec17a4AuditProfile {
  readonly writeOnce: true; //       WORM — no in-place update of a written record (Rule 17a-4)
  readonly tamperEvident: true; //   hash-chained / monotonically sequence-numbered (Rule 17a-4)
  readonly retentionTagged: true; // each record tagged for its retention period (Rule 17a-4)
  readonly reproducible: true; //    reproducible on demand — legible, exportable (Rule 17a-4)
  readonly retention: RetentionDeclaration;
  readonly rule: "rule-17a-4";
}

/**
 * What a conforming `AuditSink` advertises — the handshake the profile checks (FR-006). A sink that is
 * absent, cannot guarantee write-once / tamper-evidence / reproducibility, or whose retention window is
 * shorter than required is NON-CONFORMING => fail closed (the framework never silently downgrades).
 */
export interface Sec17a4SinkCapabilities {
  readonly writeOnce: boolean;
  readonly tamperEvident: boolean;
  readonly retentionWindow: RetentionDeclaration;
  readonly reproducible: boolean;
}

/**
 * Check a sink against the 17a-4 profile (FR-006). Returns the conformance verdict + the failing
 * axes (for the honest report) — it NEVER returns "conforming" for a sink missing any axis or with a
 * too-short retention (NFR-002). A non-conforming or absent sink FAILS CLOSED at boot.
 * [NEEDS CLARIFICATION: refuse-to-boot vs degrade-to-the-engine's-deny-posture — coordinated with 039.]
 */
export declare function sinkConformsTo17a4(
  caps: Sec17a4SinkCapabilities | undefined,
  profile: Sec17a4AuditProfile,
): { readonly conforms: boolean; readonly failing: readonly string[] };

/* ─────────────────────────────────────────── Disclosures (Reg BI + Reg S-P): presence check (FR-007) */

/**
 * The canonical declared-disclosure keys the boot-time validation recognizes (Reg BI relationship +
 * conflicts; Reg S-P privacy notice + safeguards). [NEEDS CLARIFICATION: the exact vocabulary + where
 * the operator declares presence in ever.yml — proposed below.]
 */
export type DisclosureKey =
  | "relationship" //   Reg BI — the relationship / Form-CRS-class summary disclosure
  | "conflicts" //      Reg BI — the conflicts-of-interest disclosure
  | "privacy-notice" // Reg S-P — the privacy notice
  | "safeguards"; //    Reg S-P — the safeguards-rule posture

/** One required SEC disclosure the validation checks for PRESENCE (FR-007). Severity is PROPOSED. */
export interface DisclosureRequirement {
  readonly key: DisclosureKey;
  readonly rule: Extract<SecRuleRef, "reg-bi" | "reg-s-p">;
  /** PROPOSED: relationship + privacy-notice = "required" (hard); softer items = "advisory". [NEEDS CLARIFICATION] */
  readonly severity: "required" | "advisory";
}

/** The required-presence set the validation runs against (Reg BI + Reg S-P). PROPOSED contents. */
export const SEC_DISCLOSURE_REQUIREMENTS: readonly DisclosureRequirement[] = [
  { key: "relationship", rule: "reg-bi", severity: "required" },
  { key: "conflicts", rule: "reg-bi", severity: "required" },
  { key: "privacy-notice", rule: "reg-s-p", severity: "required" },
  { key: "safeguards", rule: "reg-s-p", severity: "advisory" }, // PROPOSED
] as const;

/** The operator's DECLARATION of which disclosures are present — presence, NOT content (FR-012). */
export interface DisclosureDeclaration {
  readonly present: readonly DisclosureKey[];
}

/** The typed, attributable result per required disclosure — never a silent assumption (FR-007/Acceptance #8). */
export interface DisclosureFinding {
  readonly key: DisclosureKey;
  readonly rule: Extract<SecRuleRef, "reg-bi" | "reg-s-p">;
  readonly status: "present" | "missing";
  readonly severity: "required" | "advisory";
}

/**
 * Run the boot-time disclosure PRESENCE validation (FR-007). One finding per required disclosure; a
 * missing required one is surfaced honestly and the deployment is NOT reported disclosure-complete
 * (Acceptance #8). Checks PRESENCE only — never the content/truth of a disclosure (FR-012). Runs ONCE
 * at boot, never on the hot path (NFR-007). [NEEDS CLARIFICATION: missing-required => hard boot failure
 * vs advisory finding — proposed hard for relationship + privacy-notice.]
 */
export declare function validateDisclosures(
  declared: DisclosureDeclaration,
  required?: readonly DisclosureRequirement[],
): readonly DisclosureFinding[];

/* ─────────────────────────────────────────── the contribution registered behind the 039 seam (FR-001) */

/**
 * What the SEC package contributes through the 039 `GovernanceProvider` seam (FR-001). NOT a new gate
 * or posture type — the bundle of TIGHTENING controls the engine folds into the posture it resolves
 * (FR-001/FR-008). Pure data, built ONCE at boot during the engine's resolve phase (NFR-007). The
 * kernel floor-guard accepts it only because every field can only RAISE strictness (039 FR-014).
 */
export interface SecFrameworkContribution {
  readonly framework: SecFrameworkToken; // exactly "sec" — names no other regulator (FR-011)
  readonly minimumTier: RiskTier; //       Supervision: the supervisory floor (FR-004); raise-only
  readonly auditProfile: Sec17a4AuditProfile; // Recordkeeping: the 17a-4 form over AuditSink (FR-005)
  readonly disclosures: readonly DisclosureRequirement[]; // Disclosures: required-presence set (FR-007)
  readonly rules: readonly SecRuleRef[]; // provenance: the rules these controls encode (FR-012)
}

/**
 * A SEC contribution applied to a posture MUST only TIGHTEN (FR-008). This wraps the EXISTING 039
 * `GovernanceProvider`: it raises the floor (minimum tier), upgrades the audit to the 17a-4 form, and
 * attaches the disclosure validation — it NEVER sets an axis laxer than `base.resolve(...)` produced.
 * A hypothetical loosening would be rejected by the 039 kernel floor-guard (this wrapper relies on it,
 * it adds no second guard — NFR-003/NFR-005).
 */
export interface SecGovernanceContribution {
  /** The base 039 provider this contribution tightens (CONSUMED, never forked). */
  readonly base: GovernanceProvider;
  readonly contribution: SecFrameworkContribution;
  /**
   * Resolve the tier through the base engine, then APPLY the SEC tightening. Errors if the active tier
   * is below the SEC minimum (the 039 FR-018 handshake) or if the audit sink is non-conforming for a
   * 17a-4-obligated deployment (FR-004/FR-006). Runs ONCE at boot (NFR-007).
   */
  resolve(tier: RiskTier, ctx: GovernanceContext): Promise<GovernancePosture> | GovernancePosture;
}

/* ─────────────────────────────────────────── declarative selection (ever.yml, secrets by name) */

/**
 * The SEC package's OWN `ever.yml` options block (PROPOSED) — purely declarative, all keys optional,
 * secrets BY NAME (P9, FR-010/FR-013). SEPARATE from the 039 `compliance:` block so NO SEC type crosses
 * the 039/core seam (NFR-006); the 039 engine treats the `compliance-sec` token as opaque pass-through
 * (039 FR-017) and never parses these options. Selecting the token with no options uses the package
 * defaults. The runtime-validated shape is `compliance-sec.schema.json`.
 */
export interface SecComplianceConfig {
  /** Override the supervisory floor UPWARD only (default `SEC_MINIMUM_TIER`); a lower value is rejected (FR-004/FR-008). */
  readonly minTier?: RiskTier;
  /** 17a-4 profile knobs + the conforming-sink selection (FR-005/FR-010). */
  readonly audit?: Sec17a4AuditConfig;
  /** The operator's declaration of which disclosures are present — presence, NOT content (FR-007/FR-012). */
  readonly disclosures?: DisclosureDeclaration;
}

export interface Sec17a4AuditConfig {
  /** The conforming `AuditSink` selector (a token resolved like any provider). Non-conforming/absent => fail closed (FR-006). */
  readonly sink?: string;
  /** Retention window(s) within the rule's floor (FR-005). [NEEDS CLARIFICATION: exact period(s).] */
  readonly retention?: RetentionDeclaration;
  /** The NAME of a secret for the archive/WORM transport (P9, FR-010) — a name only, never the value. */
  readonly transportSecret?: string;
}

/**
 * The least-privilege `needs` the `@ever-zero/compliance-sec` plugin declares (Principle 9; FR-010). EMPTY
 * by default — the creds-free path (an in-memory 17a-4-conforming sink + a declared disclosure set)
 * needs no network, secret, or filesystem (NFR-008). A network host / by-name secret is required ONLY
 * for an opt-in external WORM/archive transport; a blank/whitespace secret is ABSENT (fail loud), never
 * sent. Records go to the sink, never the data repo (the audit log is not a fact, P1).
 */
export interface SecFrameworkNeeds {
  readonly network?: readonly string[]; // empty unless an external recordkeeping transport is enabled
  readonly secrets?: readonly string[]; // NAMES only, for the archive/attestation transport only (P9)
  readonly filesystem?: readonly string[]; // none by default
}

/* ─────────────────────────────────────────── the honest posture report (FR-012, NFR-004) */

/**
 * The reviewable, attributable description of the controls the framework added AND the honest
 * operator-responsibility boundary (FR-012, NFR-004). It reads like a description of the regulatory
 * posture, not a codebase; bi-modal (human + machine, P7). It CERTIFIES NOTHING.
 */
export interface SecPostureReport {
  readonly framework: SecFrameworkToken;
  readonly minimumTier: RiskTier; //   the supervisory floor in force (FR-004)
  readonly effectiveTier: RiskTier; // the resolved active tier (>= minimumTier)
  readonly auditProfile: Sec17a4AuditProfile; // the 17a-4 form in force (FR-005)
  readonly sinkConforms: boolean; //   whether the configured sink satisfies the profile (FR-006)
  readonly disclosures: readonly DisclosureFinding[]; // present/missing per required disclosure (FR-007)
  readonly rules: readonly SecRuleRef[]; // the rules these controls encode (FR-012)
  /** The HONEST boundary: what remains the operator's responsibility (never fabricated — FR-012). */
  readonly operatorResponsibilities: readonly string[];
  /** ALWAYS false — the framework provides mechanical controls; it certifies nothing, is not legal advice (FR-012). */
  readonly certifiesCompliance: false;
}

/* ─────────────────────────────────────────── the plugin entry (PLANNED) + illustrative wiring */

/**
 * The `@ever-zero/compliance-sec` plugin (PLANNED): a `definePlugin(...)` whose `provides` REGISTERS the SEC
 * contribution behind the 039 `GovernanceProvider` seam (it adds NO new ProviderRef of its own — it
 * contributes to the engine's, FR-001/FR-003). `apply` is opt-in (selected by the `compliance-sec`
 * token, P9). It edits NOTHING in `@ever-zero/core`/the 039 engine/other plugins (FR-003/NFR-003).
 */
export declare const secCompliancePlugin: unknown; // a EverPlugin (shape owned by @ever-zero/plugin)

/**
 * Illustrative: build the SEC contribution from config + the package's encoded SEC rule data, then wrap
 * the base 039 provider. RAISE the minimum tier, UPGRADE the audit to the 17a-4 profile, ATTACH the
 * disclosure validation — all TIGHTENING, all behind the 039 seam + floor-guard. Errors if the active
 * tier is below the SEC minimum (039 FR-018) or the sink is non-conforming (FR-006). Nothing here mints
 * a primitive, forks a gate, or ships a sink.
 */
export declare function contributeSec(
  base: GovernanceProvider,
  config?: SecComplianceConfig,
): SecGovernanceContribution;

/**
 * Illustrative: produce the honest posture report (FR-012). It records the controls added, the
 * conforming-sink verdict, the disclosure findings, and the operator-responsibility boundary —
 * `certifiesCompliance` is ALWAYS false. It NEVER fabricates a disclosure, a record, or a "compliant"
 * status (Principle 5 spirit).
 */
export declare function secPostureReport(
  posture: GovernancePosture,
  contribution: SecFrameworkContribution,
  findings: readonly DisclosureFinding[],
  sinkConforms: boolean,
): SecPostureReport;

/**
 * Illustrative: the 17a-4 form a `GovernanceEvent` must be RECORDABLE in at an audit-mandated tier — a
 * constraint over the EXISTING event (039), never a new record type. Returns whether the event, written
 * through the conforming sink, satisfies the profile (it does NOT mutate the event). On a 17a-4-obligated
 * deployment, an event that cannot be recorded in-form is a governance failure, never a silent drop
 * (FR-005/FR-006, inherits 039 NFR-002).
 */
export declare function recordableUnder17a4(
  event: GovernanceEvent,
  sink: AuditSink,
  profile: Sec17a4AuditProfile,
): Promise<boolean>;
