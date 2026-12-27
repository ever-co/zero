import { describe, expect, it } from "vitest";

import { jobsInferencePolicy } from "../src/inference.js";

/**
 * T008 — the inference decision is written back as OVERRIDABLE data (FR-008, §13.1), and an explicit
 * marker overrides the inferred role.
 */
describe("§13.1 inference is recorded as overridable data", () => {
  it("records a reviewable marker for an inferred collection", () => {
    const inf = jobsInferencePolicy.infer({ folder: "./jobs/", kinds: ["pdf"] });
    expect(inf.recordedMarker.use).toBe("collection");
    expect(inf.recordedMarker.itemSchema).toBeDefined();
    expect(inf.recordedMarker.route).toBe("/jobs/:id");
  });

  it("an explicit FolderMarker.use overrides the inferred role", () => {
    // documents that would otherwise infer to a collection, forced to rag by a marker.
    const inf = jobsInferencePolicy.infer({
      folder: "./jobs/",
      kinds: ["pdf", "pdf"],
      marker: { use: "rag" },
    });
    expect(inf.role).toBe("rag");
    expect(inf.source).toBe("marker");
  });
});
