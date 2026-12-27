/**
 * Traffic write-back (012 FR-003/004/011, §8.1) — the pure lowering + committed-read helper.
 *
 * `rollup()` produces the artifact OBJECT; this suite proves the missing WRITE surface the runtime
 * deliberately left to "the kernel":
 *   - {@link artifactToCommit} yields a facts-only `CommitInput` whose single file round-trips through
 *     `JSON.parse` → `safeValidateArtifact` (FR-003); two rollups of the SAME recorder produce
 *     BYTE-IDENTICAL files (diffability/reproducibility, FR-004);
 *   - {@link readCommittedArtifact} STRICT-validates a committed file and is corruption-safe: a
 *     non-JSON / schema-invalid / foreign file degrades to a typed `{ ok: false }`, never a throw (D4);
 *   - the whole round-trip (rollup → artifactToCommit → read back → selectPrebakeTargets) preserves
 *     the demand head — the disk-source half of the prebake the warm path reads.
 *
 * Creds-free + pure: no git, no disk, no clock dependence (we pin `generatedAt`). The REAL git
 * commit/revert leg is in apps/e2e (e-f38-traffic-writeback) against the @ever-zero/git-generic data-plane.
 */

import { describe, it, expect } from "vitest";
import {
  createRuntime,
  rollup,
  artifactToCommit,
  serializeArtifact,
  readCommittedArtifact,
  safeValidateArtifact,
  StrictTrafficArtifactSchema,
  selectPrebakeTargets,
  TrafficRecorder,
  PromotionEngine,
  RenderTier,
  DEFAULT_TRAFFIC_DIR,
  DEFAULT_TRAFFIC_FILE,
} from "../src/index.js";
import type { RouteManifest, DemandSignal, Intent, CommitFile } from "../src/index.js";
import { makeProviders } from "./fakes.js";

const manifest: RouteManifest = {
  version: "1",
  routes: [
    { pattern: "/jobs", parameterized: false },
    { pattern: "/about", parameterized: false },
  ],
};

/** A served-request signal for the recorder (the demand atom `request:served` folds). */
function signal(route: string, tier: RenderTier, at: string): DemandSignal {
  const intent: Intent = { collection: "jobs", filters: {}, locale: "en-US" } as Intent;
  return {
    route,
    routeKeyFamily: `${route}::jobs::::en-US`,
    intent,
    tier,
    cacheHit: tier === RenderTier.Synthesis ? "miss" : "l1",
    generationCostMs: tier === RenderTier.Synthesis ? 12 : 0,
    at,
  };
}

/** A recorder seeded with deterministic demand (pinned timestamps → reproducible artifacts). */
function seededRecorder(): TrafficRecorder {
  const rec = new TrafficRecorder();
  // /jobs is the most-demanded; /about trails. Pinned `at` so the rollup is byte-stable.
  rec.record(signal("/jobs", RenderTier.Synthesis, "2026-06-18T00:00:00.000Z"));
  rec.record(signal("/jobs", RenderTier.CachedGen, "2026-06-18T00:00:01.000Z"));
  rec.record(signal("/jobs", RenderTier.CachedGen, "2026-06-18T00:00:02.000Z"));
  rec.record(signal("/about", RenderTier.Synthesis, "2026-06-18T00:00:03.000Z"));
  return rec;
}

const NOW = "2026-06-18T12:00:00.000Z";

describe("artifactToCommit — the pure TrafficArtifact → CommitInput lowering (FR-003/004)", () => {
  it("yields a facts-only commit whose single file round-trips through safeValidateArtifact", () => {
    const artifact = rollup(seededRecorder(), new PromotionEngine(), NOW);
    const commit = artifactToCommit(artifact);

    // One file, written (not deleted), under the default `.ever/traffic/` path — a JSON FACT, no code.
    expect(commit.files).toHaveLength(1);
    const file = commit.files[0]!;
    expect("delete" in file).toBe(false);
    const wrote = file as Extract<CommitFile, { bytes: Uint8Array }>;
    expect(wrote.path).toBe(`${DEFAULT_TRAFFIC_DIR.replace(/\/+$/, "")}/${DEFAULT_TRAFFIC_FILE}`);
    expect(wrote.path.endsWith(".json")).toBe(true);

    // The bytes parse to JSON and STRICT-validate as a TrafficArtifact (FR-003).
    const parsed = JSON.parse(new TextDecoder().decode(wrote.bytes));
    const validated = safeValidateArtifact(parsed, StrictTrafficArtifactSchema);
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.artifact.routes.map((r) => r.route)).toEqual(["/about", "/jobs"]);
    }

    // A reproducible, facts-only message derived from generatedAt (FR-004).
    expect(commit.message).toContain("roll up demand");
    expect(commit.message).toContain(NOW);
    expect(commit.author).toEqual({ name: "ever", email: "ever@localhost" });
  });

  it("two rollups of the SAME recorder produce BYTE-IDENTICAL files (diffability, FR-004)", () => {
    const rec = seededRecorder();
    const a = serializeArtifact(rollup(rec, new PromotionEngine(), NOW));
    const b = serializeArtifact(rollup(rec, new PromotionEngine(), NOW));
    // Identical bytes → `git diff .ever/traffic/` is empty for an unchanged demand curve (FR-004).
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    // The serialized file is pretty-printed with a trailing newline (clean diffs).
    expect(new TextDecoder().decode(a).endsWith("}\n")).toBe(true);
  });

  it("honors a custom dir / file / branch / author override", () => {
    const artifact = rollup(seededRecorder(), new PromotionEngine(), NOW);
    const commit = artifactToCommit(artifact, {
      dir: ".ever/traffic",
      file: "summary@2026-06-18.json",
      branch: "data",
      author: { name: "bot", email: "bot@x.io" },
    });
    const file = commit.files[0] as Extract<CommitFile, { bytes: Uint8Array }>;
    expect(file.path).toBe(".ever/traffic/summary@2026-06-18.json");
    expect(commit.branch).toBe("data");
    expect(commit.author).toEqual({ name: "bot", email: "bot@x.io" });
  });
});

