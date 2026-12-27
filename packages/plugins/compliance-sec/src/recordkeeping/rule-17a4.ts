/**
 * @ever-zero/compliance-sec · recordkeeping/rule-17a4.ts — the Rule 17a-4 audit PROFILE definition (the
 * canonical named family module; 047-compliance-sec; U4/T024). FR-005 (the 17a-4 profile), FR-010 /
 * NFR-004 (a profile over the EXISTING audit — never a new sink/record type), NFR-006 (no SEC type
 * crosses the seam).
 *
 * Rule 17a-4 (the Exchange Act WORM books-and-records rule) binds onto the native 039 engine as a
 * PROFILE over the existing `GovernanceEvent` + swappable `AuditSink` — write-once / tamper-evident /
 * retention-tagged / reproducible. This named module is the canonical definition of that FORM + the
 * retention floor; the apply/verify handshake (conformance, fail-closed) lives in `audit-profile.ts`
 * (T025). The four axes are `true` by construction (the profile ASSERTS the requirement); a sink that
 * cannot satisfy any of them is non-conforming and FAILS CLOSED (enforced in audit-profile.ts, FR-006).
 *
 * SEC double-quote house style; pure (no IO). Additive: re-uses the U2 `defaultSec17a4Profile` /
 * `SEC_17A4_RETENTION_FLOOR_YEARS` (the authoritative profile builder); does not redefine the shape.
 *
 * [NEEDS CLARIFICATION] the concrete retention period(s) per record class + whether operator-configurable
 * above the rule's floor — the proposed default floor (6 years, the commonly-cited books-and-records
 * floor) is encoded in `SEC_17A4_RETENTION_FLOOR_YEARS`.
 */

import type { RetentionDeclaration, Sec17a4AuditProfile } from "../contract.js";
import { defaultSec17a4Profile, SEC_17A4_RETENTION_FLOOR_YEARS } from "./audit-profile.js";

/** The Rule 17a-4 rule ref token — the provenance the honest posture report cites (FR-005/FR-012). */
export const RULE_17A4_REF = "rule-17a-4" as const;

/** The proposed Rule 17a-4 retention floor, in years (the books-and-records floor) — re-exported here. */
export const RULE_17A4_RETENTION_FLOOR_YEARS = SEC_17A4_RETENTION_FLOOR_YEARS;

/**
 * Build the Rule 17a-4 audit profile (FR-005) — the canonical named entry. All four axes are asserted
 * by construction; the retention defaults to the proposed floor and an operator MAY supply a longer
 * window (validated against the floor by the audit-profile conformance handshake). Delegates to the U2
 * `defaultSec17a4Profile` so the profile shape has exactly one source of truth.
 */
export function rule17a4Profile(retention?: RetentionDeclaration): Sec17a4AuditProfile {
  return retention === undefined ? defaultSec17a4Profile() : defaultSec17a4Profile(retention);
}
