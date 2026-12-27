/**
 * @ever-zero/compliance-sec · disclosures/disclosures.ts — Reg BI + Reg S-P Disclosures: the boot-time
 * PRESENCE validation (047-compliance-sec; U2/T014). FR-007 (the presence validation), FR-012 (presence
 * only, never content/truth), NFR-006 (no SEC type crosses the seam), NFR-007 (runs once at boot,
 * never on the hot path).
 *
 * Disclosures binds Regulation Best Interest (Reg BI) disclosure obligations + Regulation S-P (Reg S-P)
 * privacy/safeguards onto the deployment as a PRESENCE check: one typed finding per required disclosure
 * (present / missing). It NEVER silently assumes a disclosure is present, and it checks PRESENCE only —
 * never the content or truth of a disclosure (the package authors no disclosure content, FR-012).
 *
 * SEC double-quote house style; pure (no IO).
 *
 * [NEEDS CLARIFICATION] missing-required => hard boot failure vs advisory finding — the proposed default
 * (encoded in the requirement severities, contract.ts) is hard for relationship + privacy-notice.
 */

import {
  SEC_DISCLOSURE_REQUIREMENTS,
  type DisclosureDeclaration,
  type DisclosureFinding,
  type DisclosureRequirement,
} from "../contract.js";

/**
 * Run the boot-time disclosure PRESENCE validation (FR-007). Returns one finding per REQUIRED
 * disclosure, marking it `present` iff its key is in the operator's declaration — otherwise `missing`
 * (never a silent assumption, Acceptance #8). A declared key NOT in the required set is ignored (the
 * function reports only on the required set). Checks PRESENCE only — the declaration is a key list, no
 * content is read (FR-012). Pure + deterministic; runs once at boot (NFR-007).
 */
export function validateDisclosures(
  declared: DisclosureDeclaration,
  required: readonly DisclosureRequirement[] = SEC_DISCLOSURE_REQUIREMENTS,
): readonly DisclosureFinding[] {
  const present = new Set(declared.present);
  return required.map((req) => ({
    key: req.key,
    rule: req.rule,
    status: present.has(req.key) ? "present" : "missing",
    severity: req.severity,
  }));
}
