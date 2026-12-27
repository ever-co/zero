/**
 * @ever-zero/compliance-sec · disclosures/reg-bi-disclosures.ts — the Reg BI disclosure requirement set (the
 * canonical named family module; 047-compliance-sec; U4/T026). FR-007 (the required-presence set),
 * FR-012 (presence only, never content/truth), NFR-006 (no SEC type crosses the seam).
 *
 * Regulation Best Interest (Reg BI) requires, among other things, a relationship / Form-CRS-class
 * summary disclosure and a conflicts-of-interest disclosure. This module is the canonical declarative
 * SET of those required disclosures (PRESENCE keys + severity), derived from the vendored contract's
 * authoritative `SEC_DISCLOSURE_REQUIREMENTS` filtered to "reg-bi" so it can NEVER drift from it. It is
 * pure DATA: the boot-time validation (validate.ts, T028) checks PRESENCE of these keys only — it never
 * reads or asserts the content/truth of a disclosure (the package authors no disclosure content, FR-012).
 *
 * SEC double-quote house style; pure (no IO).
 *
 * [NEEDS CLARIFICATION] missing-required => hard boot failure vs advisory finding — the proposed default
 * (encoded in the contract severities) is hard ("required") for relationship.
 */

import { SEC_DISCLOSURE_REQUIREMENTS } from "../contract.js";
import type { DisclosureRequirement } from "../contract.js";

/**
 * The Reg BI required-presence disclosure set (FR-007) — exactly the contract requirements bound to the
 * "reg-bi" rule (relationship / Form-CRS-class + conflicts). Frozen declarative data; no drift from the
 * authoritative contract set.
 */
export const REG_BI_DISCLOSURES: readonly DisclosureRequirement[] = Object.freeze(
  SEC_DISCLOSURE_REQUIREMENTS.filter((d) => d.rule === "reg-bi"),
);
