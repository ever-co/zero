/**
 * @ever-zero/compliance-sec — T026/T027/T028: the disclosure requirement sets + the validate named module.
 *
 * Creds-free / offline-deterministic. The named family modules:
 *   - `src/disclosures/reg-bi-disclosures.ts` (T026, FR-007) — the Reg BI requirement set
 *     (relationship / Form-CRS-class + conflicts), all bound to "reg-bi".
 *   - `src/disclosures/reg-sp.ts` (T027, FR-007) — the Reg S-P requirement (privacy-notice + safeguards),
 *     all bound to "reg-s-p".
 *   - `src/disclosures/validate.ts` (T028, FR-007/FR-012) — `validateDisclosures(declared)` over the
 *     UNION of both sets, producing typed present/missing findings; never assumes present.
 */

import { describe, expect, it } from "vitest";

import { REG_BI_DISCLOSURES } from "../src/disclosures/reg-bi-disclosures.js";
import { REG_SP_DISCLOSURES } from "../src/disclosures/reg-sp.js";
import {
  validateDisclosures,
  SEC_REQUIRED_DISCLOSURES,
} from "../src/disclosures/validate.js";

describe("@ever-zero/compliance-sec — Reg BI disclosure set (T026, FR-007)", () => {
  it("includes the relationship + conflicts disclosures, all bound to reg-bi", () => {
    const keys = REG_BI_DISCLOSURES.map((d) => d.key);
    expect(keys).toContain("relationship");
    expect(keys).toContain("conflicts");
    for (const d of REG_BI_DISCLOSURES) expect(d.rule).toBe("reg-bi");
  });
});

describe("@ever-zero/compliance-sec — Reg S-P disclosure set (T027, FR-007)", () => {
  it("includes the privacy-notice + safeguards disclosures, all bound to reg-s-p", () => {
    const keys = REG_SP_DISCLOSURES.map((d) => d.key);
    expect(keys).toContain("privacy-notice");
    expect(keys).toContain("safeguards");
    for (const d of REG_SP_DISCLOSURES) expect(d.rule).toBe("reg-s-p");
  });
});

describe("@ever-zero/compliance-sec — validate (union) named module (T028, FR-007/FR-012)", () => {
  it("the required set is the UNION of the Reg BI + Reg S-P sets", () => {
    expect(SEC_REQUIRED_DISCLOSURES).toHaveLength(
      REG_BI_DISCLOSURES.length + REG_SP_DISCLOSURES.length,
    );
    const keys = new Set(SEC_REQUIRED_DISCLOSURES.map((d) => d.key));
    expect(keys.has("relationship")).toBe(true);
    expect(keys.has("conflicts")).toBe(true);
    expect(keys.has("privacy-notice")).toBe(true);
    expect(keys.has("safeguards")).toBe(true);
  });

  it("produces exactly one finding per required disclosure (over the union)", () => {
    const findings = validateDisclosures({ present: [] });
    expect(findings).toHaveLength(SEC_REQUIRED_DISCLOSURES.length);
  });

  it("marks declared present + undeclared missing — never assumes present", () => {
    const findings = validateDisclosures({ present: ["relationship", "privacy-notice"] });
    const byKey = Object.fromEntries(findings.map((f) => [f.key, f.status]));
    expect(byKey["relationship"]).toBe("present");
    expect(byKey["privacy-notice"]).toBe("present");
    expect(byKey["conflicts"]).toBe("missing");
    expect(byKey["safeguards"]).toBe("missing");
  });

  it("an empty declaration yields all-missing findings (no silent assumption, Acceptance #8)", () => {
    const findings = validateDisclosures({ present: [] });
    expect(findings.every((f) => f.status === "missing")).toBe(true);
  });

  it("each finding binds to a Reg BI / Reg S-P rule + carries a severity (typed result)", () => {
    const findings = validateDisclosures({ present: ["relationship"] });
    for (const f of findings) {
      expect(["reg-bi", "reg-s-p"]).toContain(f.rule);
      expect(["required", "advisory"]).toContain(f.severity);
    }
  });
});
