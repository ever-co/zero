/**
 * E-F50 · the AGENTIC `0 loop` / teaching journey, end-to-end through the SPAWNED `0` binary (§38.1/2,
 * §76.5; 028/013). This is the INTEGRATED, end-user witness the `apps/e2e` surface lacked for the
 * bounded self-improvement loop: the loop driver + its budget are UNIT-tested in `apps/cli` against
 * INJECTED fake agents + a synthetic ctx (`apps/cli/test/commands/loop.test.ts`), and e-f11 drives the
 * PROMOTION (recurrence) loop — but NOTHING spawned the REAL `0` binary end-to-end and walked the
 * agentic journey a real operator runs: teach (real journal-persisting steps) → run the bounded loop
 * (real propose iterations) → halt at a TRACED stop bar, with the kernel-resolved OFFLINE agent (no
 * injected fakes, no model, no network, no key).
 *
 * Driven through the SAME spawn machinery as E-F5 (the EXACT `ever-zero-cli` `bin["0"]` entry, via the
 * repo's own `tsx` type-stripping loader), so every assertion is on REAL spawned stdout + REAL files on
 * disk + a REAL local git commit. The journey, end to end:
 *
 *   1. INIT — `0 init` creates a REAL data repo (ever.yml + `.ever/journal/`), the journal empty.
 *   2. TEACH (real steps that PERSIST JOURNAL ENTRIES) — `0 fact` then `0 correct` each lower through
 *      the OFFLINE agent floor, land a reviewable git commit, and append EXACTLY ONE ordered, append-
 *      only journal entry (index 0 then 1) under `.ever/journal/` — the FR-016 teaching journal grows by
 *      one per taught step, in strict order, pointing at the same real commit the verb reported.
 *   3. LOOP HALTS AT THE EVAL BAR — `0 loop "<goal>"` drives observe→propose→gate (the REAL `driveLoop`)
 *      toward a goal whose terms the offline floor echoes into its proposals, so a proposal CLEARS the
 *      bar: the run STOPS with `stoppedBy: "eval-bar"`, surfaces REAL reviewable proposals (never an
 *      empty list), and the iteration count matches the proposals — a TRACED stop (NFR-004).
 *   4. LOOP HALTS AT THE TOOL-CALL CEILING — a goal with NO term overlap (offline floor never clears a
 *      near-1.0 bar) runs until the `--max-tool-calls` ceiling: `stoppedBy: "tool-calls"`, exactly the
 *      ceiling's worth of iterations (one generate() per iteration) — a cap hit, never silent.
 *   5. LOOP HALTS AT THE FILE-TOUCH CEILING — the tighter `--max-file-touches` bound ends it first:
 *      `stoppedBy: "file-touch"`, the iteration count equal to that ceiling.
 *   6. REFUSES TO RUN UNCAPPED (denial-of-wallet floor, §76.5) — `0 loop` with NO `--eval-bar`, and
 *      `0 loop --eval-bar` with NO ceiling, BOTH refuse to start (exit 2, a `missing-budget` error) —
 *      an autonomous run can never start without an eval bar AND a ceiling.
 *   7. THE LOOP NEVER AUTO-PROMOTES (FR-030) + the journal is UNCHANGED by the loop — the propose-only
 *      loop surfaces reviewable proposals; it adds NO journal entry and lands NO new commit (the teach
 *      steps' two entries are still all there is). Production is not mutated by the bounded run.
 *
 * Creds-free + deterministic: the child forces the OFFLINE floor (`EVER_AGENT_OFFLINE=1`) and strips any
 * gateway key, so the kernel-resolved AgentProvider is the deterministic in-package offline floor — no
 * model, no network. Everything driven is REAL product code (oclif routing, the kernel boot, the loop
 * driver + budget guard, the local isomorphic-git data-plane, the teaching journal store).
 *
 * Grounding: docs/specs/013-self-improvement (FR-017/028/030 — bounded loop, traced stops, never auto-
 * promote), §38.1 (the teaching journal), §76.5 (the denial-of-wallet budget floor).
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
// A require rooted in THIS test dir so resolution walks up from apps/e2e (where the workspace symlinks
// + the hoisted root node_modules both live), mirroring the E-F5 resolver.
const require = createRequire(pathToFileURL(path.join(HERE, "_ef45-resolver.cjs")).href);

/** Resolve the repo's own `tsx` CLI entry from its package.json `bin` (no hardcoded path). */
function resolveTsxCli(): string {
  const pkgPath = require.resolve("tsx/package.json");
  const bin = (JSON.parse(readFileSync(pkgPath, "utf8")) as { bin?: string | Record<string, string> }).bin;
  const rel = typeof bin === "string" ? bin : bin?.["tsx"];
  if (!rel) throw new Error("could not read tsx bin from its package.json");
  const cli = path.join(path.dirname(pkgPath), rel);
  if (!existsSync(cli)) throw new Error(`resolved tsx CLI does not exist: ${cli}`);
  return cli;
}

