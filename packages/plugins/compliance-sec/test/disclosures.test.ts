/**
 * @ever-zero/compliance-sec — T014: the Reg BI + Reg S-P disclosure PRESENCE validation (FR-007).
 *
 * Creds-free / offline-deterministic. The boot-time validation produces one typed finding per required
 * disclosure (present / missing) — it NEVER silently assumes a disclosure is present, and checks
 * PRESENCE only (never content/truth, FR-012). A missing required disclosure is surfaced honestly.
 */

import { describe, expect, it } from "vitest";

import { validateDisclosures, SEC_DISCLOSURE_REQUIREMENTS } from "../src/index.js";

describe("@ever-zero/compliance-sec — disclosure presence validation (T014, FR-007)", () => {
  it("produces exactly one finding per required disclosure", () => {
    const findings = validateDisclosures({ present: [] });
    expect(findings).toHaveLength(SEC_DISCLOSURE_REQUIREMENTS.length);
  });

  it("marks declared disclosures present and undeclared ones missing", () => {
    const findings = validateDisclosures({ present: ["relationship", "privacy-notice"] });
    const byKey = Object.fromEntries(findings.map((f) => [f.key, f.status]));
    expect(byKey["relationship"]).toBe("present");
    expect(byKey["privacy-notice"]).toBe("present");
    expect(byKey["conflicts"]).toBe("missing");
    expect(byKey["safeguards"]).toBe("missing");
  });

  it("never silently assumes presence: an empty declaration yields all-missing findings", () => {
    const findings = validateDisclosures({ present: [] });
    expect(findings.every((f) => f.status === "missing")).toBe(true);
  });

  it("each finding binds to a Reg BI / Reg S-P rule + carries its severity", () => {
    const findings = validateDisclosures({ present: ["relationship"] });
    for (const f of findings) {
      expect(["reg-bi", "reg-s-p"]).toContain(f.rule);
      expect(["required", "advisory"]).toContain(f.severity);
    }
  });

  it("checks PRESENCE only — a present finding asserts nothing about the disclosure's content", () => {
    // The declaration is just a key list; no content is read. A fabricated key is simply ignored as
    // not-required (the function only reports on the REQUIRED set).
    const findings = validateDisclosures({ present: ["relationship", "conflicts", "privacy-notice", "safeguards"] });
    expect(findings.every((f) => f.status === "present")).toBe(true);
  });
});
