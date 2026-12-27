/**
 * `0 replay` now RE-EXECUTES the journal (audit Tier-2 #7/#9): it previously only categorized entries
 * (applied vs skipped) and reported `evalScores: []`. These tests assert REAL effects:
 *   - each NON-side-effecting journalled intent is RE-RUN through the resolved AgentProvider, IN ORDER
 *     (the agent's generate() is called once per applied entry, with the entry's intent text);
 *   - a REAL `EvalScore` is reported per applied entry (never an empty list);
 *   - side-effecting entries are NEVER re-run (FR-011) — reported as skipped, not re-executed;
 *   - replay NEVER auto-promotes (D6);
 *   - `--since <ordinal>` restricts the re-run window.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as path from "node:path";
import Replay from "../../src/commands/replay.js";
import type { ReplayRun } from "../../src/commands/replay.js";
import { scoreReconstruction, replayEntries } from "../../src/replayer.js";
import { TeachingJournalStore } from "../../src/journal.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { JournalEntry } from "../../src/contracts.js";
import { makeOfflineEchoAgent, makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
import type { FakeAgent } from "../fakes.js";

function makeCtx(dir: string, agent: FakeAgent | null): CommandContext {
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
    agent,
    agentOffline: false,
    resolved: {} as never, // non-null so the replay repo gate passes.
    journal: new TeachingJournalStore(dir),
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
  };
}

function run(
  parsed: { flags: Record<string, unknown> },
  ctx: CommandContext,
): Promise<{ ok: boolean; exitCode: number; output: unknown }> {
  const inst = new (Replay as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => parsed;
  return (inst.oneShot as (c: CommandContext) => Promise<{ ok: boolean; exitCode: number; output: unknown }>)(ctx);
}

/** Seed an ordered journal with a mix of teaching + side-effecting entries. */
async function seedJournal(dir: string): Promise<void> {
  const store = new TeachingJournalStore(dir);
  await store.append({ verb: "fact", intent: "headquarters in Berlin", at: "t0", sideEffecting: false });
  await store.append({ verb: "always", intent: "use British spelling", at: "t1", sideEffecting: false });
  await store.append({ verb: "connect", intent: "connect stripe billing", at: "t2", sideEffecting: true });
  await store.append({ verb: "fact", intent: "pricing is per seat monthly", at: "t3", sideEffecting: false });
}

describe("scoreReconstruction — deterministic golden score over the re-run Output", () => {
  it("scores 0 when no well-formed plan came back", () => {
    // an Output whose `.plan` is not a PlanNode (no string `type`) fails the well-formed check.
    expect(scoreReconstruction("anything", { plan: null } as never)).toBe(0);
  });

  it("scores at the ceiling when the reconstruction mentions the intent terms", async () => {
    const agent = makeOfflineEchoAgent();
    const out = await agent.generate({ intent: { text: "headquarters in Berlin" } });
    // the echo agent reflects "headquarters in Berlin" into the plan → full term overlap → 1.0.
    expect(scoreReconstruction("headquarters in Berlin", out)).toBe(1);
  });

  it("floors at the baseline for a well-formed plan with no term overlap", async () => {
    const agent = makeOfflineEchoAgent();
    const out = await agent.generate({ intent: { text: "completely unrelated words" } });
    expect(scoreReconstruction("xyzzy plugh frobnicate", out)).toBe(0.5);
  });
});

describe("0 replay — RE-RUNS the journalled intents over the current model (Tier-2 #7/#9)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    await seedJournal(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("re-runs every applied (non-side-effecting) intent through the Agent, IN ORDER", async () => {
    const agent = makeOfflineEchoAgent();
    const result = await run({ flags: {} }, makeCtx(dir, agent));
    expect(result.ok).toBe(true);
    const run_ = result.output as ReplayRun;

    // 3 of the 4 entries are non-side-effecting → exactly 3 generate() re-runs, in journal order.
    expect(agent.generate).toHaveBeenCalledTimes(3);
    const intents = agent.generateCalls.map((p) => (p as { intent: { text: string } }).intent.text);
    expect(intents).toEqual([
      "headquarters in Berlin",
      "use British spelling",
      "pricing is per seat monthly",
    ]);

    // the applied ordinals are the three teaching entries; the side-effecting one (#2) is skipped.
    expect(run_.appliedOrdinals).toEqual([0, 1, 3]);
    expect(run_.skippedSideEffecting).toEqual([2]);
  });

  it("reports a REAL EvalScore per applied entry (never an empty list)", async () => {
    const result = await run({ flags: {} }, makeCtx(dir, makeOfflineEchoAgent()));
    const run_ = result.output as ReplayRun;
    expect(run_.evalScores).toHaveLength(3);
    // each score reconstructs a named scenario (ordinal + verb) and clears the baseline (the offline
    // echo reflects each intent's terms → a passing reconstruction).
    expect(run_.evalScores.map((s) => s.scenario)).toEqual([
      "#0 fact",
      "#1 always",
      "#3 fact",
    ]);
    for (const s of run_.evalScores) {
      expect(s.score).toBeGreaterThanOrEqual(0.5);
      expect(s.baseline).toBe(0.5);
    }
  });

  it("NEVER re-runs a side-effecting entry (FR-011)", async () => {
    const agent = makeOfflineEchoAgent();
    await run({ flags: {} }, makeCtx(dir, agent));
    const intents = agent.generateCalls.map((p) => (p as { intent: { text: string } }).intent.text);
    expect(intents).not.toContain("connect stripe billing");
  });

  it("NEVER auto-promotes (D6)", async () => {
    const result = await run({ flags: {} }, makeCtx(dir, makeOfflineEchoAgent()));
    expect((result.output as ReplayRun).promoted).toBe(false);
  });

  it("--since <ordinal> restricts the re-run to entries after that ordinal", async () => {
    const agent = makeOfflineEchoAgent();
    const result = await run({ flags: { since: "1" } }, makeCtx(dir, agent));
    const run_ = result.output as ReplayRun;
    // only entry #3 is a non-side-effecting entry after ordinal 1 (#2 is side-effecting → skipped).
    expect(run_.appliedOrdinals).toEqual([3]);
    expect(agent.generate).toHaveBeenCalledTimes(1);
    expect((agent.generateCalls[0] as { intent: { text: string } }).intent.text).toBe(
      "pricing is per seat monthly",
    );
  });

  it("re-runs onto a --model/--kit target (passed through as provider options)", async () => {
    const agent = makeOfflineEchoAgent();
    const entries: JournalEntry[] = [
      { index: 0, verb: "fact", intent: "growth is strong", at: "t", sideEffecting: false },
    ];
    const replayed = await replayEntries(agent, entries, { model: "gpt-5", kit: "shadcn" });
    expect(replayed).toHaveLength(1);
    // the target descriptor reached the adapter as vendor-free provider options.
    const opts = (agent.generate as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![1] as {
      providerOptions: Record<string, unknown>;
    };
    expect(opts.providerOptions.model).toBe("gpt-5");
    expect(opts.providerOptions.kit).toBe("shadcn");
  });
});
