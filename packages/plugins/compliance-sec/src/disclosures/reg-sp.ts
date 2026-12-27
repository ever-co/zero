/**
 * @ever-zero/compliance-sec · disclosures/reg-sp.ts — the Reg S-P disclosure requirement set (the canonical
 * named family module; 047-compliance-sec; U4/T027). FR-007 (the required-presence set), FR-012
 * (presence only, never content/truth), NFR-006 (no SEC type crosses the seam).
 *
 * Regulation S-P (Privacy of Consumer Financial Information) requires a privacy notice and a safeguards-
 * rule posture. This module is the canonical declarative SET of those required disclosures (PRESENCE
 * keys + severity), derived from the vendored contract's authoritative `SEC_DISCLOSURE_REQUIREMENTS`
 * filtered to "reg-s-p" so it can NEVER drift from it. It is pure DATA: the boot-time validation
 * (validate.ts, T028) checks PRESENCE of these keys only — never the content/truth of a disclosure
 * (the package authors no disclosure content, FR-012).
 *
 * SEC double-quote house style; pure (no IO).
 *
 * [NEEDS CLARIFICATION] missing-required => hard boot failure vs advisory finding — the proposed default
 * (encoded in the contract severities) is hard ("required") for privacy-notice; safeguards is advisory.
 */

import { SEC_DISCLOSURE_REQUIREMENTS } from "../contract.js";
import type { DisclosureRequirement } from "../contract.js";

/**
 * The Reg S-P required-presence disclosure set (FR-007) — exactly the contract requirements bound to the
 * "reg-s-p" rule (privacy-notice + safeguards). Frozen declarative data; no drift from the authoritative
 * contract set.
 */
export const REG_SP_DISCLOSURES: readonly DisclosureRequirement[] = Object.freeze(
  SEC_DISCLOSURE_REQUIREMENTS.filter((d) => d.rule === "reg-s-p"),
);
