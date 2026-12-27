import { describe, expect, it } from "vitest";

import { INFERABLE_FLOOR, jobsInferencePolicy } from "../src/inference.js";
import type { FolderContents } from "../src/contracts.js";

/**
 * T007 — the §13.1 net-new inference flip (FR-007, acceptance #2, quickstart §2).
 * A folder of ONLY PDFs with no `use: collection` marker but an inferable uniform item schema must
 * resolve to a routed collection (NOT a RAG corpus).
 */
describe("§13.1 inference flip", () => {
  it("PDF-only folder with inferable schema → collection (not rag)", () => {
    const contents: FolderContents = {
      folder: "./jobs/",
      kinds: ["pdf", "pdf"],
    };
    const inf = jobsInferencePolicy.infer(contents);
    expect(inf.role).toBe("collection"); // the flip — NOT 'rag'
    expect(inf.source).toBe("inferred");
    expect(inf.route).toBe("/jobs/:id");
  });

  it("front-matter Markdown → collection zero-config (FR-002)", () => {
    const inf = jobsInferencePolicy.infer({
      folder: "./jobs/",
      kinds: ["markdown-frontmatter", "markdown-frontmatter"],
    });
    expect(inf.role).toBe("collection");
    expect(inf.source).toBe("inferred");
  });

  it("mixed unrelated prose with no inferable schema → rag (the §13.1 default)", () => {
    const inf = jobsInferencePolicy.infer({
      folder: "./misc/",
      kinds: ["pdf", "other", "other", "other"],
    });
    expect(inf.role).toBe("rag");
  });

  // GOVERNANCE-decided: the inferableFloor is CONSERVATIVE — flip to 'collection' only at >= 0.8
  // schema-uniformity; just below stays 'rag' (the §13.1 default).
  it("inferableFloor is the conservative 0.8 schema-uniformity threshold", () => {
    expect(INFERABLE_FLOOR).toBe(0.8);
    expect(jobsInferencePolicy.inferableFloor).toBe(0.8);

    const folder = (schemaUniformity: number): FolderContents => ({
      folder: "./jobs/",
      kinds: ["pdf", "pdf"],
      schemaUniformity,
    });

    // Just below the floor → rag (the documents are not uniform enough to assert one record schema).
    const below = jobsInferencePolicy.infer(folder(0.79));
    expect(below.role).toBe("rag");
    expect(below.schemaInferability).toBe(0.79);

    // Exactly at the floor → collection (the flip; `>= floor`).
    const at = jobsInferencePolicy.infer(folder(0.8));
    expect(at.role).toBe("collection");
    expect(at.route).toBe("/jobs/:id");

    // Above the floor → collection.
    expect(jobsInferencePolicy.infer(folder(0.95)).role).toBe("collection");
  });
});
