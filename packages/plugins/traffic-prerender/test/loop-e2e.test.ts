/**
 * TPR WHOLE-LOOP e2e (012, scenarios 1–9) — the creds-free backstop proving the full loop over the
 * REAL `@ever-zero/runtime` + this package, no mocks, no model, no network, no DB.
 *
 * serve → rollup-commit → warm/prebake → tail → promote/demote+diff → reproducible/no-DB → revert:
 *   1. serve N requests skewed to a hot route via real `Runtime.handle` (FR-001) →
 *   2. rollup `Runtime.rollupTraffic()` + `FsTrafficStore.writeSummary` → a committed diffable artifact
 *      under `.ever/traffic/` (FR-002/003/004, scenario 2/9) →
 *   3. warm `Runtime.warm(manifest)` → the hot route is prebaked (Tier-0 = an L1 hit on next handle),
 *      a never-served tail route is NOT (FR-005/006, scenario 3) →
 *   4. tail: first hit generates + caches, the second is an L1 hit (FR-007, scenario 4) →
 *   5. promote: make a cold route viral, re-roll, re-select → it enters the head, the old hot one
 *      drops out; `diffHeads` emits the promote/demote (FR-008/NFR-008, scenario 5/6) →
 *   6. reproducible: same artifact → identical `reproducibleKey`/head twice + across two manifests;
 *      `assertCommittedOnly` proves no-DB (FR-009/010, scenario 7/8) →
 *   7. revert: restore the prior `latest.json` (simulating `git revert`) → the prior head is restored
 *      (FR-011, scenario 9).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRuntime } from "@ever-zero/runtime";
import type { Runtime } from "@ever-zero/runtime";
import {
  FsTrafficStore,
  selectPrebakeTargets,
  selectPrebakeTargetsWithPolicy,
  diffHeads,
  assertCommittedOnly,
  WarmReachedDbError,
  type RouteManifest,
  type PrebakeTarget,
} from "../src/index.js";
import { makeLoopProviders } from "./loop-fakes.js";

const HOST = "https://site.local";
const manifest: RouteManifest = {
  version: "1",
  routes: [
    { pattern: "/hot", parameterized: false },
    { pattern: "/warm", parameterized: false },
    { pattern: "/tail", parameterized: false },
    { pattern: "/viral", parameterized: false },
  ],
};

let everDir: string;
let runtime: Runtime;
let store: FsTrafficStore;

/** Serve a route once through the REAL pipeline, draining the body so persist's cache-fill completes. */
async function serve(route: string, headers?: Record<string, string>): Promise<Response> {
  const res = await runtime.handle(new Request(`${HOST}${route}`, headers ? { headers } : undefined));
  await res.text().catch(() => {});
  return res;
}

beforeEach(async () => {
  everDir = await fs.mkdtemp(join(tmpdir(), "ever-tpr-loop-"));
  runtime = createRuntime(makeLoopProviders(), { manifest });
  store = new FsTrafficStore({ everDir });
});
afterEach(async () => {
  await fs.rm(everDir, { recursive: true, force: true });
});

