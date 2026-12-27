import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { runExample } from "../src/run-example.js";

/**
 * T034 — deterministic golden snapshots for /jobs and a /jobs/:id projection (FR-021, NFR-003, §24.5).
 * For a fixed (intent, dataVersion, seed) the projection is reproducible and toMatchSnapshot(). These
 * snapshots are pinned under examples/jobs-site/.ever/evals/ (see vitest.config.ts) and are the eval
 * gate any distilled Tier-2 template must pass before it is trusted (§14).
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..", "jobs-site");

describe("golden snapshots", () => {
  it("/jobs projection is deterministic for a fixed (intent, dataVersion, seed)", async () => {
    const site = await runExample(REPO);
    const snap = await site.project("/jobs", {
      intent: "list-jobs",
      seed: 1,
      dataVersion: site.dataVersion,
    });
    expect(snap.body).toMatchSnapshot();
  });

  it("a /jobs/:id projection is deterministic", async () => {
    const site = await runExample(REPO);
    const snap = await site.project("/jobs/backend-engineer", {
      intent: "show-job",
      seed: 1,
      dataVersion: site.dataVersion,
    });
    expect(snap.body).toMatchSnapshot();
  });
});
