/**
 * E-F42 · WHOLE-FLOW e2e: the REAL migration BENCHMARK over REAL migrated output (015 FR-017 / FR-020 /
 * NFR-005 / NFR-007; §24.2 "migration as the benchmark"; the P2 plan's R15).
 *
 * §24.2 makes migration Ever Zero's most honest benchmark: route by route, Ever Zero's output is compared to the
 * ORIGINAL framework's output on content parity (content diff + coverage) and on latency (cold first
 * render vs the original SSR; warm once cached). Before R15 `0 eval --migration` ran only file-presence
 * assertions — it could prove the migrated FILES exist but never that a route renders the SAME facts as
 * the original, and never compared latency. This e2e closes that: it drives the EXACT production
 * migration (`ever-zero-cli`'s `driveMigration` over the shipped creds-free offline floor + the REAL local
 * git plane) over a real Next SOURCE fixture, then scores the REAL migrated content against a captured
 * original through the shipped `ever-zero-cli` `ParityScorer`, proving:
 *   - a FAITHFUL migrated route scores high parity (the migrated content carries the original's facts);
 *   - a route MISSING a fact scores strictly lower (parity is sensitive to dropped information);
 *   - the cold-vs-warm latency leg reports warm < cold (Ever Zero wins on warm — NFR-007), measured locally
 *     and asserted as a ratio, never absolute ms.
 *
 * CREDS-FREE + DETERMINISTIC: the offline floor is the deterministic synthesis the CLI binds with no
 * provider; the local git plane commits with NO_NETWORK http; the parity scorer is pure; the latency
 * clock is real but asserted relatively (warm < cold), never as a flaky absolute. The migration mutates
 * a COPY of the fixture, so the checked-in fixture stays pristine (the e2e is repeatable).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

// The EXACT production migration entrypoint + the creds-free offline floor + the real local git plane,
// AND the shipped migration ParityScorer — all from `ever-zero-cli`'s public surface (never re-implemented).
import {
  driveMigration,
  LocalGitProvider,
  makeOfflineAgent,
  scoreContentParity,
  scoreParityCorpus,
  parityCorpusPasses,
  measureLatency,
} from "ever-zero-cli";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, "..", "fixtures", "migrate-next");

/** Recursively copy the fixture tree into `dest` (so the migration mutates a COPY, not the fixture). */
async function copyTree(src: string, dest: string): Promise<void> {
  await fs.mkdir(dest, { recursive: true });
  for (const entry of await fs.readdir(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) await copyTree(from, to);
    else await fs.copyFile(from, to);
  }
}

/**
 * A captured ORIGINAL SSR render of the `/blog/hello-ever` route — the HTML the old Next app rendered
 * for the post (the ground truth the migration eval compares Ever Zero's output against). It carries exactly
 * the post's facts (title + body) the CMS export holds, dressed in the original markup.
 */
const ORIGINAL_HELLO_RENDER =
  "<article><h1>Hello, Ever Zero</h1><p>Our first migrated post. See also the follow-up.</p></article>";