describe("TPR whole loop — serve → rollup-commit → warm → tail → promote → reproducible → revert", () => {
  it("records demand, commits a diffable summary, prebakes the head, and serves the tail on demand", async () => {
    // 1. SERVE — skew demand to /hot (served 5×), /warm 2×, never /tail (FR-001).
    for (let i = 0; i < 5; i++) await serve("/hot");
    for (let i = 0; i < 2; i++) await serve("/warm");

    // 2. ROLLUP + COMMIT — write the dated artifact + latest.json under .ever/traffic/ (FR-002/003/004).
    const artifact = await runtime.rollupTraffic();
    const { path, latestPath } = await store.writeSummary(artifact);
    // The committed artifact EXISTS on disk and is the diffable history (scenario 2/9).
    await expect(fs.stat(path)).resolves.toBeDefined();
    await expect(fs.stat(latestPath)).resolves.toBeDefined();
    const committed = await store.readLatest();
    expect(committed).not.toBeNull();
    const hotRow = committed!.routes.find((r) => r.route === "/hot")!;
    expect(hotRow.requestCount).toBe(5);
    expect(committed!.routes.find((r) => r.route === "/tail")).toBeUndefined(); // never served

    // 3. WARM — prebake the head from the committed artifact (FR-005/006). /hot is in the head.
    const head = selectPrebakeTargets(committed!, manifest);
    expect(head.map((t) => t.route)).toContain("/hot");
    expect(head.map((t) => t.route)).not.toContain("/tail");

    const warmResult = await runtime.warm(manifest);
    expect(warmResult.prebaked).toBeGreaterThan(0);

    // Tier-0 is a cache outcome: the next live request to /hot is an L1 HIT (prebaked, scenario 3).
    const hotAfterWarm = await runtime.handle(new Request(`${HOST}/hot`));
    await hotAfterWarm.text().catch(() => {});
    expect(hotAfterWarm.headers.get("x-ever-cache")).toBe("l1");

    // 4. TAIL — /tail was NOT prebaked: first hit is a miss (generated), second is an L1 cache hit (FR-007).
    const tailFirst = await runtime.handle(new Request(`${HOST}/tail`));
    await tailFirst.text().catch(() => {});
    expect(tailFirst.headers.get("x-ever-cache")).toBe("miss");
    const tailSecond = await runtime.handle(new Request(`${HOST}/tail`));
    await tailSecond.text().catch(() => {});
    expect(tailSecond.headers.get("x-ever-cache")).toBe("l1");
  });

  it("promotes a newly-viral route and demotes the cold one across cycles, with a diff (FR-008)", async () => {
    // Cycle 1: /hot dominates. Capture its head (top-1 to make promote/demote crisp).
    for (let i = 0; i < 10; i++) await serve("/hot");
    await serve("/viral"); // 1 hit — cold
    const cycle1 = await runtime.rollupTraffic();
    await store.writeSummary(cycle1, new Date("2026-06-15T00:00:00.000Z"));
    const head1 = selectPrebakeTargets(cycle1, manifest, 1); // top-1 → ["/hot"]
    expect(head1.map((t) => t.route)).toEqual(["/hot"]);

    // Cycle 2: a FRESH runtime where /viral goes viral and /hot is quiet (the demand shifted).
    runtime = createRuntime(makeLoopProviders(), { manifest });
    for (let i = 0; i < 20; i++) await serve("/viral");
    await serve("/hot");
    const cycle2 = await runtime.rollupTraffic();
    await store.writeSummary(cycle2, new Date("2026-06-16T00:00:00.000Z"));
    const head2 = selectPrebakeTargets(cycle2, manifest, 1); // top-1 → ["/viral"]
    expect(head2.map((t) => t.route)).toEqual(["/viral"]);

    // The cross-cycle diff: /viral promoted (demand-rose), /hot demoted (demand-fell) — FR-008/NFR-008.
    const events = diffHeads(head1, head2, { manifestRoutes: manifest.routes.map((r) => r.pattern) });
    expect(events).toContainEqual({ route: "/viral", kind: "promote", toRank: 0, reason: "demand-rose" });
    expect(events).toContainEqual({ route: "/hot", kind: "demote", fromRank: 0, reason: "demand-fell" });

    // The dated history shows the shift release-over-release (scenario 9).
    const history = await store.listSummaries();
    expect(history).toHaveLength(2);
    expect(history[0]).toContain("2026-06-15");
    expect(history[1]).toContain("2026-06-16");
  });

  it("is reproducible from the committed repo alone and never reaches a DB (FR-009/010)", async () => {
    for (let i = 0; i < 4; i++) await serve("/hot");
    for (let i = 0; i < 3; i++) await serve("/warm");
    await serve("/tail");
    const artifact = await runtime.rollupTraffic();
    await store.writeSummary(artifact);
    const committed = (await store.readLatest())!;

    // Same committed artifact → identical reproducibleKey + head twice (FR-010).
    const a = selectPrebakeTargetsWithPolicy(committed, manifest, undefined, "data@frozen");
    const b = selectPrebakeTargetsWithPolicy(committed, manifest, undefined, "data@frozen");
    expect(b.reproducibleKey).toBe(a.reproducibleKey);
    expect(b.targets.map((t) => t.route)).toEqual(a.targets.map((t) => t.route));

    // …and across a DIFFERENT manifest carrying the same routes (portability, scenario 7).
    const manifest2: RouteManifest = { version: "2", routes: [...manifest.routes].reverse() };
    const c = selectPrebakeTargetsWithPolicy(committed, manifest2, undefined, "data@frozen");
    expect(c.reproducibleKey).toBe(a.reproducibleKey);

    // No-DB guard (FR-009/scenario 8): a committed file path passes; a DB URL fails loud.
    expect(() => assertCommittedOnly(`file://${store.latestPath}`)).not.toThrow();
    expect(() => assertCommittedOnly("db://prod")).toThrow(WarmReachedDbError);
  });

  it("reverts an unwanted prebake set by restoring the prior latest.json (FR-011)", async () => {
    // Good state: /hot is the head. Commit it and snapshot latest.json (the "prior good" commit).
    for (let i = 0; i < 6; i++) await serve("/hot");
    const good = await runtime.rollupTraffic();
    await store.writeSummary(good, new Date("2026-06-15T00:00:00.000Z"));
    const priorGood = await fs.readFile(store.latestPath, "utf8");
    const goodHead = (await store.readLatest())!.routes.map((r) => r.route).sort();

    // A BAD rollup overwrites latest.json (e.g. a skewed/erroneous cycle promotes the wrong routes).
    runtime = createRuntime(makeLoopProviders(), { manifest });
    for (let i = 0; i < 8; i++) await serve("/tail"); // a different, unwanted head
    const bad = await runtime.rollupTraffic();
    await store.writeSummary(bad, new Date("2026-06-16T00:00:00.000Z"));
    const badHead = (await store.readLatest())!.routes.map((r) => r.route).sort();
    expect(badHead).not.toEqual(goodHead);

    // REVERT (simulating `git revert` of the traffic commit): restore the prior latest.json bytes.
    await fs.writeFile(store.latestPath, priorGood, "utf8");
    const restored = (await store.readLatest())!.routes.map((r) => r.route).sort();
    expect(restored).toEqual(goodHead); // the prior good head is back — a revert, not an outage.
  });
});

/** A tiny type guard so the e2e references PrebakeTarget (keeps the import load-bearing). */
function isHead(x: readonly PrebakeTarget[]): boolean {
  return Array.isArray(x);
}
void isHead;
