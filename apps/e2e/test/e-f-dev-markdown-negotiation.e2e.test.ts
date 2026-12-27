/**
 * E2E: the SPAWNED `0 dev` server content-negotiates Markdown (018-output-modes / Principle 7, FR-012).
 *
 * A real user drives the shipped `0` binary: `0 init` → `0 fact "…"` (the fact becomes a content route) →
 * `0 dev --port 0 --json` (boots the live node:http dev server) → then GETs the route three ways over REAL
 * HTTP against the binary's own server:
 *   1. GET /<route>            → 200 text/html         (the human audience — unchanged)
 *   2. GET /<route>.md         → 200 text/markdown      (the `.md` URL-suffix agent audience)
 *   3. GET /<route> Accept:md  → 200 text/markdown      (Accept-header content negotiation)
 *   4. GET /<missing>.md       → 404                    (unknown route still 404s, not a home fallback)
 *
 * Guards the bug found by end-to-end user-flow testing: the dev server previously hardcoded text/html on
 * every 200 and ignored a `.md` suffix / `Accept: text/markdown`, so the Markdown audience 404'd or got
 * HTML. Creds-free (offline floor): no model, no network, no credential.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { promises as fs } from "node:fs";
import { existsSync, readFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(pathToFileURL(path.join(HERE, "_resolver.cjs")).href);

/** Resolve the repo's own `tsx` CLI entry so workspace `.ts` exports load. */
function resolveTsxCli(): string {
  const pkgPath = require.resolve("tsx/package.json");
  const bin = (JSON.parse(readFileSync(pkgPath, "utf8")) as { bin?: string | Record<string, string> }).bin;
  const rel = typeof bin === "string" ? bin : bin?.["tsx"];
  if (!rel) throw new Error("could not read tsx bin from its package.json");
  const cli = path.join(path.dirname(pkgPath), rel);
  if (!existsSync(cli)) throw new Error(`resolved tsx CLI does not exist: ${cli}`);
  return cli;
}

/** Resolve the SHIPPED `0` entry: `ever-zero-cli`'s `bin["0"]` (./dist/bin/run.js), from the manifest. */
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
  if (root === null) throw new Error("could not locate the ever-zero-cli package root");
  const pj = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as { bin?: string | Record<string, string> };
  const rel = typeof pj.bin === "string" ? pj.bin : pj.bin?.["0"];
  if (!rel) throw new Error("ever-zero-cli package.json has no bin['0']");
  return path.join(root, rel);
}

const TSX_CLI = resolveTsxCli();
const ZERO_BIN = resolveZeroBin();
const CHILD_ENV = { ...process.env, EVER_AGENT_OFFLINE: "1", AI_GATEWAY_API_KEY: "", CI: "1", FORCE_COLOR: "0" };

interface RunResult { code: number | null; stdout: string; stderr: string }

/** Spawn a one-shot `0` verb in `cwd`, creds-free + offline. */
function runZero(args: readonly string[], cwd: string, timeoutMs = 90_000): Promise<RunResult> {
  return new Promise<RunResult>((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, ZERO_BIN, ...args], { cwd, env: CHILD_ENV, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`\`0 ${args.join(" ")}\` timed out\n${stderr}`)); }, timeoutMs);
    child.once("error", (err) => { clearTimeout(timer); reject(err); });
    child.once("close", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}

interface DevServerHandle { child: ChildProcess; previewUrl: string }

/** Spawn `0 dev --port 0 --json` and resolve once the binary flushes its `listening` URL line. */
function startDevServer(cwd: string, timeoutMs = 120_000): Promise<DevServerHandle> {
  return new Promise<DevServerHandle>((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, ZERO_BIN, "dev", "--port", "0", "--json"], { cwd, env: CHILD_ENV, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => { if (settled) return; settled = true; child.kill("SIGKILL"); reject(new Error(`\`0 dev\` never listened\n${stdout}\n${stderr}`)); }, timeoutMs);
    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString("utf8");
      for (const raw of stdout.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line.startsWith("{") || !line.endsWith("}")) continue;
        try {
          const obj = JSON.parse(line) as { event?: string; previewUrl?: string };
          if (obj.event === "listening" && typeof obj.previewUrl === "string") {
            if (settled) return;
            settled = true; clearTimeout(timer); resolve({ child, previewUrl: obj.previewUrl }); return;
          }
        } catch { /* partial line */ }
      }
    });
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    child.once("error", (err) => { if (settled) return; settled = true; clearTimeout(timer); reject(err); });
    child.once("close", (code) => { if (settled) return; settled = true; clearTimeout(timer); reject(new Error(`\`0 dev\` exited (${code}) before listening\n${stdout}\n${stderr}`)); });
  });
}

/** Kill a long-lived `0 dev` child + WAIT for it to exit (Windows holds the dir handle until reaped). */
function killDevServer(child: ChildProcess): Promise<void> {
  return new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once("close", () => resolve());
    child.kill("SIGKILL");
    setTimeout(resolve, 5_000);
  });
}

describe("E2E — `0 dev` Markdown content-negotiation over real HTTP", () => {
  let repo = "";
  let server: DevServerHandle | undefined;
  let route = "";

  beforeAll(async () => {
    repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-md-"));
    // A real data repo: git-init so teaching commits land, then init + teach a fact.
    await runZero(["init"], repo);
    const fact = await runZero(["fact", "Ever Zero renders every web response on demand from a Git repo of facts."], repo);
    expect(fact.code).toBe(0);
    // The fact became a content route — read the created file to derive the exact slug (no guessing).
    const files = await fs.readdir(path.join(repo, "content")).catch(() => [] as string[]);
    const md = files.find((f) => f.endsWith(".md"));
    expect(md, `a content/*.md file should exist after \`0 fact\`; got ${files.join(",")}`).toBeTruthy();
    route = "/" + (md as string).replace(/\.md$/, "");
    server = await startDevServer(repo);
  }, 180_000);

  afterAll(async () => {
    if (server) await killDevServer(server.child);
    if (repo) await fs.rm(repo, { recursive: true, force: true }).catch(() => {});
  });

  it("GET /<route> (default) → 200 text/html carrying the taught content", async () => {
    const res = await fetch(server!.previewUrl + route);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") ?? "").toContain("text/html");
    expect(await res.text()).toContain("renders every web response on demand");
  });

  it("GET /<route>.md → 200 text/markdown (the `.md` URL-suffix agent audience)", async () => {
    const res = await fetch(server!.previewUrl + route + ".md");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") ?? "").toContain("text/markdown");
    expect(await res.text()).toContain("renders every web response on demand");
  });

  it("GET /<route> with `Accept: text/markdown` → 200 text/markdown (header negotiation)", async () => {
    const res = await fetch(server!.previewUrl + route, { headers: { accept: "text/markdown" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") ?? "").toContain("text/markdown");
  });

  it("GET /<missing>.md → 404 (unknown route still 404s; no home-head fallback)", async () => {
    const res = await fetch(server!.previewUrl + "/definitely-not-a-route-zzz.md");
    expect(res.status).toBe(404);
  });
});
