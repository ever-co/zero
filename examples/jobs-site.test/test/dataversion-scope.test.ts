import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { runExample } from "../src/run-example.js";

/**
 * T039 — dataVersion scoping (FR-015, spec Edge Cases). A push that touches ONLY a .ever/ artifact
 * (e.g. the demand rollup) must NOT recompute the jobs/ content dataVersion nor invalidate content
 * routes — otherwise the self-improvement loop would invalidate the very content it just optimized.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..", "jobs-site");

describe("dataVersion scoping (content vs .ever/)", () => {
  it("a .ever/ write-back leaves the jobs/ dataVersion and content routes untouched", async () => {
    const site = await runExample(REPO);
    const before = site.dataVersion;
    const w = await site.onPush({ kind: "ever-artifact" });
    expect(w.recomputedJobsDataVersion).toBe(false);
    expect(w.invalidatedRoutes).toEqual([]);
    expect(site.dataVersion).toBe(before); // unchanged
  });

  // GOVERNANCE-decided boundary: dataVersion = content/ + SOURCE GUIDANCE, EXCLUDE GENERATED. A write
  // to a GENERATED .ever/ artifact does NOT recompute; a write to SOURCE guidance under .ever/ (e.g.
  // .ever/instructions.md) DOES recompute / invalidate, because guidance shapes the rendered content.
  it("generated .ever/ → no recompute; source .ever/ guidance → recompute (the exact boundary)", async () => {
    const site = await runExample(REPO);
    const before = site.dataVersion;

    // GENERATED artifact (the demand rollup): no recompute, no content-route invalidation.
    const gen = await site.onPush({
      kind: "ever-artifact",
      artifact: ".ever/demand/summary.json",
    });
    expect(gen.recomputedJobsDataVersion).toBe(false);
    expect(gen.invalidatedRoutes).toEqual([]);
    expect(site.dataVersion).toBe(before); // unchanged by a generated-artifact write

    // SOURCE guidance (operator-authored instructions): DOES recompute + invalidate content routes.
    const src = await site.onPush({
      kind: "ever-source-guidance",
      path: ".ever/instructions.md",
    });
    expect(src.recomputedJobsDataVersion).toBe(true);
    expect(src.tag).toBe("jobs");
    expect(src.invalidatedRoutes).toEqual(["/jobs", "/jobs/:id"]);
    expect(src.rebuildRequired).toBe(false);
  });
});
