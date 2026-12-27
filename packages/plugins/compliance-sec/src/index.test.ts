/**
 * @ever-zero/compliance-sec — U1 scaffold + plumbing suite (047-compliance-sec; T001-T005).
 *
 * Creds-free / offline-deterministic: it exercises ONLY the vendored contract surface + the barrel
 * — no live model, network, or secret (NFR-008). It asserts (a) the public barrel re-exports the
 * contract's real constant exports with their fixed values (the SEC rule set + the proposed defaults),
 * (b) the vendored contract names the SEC and ONLY the SEC's three rules (FR-011, integration phrasing),
 * and (c) the vendored copies stay faithful to the authoritative spec copies (drift guard). The
 * behavioral surfaces (meetsSecMinimum / sinkConformsTo17a4 / validateDisclosures / contributeSec …)
 * land in U2-U6 and are NOT asserted here.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  SEC_RULES,
  SEC_MINIMUM_TIER,
  SEC_DISCLOSURE_REQUIREMENTS,
} from "./index.js";

describe("@ever-zero/compliance-sec barrel — vendored constant exports (U1)", () => {
  it("ships exactly the three named SEC rules in order (FR-011)", () => {
    expect(SEC_RULES).toEqual(["reg-bi", "reg-s-p", "rule-17a-4"]);
  });

  it("names NO regulator/rule beyond the SEC's three (FR-011; integration scope)", () => {
    // The fixed set is frozen to those three — no second regulator, no fourth rule.
    expect([...SEC_RULES].sort()).toEqual(["reg-bi", "reg-s-p", "rule-17a-4"]);
    for (const r of SEC_RULES) {
      expect(["reg-bi", "reg-s-p", "rule-17a-4"]).toContain(r);
    }
  });

  it("defaults the supervisory floor to the proposed 'high' (Reg BI; FR-004)", () => {
    expect(SEC_MINIMUM_TIER).toBe("high");
  });

  it("declares the proposed Reg BI + Reg S-P disclosure requirement set (FR-007)", () => {
    expect(SEC_DISCLOSURE_REQUIREMENTS).toEqual([
      { key: "relationship", rule: "reg-bi", severity: "required" },
      { key: "conflicts", rule: "reg-bi", severity: "required" },
      { key: "privacy-notice", rule: "reg-s-p", severity: "required" },
      { key: "safeguards", rule: "reg-s-p", severity: "advisory" },
    ]);
  });

  it("binds every disclosure requirement to a Reg BI / Reg S-P rule only (NFR-006)", () => {
    for (const req of SEC_DISCLOSURE_REQUIREMENTS) {
      expect(["reg-bi", "reg-s-p"]).toContain(req.rule);
    }
  });
});

describe("@ever-zero/compliance-sec vendored contract — fidelity to the spec copy (U1; drift guard)", () => {
  const specTs = fileURLToPath(
    new URL(
      "../../../../docs/specs/047-compliance-sec/contracts/compliance-sec.ts",
      import.meta.url,
    ),
  );
  const specSchema = fileURLToPath(
    new URL(
      "../../../../docs/specs/047-compliance-sec/contracts/compliance-sec.schema.json",
      import.meta.url,
    ),
  );
  const vendoredTs = fileURLToPath(new URL("./contract.ts", import.meta.url));
  const vendoredSchema = fileURLToPath(new URL("./contract.schema.json", import.meta.url));

  it("vendors the SEC type surface (the contract names the SEC + its three rules)", () => {
    const ts = readFileSync(vendoredTs, "utf8");
    expect(ts).toContain("Securities and Exchange Commission (SEC)");
    expect(ts).toContain("reg-bi");
    expect(ts).toContain("reg-s-p");
    expect(ts).toContain("rule-17a-4");
    // Vendored copies must note the spec copy is authoritative.
    expect(ts).toContain("AUTHORITATIVE SOURCE");
  });

  it("keeps the vendored .ts byte-faithful to the spec copy modulo the engine-types import (NFR-006)", () => {
    const spec = readFileSync(specTs, "utf8");
    const vendored = readFileSync(vendoredTs, "utf8");
    // Strip both headers + the rebound import so the BODY (every SEC shape) is compared verbatim.
    const body = (s: string) => s.slice(s.indexOf("/* ─")).replace(/\r\n/g, "\n");
    const importNormalized = (s: string) =>
      body(s).replace(/} from "[^"]*"; \/\/ 039[^\n]*/, "} from \"<engine>\";");
    expect(importNormalized(vendored)).toBe(importNormalized(spec));
  });

  it("keeps the vendored schema's $defs byte-faithful to the spec copy", () => {
    const spec = JSON.parse(readFileSync(specSchema, "utf8")) as Record<string, unknown>;
    const vendored = JSON.parse(readFileSync(vendoredSchema, "utf8")) as Record<string, unknown>;
    expect(vendored.$defs).toEqual(spec.$defs);
    expect(vendored.properties).toEqual(spec.properties);
  });
});