describe("readCommittedArtifact — strict + corruption-safe (D4, FR-009)", () => {
  it("reads a well-formed committed artifact back (bytes and string both)", () => {
    const artifact = rollup(seededRecorder(), new PromotionEngine(), NOW);
    const bytes = artifactToCommit(artifact).files[0] as Extract<CommitFile, { bytes: Uint8Array }>;

    const fromBytes = readCommittedArtifact(bytes.bytes);
    expect(fromBytes.ok).toBe(true);
    if (fromBytes.ok) expect(fromBytes.artifact.routes.map((r) => r.route)).toEqual(["/about", "/jobs"]);

    const fromString = readCommittedArtifact(new TextDecoder().decode(bytes.bytes));
    expect(fromString.ok).toBe(true);
  });

  it("degrades to a typed failure on non-JSON contents (never throws)", () => {
    const r = readCommittedArtifact("this is not json {");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("not-json");
  });

  it("degrades to a typed failure on a schema-invalid / foreign JSON file", () => {
    // Valid JSON, wrong shape (a foreign file committed under the same path) → schema-invalid, not a throw.
    const r = readCommittedArtifact(JSON.stringify({ hello: "world" }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("schema-invalid");
  });

  it("STRICT: rejects a non-ISO generatedAt (the disk round-trip uses the strict schema)", () => {
    const loose = { version: "1", generatedAt: "not-a-date", routes: [] };
    const r = readCommittedArtifact(JSON.stringify(loose));
    expect(r.ok).toBe(false);
  });
});

describe("round-trip — rollup → artifactToCommit → read back → selectPrebakeTargets (FR-003/004)", () => {
  it("the demand head survives the serialize/parse round-trip (the disk-source prebake)", () => {
    const artifact = rollup(seededRecorder(), new PromotionEngine(), NOW);
    const bytes = artifactToCommit(artifact).files[0] as Extract<CommitFile, { bytes: Uint8Array }>;

    const readBack = readCommittedArtifact(bytes.bytes);
    expect(readBack.ok).toBe(true);
    if (!readBack.ok) return;

    // Ranking the round-tripped artifact yields the same head as the in-memory one (most-demanded first).
    const fromMemory = selectPrebakeTargets(artifact, manifest).map((t) => t.route);
    const fromDisk = selectPrebakeTargets(readBack.artifact, manifest).map((t) => t.route);
    expect(fromDisk).toEqual(fromMemory);
    expect(fromDisk[0]).toBe("/jobs"); // /jobs has the most demand
  });
});

describe("Runtime.persistTraffic — rolls up + commits via the injected port (FR-003)", () => {
  it("calls the commit port with the lowered artifact and returns its result", async () => {
    const runtime = createRuntime(makeProviders(), { manifest });
    await (await runtime.handle(new Request("https://site.local/jobs"))).text();
    await (await runtime.handle(new Request("https://site.local/about"))).text();

    // An in-process fake commit port (no git): captures the input, returns a CommitResult shape.
    const captured: { path: string; bytes: Uint8Array }[] = [];
    const result = await runtime.persistTraffic(async (input) => {
      for (const f of input.files) if (!("delete" in f)) captured.push({ path: f.path, bytes: f.bytes });
      return { sha: "deadbeef".repeat(5), dataVersion: { ref: "main", hash: "h" } };
    });

    expect(result.sha).toMatch(/^[0-9a-f]+$/);
    expect(captured).toHaveLength(1);
    // The committed file is the runtime's live demand, readable back as a valid artifact.
    const readBack = readCommittedArtifact(captured[0]!.bytes);
    expect(readBack.ok).toBe(true);
    if (readBack.ok) {
      expect(readBack.artifact.routes.map((r) => r.route).sort()).toEqual(["/about", "/jobs"]);
    }
  });

  it("honors config.trafficArtifactPath as the committed directory when not overridden (§8.1)", async () => {
    const runtime = createRuntime(makeProviders(), {
      manifest,
      trafficArtifactPath: ".ever/traffic/",
    });
    await (await runtime.handle(new Request("https://site.local/jobs"))).text();

    let committedPath = "";
    await runtime.persistTraffic(async (input) => {
      const f = input.files[0]!;
      if (!("delete" in f)) committedPath = f.path;
      return { sha: "0".repeat(40), dataVersion: { ref: "main", hash: "h" } };
    });
    expect(committedPath.startsWith(".ever/traffic/")).toBe(true);
    expect(committedPath.endsWith(".json")).toBe(true);
  });
});
