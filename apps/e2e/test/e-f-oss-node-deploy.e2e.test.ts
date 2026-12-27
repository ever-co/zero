/**
 * E-F · OSS NODE DEPLOY works CREDS-FREE through the SPAWNED `0 deploy` binary (the REF-MISMATCH fix).
 *
 * THE GAP THIS CLOSES: `@ever-zero/deploy-node` provided the rich `DeployTarget` behind `DeployTargetRef`,
 * but the CLI deploy family resolves a DIFFERENT token (`DeployTargetOpsRef`,
 * `@ever-zero/cli:deploy-target-ops`), and NOTHING bridged them — so `0 deploy` threw
 * `DeployTargetNotProvisionedError` even creds-free with the OSS node target installed. The fix:
 *   - `@ever-zero/deploy-node` now ALSO provides `DeployTargetOpsRef` (the `createNodeDeployTargetOps`
 *     bridge over the SAME creds-free node primitives: a real bake + a real local server START);
 *   - `@ever-zero/deploy-node` is a bundled workspace dependency of the `0` binary, so the OSS node target
 *     ships discoverable creds-free (`--target-type node` is the default; vercel/cloudflare/aws stay
 *     opt-in);
 *   - the deploy command best-effort resolves the node ops bridge as the OSS fallback.
 *
 * This suite proves the WHOLE thing end-to-end with the EXACT shipped `0` entry as a child process,
 * the way an operator runs it: a fresh content repo, `0 init` + authored content + `0 build`, then
 * `0 deploy` (creds-free). It parses the REAL bound 127.0.0.1 URL the deploy reports, then makes REAL
 * HTTP requests against the LIVE server the deploy started:
 *   - `/`        → 200 (the home Tier-0 head),
 *   - `/about`   → 200 (a named-page Tier-0 head),
 *   - `/missing` → 404 (EXACT head match — NO silent fallback to the home head; mirrors Nitro).
 *
 * CREDS-FREE BY DESIGN: the child env forces the offline floor + strips any gateway key; the deploy is
 * a local bake + a loopback listen — no model, no network egress, no remote token (Principle 4).
 *
 * Trace: FR-001/005/012/013, NFR-006; §37, §62, §15.3 d.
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
// A require rooted in THIS test file so package resolution walks up from apps/e2e (same trick e-f5 uses).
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

/** Spawn the real `0` binary (one-shot verb) in `cwd`, creds-free + offline. Awaits exit. */
function runZero(args: readonly string[], cwd: string, timeoutMs = 90_000): Promise<RunResult> {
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
function lastJson(out: string): { ok: boolean; output: Record<string, unknown>; commit?: string } {
  const lines = out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("{") && l.endsWith("}"));
  const line = lines.at(-1);
  if (line === undefined) throw new Error(`no JSON result line in stdout:\n${out}`);
  return JSON.parse(line) as { ok: boolean; output: Record<string, unknown>; commit?: string };
}

/**
 * Spawn `0 deploy` and DRIVE the LIVE server it starts. The node ops bridge spawns a long-running
 * local server whose piped stdio keeps the `0` process alive AFTER it prints its result — so `0 deploy`
 * stays running, serving, until we kill it (we parse the URL from its result JSON line). Returns the
 * bound URL + the still-running `0` child so the caller can fetch it then tear it down.
 */
