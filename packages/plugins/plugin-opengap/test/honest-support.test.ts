/**
 * @ever-zero/plugin-opengap — T018 honest support record (045, FR-013, NFR-007; acceptance #9).
 *
 * Offline-deterministic. Against `full/` and `unsupported-field/`, each recognized convention and
 * `agent.yaml` field carries a typed, observable support level, and an `agent.yaml` field with no
 * Ever Zero equivalent is REPORTED — never silently dropped or faked. The static support record is the
 * source of truth the RecognitionReport reads. The field-by-field support matrix is a skipped TODO
 * pending research.md.
 */

import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { supportRecord, recognize } from "../src/index.js";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fx = (name: string) => join(fixturesDir, name);

describe("T018 — honest support record (FR-013, NFR-007)", () => {
  it("declares honored / partial / unsupported as a static, reviewable record", () => {
    const rec = supportRecord();
    expect(rec.honored.length).toBeGreaterThan(0);
    // SEC is the only honored built-in framework; FINRA et al. are partial.
    expect(rec.honored).toContain("compliance:risk_tier");
    expect(rec.partial.some((p) => p.subject.includes("finra"))).toBe(true);
    // channels/schedules are out of scope (unsupported), reported not dropped.
    expect(rec.unsupported).toContain("channels");
  });

  it("reports an out-of-scope agent.yaml field, never silently drops or fakes it", async () => {
    const report = await recognize(fx("unsupported-field"));
    // `channels:` is out of scope -> surfaced in `unsupported`, not invented as a recognized concept.
    expect(report.unsupported).toContain("channels");
    expect(report.recognized.some((c) => (c.concept as string) === "channels")).toBe(false);
  });

  it("reports a non-built-in compliance framework as partial with a remedy", async () => {
    const report = await recognize(fx("compliance-high"));
    const finra = report.partial.find((p) => p.subject.includes("finra"));
    expect(finra).toBeDefined();
    expect(finra?.reason).toMatch(/SEC/i);
    expect(finra?.remedy).toBeDefined();
  });

  // [NEEDS CLARIFICATION] (T018): the exact field-by-field agent.yaml support matrix
  // (honored/advisory/ignored per v0.1..v0.4 field). Pending research.md.
  it.todo("the field-by-field agent.yaml support matrix is finalized (pending research.md)");
});