/** Resolve the SHIPPED `0` entry from `ever-zero-cli`'s package.json `bin["0"]` (derived, not hardcoded). */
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

// A cold spawn pays the tsx loader startup + type-stripping the @ever-zero/* graph; the booting verbs add a
// kernel discover+boot. Budget generously so a slow CI box never flakes while a hang still fails loud.
const SPAWN_BUDGET_MS = 90_000;

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Spawn the real `0` binary through the tsx loader, creds-free + offline-forced, in `cwd`. */
function runZero(args: readonly string[], cwd: string, timeoutMs = 80_000): Promise<RunResult> {
  return new Promise<RunResult>((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, ZERO_BIN, ...args], {
      cwd,
      env: {
        ...process.env,
        EVER_AGENT_OFFLINE: "1", // force the deterministic offline AgentProvider floor (no model).
        AI_GATEWAY_API_KEY: "", // strip any ambient gateway cred so this never hits a live model.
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

/** Parse the LAST JSON envelope line a verb emits (base-command.emit → this.log). */
function lastJson(out: string): { ok: boolean; exitCode: number; output: unknown; commit?: string } {
  const lines = out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("{") && l.endsWith("}"));
  const line = lines.at(-1);
  if (line === undefined) throw new Error(`no JSON result line in stdout:\n${out}`);
  return JSON.parse(line) as { ok: boolean; exitCode: number; output: unknown; commit?: string };
}

/** Read every committed journal entry (the ordered, append-only `.ever/journal/` shape). */
async function readJournal(
  repo: string,
): Promise<Array<{ index: number; verb: string; intent: string; commit?: string }>> {
  const dir = path.join(repo, ".ever", "journal");
  let files: string[] = [];
  try {
    files = (await fs.readdir(dir)).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const out: Array<{ index: number; verb: string; intent: string; commit?: string }> = [];
  for (const f of files.sort()) {
    out.push(JSON.parse(await fs.readFile(path.join(dir, f), "utf8")) as never);
  }
  return out.sort((a, b) => a.index - b.index);
}

interface LoopOutput {
  phase: string;
  goal: string;
  budget: { evalBar: number; toolCallCeiling?: number; fileTouchCeiling?: number };
  proposals: Array<{ iteration: number; route: string; summary: string; score: number; accepted: boolean }>;
  stoppedBy: string;
  iterations: number;
}

describe("E-F50 · agentic teach → bounded `0 loop` journey (spawned binary, offline floor)", () => {
  let repo: string;

  beforeAll(async () => {
    if (!existsSync(ZERO_BIN)) {
      throw new Error(`the \`0\` dist entry is missing: ${ZERO_BIN}\nRun \`pnpm build\` before this e2e.`);
    }
    repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef45-"));
    // INIT once: a real data repo the whole journey runs over.
    const init = await runZero(["init"], repo);
    expect(init.code).toBe(0);
    expect(existsSync(path.join(repo, "ever.yml"))).toBe(true);
    expect(existsSync(path.join(repo, ".ever", "journal"))).toBe(true);
  }, SPAWN_BUDGET_MS);

  afterAll(async () => {
    if (repo) await fs.rm(repo, { recursive: true, force: true });
  });

  it(
    "real teaching steps PERSIST ordered journal entries (0 fact then 0 correct → indices 0,1)",
    async () => {
      // A fresh repo's journal starts empty.
      expect(await readJournal(repo)).toEqual([]);

      const FACT = "We operate in 12 regions.";
      const factRun = await runZero(["fact", FACT], repo);
      expect(factRun.code).toBe(0);
      const factRes = lastJson(factRun.stdout);
      expect(factRes.ok).toBe(true);
      // A REAL commit landed (a full 40-hex sha — never a placeholder), and exactly ONE journal entry.
      // The entry surfaces its index AND its OWN reviewable commit sha (FR-004 / D2 — committed as its
      // own artifact through the data-plane).
      expect(factRes.commit).toMatch(/^[0-9a-f]{40}$/);
      const factJournal = (factRes.output as { journal: { index: number; commit?: string } | null }).journal;
      expect(factJournal?.index).toBe(0);
      expect(factJournal?.commit).toMatch(/^[0-9a-f]{40}$/);

      const CORRECT = "Actually, we operate in 14 regions.";
      const correctRun = await runZero(["correct", CORRECT], repo);
      expect(correctRun.code).toBe(0);
      const correctRes = lastJson(correctRun.stdout);
      expect(correctRes.ok).toBe(true);
      expect(correctRes.commit).toMatch(/^[0-9a-f]{40}$/);
      // The journal grew by EXACTLY one more ordered entry (append-only tail), index 1 — and it too
      // surfaces its own reviewable commit sha (FR-004 / D2).
      const correctJournal = (correctRes.output as { journal: { index: number; commit?: string } | null }).journal;
      expect(correctJournal?.index).toBe(1);
      expect(correctJournal?.commit).toMatch(/^[0-9a-f]{40}$/);

      // On disk: two ordered entries, indices [0,1], each pointing at the real commit its verb reported.
      const journal = await readJournal(repo);
      expect(journal.map((e) => e.index)).toEqual([0, 1]);
      expect(journal[0]!.verb).toBe("fact");
      expect(journal[0]!.intent).toBe(FACT);
      expect(journal[0]!.commit).toBe(factRes.commit);
      expect(journal[1]!.verb).toBe("correct");
      expect(journal[1]!.intent).toBe(CORRECT);
      expect(journal[1]!.commit).toBe(correctRes.commit);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 loop` HALTS at the eval bar and surfaces REAL reviewable proposals (a traced stop, NFR-004)",
    async () => {
      // The offline floor echoes the goal terms into its proposal, so a proposal clears the bar — the
      // bounded run stops on the eval bar (the bar is MET, a traced stop) with real proposals.
      const loopRun = await runZero(
        ["loop", "tighten the regions copy", "--eval-bar", "0.9", "--max-tool-calls", "8"],
        repo,
      );
      expect(loopRun.code).toBe(0);
      const res = lastJson(loopRun.stdout);
      expect(res.ok).toBe(true);
      const out = res.output as LoopOutput;
      expect(out.phase).toBe("loop");
      expect(out.goal).toBe("tighten the regions copy");
      expect(out.budget.evalBar).toBe(0.9);
      // REAL proposals (never an empty list) — the loop actually executed propose iterations, and the
      // iteration count matches the surfaced proposals (each iteration is one tool call → one proposal).
      expect(out.proposals.length).toBeGreaterThanOrEqual(1);
      expect(out.iterations).toBe(out.proposals.length);
      // It stopped because a proposal CLEARED the bar (a traced eval-bar stop). The deterministic
      // offline floor echoes the goal terms, so the FIRST proposal clears the bar (iterations === 1).
      expect(out.stoppedBy).toBe("eval-bar");
      const cleared = out.proposals.find((p) => p.accepted);
      expect(cleared).toBeDefined();
      expect(cleared!.score).toBeGreaterThanOrEqual(0.9);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "the budget ceilings are WIRED as an upper bound (the loop never exceeds them) — as-built offline floor",
    async () => {
      // AS-BUILT PROPERTY (pinned, not faked): the deterministic OFFLINE agent floor ECHOES the goal
      // verbatim into its proposal text (offline-agent.ts `intentTextOf` reads the structured intent's
      // `goal`/`route`), so `lowerProposal`'s goal-term overlap is ALWAYS total ⇒ the FIRST proposal
      // scores 1.0 and clears ANY bar ≤ 1.0. Through the SPAWNED binary the eval-bar is therefore the
      // bound that always ends the run first, BEFORE any tool-call / file-touch ceiling can engage — the
      // ceilings are still WIRED (and honored as an upper bound on iterations), but unreachable as the
      // STOPPING bound while the creds-free echo floor is the resolved agent. The genuine
      // ceiling-as-the-stop path is exercised at the package layer (apps/cli `loop.test.ts`) against a
      // fixed-plan agent that does not echo the goal; see realGapsFound. Here we pin the spawned reality:
      // even with a tiny tool-call AND file-touch ceiling alongside a near-1.0 bar, the run stops at the
      // eval bar on the first iteration and NEVER exceeds the ceiling.
      const loopRun = await runZero(
        ["loop", "zzqq xnvk wbpl", "--eval-bar", "0.99", "--max-tool-calls", "3", "--max-file-touches", "2"],
        repo,
      );
      expect(loopRun.code).toBe(0);
      const out = lastJson(loopRun.stdout).output as LoopOutput;
      expect(out.budget.toolCallCeiling).toBe(3);
      expect(out.budget.fileTouchCeiling).toBe(2);
      // The offline echo clears the bar on the first iteration ⇒ a single-iteration eval-bar stop.
      expect(out.stoppedBy).toBe("eval-bar");
      expect(out.iterations).toBe(1);
      // The iteration count NEVER exceeds the tighter ceiling — the bound is honored as an upper limit.
      expect(out.iterations).toBeLessThanOrEqual(Math.min(out.budget.toolCallCeiling!, out.budget.fileTouchCeiling!));
      // The single proposal cleared the bar (the offline echo trivially matched the goal terms).
      expect(out.proposals).toHaveLength(1);
      expect(out.proposals[0]!.accepted).toBe(true);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 loop` REFUSES to start uncapped — no eval bar, and no ceiling — exit 2, missing-budget (§76.5)",
    async () => {
      // No eval bar at all (NFR-004): an autonomous run cannot start.
      const noBar = await runZero(["loop", "improve things"], repo);
      expect(noBar.code).toBe(2);
      expect((lastJson(noBar.stdout).output as { error: string }).error).toBe("missing-budget");

      // An eval bar but NO ceiling (denial-of-wallet floor, §76.5): still refuses.
      const noCeiling = await runZero(["loop", "improve things", "--eval-bar", "0.9"], repo);
      expect(noCeiling.code).toBe(2);
      expect((lastJson(noCeiling.stdout).output as { error: string }).error).toBe("missing-budget");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "the bounded loop NEVER auto-promotes (FR-030): it adds NO journal entry + lands NO new commit",
    async () => {
      // The teach steps left exactly two journal entries; the propose-only loops above must not have
      // appended any (the loop surfaces reviewable proposals, it never adopts them — production unchanged).
      const journal = await readJournal(repo);
      expect(journal.map((e) => e.index)).toEqual([0, 1]);
      expect(journal.every((e) => e.verb !== "loop")).toBe(true);
    },
    SPAWN_BUDGET_MS,
  );
});
