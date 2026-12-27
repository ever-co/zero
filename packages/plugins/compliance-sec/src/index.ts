/**
 * @ever-zero/compliance-sec — public barrel (047-compliance-sec; U1/T003).
 *
 * Package role: the OPT-IN, FIRST-and-(v1)-only SEC compliance-framework package. It maps the U.S.
 * Securities and Exchange Commission (SEC) framework — Regulation Best Interest (Reg BI), Regulation
 * S-P (Reg S-P), and Rule 17a-4 — onto the native 039 risk-tier governance ENGINE by registering
 * TIER-CONDITIONAL, TIGHTEN-ONLY controls BEHIND the existing `GovernanceProvider` seam. It mints NO
 * governance primitive, forks NO gate, ships NO audit sink, and is NEVER a default (FR-001/FR-002/
 * FR-003/FR-011). It provides MECHANICAL controls only and CERTIFIES NOTHING (FR-012). The SEC and its
 * three named rules appear here under the integration-plugin exception; no SEC type
 * crosses @ever-zero/core or the 039 engine seam (NFR-006).
 *
 * U1 SCOPE (scaffold + plumbing): this barrel re-exports the VENDORED contract surface (the spec copy
 * docs/specs/047-compliance-sec/contracts/compliance-sec.ts is authoritative) — the SEC shapes the
 * supervision (Reg BI), recordkeeping (Rule 17a-4), and disclosures (Reg BI + Reg S-P) families
 * implement against — plus the contract's real constant exports.
 *
 * U2 SCOPE (the three families + the framework adapter + the plugin entry): the behavioral surfaces are
 * now LANDED and re-exported — Supervision (`meetsSecMinimum`, `supervisedTighten`), Recordkeeping
 * (`defaultSec17a4Profile`, `sinkConformsTo17a4`, `recordableUnder17a4`, the in-memory conforming
 * `inMemorySec17a4Sink` fake), Disclosures (`validateDisclosures`), the contribution + the kernel
 * framework-registry ADAPTER (`buildSecContribution`, `toFrameworkContribution`, `contributeSec`,
 * `secPostureReport`), the config parser (`parseSecConfig`), and the opt-in plugin entry
 * (`secCompliancePlugin`, also the DEFAULT export). Additive-only: U3+ widen this barrel, never break it.
 */

// --- Vendored contract: the SEC shape surface (source of truth for U2-U4) -----------------------
export type {
  SecRuleRef,
  SecFrameworkToken,
  RetentionDeclaration,
  Sec17a4AuditProfile,
  Sec17a4SinkCapabilities,
  DisclosureKey,
  DisclosureRequirement,
  DisclosureDeclaration,
  DisclosureFinding,
  SecFrameworkContribution,
  SecGovernanceContribution,
  SecComplianceConfig,
  Sec17a4AuditConfig,
  SecFrameworkNeeds,
  SecPostureReport,
} from "./contract.js";

// --- Vendored contract: the real constant exports (the fixed SEC rule set + proposed defaults) ----
// NOTE: `SEC_MINIMUM_TIER` is the AUTHORITATIVE export from supervision/supervision.ts (the contract's
// copy is illustrative); re-exported below from the implementing module to avoid a duplicate binding.
export { SEC_RULES, SEC_DISCLOSURE_REQUIREMENTS } from "./contract.js";

// --- U3: the SEC rule registry — the ONLY place SEC rule DATA lives (T020, NFR-006/FR-011) ----------
export { SEC_RULE_REGISTRY, secRule } from "./rules/sec-rules.js";
export type { SecRule, SecFamily } from "./rules/sec-rules.js";

// --- U3: the frozen least-privilege `needs` manifest (T022, P9/FR-010/NFR-008) ---------------------
export { SEC_NEEDS, secNeedsFor } from "./needs.js";
export type { SecTransport } from "./needs.js";

// --- U2: Supervision (Reg BI) — the minimum tier + the supervised tightening (FR-004) -------------
export { SEC_MINIMUM_TIER, meetsSecMinimum, supervisedTighten } from "./supervision/supervision.js";

