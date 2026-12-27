/**
 * _spawn-zero.ts — the SHARED real-binary spawn harness for the per-verb `0` CLI e2e smokes.
 *
 * Every other suite in this repo exercises the CLI by IMPORTING its source modules in-process. The
 * per-verb smokes (e-f5 + the e-f-verbs-* trio) instead drive the SHIPPED `0` binary the way an
 * operator does: a separate child process whose argv routes through oclif's `execute`, prints a
 * machine-readable JSON line to stdout, and exits with a status code (FR-002, FR-030). This module is
 * the ONE place that knows how to spawn it, so the suites share one resolver + one creds-free env.
 *
 * WHY SPAWN VIA `tsx` AND NOT PLAIN `node`: in-workspace, every `@ever-zero/*` package resolves to its TS
 * SOURCE via the dev `exports` condition (`"default": "./src/index.ts"`), so plain
 * `node dist/bin/run.js` dies on the first `.ts` import. We therefore spawn the binary through the
 * repo's own `tsx` loader (resolved from node_modules, NOT a hardcoded path) — tsx strips types on the
 * fly so the workspace `.ts` exports load exactly as they would from a published `dist`. This is the
 * accepted real end-user smoke: the SAME `dist/bin/run.js` entry, the SAME oclif routing, the SAME
 * verbs — only the module loader differs from a published install.
 *
 * CREDS-FREE BY DESIGN: every child forces the deterministic offline AgentProvider floor
 * (`EVER_AGENT_OFFLINE=1`) and STRIPS every ambient gateway/model key
 * (`AI_GATEWAY_API_KEY`/`OPENROUTER_API_KEY`/`ANTHROPIC_API_KEY`), so a teaching turn is the
 * deterministic offline provider and the bake is a purely local fs build — no model, no network, no
 * credential (Principle 4, the repo's creds-free rule). Every assertion is on REAL spawned stdout,
 * REAL files on disk, and REAL exit codes.
 */

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { promises as fs } from "node:fs";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// A require rooted in THIS module so package resolution walks up from apps/e2e/test (where the
// workspace symlinks + the hoisted root node_modules both live). The `_resolver.cjs` anchor file need
// not exist — `createRequire` only uses its directory as the resolution base.
const require = createRequire(pathToFileURL(path.join(HERE, "_resolver.cjs")).href);

/**
 * Resolve the repo's own `tsx` CLI entry (`dist/cli.mjs`) from node_modules. `tsx/dist/cli.mjs` is not
 * an `exports` subpath, so we resolve the package's package.json (which IS) and join its `bin`. No
 * hardcoded path — this finds the hoisted root tsx the workspace installs.
 */
function resolveTsxCli(): string {
  const pkgPath = require.resolve("tsx/package.json");
  const bin = (JSON.parse(readFileSync(pkgPath, "utf8")) as { bin?: string | Record<string, string> }).bin;
  const rel = typeof bin === "string" ? bin : bin?.["tsx"];
  if (!rel) throw new Error("could not read tsx bin from its package.json");
  const cli = path.join(path.dirname(pkgPath), rel);
  if (!existsSync(cli)) throw new Error(`resolved tsx CLI does not exist: ${cli}`);
  return cli;
}

/**
 * Resolve the SHIPPED `0` entry: `ever-zero-cli`'s `bin["0"]` (./dist/bin/run.js). We resolve the package's
 * main (the dev condition points at src/index.ts), walk up to the package root that owns the
 * `ever-zero-cli` package.json, and join the declared `bin` — so we drive the EXACT published entrypoint,
 * derived from the manifest rather than hardcoded.
 */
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

/** The resolved repo `tsx` CLI entry (shared across the suites). */
export const TSX_CLI = resolveTsxCli();
/** The resolved SHIPPED `0` binary (`ever-zero-cli` bin['0'] → dist/bin/run.js). */
export const ZERO_BIN = resolveZeroBin();

/**
 * Per-test timeout for a single spawned-verb invocation. A cold spawn pays the tsx loader startup +
 * type-stripping the whole `@ever-zero/*` source graph on the fly (~2-3s locally), and the booting verbs
 * (`check`/`fact`) add a kernel discover+boot on top — far over vitest's 5s default. We budget a
 * generous ceiling so a slow CI box never flakes while a genuine hang still fails loudly (the internal
 * `runZero` timeout, set below this, surfaces the captured stdout/stderr first).
 */
export const SPAWN_BUDGET_MS = 60_000;

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/**
 * Spawn the real `0` binary through the tsx loader: `node <tsx/dist/cli.mjs> <dist/bin/run.js> ...args`.
 * tsx's own CLI installs the type-stripping ESM loader and then runs `run.js`, whose `@ever-zero/*` `.ts`
 * exports load transparently. The child runs in `cwd` (a fresh temp dir) with the offline floor forced
 * and every gateway/model key stripped, so the run is deterministic + creds-free regardless of the host
 * env. Bounded by a timeout so a hang fails loudly rather than wedging the suite.
 */
