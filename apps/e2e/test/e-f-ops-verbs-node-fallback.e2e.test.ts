/**
 * E2E: the SPAWNED `0` binary's deploy-FAMILY ops verbs reach their REAL logic creds-free, backed by
 * the OSS node fallback (`@ever-zero/deploy-node`) — the fix for a gap end-to-end user-flow testing found.
 *
 * `0 deploy` always resolved the OSS creds-free node DeployTarget out-of-box, but the sibling ops verbs
 * (`rollback`/`promote`/`inspect`/`logs`/`alias`) used to call `resolveDeployOps` with NO node fallback,
 * so they threw `deploy-target-not-provisioned` (exit 1) BEFORE ever reaching their real logic. This
 * drives the real binary (no server) in a fresh initialized repo and asserts each verb now reaches its
 * genuine result — and, critically, that NONE of them return `deploy-target-not-provisioned`:
 *   - `0 rollback`            (bare, first deploy) → exit 3 {error:'nothing-to-roll-back-to'}
 *   - `0 rollback rnd_pruned`                      → exit 4 {error:'render-not-found'}
 *   - `0 rollback status`                          → ok {phase:'rollback', action:'status'}
 *   - `0 promote rnd_pruned`                       → exit 4 {error:'render-not-found'}
 *   - `0 inspect rnd_x`                            → ok {phase:'inspect'}
 *   - `0 logs`                                     → ok {phase:'logs'}
 *   - `0 alias dpl_1 x.example.com`                → ok {phase:'alias'}
 * Creds-free / offline (the node fallback is a local, in-memory bridge — no network, no credential).
 * `0 deploy` itself is NOT driven here: with the node target it bakes + STARTS a real local server that
 * would outlive the one-shot; its plan path is covered by the deploy suites.
 */
import { describe, expect, it } from "vitest";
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
/** The LAST JSON envelope a verb prints: {ok, exitCode, output:{error, phase, ...}}. */
interface Envelope { ok: boolean; exitCode: number; output: { error?: string; phase?: string; action?: string } }
function lastEnvelope(out: string): Envelope {
  const line = out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("{") && l.endsWith("}")).at(-1);
  if (!line) throw new Error(`no JSON result line in:\n${out}`);
  const o = JSON.parse(line) as Partial<Envelope>;
  return { ok: o.ok ?? false, exitCode: o.exitCode ?? -1, output: o.output ?? {} };
}

describe("E2E — `0` deploy-family ops verbs reach real logic via the OSS node fallback (spawned binary)", () => {
  let repo = "";

  async function makeRepo(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-nodefallback-"));
    await runZero(["init"], dir);
    return dir;
  }

  it("setup: a fresh initialized repo (no deploy target bound)", async () => {
    repo = await makeRepo();
    expect(existsSync(path.join(repo, "ever.yml"))).toBe(true);
  }, 120_000);

  it("`0 rollback` (bare, first deploy) → exit 3 'nothing-to-roll-back-to' (NOT deploy-target-not-provisioned)", async () => {
    const r = await runZero(["rollback", "--json"], repo);
    const env = lastEnvelope(r.stdout);
    expect(env.output.error).not.toBe("deploy-target-not-provisioned");
    expect(env.output.error).toBe("nothing-to-roll-back-to");
    expect(r.code).toBe(3);
  }, 60_000);

  it("`0 rollback rnd_pruned` → exit 4 'render-not-found' (reaches the resolveRender guard)", async () => {
    const r = await runZero(["rollback", "rnd_pruned", "--json"], repo);
    const env = lastEnvelope(r.stdout);
    expect(env.output.error).not.toBe("deploy-target-not-provisioned");
    expect(env.output.error).toBe("render-not-found");
    expect(r.code).toBe(4);
  }, 60_000);

  it("`0 rollback status` → ok, phase 'rollback' action 'status' (the local re-point state)", async () => {
    const r = await runZero(["rollback", "status", "--json"], repo);
    const env = lastEnvelope(r.stdout);
    expect(env.ok).toBe(true);
    expect(env.output.phase).toBe("rollback");
    expect(env.output.action).toBe("status");
  }, 60_000);

  it("`0 promote rnd_pruned` → exit 4 'render-not-found' (reaches the resolveRender guard)", async () => {
    const r = await runZero(["promote", "rnd_pruned", "--json"], repo);
    const env = lastEnvelope(r.stdout);
    expect(env.output.error).not.toBe("deploy-target-not-provisioned");
    expect(env.output.error).toBe("render-not-found");
    expect(r.code).toBe(4);
  }, 60_000);

  it("`0 inspect rnd_x` → ok, phase 'inspect' (the local creds-free report — no not-provisioned)", async () => {
    const r = await runZero(["inspect", "rnd_x", "--json"], repo);
    const env = lastEnvelope(r.stdout);
    expect(env.ok).toBe(true);
    expect(env.output.phase).toBe("inspect");
  }, 60_000);

  it("`0 logs` → ok, phase 'logs' (drains the local traces creds-free — no not-provisioned)", async () => {
    const r = await runZero(["logs", "--json"], repo);
    const env = lastEnvelope(r.stdout);
    expect(env.ok).toBe(true);
    expect(env.output.phase).toBe("logs");
  }, 60_000);

  it("`0 alias dpl_1 x.example.com` → ok, phase 'alias' (the local re-point — no not-provisioned)", async () => {
    const r = await runZero(["alias", "dpl_1", "x.example.com", "--json"], repo);
    const env = lastEnvelope(r.stdout);
    expect(env.ok).toBe(true);
    expect(env.output.phase).toBe("alias");
  }, 60_000);
});
