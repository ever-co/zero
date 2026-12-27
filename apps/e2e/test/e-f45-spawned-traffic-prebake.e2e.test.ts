/**
 * E-F45 · WHOLE-PRODUCT e2e: traffic-aware PREBAKE through the SPAWNED `0 build` binary — author a real
 * committed `.ever/traffic/latest.json`, run the shipped `0 build`, and assert it ranks the demanded
 * Tier-0 head from the committed demand. Feature 012-traffic-prerender (§8.1, §45, §76.6; build-op
 * FR-005/006/009/010).
 *
 * E-F27 (`e-f27-traffic-prerender-loop`) drives the traffic loop IN-PROCESS over `@ever-zero/runtime`'s
 * `rollupTraffic`/`warm` + `@ever-zero/traffic-prerender`'s selectors — it never exercises the SHIPPED `0
 * build` verb that reads a committed `.ever/traffic/latest.json` off disk and ranks the prebake head as
 * part of a real build. The CLI build IS the operator surface that turns committed demand into the
 * Tier-0 prefix the bake carries first (`apps/cli/src/ops/build-op.ts#prebakePhase` →
 * `rankRoutesByHead`), and NOTHING drives it end-to-end through the actual binary. This is that leg.
 *
 * It spawns the EXACT shipped `0` entry (`apps/cli/dist/bin/run.js`) as a child process — the way an
 * operator runs it — over a fresh data repo that holds hand-authored content AND a hand-authored
 * committed traffic summary, then asserts the build's machine-readable `prebake` phase:
 *
 *   - GROUNDED IN COMMITTED DEMAND (FR-005): `prebake.fromCommittedTraffic === true` — the binary read
 *     the on-disk `.ever/traffic/latest.json` (no DB, no network — it is committed DATA).
 *   - RANKED HEAD (FR-006): `prebake.prebakedRoutes` lists the demanded routes DESCENDING by demand, so
 *     the hottest route is the Tier-0 prefix the bake carries first (the cold route ranks after it).
 *   - PHANTOM-ROUTE SAFE (FR-009): a route the committed summary names but the current content does NOT
 *     produce is INTERSECTED OUT — never baked — even when it is the single most-demanded route.
 *   - REPRODUCIBLE (FR-010): the same committed repo yields the same `reproducibleKey` + head on a second
 *     spawned build (the decision is a pure function of committed inputs, provable on any target).
 *   - DEGRADE-SAFE (D4/FR-009): a repo with NO `.ever/traffic/` summary builds fine with an EMPTY head
 *     (`fromCommittedTraffic === false`, an honest reason) — the build NEVER fails on absent telemetry.
 *
 * CREDS-FREE BY DESIGN: the child env forces the offline floor (`EVER_AGENT_OFFLINE=1`) and strips any
 * ambient gateway key. `--no-bake` keeps each invocation to the deterministic PLAN + prebake decision
 * (the heavy live bake is asserted separately in E-F44 / E-F2) — fast and fully creds-free. Every
 * assertion is on REAL spawned stdout and the REAL committed artifact the binary read off disk.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { promises as fs } from "node:fs";
import { existsSync, readFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(pathToFileURL(path.join(HERE, "_resolver.cjs")).href);

/** Resolve the repo's own `tsx` CLI entry from node_modules (so workspace `.ts` exports load). */
function resolveTsxCli(): string {
  const pkgPath = require.resolve("tsx/package.json");
  const bin = (JSON.parse(readFileSync(pkgPath, "utf8")) as { bin?: string | Record<string, string> }).bin;
  const rel = typeof bin === "string" ? bin : bin?.["tsx"];
  if (!rel) throw new Error("could not read tsx bin from its package.json");
  const cli = path.join(path.dirname(pkgPath), rel);
  if (!existsSync(cli)) throw new Error(`resolved tsx CLI does not exist: ${cli}`);
  return cli;
}