// --- U4: Supervision (Reg BI) — the canonical named control module (T023, FR-004) -----------------
export {
  REG_BI_MINIMUM_TIER,
  regBiSupervisedTighten,
  raiseToSecMinimum,
} from "./supervision/reg-bi.js";

// --- U2: Recordkeeping (Rule 17a-4) — the audit profile + conformance + the in-memory sink (FR-005/006)
export {
  defaultSec17a4Profile,
  sinkConformsTo17a4,
  recordableUnder17a4,
  inMemorySec17a4Sink,
  SEC_17A4_RETENTION_FLOOR_YEARS,
} from "./recordkeeping/audit-profile.js";
export type { Sec17a4Sink } from "./recordkeeping/audit-profile.js";

// --- U4: Recordkeeping (Rule 17a-4) — the canonical named profile module + the apply/verify handshake
//         (T024/T025, FR-005/FR-006) ---------------------------------------------------------------
export { RULE_17A4_REF, RULE_17A4_RETENTION_FLOOR_YEARS, rule17a4Profile } from "./recordkeeping/rule-17a4.js";
export { verify17a4Conformance, assert17a4Conformance } from "./recordkeeping/audit-profile.js";

// --- U2: Disclosures (Reg BI + Reg S-P) — the boot-time presence validation (FR-007) --------------
export { validateDisclosures } from "./disclosures/disclosures.js";

// --- U4: Disclosures — the canonical named family sets + the union validate module (T026/T027/T028) -
//         `validateDisclosures` from validate.js is exported under an alias to avoid colliding with the
//         U2 entry above (both behave identically by default; the validate.js entry fixes the canonical
//         UNION required set as its default). -----------------------------------------------------
export { REG_BI_DISCLOSURES } from "./disclosures/reg-bi-disclosures.js";
export { REG_SP_DISCLOSURES } from "./disclosures/reg-sp.js";
export {
  SEC_REQUIRED_DISCLOSURES,
  validateDisclosures as validateSecDisclosures,
} from "./disclosures/validate.js";

// --- U2: the SEC contribution behind the 039 seam + the kernel adapter + the honest report ---------
export {
  buildSecContribution,
  toFrameworkContribution,
  contributeSec,
  secPostureReport,
} from "./framework.js";
export type { FrameworkContribution } from "./framework.js";

// --- U5: the canonical honest posture report module (T030) + the operator-responsibility boundary --
//         (`secPostureReport` is re-homed in report.js; the framework.js binding above re-exports it,
//         so both import paths resolve to the same single source of truth — FR-012/NFR-004). --------
export { SEC_OPERATOR_RESPONSIBILITIES } from "./report.js";

// --- U5: trace — surface the report + disclosure findings on the host observability seam (T031) -----
export { traceSecPosture } from "./trace.js";
export type { SecTraceEvent, SecTraceEventKind, SecTraceSink } from "./trace.js";

// --- U6: the exportable eval-harness regression gate (T046) — feature 017 runs these pure, throw-on-
//         violation checkers (floor-invariance + 17a-4-form + disclosure) WITHOUT a test-framework dep;
//         the 039 floor-guard is INJECTED to keep the package kernel-decoupled (NFR-005, Principle 10). --
export {
  assertSecFloorInvariant,
  assertSec17a4FormInvariant,
  assertSecDisclosureInvariant,
  runSecEvalRegressionGate,
} from "./eval-harness.js";
export type { FloorGuardFn } from "./eval-harness.js";

// --- U2: the declarative config parser (secrets by NAME, FR-010) ----------------------------------
export { parseSecConfig } from "./config.js";

// --- U2: the opt-in plugin entry (also the DEFAULT export; FR-001/FR-002) --------------------------
export { secCompliancePlugin } from "./plugin.js";
import { secCompliancePlugin } from "./plugin.js";
export default secCompliancePlugin;