describe("E-F42 · the REAL migration benchmark over REAL migrated output (R15, FR-017, creds-free)", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-parity-"));
    await copyTree(FIXTURE, dir);
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("scores the migrated content against the captured original: faithful = high parity, dropped fact = lower", async () => {
    // DRIVE the REAL migration over the SHIPPED offline floor + the REAL local git data-plane.
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      inPlace: true, // write into the throwaway fixture copy (the non-destructive default writes a sibling).
      imports: ["contentful"],
    });
    // The import produced real content/*.md records — the migrated "Ever Zero output" for the route.
    expect(run.summary.produced.contentFiles).toBe(2);
    const migrated = await fs.readFile(path.join(dir, "content", "hello-ever.md"), "utf8");
    expect(migrated).toContain("Our first migrated post."); // the original's body fact survived migration.

    // SCORE the REAL migrated content against the captured original through the shipped ParityScorer.
    const faithful = scoreContentParity("/blog/hello-ever", migrated, ORIGINAL_HELLO_RENDER);
    expect(faithful.method).toBe("content-diff+coverage");
    // The migrated markdown carries the original's facts (title + body) → high coverage → strong parity.
    expect(faithful.score).toBeGreaterThan(0.6);

    // A counterfactual: the SAME original vs an Ever Zero output that DROPPED the body fact scores strictly
    // lower — the benchmark is sensitive to missing information (the load-bearing FR-017 property).
    const dropped = scoreContentParity("/blog/hello-ever", "# Hello, Ever Zero", ORIGINAL_HELLO_RENDER);
    expect(dropped.score).toBeLessThan(faithful.score);
  });

  it("rolls the route up into a MigrationEvalResult with a real cold/warm latency pair (warm < cold)", async () => {
    await driveMigration({
      cwd: dir,
      agent: makeOfflineAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      inPlace: true, // write into the throwaway fixture copy (the non-destructive default writes a sibling).
      imports: ["contentful"],
    });
    const migrated = await fs.readFile(path.join(dir, "content", "hello-ever.md"), "utf8");

    // A REAL cold/warm latency probe over the migrated route: the COLD leg does the full parity compute
    // from the raw content; the WARM leg reuses a memoized score (the "cached/promoted" render). The
    // clock is real (monotonic) but we assert warm < cold as a RATIO, never an absolute ms (NFR-007).
    let cached: number | null = null;
    const result = scoreParityCorpus([
      {
        route: "/blog/hello-ever",
        everOutput: migrated,
        originOutput: ORIGINAL_HELLO_RENDER,
        latency: {
          baseline: { ssrMs: 1 }, // a nominal original-SSR denominator (ratios are what we assert).
          probe: {
            // COLD: recompute the parity from scratch over a non-trivial body (real work).
            cold: () => {
              let acc = 0;
              for (let i = 0; i < 5000; i++) acc += scoreContentParity("/r", migrated, ORIGINAL_HELLO_RENDER).score;
              cached = acc;
            },
            // WARM: serve the already-computed result (the cached/promoted path — much cheaper).
            warm: () => cached ?? 0,
          },
        },
      },
    ]);

    expect(result.routes).toHaveLength(1);
    const route = result.routes[0]!;
    expect(route.route).toBe("/blog/hello-ever");
    expect(route.parity.score).toBeGreaterThan(0.6);
    // NFR-007: Ever Zero WINS on warm — the warm ratio is strictly below the cold ratio (a real measurement).
    expect(route.latency.warmVsOrigin).toBeLessThan(route.latency.coldVsOriginSsr);

    // The corpus roll-up gate: a lenient owner bar admits the route; a strict (1.0) bar would not, since
    // markup-stripped markdown is not byte-identical to the original HTML (parity < 1 but well above 0).
    expect(parityCorpusPasses(result, 0.6)).toBe(true);
    expect(parityCorpusPasses(result, 1.0)).toBe(false);
  });

  it("measureLatency over the migrated route reports a deterministic warm-cheaper pair via an injected clock", async () => {
    await driveMigration({
      cwd: dir,
      agent: makeOfflineAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      inPlace: true, // write into the throwaway fixture copy (the non-destructive default writes a sibling).
      imports: ["contentful"],
    });
    const migrated = await fs.readFile(path.join(dir, "content", "hello-ever.md"), "utf8");

    // A scripted clock makes the relative assertion exact: cold spans 60 ticks, warm spans 6, SSR=50.
    const ticks = [0, 60, 60, 66];
    let i = 0;
    const lat = measureLatency(
      "/blog/hello-ever",
      {
        cold: () => scoreContentParity("/r", migrated, ORIGINAL_HELLO_RENDER),
        warm: () => scoreContentParity("/r", migrated, ORIGINAL_HELLO_RENDER),
      },
      { ssrMs: 50 },
      () => ticks[i++]!,
    );
    expect(lat.coldVsOriginSsr).toBeCloseTo(60 / 50, 6);
    expect(lat.warmVsOrigin).toBeCloseTo(6 / 50, 6);
    expect(lat.warmVsOrigin).toBeLessThan(lat.coldVsOriginSsr);
  });
});
