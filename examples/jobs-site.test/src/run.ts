/**
 * run.ts — a RUNNABLE end-to-end demo of the self-updating jobs site (§41F), modeled on
 * examples/hello-ever/src/run.ts. It drives the `examples/jobs-site/` DATA REPO through the harness
 * (runExample) and prints the walkthrough: point `0` at the folder → a live site; the §13.1 inference
 * flip; confidence-gated extraction; drop-a-file → card appears (no rebuild, no deploy); bi-modal
 * projection; self-improvement as a revertible commit.
 *
 * Run:  pnpm exec tsx src/run.ts   (or: pnpm start)
 *
 * NOTHING in examples/jobs-site/ is code — it is facts. This file (the harness) lives in the sibling
 * `.test` package; the data repo stays code-free (FR-020, Constitution Principle 1).
 */

import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { runExample } from "./run-example.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..", "jobs-site");
const FIXTURES = join(HERE, "..", "fixtures");

async function main(): Promise<void> {
  // 1) Point `0` at a folder of job info → a live jobs site.
  const site = await runExample(REPO);
  console.log("=== 1. 0 ./jobs/ → live site ===");
  console.log("routes:", site.routes.join(", "));
  console.log("records:", site.collection.records.length, "(md + extracted)");
  console.log("appCodeLineCount:", site.appCodeLineCount, "(must be 0 — FR-020)");

  // 2) The §13.1 inference flip — PDFs with an inferable schema → a routed collection.
  const inf = site.inference.forFolder("./jobs/");
  console.log("\n=== 2. §13.1 inference flip ===");
  console.log(
    `role=${inf.role} source=${inf.source} route=${inf.route} ` +
      `recordedMarker.use=${inf.recordedMarker.use}`,
  );

  // 3) Confidence-gated extraction — high-confidence auto-written, low-confidence flagged.
  const rust = site.collection.recordFrom("senior-rust.pdf");
  console.log("\n=== 3. confidence-gated extraction ===");
  console.log(
    `title="${rust.fields.title}" provenance=${rust.provenance.sourceDocument} ` +
      `needsReview=[${rust.needsReview.join(", ")}] flagged=${site.lastExtraction.diff.flaggedForReview}`,
  );

  // 4) The wow — drop a file in, the card appears (no rebuild, no deploy).
  await site.addDocument(join(FIXTURES, "principal-pm.pdf"));
  const push = await site.onPush({
    kind: "jobs-content",
    changedRecordIds: ["principal-pm"],
  });
  const jobs = await site.get("/jobs");
  console.log("\n=== 4. drop-a-file → card appears ===");
  console.log(
    `invalidated=[${push.invalidatedRoutes.join(", ")}] rebuildRequired=${push.rebuildRequired} ` +
      `cardAppeared=${jobs.cards.some((c) => c.title === "Principal PM")}`,
  );

  // 6) Bi-modal projection — one plan, every audience.
  const human = await site.get("/jobs", { audience: "human-html" });
  const agent = await site.get("/jobs", { audience: "agent-md" });
  const mcp = await site.get("/jobs", { audience: "mcp" });
  console.log("\n=== 6. bi-modal projection (one plan) ===");
  console.log(
    `human=${human.contentType} agent=${agent.contentType} mcp=${mcp.contentType} ` +
      `samePlan=${human.planId === agent.planId && agent.planId === mcp.planId}`,
  );

  // 7) Leave it running — prebake to Tier-0, distil to a Tier-2 template (a revertible commit).
  await site.simulateTraffic({ "/jobs/senior-rust": 500, "/jobs/staff-sre": 300 });
  const improve = await site.runSelfImprovement();
  const w = await site.onPush({ kind: "ever-artifact" });
  console.log("\n=== 7. self-improvement (revertible) ===");
  console.log(
    `prebaked=[${improve.prebaked.join(", ")}] distilled.tier=${improve.distilled.tier} ` +
      `revertible=${improve.commit.revertible} everPushInvalidated=[${w.invalidatedRoutes.join(", ")}]`,
  );

  // 9) Stable, crawlable URLs — canonical render is never displaced.
  const crawl = await site.get("/jobs", { audience: "crawler" });
  console.log("\n=== 9. canonical crawlable render ===");
  console.log(
    `structuredData=${crawl.structuredData} canonicalShared=${crawl.canonicalShared}`,
  );

  console.log(
    "\n--- jobs-site: a folder of job info IS a self-maintaining jobs site, with zero application code.",
  );
}

main().catch((err) => {
  console.error("jobs-site FAILED:", err);
  process.exit(1);
});
