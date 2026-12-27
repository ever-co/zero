/**
 * FsTrafficStore (012 §8.1, FR-003/004/011, research D1/D4) — the `.ever/traffic/` write-back.
 *
 * REAL tests (drive `node:fs` in a tmp dir, no mocks):
 *   - `writeSummary` creates a dated `summary@<date>.json` AND `latest.json`, both valid JSON artifacts;
 *   - `readLatest` round-trips the written artifact (FR-005);
 *   - a CORRUPT `latest.json` → `null` (the empty-head fallback, D4), never a throw;
 *   - a MISSING latest / missing dir → `null` / `[]` (the not-yet-committed state);
 *   - `listSummaries` returns the DATED history sorted chronologically (FR-004).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FsTrafficStore,
  SUMMARY_PREFIX,
  LATEST_FILE,
  type TrafficArtifact,
} from "../src/index.js";

let everDir: string;

function art(routes: TrafficArtifact["routes"], generatedAt = "2026-06-16T00:00:00.000Z"): TrafficArtifact {
  return { version: "1", generatedAt, routes };
}

const sample = art([
  { route: "/jobs", requestCount: 42, lastSeen: "2026-06-16T00:00:00.000Z", tierHits: { 0: 42 }, generationCostMs: 10 },
  { route: "/about", requestCount: 7, lastSeen: "2026-06-16T00:00:00.000Z", tierHits: {}, generationCostMs: 0 },
]);

beforeEach(async () => {
  everDir = await fs.mkdtemp(join(tmpdir(), "ever-tpr-store-"));
});
afterEach(async () => {
  await fs.rm(everDir, { recursive: true, force: true });
});

describe("FsTrafficStore — dated + latest write-back (FR-003/004)", () => {
  it("writes summary@<date>.json + latest.json, both valid round-trippable artifacts", async () => {
    const store = new FsTrafficStore({ everDir });
    const at = new Date("2026-06-16T12:00:00.000Z");
    const { path, latestPath } = await store.writeSummary(sample, at);

    // Both files exist on disk under .ever/traffic/.
    expect(path).toContain(join("traffic", SUMMARY_PREFIX));
    expect(latestPath).toContain(join("traffic", LATEST_FILE));
    await expect(fs.stat(path)).resolves.toBeDefined();

    // The dated file is the artifact verbatim (a clean, diffable JSON with a trailing newline).
    const raw = await fs.readFile(path, "utf8");
    expect(raw.endsWith("\n")).toBe(true);
    expect(JSON.parse(raw)).toEqual(sample);

    // readLatest round-trips it (FR-005).
    const back = await store.readLatest();
    expect(back).toEqual(sample);
  });

  it("the dated filename encodes the rollup instant (sorts chronologically)", async () => {
    const store = new FsTrafficStore({ everDir });
    await store.writeSummary(art([], "2026-06-14T00:00:00.000Z"), new Date("2026-06-14T00:00:00.000Z"));
    await store.writeSummary(art([], "2026-06-15T00:00:00.000Z"), new Date("2026-06-15T00:00:00.000Z"));
    await store.writeSummary(art([], "2026-06-16T00:00:00.000Z"), new Date("2026-06-16T00:00:00.000Z"));

    const summaries = await store.listSummaries();
    expect(summaries).toHaveLength(3);
    // Sorted ascending == chronological (the git-diffable history a reviewer reads, FR-004).
    expect(summaries).toEqual([...summaries].sort());
    expect(summaries[0]).toContain("2026-06-14");
    expect(summaries[2]).toContain("2026-06-16");
    // latest.json is NOT counted as a dated summary.
    expect(summaries.every((s) => s.startsWith(SUMMARY_PREFIX))).toBe(true);
  });
});

describe("FsTrafficStore — corruption-safe reads (D4)", () => {
  it("a CORRUPT latest.json reads as null (empty-head fallback, never a throw)", async () => {
    const store = new FsTrafficStore({ everDir });
    await fs.mkdir(store.trafficDir, { recursive: true });
    await fs.writeFile(store.latestPath, "{ this is not valid json", "utf8");
    await expect(store.readLatest()).resolves.toBeNull();
  });

  it("a schema-INVALID latest.json (right JSON, wrong shape) reads as null", async () => {
    const store = new FsTrafficStore({ everDir });
    await fs.mkdir(store.trafficDir, { recursive: true });
    // Valid JSON, but not a TrafficArtifact (routes missing / wrong types) → safeValidateArtifact fails.
    await fs.writeFile(store.latestPath, JSON.stringify({ version: 1, routes: "nope" }), "utf8");
    await expect(store.readLatest()).resolves.toBeNull();
  });

  it("a MISSING latest.json reads as null and listSummaries is [] (not-yet-committed)", async () => {
    const store = new FsTrafficStore({ everDir }); // nothing written yet
    await expect(store.readLatest()).resolves.toBeNull();
    await expect(store.listSummaries()).resolves.toEqual([]);
  });
});

describe("FsTrafficStore — construction guard", () => {
  it("rejects an empty everDir", () => {
    expect(() => new FsTrafficStore({ everDir: "" })).toThrow(/non-empty/);
  });
});
