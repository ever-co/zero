/**
 * `0 deploy` committed-traffic COVERAGE line (012 FR-005/006; design "0 deploy"): the deploy result
 * reports "N routes prebaked (X% of traffic)" from the committed `.ever/traffic/` summary ranked
 * against the deploy plan.
 *
 * REAL tests, creds-free (a tmp Ever Zero repo + a real .ever/traffic/ summary + an injected fake
 * DeployTarget — no network, no real render engine):
 *   - `prebakeCoverageLine` renders the count + rounded percentage (pure);
 *   - the deploy command's emitted result carries a `prebake` block whose `line` is the coverage line,
 *     populated from the committed summary (FR-005/006);
 *   - with NO committed summary the line honestly reports 0 routes / 0% (D4) — the deploy still runs.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import Deploy, { prebakeCoverageLine } from "../../src/commands/deploy.js";
import { FsTrafficStore, type TrafficArtifact } from "@ever-zero/traffic-prerender";
import { makeFakeDeployTarget, type FakeDeployTarget } from "../fixtures/034/fake-deploy-target.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";

/** Drive the REAL Deploy.oneShot with canned flags + a ctx whose registry resolves the fake target. */
class TestDeploy extends Deploy {
  constructor(
    private readonly flags: { prod: boolean; prebuilt: boolean; target?: string; json: boolean },
    private readonly ctx: CommandContext,
  ) {
    super([], {} as never);
  }
  override async parse(): Promise<{ flags: typeof this.flags; args: Record<string, never>; argv: string[]; raw: never[] }> {
    return { flags: this.flags, args: {}, argv: [], raw: [] };
  }
  async runOneShot(): Promise<VerbResult> {
    return this.oneShot(this.ctx);
  }
}

function ctxWith(dir: string, target: FakeDeployTarget): CommandContext {
  const resolved = { registry: { resolve: () => target } } as unknown as CommandContext["resolved"];
  return { cwd: dir, isEverRepo: true, resolved } as unknown as CommandContext;
}

async function seedManifest(dir: string): Promise<void> {
  await fs.mkdir(path.join(dir, "ever.output"), { recursive: true });
  await fs.writeFile(
    path.join(dir, "ever.output", "manifest.json"),
    JSON.stringify({
      renders: [
        { id: "rndr_dep", env: "production", commit: "c1", pinnedBy: { intent: "home", dataVersion: "v1", seed: 1 } },
      ],
    }),
    "utf8",
  );
}

/** Lay out content so the deploy plan discovers /, /jobs, /about. */
async function seedContent(dir: string): Promise<void> {
  await fs.mkdir(path.join(dir, "content"), { recursive: true });
  await fs.writeFile(path.join(dir, "content", "index.md"), "# home", "utf8");
  await fs.writeFile(path.join(dir, "content", "jobs.md"), "# jobs", "utf8");
  await fs.writeFile(path.join(dir, "content", "about.md"), "# about", "utf8");
}

function summary(): TrafficArtifact {
  return {
    version: "1",
    generatedAt: "2026-06-16T00:00:00.000Z",
    routes: [
      { route: "/jobs", requestCount: 900, lastSeen: "2026-06-16T00:00:00.000Z", tierHits: {}, generationCostMs: 0 },
      { route: "/about", requestCount: 100, lastSeen: "2026-06-16T00:00:00.000Z", tierHits: {}, generationCostMs: 0 },
    ],
  };
}

describe("prebakeCoverageLine — renders the count + percentage (pure)", () => {
  it("renders 'N routes prebaked (X% of traffic)' with a rounded percentage", () => {
    expect(prebakeCoverageLine(2, 0.9)).toBe("+ build · 2 routes prebaked (90% of traffic)");
    expect(prebakeCoverageLine(1, 1)).toBe("+ build · 1 route prebaked (100% of traffic)");
    expect(prebakeCoverageLine(0, 0)).toBe("+ build · 0 routes prebaked (0% of traffic)");
  });
});

describe("0 deploy — emits the committed-traffic coverage line (FR-005/006)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir("ever-deploy-report-");
    await makeEverRepo(dir);
    await seedManifest(dir);
    await seedContent(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("reports the prebake block + coverage line from the committed summary", async () => {
    const store = new FsTrafficStore({ everDir: path.join(dir, ".ever") });
    await store.writeSummary(summary(), new Date("2026-06-16T00:00:00.000Z"));

    const target = makeFakeDeployTarget();
    const cmd = new TestDeploy({ prod: true, prebuilt: false, json: false }, ctxWith(dir, target));
    const result = await cmd.runOneShot();
    expect(result.ok).toBe(true);
    const data = (result as { output: Record<string, unknown> }).output;

    const prebake = data.prebake as { routes: number; coverage: number; fromCommittedTraffic: boolean; line: string };
    expect(prebake.fromCommittedTraffic).toBe(true);
    // /jobs (900) alone covers 90% ⇒ at the default coverage target the head is bounded to the hot set.
    expect(prebake.routes).toBeGreaterThanOrEqual(1);
    expect(prebake.coverage).toBeGreaterThan(0);
    expect(prebake.line).toMatch(/^\+ build · \d+ routes? prebaked \(\d+% of traffic\)$/);
  });

  it("with NO committed summary the line honestly reports 0 routes / 0% (D4) — deploy still runs", async () => {
    const target = makeFakeDeployTarget();
    const cmd = new TestDeploy({ prod: true, prebuilt: false, json: false }, ctxWith(dir, target));
    const result = await cmd.runOneShot();
    expect(result.ok).toBe(true);
    const data = (result as { output: Record<string, unknown> }).output;
    const prebake = data.prebake as { routes: number; fromCommittedTraffic: boolean; line: string };
    expect(prebake.fromCommittedTraffic).toBe(false);
    expect(prebake.routes).toBe(0);
    expect(prebake.line).toBe("+ build · 0 routes prebaked (0% of traffic)");
  });
});
