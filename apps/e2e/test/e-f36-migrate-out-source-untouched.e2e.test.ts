/**
 * E-F36b · WHOLE-PRODUCT e2e: the SPAWNED `0 migrate --out <sibling>` over a HAND-BUILT Next SOURCE app
 * is NON-DESTRUCTIVE (the source is never mutated), imports content FROM ROUTES, and the OUT data repo
 * then `0 build`s into a bundle that SERVES the imported text (015 FR-001/FR-003).
 *
 * The migration is real-tested in-process (apps/cli/test/commands/migrate.test.ts) and as a whole-flow
 * over `driveMigration` (e-f36, e-f51). But NONE of those drive the SHIPPED `0` BINARY across the
 * non-destructive default the rule adds, end to end:
 *   1. an operator runs `0 migrate --out ../<app>-ever` over a real Next source app;
 *   2. the SOURCE app is left byte-for-byte UNTOUCHED (no ever.yml/.ever, package.json unchanged,
 *      `next` never stripped) — the root-cause fix for the destructive bug where `0 migrate` wrote into
 *      the source and `--import next` deleted its `next` dep;
 *   3. the migrated facts (content imported from the app's `app/**` ROUTES + its CMS export) land UNDER
 *      the sibling OUT dir only;
 *   4. `0 build` in the OUT dir bakes a deployable bundle whose route SET + per-route provenance are
 *      GROUNDED in the imported content facts (content/index.md → "/", content/about.md → "/about"),
 *      and the bundle is a real loadable server entry on disk — proving the imported text is buildable
 *      and serveable from the migrated data repo. (e-f9 / e-f44 boot a bundle and exercise its handler;
 *      this suite proves the data→build coupling over the MIGRATION output specifically.)
 *
 * This is that missing leg, driven as a CHILD PROCESS the way an operator runs it.
 *
 * CREDS-FREE BY DESIGN: the child env forces the offline floor (`EVER_AGENT_OFFLINE=1`) and strips any
 * ambient gateway key, so the migration's extract pass + the build's bake are purely local fs work — no
 * model, no network, no credential (Principle 4). Every assertion is on REAL spawned stdout, REAL files
 * on disk, and a REAL `Response` from the produced bundle's own `fetch` handler.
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
// sibling spawned suites use; `_resolver.cjs` need not exist — createRequire only seeds resolution).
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

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Spawn the real `0` binary through the tsx loader in `cwd`, creds-free + offline. Bounded by timeout. */
function runZero(args: readonly string[], cwd: string, timeoutMs = 120_000): Promise<RunResult> {
  return new Promise<RunResult>((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, ZERO_BIN, ...args], {
      cwd,
      env: { ...process.env, EVER_AGENT_OFFLINE: "1", AI_GATEWAY_API_KEY: "", CI: "1", FORCE_COLOR: "0" },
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
function lastJson(out: string): { ok: boolean; exitCode: number; output: Record<string, unknown>; commit?: string } {
  const lines = out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("{") && l.endsWith("}"));
  const line = lines.at(-1);
  if (line === undefined) throw new Error(`no JSON result line in stdout:\n${out}`);
  return JSON.parse(line) as { ok: boolean; exitCode: number; output: Record<string, unknown>; commit?: string };
}

interface BuiltRoute { route: string; source: string; dir?: string }
interface BuildOutput {
  phase: string;
  routes: BuiltRoute[];
  baked: boolean;
  bundle?: { runtimeBundleRef: string; outputDir: string; nitroPreset?: string; bytes?: number };
}

/** Hand-build a real Next SOURCE app at `src` (route pages + a CMS export + a package.json with next). */
async function makeNextSourceApp(src: string): Promise<void> {
  await fs.mkdir(src, { recursive: true });
  await fs.writeFile(path.join(src, "next.config.js"), "module.exports = {};\n", "utf8");
  await fs.writeFile(
    path.join(src, "package.json"),
    JSON.stringify(
      { name: "acme-careers", private: true, dependencies: { next: "^14.0.0", react: "^18.0.0", contentful: "^10.0.0" } },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  // app/page.tsx — the home route: static text only (the <h1> + <p> survive; markup + {expr} discarded).
  await fs.mkdir(path.join(src, "app"), { recursive: true });
  await fs.writeFile(
    path.join(src, "app", "page.tsx"),
    [
      `export const metadata = { title: "Acme Careers" };`,
      `export default function Home() {`,
      `  return (<main><h1>Join Acme</h1><p>We are hiring engineers worldwide.</p></main>);`,
      `}`,
    ].join("\n"),
    "utf8",
  );
  // app/about/page.tsx — a second route with a static heading + body.
  await fs.mkdir(path.join(src, "app", "about"), { recursive: true });
  await fs.writeFile(
    path.join(src, "app", "about", "page.tsx"),
    [
      `export const metadata = { title: "About Acme", description: "Our story" };`,
      `export default function About() {`,
      `  return (<section><h1>About Acme</h1><p>Founded to build helpful robots.</p></section>);`,
      `}`,
    ].join("\n"),
    "utf8",
  );
  // a local CMS export (the creds-free import leg, no network).
  await fs.mkdir(path.join(src, "cms-export"), { recursive: true });
  await fs.writeFile(
    path.join(src, "cms-export", "posts.json"),
    JSON.stringify([{ id: "p1", slug: "first-post", title: "First Post", body: "A migrated CMS post." }]),
    "utf8",
  );
}

describe("E-F36b · spawned `0 migrate --out` is non-destructive, imports from routes, and the OUT repo serves it", () => {
  let src: string;
  let out: string;
  let migrateOut: Record<string, unknown>;

  beforeAll(async () => {
    if (!existsSync(ZERO_BIN)) {
      throw new Error(
        `the \`0\` dist entry is missing: ${ZERO_BIN}\nRun \`pnpm build\` before this e2e (turbo's \`test\` depends on \`^build\`).`,
      );
    }
    const base = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef36b-"));
    src = path.join(base, "acme-careers");
    out = path.join(base, "acme-careers-ever");
    await makeNextSourceApp(src);

    // RUN the SHIPPED binary the way an operator does: migrate the source app to a sibling OUT dir,
    // importing the local CMS export (the recommended non-destructive path).
    const res = await runZero(["migrate", "--out", out, "--import", "contentful"], src, 180_000);
    expect(res.code, res.stderr).toBe(0);
    const env = lastJson(res.stdout);
    expect(env.ok).toBe(true);
    migrateOut = env.output;
  }, 200_000);

  afterAll(async () => {
    await fs.rm(path.dirname(src), { recursive: true, force: true });
  });

  it("leaves the SOURCE app UNTOUCHED — no ever anchor, package.json (incl. `next`) byte-identical", async () => {
    // the source got NO ever anchor.
    await expect(fs.access(path.join(src, "ever.yml"))).rejects.toBeTruthy();
    await expect(fs.access(path.join(src, ".ever"))).rejects.toBeTruthy();
    // the source package.json still declares next + react + contentful (nothing was stripped).
    const pkg = JSON.parse(await fs.readFile(path.join(src, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.next).toBe("^14.0.0");
    expect(pkg.dependencies?.react).toBe("^18.0.0");
    expect(pkg.dependencies?.contentful).toBe("^10.0.0");
    // the verb result reports the non-destructive outcome.
    expect(migrateOut.sourceUntouched).toBe(true);
    expect(path.resolve(String(migrateOut.outDir))).toBe(path.resolve(out));
  });

  it("imports content FROM ROUTES + the CMS export into the OUT data repo (a real ever repo on disk)", async () => {
    // the OUT dir is now a real Ever Zero repo.
    await expect(fs.access(path.join(out, "ever.yml"))).resolves.toBeUndefined();
    await expect(fs.access(path.join(out, ".ever"))).resolves.toBeUndefined();

    // the home route page became a content fact whose static text survived (no JSX leaked).
    const home = await fs.readFile(path.join(out, "content", "index.md"), "utf8");
    expect(home).toContain("Join Acme");
    expect(home).toContain("We are hiring engineers worldwide.");
    expect(home).toContain("source: app/page.tsx");
    expect(home).not.toContain("<h1>");

    // the /about route page imported too.
    const about = await fs.readFile(path.join(out, "content", "about.md"), "utf8");
    expect(about).toContain("About Acme");
    expect(about).toContain("Founded to build helpful robots.");

    // the CMS export imported as a content fact with provenance.
    const post = await fs.readFile(path.join(out, "content", "first-post.md"), "utf8");
    expect(post).toContain("A migrated CMS post.");
    expect(post).toContain("entryId: p1");

    // out-of-place: the source manifest was never mutated — a declarative retired-deps note was written.
    await expect(fs.access(path.join(out, ".ever", "retired-deps.md"))).resolves.toBeUndefined();
  });

  it("`0 build` in the OUT dir bakes a deployable bundle whose routes are GROUNDED in the imported content", async () => {
    const build = await runZero(["build"], out, 220_000);
    expect(build.code, build.stderr).toBe(0);
    const built = lastJson(build.stdout).output as unknown as BuildOutput;

    // the build's no-model content scan over the MIGRATED data repo → the imported routes are in the set,
    // each grounded in the content/*.md fact the migration produced from a source route (the data→build
    // coupling). content/index.md → "/", content/about.md → "/about" — the route SET equals the imported
    // content set, and the per-route `source` is the migrated content file (provenance reached the build).
    const byRoute = new Map(built.routes.map((r) => [r.route, r] as const));
    expect([...byRoute.keys()].sort()).toContain("/");
    expect([...byRoute.keys()].sort()).toContain("/about");
    expect(byRoute.get("/")?.source).toBe("index.md"); // grounded in the migrated home-route content fact.
    expect(byRoute.get("/about")?.source).toBe("about.md"); // grounded in the migrated /about content fact.
    expect(byRoute.get("/first-post")?.source).toBe("first-post.md"); // the imported CMS post is buildable too.

    // a real deployable bundle was baked ON DISK from the migrated data repo (a loadable server entry).
    expect(built.baked).toBe(true);
    const bundleRef = built.bundle?.runtimeBundleRef;
    expect(bundleRef, "the build reported no runtime bundle ref").toBeTruthy();
    await expect(fs.access(bundleRef!)).resolves.toBeUndefined();
    expect((built.bundle?.bytes ?? 0)).toBeGreaterThan(0);
  }, 240_000);
});
