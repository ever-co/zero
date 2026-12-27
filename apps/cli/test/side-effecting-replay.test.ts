/**
 * G1 (FR-011 / D7) — a side-effecting teaching entry is stamped `sideEffecting:true` and `0 replay`
 * SKIPS it; a pure fact/instruction entry is stamped `sideEffecting:false` and IS replayed.
 *
 * The pre-fix bug: `base-command.teach()` hardcoded `sideEffecting:false` on EVERY journal entry, so
 * a `0 connect` (which binds a LIVE data source — a real capability) was wrongly replayable; re-running
 * it would re-bind the source. The fix stamps `sideEffecting` from the verb registry
 * (`SIDE_EFFECTING_TEACHING_VERBS` → `connect`), and the replay filter (`isExcluded`) keys on it.
 *
 * REAL, creds-free, no mocks of the unit under test: this drives the PRODUCTION teaching path —
 *   - the real `Connect` / `Fact` command classes' `teach()` (the base-command body) against a real
 *     `CommandContext` (a real on-disk `.ever/journal`, the real LOCAL isomorphic-git data-plane, the
 *     creds-free OFFLINE echo agent) → real commits + real ordered journal entries;
 *   - the real `0 replay` applied/skipped split (`isExcluded` + the command's selection logic).
 * The only "fake" is the OFFLINE agent floor — exactly the creds-free provider the verb uses out of box.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";

import Connect from "../src/commands/connect.js";
import Fact from "../src/commands/fact.js";
import { EverCommand, TeachingEverCommand } from "../src/base-command.js";
import { TeachingJournalStore } from "../src/journal.js";
import { LocalGitProvider } from "../src/git-bridge.js";
import { isExcluded } from "../src/replayer.js";
import {
  isSideEffectingVerb,
  SIDE_EFFECTING_TEACHING_VERBS,
  type JournalEntry,
} from "../src/contracts.js";
import type { CommandContext } from "../src/kernel-bridge.js";
import { makeOfflineEchoAgent, makeTmpDir, rmTmpDir, makeEverRepo } from "./fakes.js";

/**
 * Build a REAL CommandContext rooted at `cwd`: a real on-disk journal store, the real LOCAL git
 * data-plane (isomorphic-git over node:fs, no network/credential), and the creds-free offline echo
 * agent. This is the same context shape `makeContext` assembles — we construct it directly so the
 * test exercises `teach()` without booting the whole kernel (the side-effect flag is base-level).
 */
function realCtx(cwd: string): CommandContext {
  const agent = makeOfflineEchoAgent();
  return {
    cwd,
    isEverRepo: true,
    repo: { cwd, isEverRepo: true, dirState: "ever-repo", detectedApp: null } as CommandContext["repo"],
    agent,
    agentOffline: true,
    resolved: null,
    journal: new TeachingJournalStore(cwd),
    git: new LocalGitProvider(cwd),
    config: {} as CommandContext["config"],
    profile: null,
    log: () => {},
  };
}

/**
 * Invoke a real teaching command's PROTECTED `teach(intent, ctx)` — the exact base-command body the
 * production `oneShot` calls. We construct the oclif command with empty argv (we drive `teach`
 * directly, not `run()`, so no flag parsing is needed) and reach the protected method via a typed
 * cast. This runs the REAL submitIntent → projection → local-git commit → journal append.
 */
async function runTeach(
  CommandClass: new (argv: string[], config: never) => EverCommand,
  intent: string,
  ctx: CommandContext,
): Promise<void> {
  const cmd = new CommandClass([], {} as never);
  await (cmd as unknown as { teach(i: string, c: CommandContext): Promise<unknown> }).teach(intent, ctx);
}

describe("G1 · side-effecting teaching entries are stamped + skipped by replay (FR-011)", () => {
  let cwd: string;
  beforeEach(async () => {
    cwd = await makeTmpDir("ever-cli-g1-");
    await makeEverRepo(cwd);
  });
  afterEach(async () => {
    await rmTmpDir(cwd);
  });

  it("the registry names `connect` side-effecting and the pure teaching verbs replayable", () => {
    expect(isSideEffectingVerb("connect")).toBe(true);
    // The pure fact/instruction verbs are NOT side-effecting (they project re-derivable content).
    for (const verb of ["fact", "correct", "forget", "prefer", "always", "never", "tone", "learn"]) {
      expect(isSideEffectingVerb(verb)).toBe(false);
    }
    expect([...SIDE_EFFECTING_TEACHING_VERBS]).toContain("connect");
  });

  it("the real Connect verb stamps `sideEffecting:true`; the real Fact verb stamps `false`", async () => {
    const ctx = realCtx(cwd);
    // Drive the PRODUCTION teaching path for each verb (real commit + real journal append).
    await runTeach(Fact, "SF headcount is 200 engineers", ctx);
    await runTeach(Connect, "$ANALYTICS_URL", ctx);

    const entries = await ctx.journal.list();
    expect(entries.map((e) => e.verb)).toEqual(["fact", "connect"]);

    const factEntry = entries.find((e) => e.verb === "fact")!;
    const connectEntry = entries.find((e) => e.verb === "connect")!;
    // The bug: BOTH were `false`. The fix: connect is TRUE (capability binding), fact is FALSE.
    expect(connectEntry.sideEffecting).toBe(true);
    expect(factEntry.sideEffecting).toBe(false);
    // Provenance still intact: each entry carries the REAL commit sha its diff landed as.
    expect(connectEntry.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(factEntry.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it("`0 replay` SKIPS the connect entry and APPLIES the fact entry (the filter bites)", async () => {
    const ctx = realCtx(cwd);
    await runTeach(Fact, "we ship to 30 countries", ctx);
    await runTeach(Connect, "$DATABASE_URL", ctx);
    await runTeach(Fact, "support hours are 9-5 ET", ctx);

    const all = await ctx.journal.list();
    expect(all).toHaveLength(3);

    // The SAME applied/skipped split the replay command runs (replay.ts oneShot body).
    const applied: JournalEntry[] = [];
    const skipped: number[] = [];
    for (const entry of all) {
      if (isExcluded(entry)) skipped.push(entry.index);
      else applied.push(entry);
    }

    // The connect entry (ordinal 1) is SKIPPED — never re-run (FR-011); both facts ARE applied.
    expect(skipped).toEqual([1]);
    expect(applied.map((e) => e.verb)).toEqual(["fact", "fact"]);
    expect(applied.map((e) => e.index)).toEqual([0, 2]);
    // Non-vacuous: the skip is driven by the stamped flag, not by an empty/absent journal.
    expect(all[1]!.verb).toBe("connect");
    expect(all[1]!.sideEffecting).toBe(true);
  });

  it("a subclass may override the side-effect class (the getter is the seam, not a hardcode)", async () => {
    // Prove the flag is registry-driven + overridable, not a literal: a verb NOT in the registry that
    // overrides `sideEffecting` to true is stamped true (so a future capability verb is one override).
    class CustomSideEffectingVerb extends TeachingEverCommand {
      protected readonly declaredDestination = "content" as const;
      protected readonly verbName = "fact"; // a registry-FALSE verb name…
      protected override get sideEffecting(): boolean {
        return true; // …explicitly overridden to side-effecting.
      }
      protected async oneShot(): Promise<never> {
        throw new Error("unused");
      }
    }
    const ctx = realCtx(cwd);
    await runTeach(CustomSideEffectingVerb as never, "a capability-binding fact", ctx);
    const [entry] = await ctx.journal.list();
    expect(entry!.sideEffecting).toBe(true); // the override wins over the registry default
    expect(isExcluded(entry!)).toBe(true);
  });
});
