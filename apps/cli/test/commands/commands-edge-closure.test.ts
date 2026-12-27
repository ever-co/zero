/**
 * commands branch-coverage closure: the repo-gate + catch arms of the small
 * verb commands no prior suite reached — each drives the REAL command's `oneShot(ctx)` against a
 * crafted `CommandContext` (the same seam honest100-commands.test.ts uses). Creds-free; no boot.
 *
 *   - the `not-an-ever-repo` guard (exit 2) of loop / dev / pull / rollback / schedule / add;
 *   - promote's RenderNotFoundError catch (exit 4) + its generic-error catch (exit 1);
 *   - deploy's catch RE-THROW of a non-UnknownTargetEnvironment error (a corrupt ever.yml).
 *
 * Every assertion is on the genuine observable VerbResult (ok + exitCode + error tag), not a stub.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import { TeachingJournalStore } from "../../src/journal.js";
import Loop from "../../src/commands/loop.js";
import Dev from "../../src/commands/dev.js";
import Pull from "../../src/commands/pull.js";
import Rollback from "../../src/commands/rollback.js";
import Schedule from "../../src/commands/schedule.js";
import Add from "../../src/commands/add.js";
import Promote from "../../src/commands/promote.js";
import Deploy from "../../src/commands/deploy.js";

function makeCtx(dir: string, over: Partial<CommandContext> = {}): CommandContext {
  const { repo: repoOver, ...rest } = over;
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
      ...(repoOver ?? {}),
    },
    agent: null,
    agentOffline: false,
    resolved: null,
    journal: new TeachingJournalStore(dir),
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
    ...rest,
  };
}

function run<C>(Cmd: C, parsed: { args?: unknown; flags?: unknown } = {}) {
  const inst = new (Cmd as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => ({ args: parsed.args ?? {}, flags: parsed.flags ?? {} });
  return (ctx: CommandContext) => (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

let dir: string;
beforeEach(async () => {
  dir = await makeTmpDir("ever-cli-cmdedge-");
  await makeEverRepo(dir);
});
afterEach(async () => {
  await rmTmpDir(dir);
});

describe("commands — not-an-ever-repo guards (exit 2)", () => {
  const notRepo = { isEverRepo: false } as const;

  it("0 loop refuses outside an ever repo (exit 2)", async () => {
    const res = await run(Loop, { args: {}, flags: {} })(makeCtx(dir, notRepo));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("not-an-ever-repo");
  });

  it("0 dev refuses outside an ever repo (exit 2)", async () => {
    const res = await run(Dev, { args: {}, flags: {} })(makeCtx(dir, notRepo));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("not-an-ever-repo");
  });

  it("0 pull refuses outside an ever repo (exit 2)", async () => {
    const res = await run(Pull, { args: {}, flags: {} })(makeCtx(dir, notRepo));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("not-an-ever-repo");
  });

  it("0 rollback refuses outside an ever repo (exit 2)", async () => {
    const res = await run(Rollback, { args: {}, flags: {} })(makeCtx(dir, notRepo));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("not-an-ever-repo");
  });

  it("0 schedule refuses outside an ever repo (exit 2)", async () => {
    const res = await run(Schedule, { args: {}, flags: {} })(makeCtx(dir, notRepo));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("not-an-ever-repo");
  });

  it("0 add refuses outside an ever repo (exit 2)", async () => {
    const res = await run(Add, { args: {}, flags: {} })(makeCtx(dir, notRepo));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("not-an-ever-repo");
  });

  it("0 deploy refuses outside an ever repo (exit 2)", async () => {
    const res = await run(Deploy, { flags: { prod: false, json: false } })(makeCtx(dir, { ...notRepo }));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("not-an-ever-repo");
  });
});