/** A throwaway config dir for every spawned `0` (never the operator's `~/.ever`). */
const SPAWN_CONFIG_DIR = mkdtempSync(path.join(os.tmpdir(), "ever-e2e-config-"));
// Vitest ends its workers with a kill (no `exit` event): remove the dir when the importing file's tests end.
afterAll(() => {
  try {
    rmSync(SPAWN_CONFIG_DIR, { recursive: true, force: true });
  } catch {
    /* best-effort cleanup */
  }
});

export function runZero(args: readonly string[], cwd: string, timeoutMs = 55_000): Promise<RunResult> {
  return new Promise<RunResult>((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, ZERO_BIN, ...args], {
      cwd,
      env: {
        ...process.env,
        // Force the deterministic offline AgentProvider floor (no model, no network) and remove EVERY
        // ambient gateway/model credential so this never accidentally hits a live model (creds-free
        // rule) — empty string reads as "unset" to the program's env handling.
        EVER_AGENT_OFFLINE: "1",
        AI_GATEWAY_API_KEY: "",
        OPENROUTER_API_KEY: "",
        ANTHROPIC_API_KEY: "",
        // Isolate the Ever One verbs (`0 login`/`whoami`/`link`/`pull`) from the operator's real login:
        // a throwaway config dir, and no CI key / host override (empty reads as unset).
        EVER_CONFIG_DIR: SPAWN_CONFIG_DIR,
        EVER_ONE_TOKEN: "",
        EVER_ONE_HOST: "",
        // Keep oclif/CI noise down and disable update/telemetry prompts in the child.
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
      reject(
        new Error(`\`0 ${args.join(" ")}\` timed out after ${timeoutMs}ms\nstdout:\n${stdout}\nstderr:\n${stderr}`),
      );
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

/** The machine-readable result envelope every one-shot verb prints as its LAST stdout line. */
export interface VerbEnvelope {
  ok: boolean;
  exitCode: number;
  output: Record<string, unknown>;
  commit?: string;
}

/**
 * The verbs emit ONE machine-readable JSON line as their result (base-command.emit → `this.log`).
 * Parse the LAST `{...}` stdout line as that JSON envelope so an incidental leading log line never
 * breaks the parse. Fails loudly (with the raw output) when nothing parseable was printed.
 */
export function lastJson(out: string): VerbEnvelope {
  const lines = out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("{") && l.endsWith("}"));
  const line = lines.at(-1);
  if (line === undefined) throw new Error(`no JSON result line in stdout:\n${out}`);
  return JSON.parse(line) as VerbEnvelope;
}

/**
 * Assert NOTHING that looks like an unhandled exception / stack trace leaked to stderr. A verb that
 * hits a creds-free limit MUST surface a TYPED result (`{ ok:false, output:{ error|code } }`) + a
 * clean exit, never a bare `Error:`/`at <frame>` dump (one-shot honesty, §70.3, FR-013). oclif's own
 * help/usage text and npm config warnings are not exceptions, so this only trips on real V8 traces.
 */
export function assertNoStackTrace(res: RunResult, label: string): void {
  const trace = /\n\s+at\s+.+\(.+:\d+:\d+\)/.test(res.stderr) || /\bUnhandledPromiseRejection\b/.test(res.stderr);
  if (trace) {
    throw new Error(`\`0 ${label}\` leaked an unhandled stack trace to stderr:\n${res.stderr}`);
  }
}

/**
 * Assert the spawned verb was RECOGNIZED by oclif — i.e. it did NOT print the "command not found"
 * sentinel. A typed creds-free failure is fine; an unknown command is not. oclif prints
 * "is not a 0 command" / "command <x> not found" when a verb is missing from the manifest.
 */
export function assertRecognized(res: RunResult, label: string): void {
  const blob = `${res.stdout}\n${res.stderr}`;
  if (/is not a .* command|command .* not found|Command not found/i.test(blob)) {
    throw new Error(`\`0 ${label}\` was NOT recognized as a command (oclif "not found"):\n${blob}`);
  }
}

/** Make a fresh empty temp dir to act as a data repo / scratch cwd. */
export async function makeTempRepo(prefix = "ever-e2e-verbs-"): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

/**
 * Initialize a fresh data repo in `cwd` by running the REAL `0 init --yes` (non-interactive, FR-002).
 * Asserts the init succeeded so a downstream verb's failure is never masked by an un-inited repo.
 * Returns the same `cwd` for chaining.
 */
export async function initRepo(cwd: string): Promise<string> {
  const res = await runZero(["init", "--yes"], cwd);
  if (res.code !== 0) {
    throw new Error(`\`0 init --yes\` failed to bootstrap the repo (code ${res.code}):\n${res.stdout}\n${res.stderr}`);
  }
  return cwd;
}
