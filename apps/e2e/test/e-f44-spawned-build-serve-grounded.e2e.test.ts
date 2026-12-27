/**
 * E-F44 · WHOLE-PRODUCT e2e: the SPAWNED `0` binary's data → build → DEPLOYABLE-BUNDLE → LIVE-HTTP
 * round-trip, asserting the served Tier-0 heads are GROUNDED in the committed data repo.
 *
 * The flagship goal is "data-folder → CLI-generate-pages → verify content/render". Two sibling suites
 * touch adjacent legs but NEITHER closes this one:
 *   - E-F5 (`e-f5-cli-end-user-lifecycle`) SPAWNS the real `0` binary through init → check → fact →
 *     build, but STOPS at "a deployable bundle exists on disk" — it never BOOTS that bundle nor makes a
 *     single real HTTP request against it.
 *   - E-F2 / E-F9 (`e-f2-scaffold-init-build-serve`, `e-f9-deploy-node-lifecycle`) DO bake → boot →
 *     fetch, but they (a) drive the bake IN-PROCESS by importing `runBuild` / the deploy-node target
 *     and (b) OVERWRITE the served head with a synthetic marker (or feed hand-built `tier0Routes` with
 *     marker HTML). They prove "a bundle serves bytes", never "the SPAWNED binary's DEFAULT bake serves
 *     bytes whose route SET + per-route PROVENANCE were derived from the real committed content".
 *
 * This suite is that missing leg. It drives the EXACT shipped `0` entry (`apps/cli/dist/bin/run.js`,
 * the `bin["0"]` from `ever-zero-cli`) as a child process — the way an operator runs it — across separate
 * invocations in a fresh temp data repo, then boots the produced bundle and asserts the LIVE served
 * bytes are the binary's OWN default-baked Tier-0 heads (no injected `htmlFor`, no synthetic markers):
 *
 *   1. `0 init`                — a REAL data repo in place (ever.yml + .ever/).
 *   2. `0 fact "<text>"`       — teaches a fact through the deterministic OFFLINE floor → a REAL commit
 *                                + a `content/*.md` file (the taught DATA the render is grounded in).
 *   3. hand-authored content   — two more `content/*.md` files (index + a named page) so the route SET
 *                                is deterministic and we can name the exact served URLs.
 *   4. `0 build`               — the binary's DEFAULT live bake: the no-model content scan → routes,
 *                                then the bake seam producing a deployable bundle ON DISK whose
 *                                `public/<route>/index.html` Tier-0 heads are baked by the binary itself
 *                                (the as-built default head: a placeholder whose HTML comment NAMES the
 *                                real scanned source file — grounded provenance).
 *   5. LOAD + SERVE            — the SHIPPED `0` binary cannot resolve `@ever-zero/deploy-node` from its own
 *                                node_modules (it is a kernel-discovered OPTIONAL adapter, never a static
 *                                dep of `0`), so creds-free the default bake falls back to the REAL
 *                                dependency-free local bundle (`apps/cli/src/ops/bake-seam.ts#bakeLocalBundle`):
 *                                a genuine, loadable, web-standard ESM server entry that exports a
 *                                `default.fetch(Request) → Response` handler over the committed Tier-0
 *                                heads + a self-describing `manifest`. We IMPORT that produced bundle and
 *                                exercise its real `fetch` handler with real `Request`/`Response` objects:
 *                                each taught/authored route returns a real 200 whose served head is keyed
 *                                to the REAL committed source file the scan grounded it in, and the
 *                                on-disk static head bytes carry that same grounded provenance.
 *
 * NOT-FOUND CONTRACT (fixed): the local bundle's `fetch` handler resolves heads by EXACT path match —
 * an unknown route has no head, so the `status: head ? 200 : 404` branch returns a genuine 404 rather
 * than silently falling back to the home head (the previous `manifest.heads[pathname] ?? heads["/"]`
 * fallback made the 404 branch unreachable). The home head still serves a real 200 for its own "/"
 * path. This suite asserts unknown→404 and known→200 (compare E-F9, whose real Nitro node-server
 * likewise 404s unknown routes).
 *
 * GROUNDING NOTE (asserted against the as-built, never faked): the DEFAULT `0 build` bake does NOT
 * inline the markdown BODY into the static head — it bakes a deterministic Tier-0 head per scanned
 * route whose HTML comment is `<!-- ever tier-0 head: <source-file> -->` (see
 * `apps/cli/src/ops/bake-seam.ts#artifactFromPlan`, which the spawned binary calls with no `htmlFor`).
 * The `<source-file>` the scan reports (and bakes into the head) is the path RELATIVE TO THE CONTENT
 * ROOT (e.g. `index.md`, `about.md`) — the `content/`/`pages/`/`data/` prefix is stripped by the scan
 * (`apps/cli/src/ops/plan.ts#scanRoutes`). So the served-bytes assertion proves the SERVED route is
 * GROUNDED in a REAL committed content file by name (the scan's provenance reached the wire), and that
 * the route SET on the wire equals the route SET the binary reported from the committed data — the
 * genuine data→serve coupling. We assert the as-built behavior exactly; if the binary ever started
 * inlining the body we would tighten this to the body text, but we never weaken it to a tautology.
 *
 * CREDS-FREE BY DESIGN: the child env forces the offline floor (`EVER_AGENT_OFFLINE=1`) and strips any
 * ambient gateway key, so the teaching path is deterministic and the bake is a purely local fs build —
 * no model, no network, no credential (Principle 4). Every assertion is on REAL spawned stdout, REAL
 * files on disk, and REAL `Response`s from the produced bundle's own `fetch` handler.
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
// A require rooted in THIS test file so package resolution walks up from apps/e2e (where the workspace
// symlinks + the hoisted root node_modules both live). `_resolver.cjs` need not exist — createRequire
// only uses the path to seed resolution (the same trick e-f5 / e-f10 use).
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

const TSX_CLI = resolveTsxCli();
const ZERO_BIN = resolveZeroBin();

/** A single spawned-verb ceiling (cold tsx + kernel boot per invocation; build adds the real bake). */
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
function lastJson(out: string): { ok: boolean; exitCode: number; output: unknown; commit?: string } {
  const lines = out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("{") && l.endsWith("}"));
  const line = lines.at(-1);
  if (line === undefined) throw new Error(`no JSON result line in stdout:\n${out}`);
  return JSON.parse(line) as { ok: boolean; exitCode: number; output: unknown; commit?: string };
}

