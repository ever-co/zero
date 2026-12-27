/**
 * the last single-line catch/guard arms in the deploy-family + read verbs and the
 * dispatch/repo-context defensive arms. Each drives the REAL `oneShot(ctx)` / pure function over a REAL
 * temp repo and asserts the genuine observable result: the alias/inspect "X-failed" catch (exit 1) when
 * the resolved target throws, the promote/rollback RenderNotFound (exit 4) + nothing-to-roll-back (exit
 * 3) arms, the goal teach-success fold, the skills-info usage guard, the schedule success write, the
 * dispatch default branch, and the repo-context readdir-failure fallback. No network, no real model.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { makeTmpDir, rmTmpDir, makeEverRepo, makeFakeResolution } from "../fakes.js";
import { makeFakeDeployTarget } from "../fixtures/034/fake-deploy-target.js";
import { DeployTargetOpsRef } from "../../src/ops/deploy-ops.js";
import { makeOfflineAgent } from "../../src/offline-agent.js";
import { LocalGitProvider } from "../../src/git-bridge.js";
import { decideBareBranch } from "../../src/dispatch.js";
import { resolveRepoContext } from "../../src/repo-context.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import { TeachingJournalStore } from "../../src/journal.js";
import type { ResolvedRuntime } from "@ever-zero/kernel";

function resolvedWithTarget(target: unknown): ResolvedRuntime {
  return {
    registry: { boundIds: [], resolve: (ref: unknown) => { if (ref === DeployTargetOpsRef) return target; throw new Error("PROVIDER_UNRESOLVED"); }, tryResolve: () => null },
    degraded: [],
  } as unknown as ResolvedRuntime;
}

function makeCtx(dir: string, over: Partial<CommandContext> = {}): CommandContext {
  const { repo: repoOver, ...rest } = over;
  return {
    cwd: dir, isEverRepo: true,
    repo: { cwd: dir, isEverRepo: true, dirState: "ever-repo", detectedApp: null, everYmlPath: path.join(dir, "ever.yml"), everDir: path.join(dir, ".ever"), ...(repoOver ?? {}) },
    agent: null, agentOffline: false, resolved: null,
    journal: new TeachingJournalStore(dir), git: new LocalGitProvider(dir), config: {}, profile: null, log: vi.fn(),
    ...rest,
  };
}

function run<C>(Cmd: C, parsed: { args?: unknown; flags?: unknown } = {}) {
  const inst = new (Cmd as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => ({ args: parsed.args ?? {}, flags: parsed.flags ?? {}, argv: [] });
  return (ctx: CommandContext) => (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

let dir: string;
beforeEach(async () => {
  dir = await makeTmpDir();
  await makeEverRepo(dir, "agent: ever-provider-local\n");
});
afterEach(async () => {
  await rmTmpDir(dir);
});

// A NON-NODE target type (vercel — opt-in) has NO creds-free fallback, so an unbound provider still
// surfaces the typed X-failed catch. (The OSS `node` target now resolves creds-free via the node
// fallback for deploy/promote/rollback/inspect/logs/alias — the not-provisioned path is the non-node
// opt-in case; the node-default SUCCESS is asserted just below + in deploy-target-not-provisioned.test.ts.)
describe("0 alias / 0 inspect — the un-provisioned catch (exit 1) — non-node target", () => {
  it("alias with NO NON-NODE target resolved → alias-failed (exit 1)", async () => {
    const Alias = (await import("../../src/commands/alias.js")).default;
    const res = await run(Alias, { args: { deployment: "rndr_1", domain: "x.com" } })(makeCtx(dir, { resolved: makeFakeResolution(), deployTargetType: "vercel" }));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(1);
    expect((res.output as { error: string }).error).toBe("alias-failed");
  });

  it("inspect with NO NON-NODE target resolved → inspect-failed (exit 1)", async () => {
    const Inspect = (await import("../../src/commands/inspect.js")).default;
    const res = await run(Inspect, { args: { deployment: "rndr_1" }, flags: { logs: false } })(makeCtx(dir, { resolved: makeFakeResolution(), deployTargetType: "vercel" }));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(1);
    expect((res.output as { error: string }).error).toBe("inspect-failed");
  });

  it("inspect with NO bound target but the OSS node default → succeeds creds-free via the node fallback (exit 0)", async () => {
    // The fix: with the OSS `node` target type (the default), `0 inspect` reaches the creds-free node
    // fallback (`@ever-zero/deploy-node`) and returns the local deploy's report OUT-OF-BOX — no bound target,
    // no credential, no `deploy-target-not-provisioned`. Locks in the node-fallback wiring end-to-end.
    const Inspect = (await import("../../src/commands/inspect.js")).default;
    const res = await run(Inspect, { args: { deployment: "rndr_1" }, flags: { logs: false } })(makeCtx(dir, { resolved: makeFakeResolution() }));
    expect(res.ok).toBe(true);
    expect(res.exitCode).toBe(0);
    expect((res.output as { phase: string }).phase).toBe("inspect");
  });

  it("alias SUCCESS through a resolved target", async () => {
    const Alias = (await import("../../src/commands/alias.js")).default;
    const res = await run(Alias, { args: { deployment: "rndr_1", domain: "x.com" } })(makeCtx(dir, { resolved: resolvedWithTarget(makeFakeDeployTarget()) }));
    expect(res.ok).toBe(true);
    expect((res.output as { phase: string }).phase).toBe("alias");
  });
});

describe("0 promote / 0 rollback — RenderNotFound (exit 4) + nothing-to-roll-back (exit 3)", () => {
  it("promote a PRUNED render id → render-not-found (exit 4)", async () => {
    const Promote = (await import("../../src/commands/promote.js")).default;
    // resolveRender(cwd, id) reads .ever/renders/<id> — a non-existent id throws RenderNotFoundError.
    const res = await run(Promote, { args: { deployment: "rndr_missing" } })(makeCtx(dir, { resolved: resolvedWithTarget(makeFakeDeployTarget()) }));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(4);
  });

  it("bare rollback with NO previous production render → nothing-to-roll-back-to (exit 3)", async () => {
    const Rollback = (await import("../../src/commands/rollback.js")).default;
    const target = makeFakeDeployTarget({ productionRenderId: null, previousProductionRenderId: null });
    const res = await run(Rollback, { args: {} })(makeCtx(dir, { resolved: resolvedWithTarget(target) }));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(3);
    expect((res.output as { error: string }).error).toBe("nothing-to-roll-back-to");
  });
});

describe("0 goal — the teach-success fold (with the offline agent)", () => {
  it("persists the goal AND folds the teaching result + goals list when an agent is resolved", async () => {
    const Goal = (await import("../../src/commands/goal.js")).default;
    const res = await run(Goal, { args: { objective: "grow signups 20%" } })(makeCtx(dir, { agent: makeOfflineAgent() }));
    expect(res.ok).toBe(true);
    const out = res.output as { goals: string[]; verb?: string };
    expect(Array.isArray(out.goals)).toBe(true);
    expect(out.goals).toContain("grow signups 20%");
  });
});

describe("0 skills — info usage guard", () => {
  it("info WITHOUT an id → usage failure (exit 2)", async () => {
    const Skills = (await import("../../src/commands/skills.js")).default;
    const res = await run(Skills, { args: { action: "info" }, flags: { json: false } })(makeCtx(dir, { resolved: makeFakeResolution() }));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("usage");
  });
});

describe("0 schedule — success write", () => {
  it("a valid cadence persists a schedule entry into ever.yml", async () => {
    const Schedule = (await import("../../src/commands/schedule.js")).default;
    const res = await run(Schedule, { args: { cadence: "daily", goal: "rebuild docs" } })(makeCtx(dir));
    expect(res.ok).toBe(true);
    const yml = await fs.readFile(path.join(dir, "ever.yml"), "utf8");
    expect(yml).toContain("schedule");
  });
});

describe("dispatch.decideBareBranch — the default (unknown dirState) branch", () => {
  it("an unrecognized dirState falls back to the console branch", () => {
    const repo = { cwd: dir, isEverRepo: true, dirState: "totally-unknown" as never, detectedApp: null, everYmlPath: null, everDir: null };
    expect(decideBareBranch(repo).kind).toBe("console");
  });
});

describe("repo-context.resolveRepoContext — readdir-failure fallback", () => {
  it("a non-existent cwd resolves to an empty dirState (the readdir catch → [])", async () => {
    const missing = path.join(dir, "definitely", "not", "here");
    const repo = await resolveRepoContext(missing);
    // No ever.yml + an unreadable dir ⇒ the empty fallback (no crash).
    expect(repo.isEverRepo).toBe(false);
    expect(repo.dirState).toBe("empty");
  });
});