/** Resolve the SHIPPED `0` entry: `ever-zero-cli`'s `bin["0"]` (./dist/bin/run.js), derived from the manifest. */
function resolveZeroBin(): string {
  const main = require.resolve("ever-zero-cli");
  let dir = path.dirname(main);
  let root: string | null = null;
  for (;;) {
    const pj = path.join(dir, "package.json");
    if (existsSync(pj)) {
      try {
        if ((JSON.parse(readFileSync(pj, "utf8")) as { name?: string }).name === "ever-zero-cli") {
          root = dir;
          break;
        }
      } catch {
        /* keep walking */
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (root === null) throw new Error("could not locate the ever-zero-cli package root from its main entry");
  const pj = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
    bin?: string | Record<string, string>;
  };
  const rel = typeof pj.bin === "string" ? pj.bin : pj.bin?.["0"];
  if (!rel) throw new Error("ever-zero-cli package.json has no bin['0']");
  return path.join(root, rel);
}

const TSX_CLI = resolveTsxCli();
const ZERO_BIN = resolveZeroBin();

/** A single spawned-verb ceiling (cold tsx + kernel boot per invocation; `--no-bake` skips the bake). */
const SPAWN_BUDGET_MS = 90_000;

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Spawn the real `0` binary through the tsx loader in `cwd`, creds-free + offline. Bounded by timeout. */
function runZero(args: readonly string[], cwd: string, timeoutMs = 80_000): Promise<RunResult> {
  return new Promise<RunResult>((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, ZERO_BIN, ...args], {
      cwd,
      env: {
        ...process.env,
        EVER_AGENT_OFFLINE: "1",
        AI_GATEWAY_API_KEY: "",
        CI: "1",
        FORCE_COLOR: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`\`0 ${args.join(" ")}\` timed out after ${timeoutMs}ms\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, timeoutMs);
    child.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

/** Parse the LAST JSON line a verb prints as its machine-readable result envelope. */
function lastJson(out: string): { ok: boolean; exitCode: number; output: unknown } {
  const lines = out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("{") && l.endsWith("}"));
  const line = lines.at(-1);
  if (line === undefined) throw new Error(`no JSON result line in stdout:\n${out}`);
  return JSON.parse(line) as { ok: boolean; exitCode: number; output: unknown };
}

/** The prebake phase the build emits (the slice this suite reads — see build-op.ts#PrebakePhase). */
interface PrebakePhase {
  fromCommittedTraffic: boolean;
  prebakedRoutes: string[];
  coverage: number;
  reproducibleKey: string;
  reason?: string;
}
interface BuildOutput {
  phase: string;
  routes: { route: string; source: string }[];
  baked: boolean;
  prebake: PrebakePhase;
}

/** One committed per-route demand row (the shipped TrafficArtifact `RouteDemand` shape). */
interface DemandRow {
  route: string;
  requestCount: number;
  lastSeen: string;
  tierHits: Record<string, number>;
  generationCostMs: number;
}

/** Author a real committed `.ever/traffic/latest.json` (the artifact the build's prebake phase reads). */
async function writeCommittedTraffic(repo: string, routes: DemandRow[]): Promise<void> {
  const summary = { version: "1", generatedAt: "2026-06-20T00:00:00.000Z", routes };
  const dir = path.join(repo, ".ever", "traffic");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "latest.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
}

/** A demand row helper (deterministic timestamps so the artifact is stable + diffable). */
function demand(route: string, requestCount: number): DemandRow {
  return {
    route,
    requestCount,
    lastSeen: "2026-06-20T00:00:00.000Z",
    tierHits: { "1": requestCount },
    generationCostMs: 5,
  };
}

/** Init a fresh data repo + author content files (each `content/<name>.md` → its route). */
async function initRepoWithContent(repo: string, files: Record<string, string>): Promise<void> {
  const init = await runZero(["init"], repo);
  if (init.code !== 0) throw new Error(`0 init failed (${init.code}): ${init.stderr}`);
  const contentDir = path.join(repo, "content");
  await fs.mkdir(contentDir, { recursive: true });
  for (const [name, body] of Object.entries(files)) {
    await fs.writeFile(path.join(contentDir, name), body, "utf8");
  }
}

/** Spawn `0 build --no-bake` and return its structured build output (asserts a clean exit). */
async function buildNoBake(repo: string): Promise<BuildOutput> {
  const build = await runZero(["build", "--no-bake"], repo);
  expect(build.code, build.stderr).toBe(0);
  const res = lastJson(build.stdout);
  expect(res.ok).toBe(true);
  return res.output as BuildOutput;
}

describe("E-F45 · spawned `0 build` traffic-aware prebake (committed .ever/traffic → ranked Tier-0 head)", () => {
  let repo: string;

  beforeEach(async () => {
    if (!existsSync(ZERO_BIN)) {
      throw new Error(
        `the \`0\` dist entry is missing: ${ZERO_BIN}\nRun \`pnpm build\` before this e2e (turbo's \`test\` depends on \`^build\`).`,
      );
    }
    repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef45-"));
  });
  afterEach(async () => {
    if (repo) await fs.rm(repo, { recursive: true, force: true });
  });

  it(
    "ranks the committed demand into the Tier-0 head (hot first, cold after) and excludes the phantom route",
    async () => {
      // Content the repo actually produces: index, pricing, about (three real routes).
      await initRepoWithContent(repo, {
        "index.md": "# Acme\nWelcome.\n",
        "pricing.md": "# Pricing\nOur plans.\n",
        "about.md": "# About\nWho we are.\n",
      });
      // Committed demand: /pricing is HOTTEST, /about is COLD, and /ghost is the single MOST-demanded
      // route — but the repo has NO content for /ghost, so it is a PHANTOM the build must intersect out.
      await writeCommittedTraffic(repo, [
        demand("/pricing", 120),
        demand("/about", 3),
        demand("/ghost", 999),
      ]);

      const out = await buildNoBake(repo);
      expect(out.phase).toBe("build");
      expect(out.baked).toBe(false); // --no-bake: plan + prebake decision only

      // The build read the committed traffic off disk (FR-005) — committed DATA, no DB/network.
      expect(out.prebake.fromCommittedTraffic).toBe(true);

      // RANKED HEAD (FR-006): hottest-first. /pricing (120) precedes /about (3); both are real routes.
      expect(out.prebake.prebakedRoutes).toEqual(["/pricing", "/about"]);

      // PHANTOM-ROUTE SAFE (FR-009): /ghost is the most-demanded route in the summary but the current
      // content does not produce it, so it is NEVER baked — even ahead of the real hot route.
      expect(out.prebake.prebakedRoutes).not.toContain("/ghost");
      // (sanity: the build PLAN itself never produced /ghost either — the scan is the source of truth.)
      expect(out.routes.map((r) => r.route)).not.toContain("/ghost");
      expect(out.routes.map((r) => r.route)).toEqual(expect.arrayContaining(["/", "/about", "/pricing"]));

      // The decision carries real coverage + a reproducible key derived from the committed inputs.
      expect(out.prebake.coverage).toBeGreaterThan(0);
      expect(out.prebake.coverage).toBeLessThanOrEqual(1);
      expect(out.prebake.reproducibleKey).toMatch(/.+/);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "is reproducible: the same committed repo yields the same ranked head + reproducibleKey on a second spawned build",
    async () => {
      await initRepoWithContent(repo, {
        "index.md": "# Acme\n",
        "pricing.md": "# Pricing\n",
        "docs.md": "# Docs\n",
      });
      await writeCommittedTraffic(repo, [demand("/pricing", 80), demand("/docs", 40), demand("/", 10)]);

      // Two independent spawned builds over the SAME committed repo must agree bit-for-bit on the
      // prebake decision (FR-010): the head is a pure function of the committed summary + the plan.
      const a = await buildNoBake(repo);
      const b = await buildNoBake(repo);
      expect(a.prebake.fromCommittedTraffic).toBe(true);
      expect(a.prebake.prebakedRoutes).toEqual(b.prebake.prebakedRoutes);
      expect(a.prebake.reproducibleKey).toBe(b.prebake.reproducibleKey);
      expect(a.prebake.coverage).toBe(b.prebake.coverage);
      // The ranked head leads with the hottest demanded route that the content actually produces.
      expect(a.prebake.prebakedRoutes[0]).toBe("/pricing");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "degrades safely with NO committed traffic: an empty head + an honest reason (the build never fails)",
    async () => {
      // A repo with real content but NO `.ever/traffic/` summary at all (the cold-start state).
      await initRepoWithContent(repo, { "index.md": "# Acme\n", "pricing.md": "# Pricing\n" });

      const out = await buildNoBake(repo);
      // The build SUCCEEDS (it never fails on absent telemetry — D4/FR-009) with an EMPTY head and an
      // honest machine-readable reason; the routes still scanned normally (Tier-1 will serve them all).
      expect(out.prebake.fromCommittedTraffic).toBe(false);
      expect(out.prebake.prebakedRoutes).toEqual([]);
      expect(out.prebake.coverage).toBe(0);
      expect(out.prebake.reason).toMatch(/no committed .*traffic.* summary/i);
      expect(out.routes.map((r) => r.route)).toEqual(expect.arrayContaining(["/", "/pricing"]));
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "degrades safely with a CORRUPT latest.json: an empty head, never a build failure (D4)",
    async () => {
      await initRepoWithContent(repo, { "index.md": "# Acme\n" });
      // Write a syntactically-broken latest.json (not valid JSON) — the corrupt-telemetry case.
      const dir = path.join(repo, ".ever", "traffic");
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, "latest.json"), "{ this is not valid json", "utf8");

      const out = await buildNoBake(repo); // MUST still exit 0 (buildNoBake asserts ok)
      // Corrupt summary → treated as absent: empty head, honest reason, build succeeds (D4/FR-009).
      expect(out.prebake.fromCommittedTraffic).toBe(false);
      expect(out.prebake.prebakedRoutes).toEqual([]);
      expect(out.prebake.reason).toMatch(/no committed .*traffic.* summary/i);
    },
    SPAWN_BUDGET_MS,
  );
});
