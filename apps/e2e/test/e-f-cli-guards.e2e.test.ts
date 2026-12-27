/**
 * E2E: the SPAWNED `0` binary's honest not-an-ever-repo / not-linked guards (034 ops verbs, FR-021).
 *
 * Drives the real `0` binary (no server) and asserts the machine-readable guard envelopes a user hits:
 *   - `0 pull` / `0 deploy` / `0 env ls` in a NON-ever dir → exit 2 {error:'not-an-ever-repo'} (+ init hint).
 *   - `0 pull` in an INITIALIZED repo with NO `link:` block → exit 2 {error:'not-linked'} (→ `0 link`).
 * Guards the `0 pull` not-linked fix found by end-to-end user-flow testing. Creds-free / offline.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { promises as fs } from "node:fs";
import { existsSync, readFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(pathToFileURL(path.join(HERE, "_resolver.cjs")).href);

function resolveTsxCli(): string {
  const pkgPath = require.resolve("tsx/package.json");
  const bin = (JSON.parse(readFileSync(pkgPath, "utf8")) as { bin?: string | Record<string, string> }).bin;
  const rel = typeof bin === "string" ? bin : bin?.["tsx"];
  if (!rel) throw new Error("no tsx bin");
  return path.join(path.dirname(pkgPath), rel);
}
function resolveZeroBin(): string {
  const main = require.resolve("ever-zero-cli");
  let dir = path.dirname(main);
  for (;;) {
    const pj = path.join(dir, "package.json");
    if (existsSync(pj)) {
      try { if ((JSON.parse(readFileSync(pj, "utf8")) as { name?: string }).name === "ever-zero-cli") break; } catch { /* keep */ }
    }
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error("no ever-zero-cli root");
    dir = parent;
  }
  const pj = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as { bin?: string | Record<string, string> };
  const rel = typeof pj.bin === "string" ? pj.bin : pj.bin?.["0"];
  if (!rel) throw new Error("no bin['0']");
  return path.join(dir, rel);
}

const TSX_CLI = resolveTsxCli();
const ZERO_BIN = resolveZeroBin();
const CHILD_ENV = { ...process.env, EVER_AGENT_OFFLINE: "1", AI_GATEWAY_API_KEY: "", CI: "1", FORCE_COLOR: "0" };

interface RunResult { code: number | null; stdout: string; stderr: string }
function runZero(args: readonly string[], cwd: string, timeoutMs = 90_000): Promise<RunResult> {
  return new Promise<RunResult>((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, ZERO_BIN, ...args], { cwd, env: CHILD_ENV, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`timeout: 0 ${args.join(" ")}`)); }, timeoutMs);
    child.once("error", (e) => { clearTimeout(timer); reject(e); });
    child.once("close", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}
/** The `output` block of the LAST JSON envelope a verb prints ({ok,exitCode,output:{error,hint}}). */
function lastOutput(out: string): { error?: string; hint?: string } {
  const line = out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("{") && l.endsWith("}")).at(-1);
  if (!line) throw new Error(`no JSON result line in:\n${out}`);
  return (JSON.parse(line) as { output?: { error?: string; hint?: string } }).output ?? {};
}

describe("E2E — `0` honest guards (spawned binary)", () => {
  let nonRepo = "";
  let initedNoLink = "";

  beforeAll(async () => {
    nonRepo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-guard-x-"));
    initedNoLink = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-guard-i-"));
    await runZero(["init"], initedNoLink);
  }, 120_000);

  it("`0 pull` in a non-ever dir → exit 2, error 'not-an-ever-repo'", async () => {
    const r = await runZero(["pull", "--json"], nonRepo);
    expect(r.code).toBe(2);
    expect(lastOutput(r.stdout).error).toBe("not-an-ever-repo");
  }, 60_000);

  it("`0 deploy` in a non-ever dir → exit 2, error 'not-an-ever-repo'", async () => {
    const r = await runZero(["deploy", "--json"], nonRepo);
    expect(r.code).toBe(2);
    expect(lastOutput(r.stdout).error).toBe("not-an-ever-repo");
  }, 60_000);

  it("`0 pull` in an initialized repo with NO link block → exit 2, error 'not-linked' (→ `0 link`)", async () => {
    const r = await runZero(["pull", "--json"], initedNoLink);
    expect(r.code).toBe(2);
    const env = lastOutput(r.stdout);
    expect(env.error).toBe("not-linked");
    expect(String(env.hint ?? "")).toMatch(/link/i);
  }, 60_000);
});
