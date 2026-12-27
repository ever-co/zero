/**
 * `0 workflow <name>` now EXECUTES the parsed steps in order (audit Tier-2 #12: the verb parsed the
 * steps but never ran them — deferred to M2). These tests assert REAL behavior:
 *   - runWorkflow runs each step IN ORDER through the (injected) step runner;
 *   - it STOPS at the first failing step (a later step never runs on a broken precondition);
 *   - the Workflow command drives runWorkflow and a `--dry-run` lists steps WITHOUT executing;
 *   - the default runner really tokenizes a `0` step line into argv.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { runWorkflow, tokenizeStep, type StepRunner } from "../../src/workflow-runner.js";
import Workflow from "../../src/commands/workflow.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

describe("runWorkflow — execute steps in order, stop at first failure (FR-018)", () => {
  it("runs EVERY step in file order when all succeed", async () => {
    const calls: string[][] = [];
    const run: StepRunner = async (argv) => {
      calls.push(argv);
      return 0;
    };
    const result = await runWorkflow(["learn https://x/feed", "regenerate", "eval"], "/repo", run);

    expect(result.ok).toBe(true);
    // each step ran, in order, tokenized into argv.
    expect(calls).toEqual([["learn", "https://x/feed"], ["regenerate"], ["eval"]]);
    expect(result.steps.map((s) => s.step)).toEqual([
      "learn https://x/feed",
      "regenerate",
      "eval",
    ]);
    expect(result.steps.every((s) => s.ok)).toBe(true);
  });

  it("STOPS at the first failing step — a later step never runs", async () => {
    const calls: string[][] = [];
    const run: StepRunner = async (argv) => {
      calls.push(argv);
      return argv[0] === "regenerate" ? 2 : 0; // the middle step fails.
    };
    const result = await runWorkflow(["learn", "regenerate", "deploy"], "/repo", run);

    expect(result.ok).toBe(false);
    // `deploy` was SKIPPED — only `learn` + the failing `regenerate` ran.
    expect(calls).toEqual([["learn"], ["regenerate"]]);
    expect(result.steps.map((s) => ({ step: s.step, ok: s.ok }))).toEqual([
      { step: "learn", ok: true },
      { step: "regenerate", ok: false },
    ]);
    expect(result.steps[1]!.exitCode).toBe(2);
  });

  it("tokenizes a step line on whitespace (declarative data, not a shell)", () => {
    expect(tokenizeStep("learn   https://x/feed")).toEqual(["learn", "https://x/feed"]);
    expect(tokenizeStep("  eval  ")).toEqual(["eval"]);
    expect(tokenizeStep("")).toEqual([]);
  });
});

/** Drive the Workflow command's oneShot with canned parse output (no oclif argv plumbing). */
class TestWorkflow extends Workflow {
  constructor(private readonly parsed: { args: { name: string }; flags: { "dry-run": boolean } }) {
    super([], {} as never);
  }
  // @ts-expect-error — override the protected oclif parse with a canned result for the test.
  protected async parse(): Promise<typeof this.parsed> {
    return this.parsed;
  }
  runOneShot(ctx: CommandContext): Promise<ReturnType<Workflow["oneShot"]>> {
    // @ts-expect-error — reach the protected one-shot body for the test.
    return this.oneShot(ctx);
  }
}

function makeCtx(dir: string): CommandContext {
  return {
    cwd: dir,
    isEverRepo: true,
    repo: {
      cwd: dir,
      isEverRepo: true,
      dirState: "ever-repo",
      detectedApp: null,
      everYmlPath: path.join(dir, "ever.yml"),
      everDir: path.join(dir, ".ever"),
    },
    agent: null,
    agentOffline: false,
    resolved: null,
    journal: { dir: path.join(dir, ".ever", "journal") } as never,
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
  };
}

describe("0 workflow — the command executes / dry-runs the routine", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, ".ever", "workflows"), { recursive: true });
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("--dry-run lists the parsed steps WITHOUT executing them", async () => {
    await fs.writeFile(
      path.join(dir, ".ever", "workflows", "nightly.yml"),
      "# nightly refresh\nlearn https://x/feed\nregenerate\neval\n",
      "utf8",
    );
    const cmd = new TestWorkflow({ args: { name: "nightly" }, flags: { "dry-run": true } });
    const result = await cmd.runOneShot(makeCtx(dir));

    expect(result.ok).toBe(true);
    const out = result.output as { dryRun: boolean; steps: string[]; results?: unknown };
    expect(out.dryRun).toBe(true);
    // comments stripped; the three real steps surfaced; no per-step results (nothing ran).
    expect(out.steps).toEqual(["learn https://x/feed", "regenerate", "eval"]);
    expect(out.results).toBeUndefined();
  });

  it("a missing workflow file fails with workflow-not-found (exit 2)", async () => {
    const cmd = new TestWorkflow({ args: { name: "absent" }, flags: { "dry-run": true } });
    const result = await cmd.runOneShot(makeCtx(dir));
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    expect((result.output as { error: string }).error).toBe("workflow-not-found");
  });
});
