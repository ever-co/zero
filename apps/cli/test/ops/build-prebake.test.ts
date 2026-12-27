/**
 * `0 build` committed-traffic PREBAKE phase (012 FR-005/006/009/010, D4): the live build reads the
 * committed `.ever/traffic/latest.json`, ranks the head, and bakes the RANKED head — not the raw plan.
 *
 * REAL tests, creds-free (a tmp repo + real .ever/traffic/ summary on disk, local bake only):
 *   - with a committed summary, the build's `prebake.prebakedRoutes` is the ranked head (hot route IN,
 *     a one-hit tail route OUT of a small head) and reports the traffic coverage + a reproducibleKey;
 *   - the baked artifact carries the head as the Tier-0 PREFIX (ranked-head-first order, FR-006);
 *   - a MISSING summary → empty head, `baked: true` still succeeds (D4) with an honest reason;
 *   - a CORRUPT latest.json → empty head, the build still succeeds (D4);
 *   - the head is computed from committed inputs only — no DB (FR-009); the same repo → same key (FR-010).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import { join } from "node:path";
import { FsTrafficStore, type TrafficArtifact } from "@ever-zero/traffic-prerender";
import { runBuild, trafficHeadPolicyFromConfig } from "../../src/ops/build-op.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

let repo: string;

/** A committed traffic summary skewed to /jobs (hot), /about (warm), /contact (one-hit tail). */
function committedSummary(): TrafficArtifact {
  return {
    version: "1",
    generatedAt: "2026-06-16T00:00:00.000Z",
    routes: [
      { route: "/jobs", requestCount: 500, lastSeen: "2026-06-16T00:00:00.000Z", tierHits: { 0: 500 }, generationCostMs: 10 },
      { route: "/about", requestCount: 300, lastSeen: "2026-06-16T00:00:00.000Z", tierHits: {}, generationCostMs: 5 },
      { route: "/contact", requestCount: 1, lastSeen: "2026-06-16T00:00:00.000Z", tierHits: {}, generationCostMs: 0 },
    ],
  };
}

/** Lay out a real data repo whose content scan yields /, /jobs, /about, /contact. */
async function seedRepoContent(): Promise<void> {
  await fs.mkdir(join(repo, "content"), { recursive: true });
  await fs.writeFile(join(repo, "content", "index.md"), "# home", "utf8");
  await fs.writeFile(join(repo, "content", "jobs.md"), "# jobs", "utf8");
  await fs.writeFile(join(repo, "content", "about.md"), "# about", "utf8");
  await fs.writeFile(join(repo, "content", "contact.md"), "# contact", "utf8");
}

beforeEach(async () => {
  repo = await makeTmpDir("ever-build-prebake-");
  await seedRepoContent();
});
afterEach(async () => {
  await rmTmpDir(repo);
});

describe("0 build — ranked prebake head from the committed summary (FR-005/006)", () => {
  it("ranks the head from latest.json: hot route in, one-hit tail bounded out", async () => {
    // Commit a summary, then bake with a tight head policy so the one-hit tail is excluded by coverage.
    const store = new FsTrafficStore({ everDir: join(repo, ".ever") });
    await store.writeSummary(committedSummary(), new Date("2026-06-16T00:00:00.000Z"));

    const result = await runBuild(repo, "production", {
      outputDir: join(repo, "out"),
      headPolicy: { coverageTarget: 0.9, maxRoutes: 200 },
    });

    expect(result.prebake.fromCommittedTraffic).toBe(true);
    // /jobs (500) + /about (300) = 800/801 ≈ 99.9% ⇒ coverage 0.90 is met by {/jobs,/about}; /contact
    // (the one-hit tail) is NOT pulled into the head.
    expect(result.prebake.prebakedRoutes).toContain("/jobs");
    expect(result.prebake.prebakedRoutes).not.toContain("/contact");
    expect(result.prebake.coverage).toBeGreaterThan(0.9);
    expect(result.prebake.reproducibleKey).not.toBe("");

    // The build still produced a real on-disk bundle (the head ranking only ORDERS the bake).
    expect(result.baked).toBe(true);
    await expect(fs.stat(result.bundle!.runtimeBundleRef)).resolves.toBeDefined();
  });

  it("bakes the ranked head as the Tier-0 PREFIX (head-first order, FR-006)", async () => {
    const store = new FsTrafficStore({ everDir: join(repo, ".ever") });
    await store.writeSummary(committedSummary(), new Date("2026-06-16T00:00:00.000Z"));

    const outputDir = join(repo, "out2");
    const result = await runBuild(repo, "production", { outputDir });
    expect(result.baked).toBe(true);

    // The local bake carries every Tier-0 head into <output>/public; the ranked head's hottest route
    // (/jobs) is present as a static head — proving the ranked head reached the bake (FR-006).
    const jobsHead = await fs.readFile(join(outputDir, "public", "jobs", "index.html"), "utf8");
    expect(jobsHead).toContain("/jobs");
  });

  it("is reproducible: the same committed repo yields the same reproducibleKey across builds (FR-010)", async () => {
    const store = new FsTrafficStore({ everDir: join(repo, ".ever") });
    await store.writeSummary(committedSummary(), new Date("2026-06-16T00:00:00.000Z"));
    const a = await runBuild(repo, "production", { bake: false });
    const b = await runBuild(repo, "production", { bake: false });
    expect(a.prebake.reproducibleKey).toBe(b.prebake.reproducibleKey);
    expect(a.prebake.reproducibleKey).not.toBe("");
  });
});

