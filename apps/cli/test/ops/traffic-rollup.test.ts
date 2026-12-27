/**
 * `0 traffic rollup` op (012 FR-002/003/004): roll recorded per-route demand into a versioned artifact
 * and WRITE it back under `.ever/traffic/` as the dated `summary@<date>.json` + `latest.json`.
 *
 * REAL tests, creds-free (a tmp repo, local fs only, no model, no network, no DB):
 *   - a REAL `TrafficRecorder` (the runtime engine) pre-seeded with served demand → the op writes a
 *     dated summary that EXISTS on disk and VALIDATES against the committed schema (FR-002/004);
 *   - the written summary round-trips via the store's `readLatest` (FR-005) and ranks the seeded routes;
 *   - an EMPTY recorder still writes a valid (empty-routes) summary — the write-back never fails.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import { join } from "node:path";
import { TrafficRecorder, RenderTier, type DemandSignal } from "@ever-zero/runtime";
import { FsTrafficStore, safeValidateArtifact, SUMMARY_PREFIX } from "@ever-zero/traffic-prerender";
import { runTrafficRollup } from "../../src/ops/traffic-rollup-op.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

let repo: string;

/** A served-request demand signal for `route` (the atom the recorder folds). */
function signal(route: string, over: Partial<DemandSignal> = {}): DemandSignal {
  return {
    route,
    routeKeyFamily: route,
    intent: { locale: "en-US" },
    tier: RenderTier.Synthesis,
    cacheHit: "miss",
    generationCostMs: 12,
    at: "2026-06-16T00:00:00.000Z",
    ...over,
  } as DemandSignal;
}

/** A recorder pre-seeded with skewed served demand (the SAME engine the runtime accumulates into). */
function seededRecorder(): TrafficRecorder {
  const rec = new TrafficRecorder();
  for (let i = 0; i < 5; i++) rec.record(signal("/jobs"));
  for (let i = 0; i < 2; i++) rec.record(signal("/about", { tier: RenderTier.CachedGen, cacheHit: "l1", generationCostMs: 0 }));
  rec.record(signal("/contact"));
  return rec;
}

beforeEach(async () => {
  repo = await makeTmpDir("ever-traffic-rollup-");
});
afterEach(async () => {
  await rmTmpDir(repo);
});

describe("0 traffic rollup — writes + validates the committed summary (FR-002/003/004)", () => {
  it("rolls a seeded recorder into a dated summary that EXISTS on disk and validates", async () => {
    const at = new Date("2026-06-16T12:00:00.000Z");
    const result = await runTrafficRollup(repo, { recorder: seededRecorder(), now: at });

    expect(result.phase).toBe("traffic:rollup");
    expect(result.routeCount).toBe(3); // /jobs, /about, /contact

    // The dated summary file EXISTS under .ever/traffic/ and is valid JSON that PASSES the schema.
    expect(result.summaryPath).toContain(join(".ever", "traffic", SUMMARY_PREFIX));
    const raw = await fs.readFile(result.summaryPath, "utf8");
    const validated = safeValidateArtifact(JSON.parse(raw));
    expect(validated.ok).toBe(true);

    // latest.json was written too and round-trips via the store (FR-005).
    await expect(fs.stat(result.latestPath)).resolves.toBeDefined();
    const store = new FsTrafficStore({ everDir: join(repo, ".ever") });
    const back = await store.readLatest();
    expect(back).not.toBeNull();
    expect(back!.routes.find((r) => r.route === "/jobs")!.requestCount).toBe(5);

    // The report's top route is the most-demanded one (/jobs, 5).
    expect(result.topRoutes[0]).toEqual({ route: "/jobs", requestCount: 5 });
  });

  it("an EMPTY recorder still writes a valid (empty-routes) summary — the write-back never fails", async () => {
    const result = await runTrafficRollup(repo, { now: new Date("2026-06-16T00:00:00.000Z") });
    expect(result.routeCount).toBe(0);
    const raw = await fs.readFile(result.summaryPath, "utf8");
    expect(safeValidateArtifact(JSON.parse(raw)).ok).toBe(true);
  });
});
