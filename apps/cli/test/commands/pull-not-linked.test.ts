/**
 * `0 pull` NOT-LINKED guard (bug `git-pull-requires-link`): an INITIALIZED data repo (ever.yml +
 * .ever/) with NO `link:` block passes the isEverRepo/resolved guard (it IS an ever repo; the runtime
 * booted), so a bare `0 pull` previously fell through to a silent exit-0 no-op — giving the operator no
 * signal to run `0 link` first. The fix adds a guard AFTER `pullPlan` (which reads the real ever.yml):
 * `plan.link === null` → fail `{ error: 'not-linked' }` exit 2 (distinct from `not-an-ever-repo`, which
 * is a BARE non-ever dir). A linked repo (with a `link:` block) still pulls (exit 0).
 *
 * Drives the REAL `oneShot(ctx)` over a REAL on-disk ever.yml (creds-free — the pull merge is a local
 * data reconcile with no hosted source wired), so the guard is exercised against genuine config.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as path from "node:path";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
import { LocalGitProvider } from "../../src/git-bridge.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";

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
    // A non-null resolved runtime stub — the realistic initialized-repo case (the runtime booted). The
    // not-linked signal must come from the ABSENT `link:` block, not from a boot failure.
    resolved: {} as never,
    journal: {} as never,
    git: new LocalGitProvider(dir),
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
  dir = await makeTmpDir();
});
afterEach(async () => {
  await rmTmpDir(dir);
});

describe("0 pull — not-linked guard over an initialized-but-unlinked repo", () => {
  it("an initialized repo with NO link: block fails exit 2 { error: 'not-linked' } pointing at `0 link`", async () => {
    // A REAL ever repo (ever.yml + .ever/) with NO `link:` block — the realistic unlinked case.
    await makeEverRepo(dir, "plugins: []\n");
    const Pull = (await import("../../src/commands/pull.js")).default;
    const res = await run(Pull, { flags: { json: true } })(makeCtx(dir));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    const out = res.output as { error: string; hint?: string };
    expect(out.error).toBe("not-linked");
    expect(out.hint ?? "").toContain("0 link");
  });

  it("after linking (a link: block present), pull no longer refuses — returns exit 0", async () => {
    // The companion: a linked repo (a `link:` block naming the hosted project) passes the guard and the
    // creds-free local reconcile returns ok (no hosted source wired → the doc is reconciled unchanged).
    await makeEverRepo(dir, "plugins: []\nlink:\n  project: prj_x\n  target: production\n");
    const Pull = (await import("../../src/commands/pull.js")).default;
    const res = await run(Pull, { flags: { json: true } })(makeCtx(dir));
    expect(res.ok).toBe(true);
    expect(res.exitCode).toBe(0);
    const out = res.output as { phase: string; link: unknown };
    expect(out.phase).toBe("pull");
    expect(out.link).toEqual({ project: "prj_x", target: "production" });
  });

  it("still fails exit 2 for a BARE non-ever dir (the pre-existing not-an-ever-repo guard is intact)", async () => {
    // The original guard (a bare non-ever dir) is unchanged — distinct error, same actionable exit 2.
    const Pull = (await import("../../src/commands/pull.js")).default;
    const res = await run(Pull, { flags: { json: true } })(makeCtx(dir, { isEverRepo: false, resolved: null }));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    const out = res.output as { error: string };
    expect(out.error).toBe("not-an-ever-repo");
  });
});