function spawnDeploy(
  args: readonly string[],
  cwd: string,
  timeoutMs = 200_000,
): Promise<{ url: string; child: ChildProcess }> {
  return new Promise<{ url: string; child: ChildProcess }>((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, ZERO_BIN, "deploy", ...args], {
      cwd,
      env: { ...process.env, EVER_AGENT_OFFLINE: "1", AI_GATEWAY_API_KEY: "", CI: "1", FORCE_COLOR: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(new Error(`\`0 deploy\` never reported a URL within ${timeoutMs}ms\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, timeoutMs);

    const tryParse = (): void => {
      // Find the deploy result JSON line carrying a real bound 127.0.0.1 URL.
      const lines = stdout.split(/\r?\n/).map((l) => l.trim());
      for (const l of lines) {
        if (!l.startsWith("{") || !l.endsWith("}")) continue;
        try {
          const parsed = JSON.parse(l) as { ok?: boolean; output?: { url?: string } };
          const url = parsed.output?.url;
          if (parsed.ok && typeof url === "string" && /^http:\/\/127\.0\.0\.1:\d+/.test(url)) {
            settled = true;
            clearTimeout(timer);
            resolve({ url, child });
            return;
          }
        } catch {
          /* keep scanning */
        }
      }
    };

    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString("utf8");
      if (!settled) tryParse();
    });
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    child.once("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.once("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`\`0 deploy\` exited (code=${String(code)}) before reporting a URL\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    });
  });
}

/** Poll a URL until it answers (bounded), returning the response status + body. */
async function fetchWhenUp(url: string, attempts = 80, everyMs = 100): Promise<{ status: number; body: string }> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url);
      return { status: res.status, body: await res.text() };
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, everyMs));
    }
  }
  throw new Error(`server never came up at ${url}: ${(lastErr as Error)?.message ?? "unknown"}`);
}

describe("E-F · OSS node deploy works creds-free through the spawned `0 deploy` (REF-MISMATCH fix)", () => {
  let repo: string;
  let url: string;
  let deployChild: ChildProcess | undefined;

  beforeAll(async () => {
    if (!existsSync(ZERO_BIN)) {
      throw new Error(`the \`0\` dist entry is missing: ${ZERO_BIN}\nRun \`pnpm build\` before this e2e.`);
    }
    repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-oss-node-deploy-"));

    // 1 · `0 init` — a real data repo in place.
    const init = await runZero(["init"], repo);
    expect(init.code, init.stderr).toBe(0);
    expect(lastJson(init.stdout).ok).toBe(true);

    // 2 · Author two deterministic content files so the served route SET is predictable.
    await fs.mkdir(path.join(repo, "content"), { recursive: true });
    await fs.writeFile(path.join(repo, "content", "index.md"), "# Acme\nWe ship robots.\n", "utf8");
    await fs.writeFile(path.join(repo, "content", "about.md"), "# About Acme\nFounded for robots.\n", "utf8");

    // 3 · `0 build` — the binary's DEFAULT bake produces the committed Tier-0 heads + bundle on disk.
    const build = await runZero(["build"], repo, 200_000);
    expect(build.code, build.stderr).toBe(0);
    expect(lastJson(build.stdout).ok).toBe(true);

    // 4 · `0 deploy` (creds-free) — the OSS node target bakes + STARTS a real local server. Capture the
    //     bound URL from the result JSON; the `0` process stays alive serving (piped child keeps it up).
    const spawned = await spawnDeploy([], repo, 200_000);
    url = spawned.url;
    deployChild = spawned.child;
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+/);
  }, 600_000);

  afterAll(async () => {
    // Tear the live deploy down: killing the `0` process stops the server it started.
    if (deployChild) {
      try {
        deployChild.kill("SIGKILL");
      } catch {
        /* already gone */
      }
    }
    if (repo) await fs.rm(repo, { recursive: true, force: true }).catch(() => undefined);
  }, 60_000);

  it("the deploy reported a REAL bound 127.0.0.1 URL (no fabricated host — NFR-006)", () => {
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it("the LIVE deployed server serves the home + named-page Tier-0 heads (200)", async () => {
    const home = await fetchWhenUp(`${url}/`);
    expect(home.status).toBe(200);

    const about = await fetch(`${url}/about`);
    expect(about.status).toBe(200);
  }, 60_000);

  it("an UNKNOWN route 404s — EXACT head match, no silent fallback to the home head", async () => {
    const missing = await fetch(`${url}/this-route-was-never-authored`);
    expect(missing.status).toBe(404);

    // REGRESSION GUARD: the home head still serves 200 for its OWN "/" path.
    const home = await fetch(`${url}/`);
    expect(home.status).toBe(200);
  }, 60_000);
});
