import { describe, expect, it } from "vitest";

import {
  DEFAULT_CONFIDENCE_POLICY,
  assembleExtractedRecord,
  gateByConfidence,
  projectForRender,
} from "../src/extract-record.js";
import type { FieldConfidence, JobFields } from "../src/contracts.js";

/**
 * T010 — confidence-gated extraction (FR-004, NFR-005, contracts/extraction-record.ts).
 */
const fields: JobFields = {
  title: "Senior Rust Engineer",
  location: "Remote (EU)",
  team: "Platform",
  seniority: "senior",
  salary: null,
  description: "Own the core extraction runtime.",
  applyUrl: "https://acme.example.com/apply/senior-rust",
};

describe("gateByConfidence", () => {
  it("auto-writes >= autoWriteThreshold; flags < autoWriteThreshold", () => {
    const confidence: FieldConfidence = {
      title: 0.98, // auto-written
      salary: 0.4, // below reviewFloor → needsReview
      location: 0.85, // band [reviewFloor, autoWrite) → written AND flagged
    };
    const gated = gateByConfidence(fields, confidence, DEFAULT_CONFIDENCE_POLICY);
    expect(gated.needsReview).toContain("salary");
    expect(gated.needsReview).toContain("location"); // band is written-but-flagged
    expect(gated.needsReview).not.toContain("title");
  });

  it("stamps provenance on every extracted record (FR-018)", () => {
    const rec = assembleExtractedRecord({
      id: "senior-rust",
      fields,
      confidence: { title: 0.98, salary: 0.4 },
      provenance: { sourceDocument: "senior-rust.pdf", pages: [1] },
    });
    expect(rec.source).toBe("extracted");
    expect(rec.provenance.sourceDocument).toBe("senior-rust.pdf");
    expect(rec.needsReview).toContain("salary");
  });

  // GOVERNANCE-decided render-time policy for an UNREVIEWED low-confidence field: OMIT-UNTIL-REVIEWED.
  // Every needsReview field is omitted from the rendered projection (on every surface); reviewed
  // fields pass through. Nothing is mutated — the record keeps its full fields + flags.
  it("render projection OMITS unreviewed needsReview fields, keeps reviewed ones", () => {
    const rec = assembleExtractedRecord({
      id: "senior-rust",
      fields,
      // salary low → needsReview; everything else confident → reviewed/auto-written.
      confidence: {
        title: 0.98,
        location: 0.95,
        team: 0.95,
        seniority: 0.92,
        salary: 0.4, // below reviewFloor → needsReview → omitted at render
        description: 0.9,
        applyUrl: 0.97,
      },
      provenance: { sourceDocument: "senior-rust.pdf", pages: [1] },
    });
    expect(rec.needsReview).toContain("salary");

    const view = projectForRender(rec);
    // The unreviewed field is OMITTED from the render projection (every surface).
    expect(view.fields).not.toHaveProperty("salary");
    expect(view.omitted).toContain("salary");
    // Reviewed fields are still rendered.
    expect(view.fields.title).toBe("Senior Rust Engineer");
    expect(view.fields.location).toBe("Remote (EU)");
    expect(view.fields.applyUrl).toBe(fields.applyUrl);
    // Nothing was mutated on the source record — the field is still present + still flagged.
    expect(rec.fields).toHaveProperty("salary");
    expect(rec.needsReview).toContain("salary");
  });
});
