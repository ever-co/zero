/**
 * `0 schedule` and `0 goal` now PERSIST to ever.yml (audit Tier-2 #12: both verbs validated/parsed
 * their input but never wrote it — deferred to M2). These tests assert the REAL data write:
 *   - `0 schedule "<cmd>" <cadence>` writes a `schedule:` entry to ever.yml;
 *   - re-scheduling the same command REPLACES its cadence (one cadence per command);
 *   - `0 goal "<objective>"` writes the objective to ever.yml `goals:` even with NO AgentProvider
 *     (creds-free floor) — the data write makes the standing objective real;
 *   - a bad cadence is rejected and writes NOTHING.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { readEverYml, withSchedule, withGoal } from "../../src/ever-yml.js";
import Schedule from "../../src/commands/schedule.js";
import Goal from "../../src/commands/goal.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import { TeachingJournalStore } from "../../src/journal.js";
import { LocalGitProvider } from "../../src/git-bridge.js";
import { makeFakeAgent, makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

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
    agent: null, // NO model resolved — the creds-free floor must still persist.
    agentOffline: false,
    resolved: null,
    journal: {} as never,
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
  };
}

/** Drive a command's oneShot with canned parse output. */
function run(
  Cmd: { new (a: never[], b: never): { oneShot(ctx: CommandContext): Promise<unknown> } },
  parsed: { args: Record<string, string> },
  ctx: CommandContext,
): Promise<{ ok: boolean; exitCode: number; output: unknown }> {
  const inst = new (Cmd as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => parsed;
  return (inst.oneShot as (c: CommandContext) => Promise<{ ok: boolean; exitCode: number; output: unknown }>)(ctx);
}

describe("withSchedule / withGoal — pure ever.yml helpers", () => {
  it("withSchedule records command+cadence+kind, one cadence per command", () => {
    let doc = withSchedule({}, { command: "0 learn x", cadence: "daily", kind: "named" });
    expect(doc.schedule).toEqual([{ command: "0 learn x", cadence: "daily", kind: "named" }]);
    // re-scheduling the SAME command replaces its cadence (no duplicate entry).
    doc = withSchedule(doc, { command: "0 learn x", cadence: "every 6h", kind: "interval" });
    expect(doc.schedule).toEqual([{ command: "0 learn x", cadence: "every 6h", kind: "interval" }]);
  });

  it("withGoal appends an objective, idempotently", () => {
    let doc = withGoal({}, "raise conversion");
    doc = withGoal(doc, "raise conversion"); // duplicate → no-op
    doc = withGoal(doc, "shorten copy");
    expect(doc.goals).toEqual(["raise conversion", "shorten copy"]);
  });
});

describe("0 schedule — persists the cadence to ever.yml (Tier-2 #12)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("writes a schedule entry to ever.yml on disk", async () => {
    const result = await run(
      Schedule as never,
      { args: { cmd: "0 learn https://example.com/feed", cadence: "daily" } },
      makeCtx(dir),
    );
    expect(result.ok).toBe(true);
    const doc = await readEverYml(dir);
    expect(doc.schedule).toEqual([
      { command: "0 learn https://example.com/feed", cadence: "daily", kind: "named" },
    ]);
  });

  it("normalizes an interval cadence and persists it", async () => {
    await run(Schedule as never, { args: { cmd: "0 review", cadence: "Every 6H" } }, makeCtx(dir));
    const doc = await readEverYml(dir);
    expect(doc.schedule).toEqual([{ command: "0 review", cadence: "every 6h", kind: "interval" }]);
  });

  it("REJECTS a bad cadence and writes nothing (exit 2)", async () => {
    const result = await run(
      Schedule as never,
      { args: { cmd: "0 eval", cadence: "sometimes" } },
      makeCtx(dir),
    );
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    // ever.yml is untouched: no schedule block.
    const doc = await readEverYml(dir);
    expect(doc.schedule).toBeUndefined();
  });
});

describe("0 goal — persists the objective to ever.yml with no model (Tier-2 #12)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("writes the objective to ever.yml `goals:` even when no AgentProvider is resolved", async () => {
    const result = await run(
      Goal as never,
      { args: { objective: "raise the pricing-page conversion rate" } },
      makeCtx(dir),
    );
    expect(result.ok).toBe(true);
    // REAL data write: the standing objective is recorded in ever.yml (the loop reads it).
    const doc = await readEverYml(dir);
    expect(doc.goals).toEqual(["raise the pricing-page conversion rate"]);
    // no model → no journal/projection; the data write is the result.
    expect((result.output as { goals: string[] }).goals).toEqual([
      "raise the pricing-page conversion rate",
    ]);
  });

  it("is idempotent — re-stating the same objective does not duplicate it", async () => {
    const ctx = makeCtx(dir);
    await run(Goal as never, { args: { objective: "keep copy under 60 words" } }, ctx);
    await run(Goal as never, { args: { objective: "keep copy under 60 words" } }, ctx);
    const doc = await readEverYml(dir);
    expect(doc.goals).toEqual(["keep copy under 60 words"]);
  });

  it("REFUSES outside an Ever Zero repo (exit 2) and writes nothing", async () => {
    const ctx = makeCtx(dir);
    ctx.isEverRepo = false;
    await fs.rm(path.join(dir, "ever.yml"), { force: true });
    const result = await run(Goal as never, { args: { objective: "x" } }, ctx);
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    await expect(fs.access(path.join(dir, "ever.yml"))).rejects.toBeTruthy();
  });

  it("when an AgentProvider IS resolved, ALSO projects .ever/goal.md + a journal entry (additive)", async () => {
    // The teaching path is preserved on top of the data write: a resolved agent projects goal.md and
    // appends the ordered journal entry — AND the ever.yml goals list is still written.
    const ctx = makeCtx(dir);
    ctx.agent = makeFakeAgent("Raise the pricing-page conversion rate.");
    ctx.journal = new TeachingJournalStore(dir);
    ctx.git = new LocalGitProvider(dir);

    const result = await run(Goal as never, { args: { objective: "raise conversion" } }, ctx);
    expect(result.ok).toBe(true);

    // 1) the creds-free DATA write still happened (ever.yml goals:).
    const doc = await readEverYml(dir);
    expect(doc.goals).toEqual(["raise conversion"]);

    // 2) the teaching projection landed .ever/goal.md with the model's text + a real commit.
    const out = result.output as { files: string[]; goals: string[]; journal: { index: number } | null };
    expect(out.files).toEqual([".ever/goal.md"]);
    expect(out.goals).toEqual(["raise conversion"]);
    const goalMd = await fs.readFile(path.join(dir, ".ever", "goal.md"), "utf8");
    expect(goalMd).toContain("Raise the pricing-page conversion rate.");

    // 3) exactly one ordered journal entry was appended.
    const entries = await new TeachingJournalStore(dir).list();
    expect(entries.map((e) => ({ index: e.index, verb: e.verb }))).toEqual([{ index: 0, verb: "goal" }]);
  });
});
