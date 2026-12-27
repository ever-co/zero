/**
 * @ever-zero/export-core — T011 target.test.ts (TDD: written to FAIL first).
 *
 * Role: the `ExportTarget` identifier validates the canonical target strings, the name-token matcher
 * maps a package name-token (`@ever-zero/export-X` / `ever-export-X` / `export-X` / `X`) to the
 * `0 export <target>` argument, and an unknown/out-of-scope target is a typed unrecognized result
 * (no silent substitution). The accumulating `ExportAdapterRef` ('ever.export') is minted HERE.
 *
 * FR/CON: FR-001, FR-011, CL-6, acceptance #9.
 */

import { describe, expect, it } from "vitest";
import { EXPORT_TARGETS } from "../src/contracts.js";
import {
  ExportAdapterRef,
  isExportTargetId,
  matchTargetToken,
} from "../src/target.js";

describe("target — ExportTargetId validation", () => {
  it("accepts each canonical target id", () => {
    for (const t of EXPORT_TARGETS) {
      expect(isExportTargetId(t)).toBe(true);
    }
  });

  it("rejects an out-of-scope / unknown id (no silent substitution)", () => {
    expect(isExportTargetId("lyzr")).toBe(false);
    expect(isExportTargetId("claude")).toBe(false);
    expect(isExportTargetId("")).toBe(false);
    expect(isExportTargetId("CLAUDE-CODE")).toBe(false);
  });
});

describe("target — name-token matcher (package name → 0 export argument)", () => {
  it("maps the @ever-zero/export-X form", () => {
    const r = matchTargetToken("@ever-zero/export-claude-code");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.target).toBe("claude-code");
  });

  it("maps the ever-export-X form", () => {
    const r = matchTargetToken("ever-export-openai");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.target).toBe("openai");
  });

  it("maps the export-X form", () => {
    const r = matchTargetToken("export-github");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.target).toBe("github");
  });

  it("maps the bare X form", () => {
    const r = matchTargetToken("gemini");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.target).toBe("gemini");
  });

  it("an unrecognized token is a typed unrecognized result (never substituted)", () => {
    const r = matchTargetToken("@ever-zero/export-lyzr");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.token).toBe("@ever-zero/export-lyzr");
      expect(r.candidate).toBe("lyzr");
    }
  });

  it("a completely malformed token is unrecognized, not coerced", () => {
    const r = matchTargetToken("???");
    expect(r.ok).toBe(false);
  });
});

describe("target — ExportAdapterRef token (minted in export-core)", () => {
  it("is the accumulating 'ever.export' companion ref", () => {
    expect(ExportAdapterRef.id).toBe("ever.export");
  });
});