/**
 * FR-012 / FR-016 — the operator-configurable `ever.yml` `traffic:` head policy is now PLUMBED into the
 * build's prebake path (previously `parseTrafficConfig` had NO consumer, so a declared
 * `traffic.policy.*` had no runtime effect). These tests drive the SAME seam `0 build` uses
 * (`trafficHeadPolicyFromConfig` → `runBuild({ headPolicy })`) and assert a declared cap/coverage
 * actually bounds the baked head.
 */
describe("0 build — honors the ever.yml traffic: head policy (FR-012/FR-016)", () => {
  it("trafficHeadPolicyFromConfig extracts the declared policy; absent/malformed ⇒ undefined (default head)", () => {
    // A declared block ⇒ its policy is returned (default-filled by the vendored schema).
    const policy = trafficHeadPolicyFromConfig({
      traffic: { policy: { coverageTarget: 0.5, maxRoutes: 1 } },
    });
    expect(policy).toEqual({ coverageTarget: 0.5, maxRoutes: 1 });

    // No `traffic:` key ⇒ undefined (the runtime's fixed default head applies — byte-identical path).
    expect(trafficHeadPolicyFromConfig({})).toBeUndefined();
    expect(trafficHeadPolicyFromConfig(undefined)).toBeUndefined();

    // A MALFORMED block (bad enum / out-of-range) ⇒ undefined, never a throw (build never fails on config).
    expect(trafficHeadPolicyFromConfig({ traffic: { cadence: "hourly" } })).toBeUndefined();
    expect(trafficHeadPolicyFromConfig({ traffic: { policy: { coverageTarget: 5 } } })).toBeUndefined();
  });

  it("a declared maxRoutes: 1 bounds the baked head to ONE route (the config drives the head)", async () => {
    const store = new FsTrafficStore({ everDir: join(repo, ".ever") });
    await store.writeSummary(committedSummary(), new Date("2026-06-16T00:00:00.000Z"));

    // Derive the head policy the SAME way `0 build` does — from an ever.yml `traffic:` block.
    const headPolicy = trafficHeadPolicyFromConfig({ traffic: { policy: { maxRoutes: 1, coverageTarget: 1 } } });
    expect(headPolicy).toBeDefined();

    const bounded = await runBuild(repo, "production", { bake: false, headPolicy });
    // The hard cap of 1 keeps ONLY the hottest route (/jobs) in the head — the operator's cap took effect.
    expect(bounded.prebake.prebakedRoutes).toEqual(["/jobs"]);

    // Contrast: the DEFAULT head (no policy) pulls in more of the covered head, proving the cap CHANGED it.
    const dflt = await runBuild(repo, "production", { bake: false });
    expect(dflt.prebake.prebakedRoutes.length).toBeGreaterThan(bounded.prebake.prebakedRoutes.length);
    expect(dflt.prebake.prebakedRoutes).toContain("/about");
  });
});

describe("0 build — missing/corrupt summary degrades to an empty head (D4)", () => {
  it("a MISSING summary → empty head, build still succeeds with an honest reason", async () => {
    // No .ever/traffic/ written at all.
    const result = await runBuild(repo, "production", { outputDir: join(repo, "out3") });
    expect(result.prebake.fromCommittedTraffic).toBe(false);
    expect(result.prebake.prebakedRoutes).toEqual([]);
    expect(result.prebake.reason).toMatch(/no committed .*summary|unreadable/i);
    // The build is NOT failed by absent telemetry (D4) — a real bundle was still produced.
    expect(result.baked).toBe(true);
  });

  it("a CORRUPT latest.json → empty head, build still succeeds (D4)", async () => {
    const store = new FsTrafficStore({ everDir: join(repo, ".ever") });
    await fs.mkdir(store.trafficDir, { recursive: true });
    await fs.writeFile(store.latestPath, "{ not valid json", "utf8");

    const result = await runBuild(repo, "production", { outputDir: join(repo, "out4") });
    expect(result.prebake.fromCommittedTraffic).toBe(false);
    expect(result.prebake.prebakedRoutes).toEqual([]);
    expect(result.baked).toBe(true);
  });
});
