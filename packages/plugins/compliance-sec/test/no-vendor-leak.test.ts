/**
 * @ever-zero/compliance-sec — T007: NO SEC-data leak across the seam (NFR-006, mirrors deploy-vercel/no-fork).
 *
 * Creds-free / offline-deterministic. Asserts the SEC rule data + SEC-specific TYPES live ONLY in this
 * package: the contribution the package projects onto the kernel's framework placeholder exposes only
 * the GENERIC 039 shape (`{ name, minTier?, tighten? }`) — no SEC rule strings, no SEC vocabulary —
 * so nothing SEC-specific crosses @ever-zero/core or the 039 engine seam.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { buildSecContribution, toFrameworkContribution } from "../src/index.js";

describe("@ever-zero/compliance-sec — no SEC-data leak across the 039 seam (T007, NFR-006)", () => {
  it("the adapted contribution exposes ONLY the generic kernel placeholder shape", () => {
    const fw = toFrameworkContribution(buildSecContribution());
    // Exactly the kernel's { name, minTier?, tighten? } keys — no SEC-specific field rides across.
    const keys = Object.keys(fw).sort();
    expect(keys).toEqual(["minTier", "name", "tighten"].filter((k) => k in fw).sort());
    for (const k of keys) expect(["name", "minTier", "tighten"]).toContain(k);
  });

  it("the generic tighten patch carries NO SEC rule data (only 039 posture axes)", () => {
    const fw = toFrameworkContribution(buildSecContribution());
    const serialized = JSON.stringify(fw.tighten ?? {});
    for (const rule of ["reg-bi", "reg-s-p", "rule-17a-4"]) {
      expect(serialized).not.toContain(rule);
    }
    // The tighten patch's keys are a subset of the 039 GovernancePosture axes.
    const postureAxes = [
      "tier",
      "permissionModeDefault",
      "gateDisposition",
      "auditMandated",
      "toolScopeEnforced",
      "killSwitchEnabled",
    ];
    for (const k of Object.keys(fw.tighten ?? {})) expect(postureAxes).toContain(k);
  });

  it("SEC rule data + types are imported ONLY from @ever-zero/core/governance type-side, never re-minted", () => {
    // The engine seam import in this package is type-only from @ever-zero/core/governance; the SEC strings
    // live in src/ only. Grep the core governance barrel to prove it names no regulator.
    const coreGov = fileURLToPath(
      new URL("../../../core/src/governance/index.ts", import.meta.url),
    );
    const text = readFileSync(coreGov, "utf8");
    for (const term of ["reg-bi", "reg-s-p", "rule-17a-4", "SEC", "Securities and Exchange"]) {
      expect(text).not.toContain(term);
    }
  });
});
