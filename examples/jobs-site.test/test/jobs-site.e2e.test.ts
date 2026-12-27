import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { beforeAll, describe, expect, it } from "vitest";

import { runExample, type Site } from "../src/run-example.js";

/**
 * T016 — the end-to-end acceptance walkthrough (the FR-023 fixture). Each step is an assertion that
 * encodes quickstart.md. Drives the full `examples/jobs-site/` data repo through runExample.
 *
 * TODO(NEEDS CLARIFICATION, NFR-008 / spec Clarifications #6): the "within seconds" latency SLA for the
 * drop-a-file demo has no numeric bound in §41F — this fixture asserts the no-rebuild path, not a wall
 * clock. Routed to Governance / §41F.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..", "jobs-site");
const FIXTURES = join(HERE, "..", "fixtures");

describe("jobs-site end-to-end", () => {
  let site: Site;
  beforeAll(async () => {
    site = await runExample(REPO);
  });

  it("§1: 0 ./jobs/ yields /jobs + /jobs/:id, 4 records (2 md + 2 extracted), zero app code", () => {
    expect(site.routes).toEqual(expect.arrayContaining(["/jobs", "/jobs/:id"]));
    expect(site.collection.records.length).toBe(4);
    expect(site.appCodeLineCount).toBe(0);
  });

  it("§2: the §13.1 inference flip routes the folder to a collection, recorded as overridable data", () => {
    const inf = site.inference.forFolder("./jobs/");
    expect(inf.role).toBe("collection");
    expect(inf.route).toBe("/jobs/:id");
    expect(inf.recordedMarker.use).toBe("collection");
    expect(inf.recordedMarker.itemSchema).toBeDefined();
  });

  it("§3: confidence-gated extraction — title auto-written, salary flagged for review", () => {
    const rec = site.collection.recordFrom("senior-rust.pdf");
    expect(rec.source).toBe("extracted");
    expect(rec.fields.title).toBe("Senior Rust Engineer");
    expect(rec.provenance.sourceDocument).toBe("senior-rust.pdf");
    expect(rec.needsReview).toContain("salary");
    expect(site.lastExtraction.diff.flaggedForReview).toBeGreaterThan(0);
  });

  it("§4: drop a file → only /jobs + /jobs/:id invalidated, no rebuild, card appears", async () => {
    await site.addDocument(join(FIXTURES, "principal-pm.pdf"));
    const result = await site.onPush({
      kind: "jobs-content",
      changedRecordIds: ["principal-pm"],
    });
    expect(result.recomputedJobsDataVersion).toBe(true);
    expect(result.tag).toBe("jobs");
    expect(result.invalidatedRoutes).toEqual(["/jobs", "/jobs/:id"]);
    expect(result.rebuildRequired).toBe(false);
    const jobs = await site.get("/jobs");
    expect(jobs.cards.some((c) => c.title === "Principal PM")).toBe(true);
  });

  it("§5: edit a salary → /jobs/:id updates; remove a file → its route stops resolving", async () => {
    await site.editRecord("backend-engineer", {
      salary: { min: 100000, max: 140000, currency: "EUR", period: "year" },
    });
    const r = await site.onPush({
      kind: "jobs-content",
      changedRecordIds: ["backend-engineer"],
    });
    expect(r.invalidatedRoutes).toContain("/jobs/:id");
    expect(r.rebuildRequired).toBe(false);
    const job = await site.get("/jobs/backend-engineer");
    expect(job.salary?.max).toBe(140000);

    await site.removeRecord("design-lead");
    const after = await site.get("/jobs/design-lead");
    expect(after.cards.length).toBe(0); // its route no longer resolves to a record
  });

  it("§6: bi-modal projection — same planId across audiences", async () => {
    const human = await site.get("/jobs", { audience: "human-html" });
    const agent = await site.get("/jobs", { audience: "agent-md" });
    expect(human.contentType).toBe("text/html");
    expect(agent.contentType).toBe("text/markdown");
    expect(human.planId).toBe(agent.planId);
  });

  it("§7: sustained traffic → prebake to Tier-0 + distil to Tier-2; .ever/ push invalidates nothing", async () => {
    await site.simulateTraffic({ "/jobs/senior-rust": 500, "/jobs/staff-sre": 300 });
    const improve = await site.runSelfImprovement();
    expect(improve.prebaked).toEqual(
      expect.arrayContaining(["/jobs/senior-rust", "/jobs/staff-sre"]),
    );
    expect(improve.distilled.tier).toBe(2);
    expect(improve.distilled.evalGated).toBe(true);
    expect(improve.commit.revertible).toBe(true);
    expect(site.read(".ever/demand/")).toBeDefined();

    const w = await site.onPush({ kind: "ever-artifact" });
    expect(w.recomputedJobsDataVersion).toBe(false);
    expect(w.invalidatedRoutes).toEqual([]);
  });

  it("§9: canonical crawler render carries JobPosting and is shared", async () => {
    const crawl = await site.get("/jobs", { audience: "crawler" });
    expect(crawl.structuredData).toBe("JobPosting");
    expect(crawl.canonicalShared).toBe(true);
  });
});
