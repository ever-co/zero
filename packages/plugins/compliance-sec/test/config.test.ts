/**
 * @ever-zero/compliance-sec — T017: parseSecConfig reads the compliance_sec block; secrets by NAME only.
 *
 * Creds-free / offline-deterministic. parseSecConfig reads the package's own ever.yml options block
 * (separate from the 039 compliance: block, NFR-006). It treats the transportSecret as a NAME only —
 * a blank/whitespace value is ABSENT (fail loud), and an inlined secret VALUE (heuristically: a long
 * token-shaped string) fails loud — mirroring the kernel resolveSecret blank-guard + the deploy-vercel
 * VERCEL_NEEDS by-name precedent.
 */

import { describe, expect, it } from "vitest";

import { parseSecConfig } from "../src/index.js";

describe("@ever-zero/compliance-sec — parseSecConfig (T017, FR-010/FR-013)", () => {
  it("returns the package defaults for an absent block", () => {
    const cfg = parseSecConfig(undefined);
    expect(cfg.minTier).toBeUndefined(); // default resolved later as SEC_MINIMUM_TIER
    expect(cfg.audit).toBeUndefined();
    expect(cfg.disclosures).toBeUndefined();
  });

  it("reads the compliance_sec disclosures + minTier", () => {
    const cfg = parseSecConfig({
      minTier: "critical",
      disclosures: { present: ["relationship", "privacy-notice"] },
    });
    expect(cfg.minTier).toBe("critical");
    expect(cfg.disclosures?.present).toEqual(["relationship", "privacy-notice"]);
  });

  it("reads the audit sink + retention + transportSecret NAME", () => {
    const cfg = parseSecConfig({
      audit: { sink: "@acme/audit-worm", retention: { years: 6 }, transportSecret: "SEC_WORM_TOKEN" },
    });
    expect(cfg.audit?.sink).toBe("@acme/audit-worm");
    expect(cfg.audit?.transportSecret).toBe("SEC_WORM_TOKEN");
  });

  it("treats a BLANK transportSecret as absent (fail loud, never sent)", () => {
    expect(() => parseSecConfig({ audit: { transportSecret: "   " } })).toThrow(/secret|blank|absent/i);
    expect(() => parseSecConfig({ audit: { transportSecret: "" } })).toThrow(/secret|blank|absent/i);
  });

  it("rejects an INLINED secret value (a name only, never the value — P9)", () => {
    // A value that looks like a real token (long, mixed) is rejected — secrets are referenced by NAME.
    expect(() =>
      parseSecConfig({ audit: { transportSecret: "sk-live-abcdef0123456789abcdef0123456789" } }),
    ).toThrow(/name|inline|secret/i);
  });

  it("rejects a minTier that is not a valid risk tier", () => {
    expect(() => parseSecConfig({ minTier: "ultra" as unknown as "high" })).toThrow(/tier/i);
  });
});