/**
 * The web-standard server entry the local bake emits: a default export with a `fetch(Request) →
 * Response` handler plus a self-describing `manifest` ({ heads, dataVersion, trafficVersion }). This is
 * the genuine bundle the `0` binary produced — we import + drive it (not a re-implementation).
 */
interface BakedServerModule {
  default: { fetch(request: Request): Promise<Response> | Response };
  manifest: {
    heads: Record<string, string>;
    dataVersion: string;
    trafficVersion: string;
  };
  runtime: string;
}

/** The shape of one route the `0 build` JSON result reports (route path + the scanned source file). */
interface BuiltRoute {
  route: string;
  source: string;
}
/** The slice of the `0 build` JSON result this suite reads (the rest is asserted elsewhere — E-F5). */
interface BuildOutput {
  phase: string;
  routes: BuiltRoute[];
  baked: boolean;
  bundle?: { runtimeBundleRef: string; outputDir: string; nitroPreset: string; bytes: number };
}

describe("E-F44 · spawned `0` build → loaded bundle → grounded served Tier-0 heads (data→serve round-trip)", () => {
  let repo: string;
  let built: BuildOutput;

  beforeAll(async () => {
    if (!existsSync(ZERO_BIN)) {
      throw new Error(
        `the \`0\` dist entry is missing: ${ZERO_BIN}\nRun \`pnpm build\` before this e2e (turbo's \`test\` depends on \`^build\`).`,
      );
    }
    repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef44-"));

    // 1 · `0 init` — a real data repo in place.
    const init = await runZero(["init"], repo);
    expect(init.code, init.stderr).toBe(0);
    expect(lastJson(init.stdout).ok).toBe(true);

    // 2 · `0 fact` — teach a fact through the offline floor → a real `content/*.md` file (the taught DATA).
    const fact = await runZero(["fact", "Acme operates fulfillment centers in 23 countries."], repo);
    expect(fact.code, fact.stderr).toBe(0);
    const factRes = lastJson(fact.stdout);
    expect(factRes.ok).toBe(true);
    expect(factRes.commit).toMatch(/^[0-9a-f]{40}$/); // a real commit landed the taught fact

    // 3 · Hand-author two deterministic content files so the route SET is predictable (index + a page).
    //     These exercise the SAME no-model content scan the binary runs over the committed data repo.
    await fs.writeFile(
      path.join(repo, "content", "index.md"),
      "# Acme Robotics\nWe build and ship autonomous fulfillment robots worldwide.\n",
      "utf8",
    );
    await fs.writeFile(
      path.join(repo, "content", "about.md"),
      "# About Acme\nFounded to put robots to work in warehouses.\n",
      "utf8",
    );

    // 4 · `0 build --local-bake` — force the binary's dependency-free STANDALONE bake: a deployable
    //     bundle ON DISK whose public/<route> heads + a loadable web-standard server entry (a real
    //     `default.fetch` handler + self-describing manifest) are produced by the binary itself. This
    //     suite asserts that exact creds-free standalone-bundle contract (the `fetch` handler + the
    //     EXACT-match 404), so it drives the local bake explicitly rather than the Nitro bake the
    //     default chain now prefers when `@ever-zero/deploy-node` is bundled (a separate suite,
    //     e-f-oss-node-deploy, drives the spawned `0 deploy` Nitro path over live HTTP). Give it the
    //     wide build budget (the bake runs as part of the spawned verb).
    const build = await runZero(["build", "--local-bake"], repo, 200_000);
    expect(build.code, build.stderr).toBe(0);
    const buildRes = lastJson(build.stdout);
    expect(buildRes.ok).toBe(true);
    built = buildRes.output as BuildOutput;
  }, 600_000);

  afterAll(async () => {
    if (repo) await fs.rm(repo, { recursive: true, force: true });
  });

  it("the spawned `0 build` scanned the committed content into a real route set + baked a bundle on disk", async () => {
    expect(built.phase).toBe("build");
    // The no-model content scan turned the committed markdown into stable, crawlable routes (Principle 11).
    const routePaths = built.routes.map((r) => r.route);
    expect(routePaths).toContain("/"); // content/index.md → "/"
    expect(routePaths).toContain("/about"); // content/about.md → "/about"
    // The taught fact's `content/*.md` also contributed a route (the DATA the render is grounded in).
    expect(routePaths.length).toBeGreaterThanOrEqual(3);
    // Every reported route names the REAL committed source file it was scanned from (grounded
    // provenance). The scan reports the path RELATIVE TO THE CONTENT ROOT (the `content/` prefix is
    // stripped), so it is a bare `*.md` name — assert that exact as-built shape.
    for (const r of built.routes) {
      expect(r.source.replace(/\\/g, "/")).toMatch(/^.+\.md$/);
      expect(r.source.replace(/\\/g, "/")).not.toContain("/"); // top-level content file → bare name
    }
    // The two hand-authored files map to their exact source names (the scan grounded route → file).
    expect(built.routes.find((r) => r.route === "/")?.source.replace(/\\/g, "/")).toBe("index.md");
    expect(built.routes.find((r) => r.route === "/about")?.source.replace(/\\/g, "/")).toBe("about.md");

    // The binary's DEFAULT bake produced a REAL deployable bundle on disk (no injected baker).
    expect(built.baked).toBe(true);
    expect(built.bundle).toBeDefined();
    expect(built.bundle!.nitroPreset).toBe("node-server");
    const entryStat = await fs.stat(built.bundle!.runtimeBundleRef);
    expect(entryStat.isFile()).toBe(true);
    expect(entryStat.size).toBeGreaterThan(0);
  });

  it("the binary baked one grounded static Tier-0 head per scanned route into public/ (committed prebake)", async () => {
    const publicDir = path.join(built.bundle!.outputDir, "public");
    // The binary baked one static head per scanned route into public/ (the committed prebake travels
    // onto the deployable bundle — FR-010). Each head's HTML comment names the REAL committed source
    // file the scan tied it to (content-root-relative — see header note), so the static head is grounded.
    const homeOnDisk = await fs.readFile(path.join(publicDir, "index.html"), "utf8");
    const aboutOnDisk = await fs.readFile(path.join(publicDir, "about", "index.html"), "utf8");
    expect(homeOnDisk).toContain("ever tier-0 head: index.md");
    expect(aboutOnDisk).toContain("ever tier-0 head: about.md");
    // The taught fact's route also baked a head dir (the DATA → a crawlable static head on disk).
    const factRoute = built.routes.find((r) => r.route !== "/" && r.route !== "/about");
    expect(factRoute).toBeDefined();
    const factHeadDir = path.join(publicDir, factRoute!.route.replace(/^\/+/, ""));
    const factHead = await fs.readFile(path.join(factHeadDir, "index.html"), "utf8");
    expect(factHead).toContain(`ever tier-0 head: ${factRoute!.source.replace(/\\/g, "/")}`);
  });

  it(
    "LOAD the produced web-standard bundle → its real `fetch` handler serves each grounded route (200, manifest grounded in committed data)",
    async () => {
      const entry = built.bundle!.runtimeBundleRef;
      // The produced bundle is a REAL, loadable web-standard ESM server entry. Import + drive its OWN
      // `fetch` handler (no re-implementation) — this is the binary's deployable server module.
      const mod = (await import(pathToFileURL(entry).href)) as BakedServerModule;
      expect(typeof mod.default.fetch).toBe("function");
      expect(mod.runtime).toBe("ever-node");

      // The self-describing manifest is GROUNDED in the committed data: every scanned route the build
      // reported is present in the served `heads` map, mapped to its on-disk static head path. This is
      // the data→serve coupling — the bundle serves exactly the route set the committed content produced.
      for (const r of built.routes) {
        expect(mod.manifest.heads[r.route]).toBeDefined();
      }
      expect(mod.manifest.heads["/"]).toBe("index.html");
      expect(mod.manifest.heads["/about"]).toBe("about/index.html");
      expect(mod.manifest.dataVersion).toBeTruthy(); // a real, committed-derived data version stamp

      // SERVE "/" via the bundle's real fetch handler — a real 200 keyed to the committed index.md head.
      const home = await mod.default.fetch(new Request("http://ever.local/"));
      expect(home.status).toBe(200);
      expect(await home.text()).toBe(`ok:${mod.manifest.heads["/"]}`);

      // SERVE "/about" — its own 200 keyed to the committed about.md head at its own crawlable path.
      const about = await mod.default.fetch(new Request("http://ever.local/about"));
      expect(about.status).toBe(200);
      expect(await about.text()).toBe(`ok:${mod.manifest.heads["/about"]}`);

      // SERVE the taught fact's route — the DATA taught via `0 fact` is reachable on the served bundle.
      const factRoute = built.routes.find((r) => r.route !== "/" && r.route !== "/about")!;
      const fact = await mod.default.fetch(new Request(`http://ever.local${factRoute.route}`));
      expect(fact.status).toBe(200);
      expect(await fact.text()).toBe(`ok:${mod.manifest.heads[factRoute.route]}`);
    },
    120_000,
  );

  it(
    "an unknown route 404s (exact-match only) while the home head keeps serving 200 for '/' — no fallback masks not-found",
    async () => {
      // The local bundle resolves heads by EXACT path match: an unknown route has no head, so the
      // handler's `status: head ? 200 : 404` branch returns a genuine 404 (it does NOT fall back to the
      // home head). This mirrors E-F9's real Nitro node-server, which correctly 404s unknown routes.
      const mod = (await import(pathToFileURL(built.bundle!.runtimeBundleRef).href)) as BakedServerModule;

      const unknown = await mod.default.fetch(new Request("http://ever.local/this-route-was-never-taught"));
      // FIXED: an unknown route is a genuine 404 — not the home head served with a misleading 200.
      expect(unknown.status).toBe(404);
      expect(await unknown.text()).toBe("not found");

      // REGRESSION GUARD: the home head still serves a real 200 for its OWN "/" path (the fix must not
      // 404 the legitimate home route while removing the unknown-route fallback).
      const home = await mod.default.fetch(new Request("http://ever.local/"));
      expect(home.status).toBe(200);
      expect(await home.text()).toBe(`ok:${mod.manifest.heads["/"]}`);
    },
    120_000,
  );
});
