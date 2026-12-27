/**
 * @ever-zero/compliance-sec · disclosures/validate.ts — the boot-time disclosure PRESENCE validation over the
 * UNION of the Reg BI + Reg S-P sets (the canonical named family module; 047-compliance-sec; U4/T028).
 * FR-007 (the presence validation), FR-012 (presence only, never content/truth), NFR-007 (runs once at
 * boot, never on the hot path), NFR-006 (no SEC type crosses the seam).
 *
 * This named module composes the two family requirement sets (reg-bi-disclosures.ts T026 + reg-sp.ts
 * T027) into the canonical SEC required-presence set and runs the boot-time validation over it. It
 * produces one typed finding per required disclosure (present / missing) — it NEVER silently assumes a
 * disclosure is present (Acceptance #8), and it checks PRESENCE only, never the content/truth of a
 * disclosure (FR-012). It delegates the per-requirement mapping to the U2 `validateDisclosures` so the
 * validation algorithm has exactly one source of truth; this module fixes the canonical required SET.
 *
 * SEC double-quote house style; pure (no IO).
 */

import type {
  DisclosureDeclaration,
  DisclosureFinding,
  DisclosureRequirement,
} from "../contract.js";
import { validateDisclosures as validateAgainst } from "./disclosures.js";
import { REG_BI_DISCLOSURES } from "./reg-bi-disclosures.js";
import { REG_SP_DISCLOSURES } from "./reg-sp.js";

/**
 * The canonical SEC required-presence disclosure set — the UNION of the Reg BI (T026) + Reg S-P (T027)
 * family sets (FR-007). Frozen declarative data; the boot-time validation runs against this by default.
 */
export const SEC_REQUIRED_DISCLOSURES: readonly DisclosureRequirement[] = Object.freeze([
  ...REG_BI_DISCLOSURES,
  ...REG_SP_DISCLOSURES,
]);

/**
 * Run the boot-time disclosure PRESENCE validation over the canonical SEC required set (FR-007). One
 * finding per required disclosure, marked `present` iff its key is in the operator's declaration —
 * otherwise `missing` (never a silent assumption, Acceptance #8). Checks PRESENCE only (FR-012). Pure +
 * deterministic; runs once at boot (NFR-007). An explicit `required` set overrides the default union.
 */
export function validateDisclosures(
  declared: DisclosureDeclaration,
  required: readonly DisclosureRequirement[] = SEC_REQUIRED_DISCLOSURES,
): readonly DisclosureFinding[] {
  return validateAgainst(declared, required);
}
