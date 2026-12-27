/**
 * E-F41 · WHOLE-PRODUCT e2e: the SPAWNED `0` binary folds the 041 INSTRUCTION LAYER into the LIVE
 * render — an authored `AGENTS.md` + a taught `.ever/instructions.md` reach the served route, and an
 * empty repo adds NOTHING (default-on but zero-cost). (041-agent-instructions; FR-005/FR-007/FR-014/FR-010.)
 *
 * Spec 041 root cause (the gap this suite closes): `assembleInstructionLayer` was fully parsed/tested
 * but had NO production caller, so SOUL.md/RULES.md/AGENTS.md/.ever/instructions.md never reached the
 * running Agent's prompt. The fix folds the recognized instruction files into ONE preamble at boot
 * (kernel-bridge, over the 036 `resolvedLayout`) and threads it onto the live render path; the creds-free
 * dev server surfaces the applied instruction set's stable contentHash on an `x-ever-instructions`
 * response header so the end-to-end coupling (committed instruction facts → served route) is OBSERVABLE.
 *
 * This drives the EXACT shipped `0` entry as a child process (the way an operator runs it), creds-free
 * + offline, across separate invocations in two fresh temp repos:
 *
 *   INSTRUCTED REPO:
 *     1. `0 init`                         — a real data repo (ever.yml + .ever/).
 *     2. author `AGENTS.md`               — a unified file with a recognized `## Agent` instruction
 *                                           section + a repo-tooling section.
 *     3. `0 always "be concise"`          — the teaching verb writes the canonical sink
 *                                           `.ever/instructions.md` (a real commit) — the writable
 *                                           instruction target (slot 7).
 *     4. author `content/index.md`        — a deterministic route to render.
 *     5. `0 dev --port 0`                 — boots the live dev server; over the SAME 036 layout the
 *                                           kernel produced, the binary folds AGENTS.md (agent section)
 *                                           + the sink into ONE preamble and threads it onto the render.
 *     6. FETCH "/"                        — a real 200 whose `x-ever-instructions` header carries the
 *                                           applied preamble's stable contentHash (the served route is
 *                                           shaped by the committed instruction facts; FR-014).
 *
 *   GREENFIELD REPO (zero-cost, FR-010):
 *     1. `0 init` + `content/index.md`    — NO instruction file of any kind.
 *     2. `0 dev` + FETCH "/"              — a real 200 with NO `x-ever-instructions` header: recognition
 *                                           adds nothing, the render is byte-identical to before.
 *
 * CREDS-FREE BY DESIGN: the child env forces the offline floor (`EVER_AGENT_OFFLINE=1`) and strips any
 * ambient gateway key, so the render is deterministic + local — no model, no network, no credential
 * (Principle 4). Every assertion is on REAL spawned stdout, REAL committed files, and REAL HTTP
 * responses from the binary's own live `0 dev` server.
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
// A require rooted in THIS test file so package resolution walks up from apps/e2e (the same trick the
// sibling spawned-binary suites use). `_resolver.cjs` need not exist — createRequire only seeds resolution.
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
const CHILD_ENV = { ...process.env, EVER_AGENT_OFFLINE: "1", AI_GATEWAY_API_KEY: "", CI: "1", FORCE_COLOR: "0" };

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Spawn a one-shot `0` verb in `cwd`, creds-free + offline. Bounded by timeout. */
function runZero(args: readonly string[], cwd: string, timeoutMs = 90_000): Promise<RunResult> {
  return new Promise<RunResult>((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, ZERO_BIN, ...args], {
      cwd,
      env: CHILD_ENV,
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
function lastJson(out: string): { ok: boolean; commit?: string } {
  const lines = out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("{") && l.endsWith("}"));
  const line = lines.at(-1);
  if (line === undefined) throw new Error(`no JSON result line in stdout:\n${out}`);
  return JSON.parse(line) as { ok: boolean; commit?: string };
}

/** A long-lived `0 dev` server: its child process + the REAL listening URL it flushed. */
interface DevServerHandle {
  child: ChildProcess;
  previewUrl: string;
}

/** Spawn `0 dev --port 0 --json` and resolve once the binary flushes its `listening` URL line. */
function startDevServer(cwd: string, timeoutMs = 120_000): Promise<DevServerHandle> {
  return new Promise<DevServerHandle>((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, ZERO_BIN, "dev", "--port", "0", "--json"], {
      cwd,
      env: CHILD_ENV,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(new Error(`\`0 dev\` never reported a listening URL in ${timeoutMs}ms\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, timeoutMs);
    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString("utf8");
      for (const raw of stdout.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line.startsWith("{") || !line.endsWith("}")) continue;
        try {
          const obj = JSON.parse(line) as { event?: string; previewUrl?: string };
          if (obj.event === "listening" && typeof obj.previewUrl === "string") {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({ child, previewUrl: obj.previewUrl });
            return;
          }
        } catch {
          /* partial line — keep buffering */
        }
      }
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
      reject(new Error(`\`0 dev\` exited (code ${code}) before listening\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    });
  });
}

/** Kill a long-lived `0 dev` child + WAIT for it to exit (Windows holds the dir handle until reaped). */
async function killDev(dev: DevServerHandle | undefined): Promise<void> {
  if (dev?.child && dev.child.exitCode === null) {
    await new Promise<void>((resolve) => {
      dev.child.once("close", () => resolve());
      dev.child.kill("SIGKILL");
      setTimeout(resolve, 3_000);
    });
  }
}

/** Best-effort temp-dir cleanup with a short retry (a just-reaped child can briefly lock the dir). */
async function rmRepo(repo: string | undefined): Promise<void> {
  if (!repo) return;
  for (let i = 0; i < 5; i++) {
    try {
      await fs.rm(repo, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

describe("E-F41 · spawned `0` folds the instruction layer into the LIVE render (FR-014; zero-cost when empty)", () => {
  let instructed: string;
  let greenfield: string;
  let instructedDev: DevServerHandle | undefined;
  let greenfieldDev: DevServerHandle | undefined;

  beforeAll(async () => {
    if (!existsSync(ZERO_BIN)) {
      throw new Error(
        `the \`0\` dist entry is missing: ${ZERO_BIN}\nRun \`pnpm build\` before this e2e (turbo's \`test\` depends on \`^build\`).`,
      );
    }

    // --- INSTRUCTED REPO ---
    instructed = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef41-ins-"));
    const init = await runZero(["init"], instructed);
    expect(init.code, init.stderr).toBe(0);
    expect(lastJson(init.stdout).ok).toBe(true);

    // Author a UNIFIED AGENTS.md: a recognized `## Agent` instruction section + a tooling section.
    await fs.writeFile(
      path.join(instructed, "AGENTS.md"),
      [
        "# Project guide",
        "",
        "## Tooling",
        "Run `pnpm build` before committing.",
        "",
        "## Agent",
        "Speak in the brand's calm, plain voice.",
        "",
      ].join("\n"),
      "utf8",
    );

    // `0 always "be concise"` writes the canonical sink `.ever/instructions.md` (a real commit).
    const always = await runZero(["always", "be concise"], instructed);
    expect(always.code, always.stderr).toBe(0);
    expect(lastJson(always.stdout).ok).toBe(true);
    // The teaching verb actually wrote the canonical writable sink (slot 7).
    const sink = await fs.readFile(path.join(instructed, ".ever", "instructions.md"), "utf8");
    expect(sink.toLowerCase()).toContain("concise");

    // A deterministic route to render.
    await fs.mkdir(path.join(instructed, "content"), { recursive: true });
    await fs.writeFile(
      path.join(instructed, "content", "index.md"),
      "# Acme\nWe build robots.\n",
      "utf8",
    );

    instructedDev = await startDevServer(instructed);

    // --- GREENFIELD REPO (no recognized instruction CONTENT) ---
    // `0 init` seeds a framework-managed `.ever/instructions.md` note; to assert the genuine zero-cost
    // path (no AUTHORED instruction content) we EMPTY the canonical sink so recognition finds nothing
    // to fold (a whitespace-only body is treated as ABSENT, FR-010) — and we author NO SOUL/RULES/AGENTS.
    greenfield = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef41-green-"));
    const ginit = await runZero(["init"], greenfield);
    expect(ginit.code, ginit.stderr).toBe(0);
    await fs.writeFile(path.join(greenfield, ".ever", "instructions.md"), "", "utf8");
    await fs.mkdir(path.join(greenfield, "content"), { recursive: true });
    await fs.writeFile(path.join(greenfield, "content", "index.md"), "# Bare\nNothing taught.\n", "utf8");
    greenfieldDev = await startDevServer(greenfield);
  }, 600_000);

  afterAll(async () => {
    await killDev(instructedDev);
    await killDev(greenfieldDev);
    await rmRepo(instructed);
    await rmRepo(greenfield);
  });

  it("the instructed repo's served route carries the applied instruction set's contentHash (FR-014)", async () => {
    const res = await fetch(`${instructedDev!.previewUrl}/`);
    expect(res.status).toBe(200);
    const hash = res.headers.get("x-ever-instructions");
    // The committed instruction facts (AGENTS.md agent section + the .ever/instructions.md sink) were
    // folded into ONE preamble at boot and threaded onto the live render — the served route is shaped
    // by them, and its stable contentHash is observable on the wire.
    expect(hash).toBeTruthy();
    expect(hash).toMatch(/^[0-9a-f]{8}$/); // the FNV-1a 32-bit contentHash shape
  });

  it("the served instruction hash is STABLE across requests (deterministic assembly, FR-008)", async () => {
    const a = await fetch(`${instructedDev!.previewUrl}/`);
    const b = await fetch(`${instructedDev!.previewUrl}/`);
    const ha = a.headers.get("x-ever-instructions");
    const hb = b.headers.get("x-ever-instructions");
    expect(ha).toBeTruthy();
    expect(ha).toBe(hb);
  });

  it("the GREENFIELD repo adds NOTHING — no instruction header (zero-cost, FR-010)", async () => {
    const res = await fetch(`${greenfieldDev!.previewUrl}/`);
    expect(res.status).toBe(200);
    // Recognition found no instruction file, so the render is byte-identical to before — no header.
    expect(res.headers.get("x-ever-instructions")).toBeNull();
  });
});
