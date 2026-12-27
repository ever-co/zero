import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { createImporterFake } from "../src/seams/importer.js";

/**
 * T037 — the off-target document edge case (spec Edge Cases). office-policy.pdf is NOT a job posting:
 * extraction confidence is uniformly low (no Location/Team/Seniority/Apply lines), so its fields are
 * flagged for review rather than silently asserted as job facts.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "..", "fixtures");

describe("off-target document", () => {
  it("office-policy.pdf yields low-confidence, heavily-flagged extraction", () => {
    const importer = createImporterFake();
    const rec = importer.extractDocument(join(FIXTURES, "office-policy.pdf"));
    // No structured job fields → most fields fall below the auto-write threshold.
    expect(rec.needsReview.length).toBeGreaterThan(0);
    expect(rec.needsReview).toEqual(
      expect.arrayContaining(["location", "team"]),
    );
  });

  // GOVERNANCE-decided (§24.3 gates per-FIELD confidence, not per-DOCUMENT membership): an off-target
  // doc is SURFACED FOR RECLASSIFICATION — NOT excluded, NOT forced into the collection.
  it("off-target doc disposition is 'surface-for-reclassification' (not excluded, not forced in)", () => {
    const importer = createImporterFake();
    const off = importer.extractDocument(join(FIXTURES, "office-policy.pdf"));
    // Uniformly low confidence on every job-identifying field + nothing structured recovered.
    expect(off.disposition).toBe("surface-for-reclassification");

    // A real posting is a normal collection member — the disposition discriminates the two.
    const job = importer.extractDocument(join(FIXTURES, "principal-pm.pdf"));
    expect(job.disposition).toBe("collection-member");

    // "Not excluded, not forced in": the record still exists (surfaced) and is NOT silently dropped,
    // and its fields are still flagged for review rather than asserted as job facts.
    expect(off.id).toBeTruthy();
    expect(off.needsReview.length).toBeGreaterThan(0);
  });
});
