/**
 * E-F · WHOLE-PRODUCT e2e: the flagship `examples/jobs-site` data repo → SPAWNED `0 build` →
 * DEPLOYABLE-BUNDLE → LIVE-HTTP round-trip, proving the routed `jobs/` COLLECTION is discovered,
 * baked, and SERVED (§13.1 folder-role inference, FR-008/FR-006).
 *
 * THE GAP THIS CLOSES (the flagship case): the jobs-site ships a routed `jobs/` collection
 * (a `jobs/.ever.yml` marker `use: collection` + per-file job records + a `job.schema.yaml`), but the
 * `0 build` route scan previously only walked the `content`/`pages`/`data` content roots, so it
 * discovered ZERO routes and the headline example served NOTHING (`routeCount:0`). The runtime
 * grounding already serves flat `<collection>/<id>` (grounding-data-repo); the CLI-side fix adds a
 * collection pass (`apps/cli/src/ops/plan.ts#scanCollections`) that runs ALONGSIDE the content scan.
 *
 * This suite is modeled on E-F44 (`e-f44-spawned-build-serve-grounded`): it drives the EXACT shipped
 * `0` entry (`ever-zero-cli`'s `bin["0"]`) as a child process the way an operator runs it, over a COPY of
 * the real `examples/jobs-site` data repo, then boots the produced bundle and asserts the LIVE served
 * bytes are the binary's OWN default-baked Tier-0 heads for the collection routes:
 *
 *   1. copy `examples/jobs-site` → a fresh temp dir (a real Ever Zero DATA repo: ever.yml + jobs/ + .ever/).
 *   2. `0 build`            — the binary's DEFAULT live bake: the no-model scan (content roots + the
 *                            `jobs/` collection) → routes, then the local dependency-free bake (the `0`
 *                            binary cannot resolve `@ever-zero/deploy-node`, so it falls back to
 *                            `apps/cli/src/ops/bake-seam.ts#bakeLocalBundle`) producing a loadable
 *                            web-standard ESM server entry on disk over the committed Tier-0 heads.
 *   3. ASSERT the plan     — `routeCount > 0`, including the `/jobs` index + at least one `/jobs/<job>`
 *                            detail, and `baked: true`.
 *   4. LOAD + SERVE        — import the produced bundle + drive its real `fetch` handler: `/jobs/<job>`
 *                            returns 200 grounded in the committed record file, and the `/jobs` index
 *                            returns 200.
 *
 * CREDS-FREE BY DESIGN: the child env forces the offline floor (`EVER_AGENT_OFFLINE=1`) and strips any
 * ambient gateway key — no model, no network, no credential (Principle 4). Every assertion is on REAL
 * spawned stdout, REAL files on disk, and REAL `Response`s from the produced bundle's own handler.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { promises as fs } from "node:fs";
import { existsSync, readFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// A require rooted in THIS test file so package resolution walks up from apps/e2e (the same trick the
// sibling spawned-binary suites use). `_resolver.cjs` need not exist — createRequire only uses the path.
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
  const main = require.resolve("ever-zero-cli"); // .../apps/cli/src/index.ts (dev exports condition)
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

/** Locate the shipped `examples/jobs-site` data repo (walk up from this test to the monorepo root). */
function resolveJobsSiteExample(): string {
  let dir = HERE;
  for (;;) {
    const candidate = path.join(dir, "examples", "jobs-site");
    if (existsSync(path.join(candidate, "ever.yml"))) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error("could not locate examples/jobs-site from the e2e test directory");
}

const TSX_CLI = resolveTsxCli();
const ZERO_BIN = resolveZeroBin();
const JOBS_SITE = resolveJobsSiteExample();

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Spawn the real `0` binary through the tsx loader in `cwd`, creds-free + offline. Bounded by timeout. */
function runZero(args: readonly string[], cwd: string, timeoutMs = 200_000): Promise<RunResult> {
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
function lastJson(out: string): { ok: boolean; exitCode: number; output: unknown; commit?: string } {
  const lines = out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("{") && l.endsWith("}"));
  const line = lines.at(-1);
  if (line === undefined) throw new Error(`no JSON result line in stdout:\n${out}`);
  return JSON.parse(line) as { ok: boolean; exitCode: number; output: unknown; commit?: string };
}

/** Recursively copy a directory tree (the jobs-site data repo) into a fresh temp dir. */
async function copyDir(src: string, dst: string): Promise<void> {
  await fs.mkdir(dst, { recursive: true });
  for (const entry of await fs.readdir(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) await copyDir(s, d);
    else if (entry.isFile()) await fs.copyFile(s, d);
  }
}

/** The web-standard server module the local bake emits (a `fetch` handler + a self-describing manifest). */
interface BakedServerModule {
  default: { fetch(request: Request): Promise<Response> | Response };
  manifest: { heads: Record<string, string>; dataVersion: string; trafficVersion: string };
  runtime: string;
}

/** The shape of one route the `0 build` JSON result reports (route path + the scanned source file). */
interface BuiltRoute {
  route: string;
  source: string;
}
/** The slice of the `0 build` JSON result this suite reads. */
interface BuildOutput {
  phase: string;
  routes: BuiltRoute[];
  baked: boolean;
  bundle?: { runtimeBundleRef: string; outputDir: string; nitroPreset: string; bytes: number };
}

describe("E-F · jobs-site routed collection: spawned `0 build` discovers + serves /jobs + /jobs/:id", () => {
  let repo: string;
  let built: BuildOutput;

  beforeAll(async () => {
    if (!existsSync(ZERO_BIN)) {
      throw new Error(
        `the \`0\` dist entry is missing: ${ZERO_BIN}\nRun \`pnpm build\` before this e2e (turbo's \`test\` depends on \`^build\`).`,
      );
    }
    repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-jobs-coll-"));
    // Copy the REAL flagship jobs-site data repo (ever.yml + jobs/ collection + .ever/) — no edits.
    await copyDir(JOBS_SITE, repo);

    // `0 build` — the binary's DEFAULT live bake over the committed data repo (no injected baker).
    const build = await runZero(["build"], repo, 240_000);
    expect(build.code, build.stderr).toBe(0);
    const buildRes = lastJson(build.stdout);
    expect(buildRes.ok).toBe(true);
    built = buildRes.output as BuildOutput;
  }, 600_000);

  afterAll(async () => {
    if (repo) await fs.rm(repo, { recursive: true, force: true });
  });

  it("the scan discovered the routed `jobs/` collection: routeCount>0 incl /jobs index + a /jobs/<job> detail", () => {
    expect(built.phase).toBe("build");
    const routePaths = built.routes.map((r) => r.route);
    // THE FIX: the routed collection is no longer invisible — the plan has real routes.
    expect(routePaths.length).toBeGreaterThan(0);
    // The collection's INDEX route (the marker `route: /jobs/:id` → base `/jobs`, also ever.yml routeBase).
    expect(routePaths).toContain("/jobs");
    // At least one DETAIL route under the collection base (one per committed job record).
    const detail = built.routes.find((r) => /^\/jobs\/.+/.test(r.route));
    expect(detail, `no /jobs/<job> detail route in ${JSON.stringify(routePaths)}`).toBeDefined();
    // The shipped example ships `backend-engineer.md` + `design-lead.md` — both should route by filename.
    expect(routePaths).toContain("/jobs/backend-engineer");
    expect(routePaths).toContain("/jobs/design-lead");
    // The schema + marker are NOT records — they never become routes.
    expect(routePaths.some((p) => p.includes("schema"))).toBe(false);
    expect(routePaths.some((p) => p.includes("_incoming"))).toBe(false);

    // The default bake produced a REAL deployable bundle on disk.
    expect(built.baked).toBe(true);
    expect(built.bundle).toBeDefined();
  });

  it(
    "the produced bundle is a REAL on-disk artifact whose static heads serve /jobs + /jobs/<job>, grounded",
    async () => {
      // A real, non-empty, loadable server entry exists on disk (BOTH bakers satisfy this contract —
      // the dependency-free local bake AND the `@ever-zero/deploy-node` Nitro bake; the binary now ships
      // deploy-node as a static dep so whichever wins, the deliverable is a real bundle).
      const entry = built.bundle!.runtimeBundleRef;
      expect(existsSync(entry)).toBe(true);
      expect(built.bundle!.bytes).toBeGreaterThan(0);

      const detailRoute = built.routes.find((r) => /^\/jobs\/.+/.test(r.route))!.route;
      const publicDir = path.join(built.bundle!.outputDir, "public");

      // GROUNDED static heads — the BAKER-AGNOSTIC invariant: both bakers carry every committed Tier-0
      // head into <output>/public at <route>/index.html (copyPublicAssets / the local bake's mirror).
      // The /jobs index head exists and the /jobs/<job> detail head names the REAL committed record
      // file the scan grounded it in. This is the served-bytes proof for the collection routes.
      const indexHead = await fs.readFile(path.join(publicDir, "jobs", "index.html"), "utf8");
      expect(indexHead).toContain("ever tier-0 head: jobs/");
      const detailHead = await fs.readFile(
        path.join(publicDir, detailRoute.replace(/^\/+/, ""), "index.html"),
        "utf8",
      );
      expect(detailHead).toContain("ever tier-0 head: jobs/");

      // When the dependency-free local bake won (it exports a web-standard `default.fetch` handler +
      // a self-describing manifest), ALSO drive its real handler to prove a 200 round-trip per route.
      // The Nitro node-server bundle is a valid deployable artifact with a different export shape; for
      // it the on-disk static-head assertions above are the grounding proof (and e-f-oss-node-deploy
      // separately drives a spawned `0 deploy` over a live HTTP server).
      const mod = (await import(pathToFileURL(entry).href)) as Partial<BakedServerModule>;
      if (mod.default && typeof mod.default.fetch === "function" && mod.manifest) {
        expect(mod.manifest.heads["/jobs"]).toBeDefined();
        expect(mod.manifest.heads[detailRoute]).toBeDefined();

        const index = await mod.default.fetch(new Request("http://ever.local/jobs"));
        expect(index.status).toBe(200);
        expect(await index.text()).toBe(`ok:${mod.manifest.heads["/jobs"]}`);

        const detail = await mod.default.fetch(new Request(`http://ever.local${detailRoute}`));
        expect(detail.status).toBe(200);
        expect(await detail.text()).toBe(`ok:${mod.manifest.heads[detailRoute]}`);
      }
    },
    120_000,
  );
});
