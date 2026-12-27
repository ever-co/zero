import { describe, expect, it } from "vitest";

import { createRuntimeFake } from "../src/seams/runtime.js";

/**
 * T011 — tag-scoped invalidation (FR-009, FR-010, FR-015, contracts/jobs-routes.contract.ts).
 */
describe("invalidateOnPush", () => {
  const runtime = createRuntimeFake();

  it("a jobs-content push recomputes dataVersion and tag-drops ONLY /jobs + /jobs/:id", () => {
    const r = runtime.invalidateOnPush({
      kind: "jobs-content",
      changedRecordIds: ["principal-pm"],
    });
    expect(r.recomputedJobsDataVersion).toBe(true);
    expect(r.tag).toBe("jobs");
    expect(r.invalidatedRoutes).toEqual(["/jobs", "/jobs/:id"]);
    expect(r.rebuildRequired).toBe(false);
    for (const route of r.invalidatedRoutes) {
      expect(["/jobs", "/jobs/:id"]).toContain(route);
    }
  });

  it("a .ever/ write-back recomputes nothing and invalidates no content route (FR-015)", () => {
    const r = runtime.invalidateOnPush({ kind: "ever-artifact" });
    expect(r.recomputedJobsDataVersion).toBe(false);
    expect(r.tag).toBeNull();
    expect(r.invalidatedRoutes).toEqual([]);
    expect(r.rebuildRequired).toBe(false);
  });
});
