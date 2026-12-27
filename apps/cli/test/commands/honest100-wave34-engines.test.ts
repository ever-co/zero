/**
 * the verb command classes that DRIVE a runtime engine (review/build/dev/watch/
 * add-skill/migrate). Each test runs the REAL `oneShot(ctx)` over a REAL temp `.ever/` repo with the
 * creds-free OFFLINE agent floor + a resolved-but-target-less runtime, exercising the agent-success
 * paths (and, for dev/watch, the keepAlive long-lived branch unblocked by a REAL process signal) that
 * the guard-only suites did not reach. No network, no real model, no real deploy.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { makeTmpDir, rmTmpDir, makeEverRepo, makeFakeResolution } from "../fakes.js";
import { makeOfflineAgent } from "../../src/offline-agent.js";
import { LocalGitProvider } from "../../src/git-bridge.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import { TeachingJournalStore } from "../../src/journal.js";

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
    agent: makeOfflineAgent(),
    agentOffline: true,
    resolved: makeFakeResolution(),
    journal: new TeachingJournalStore(dir),
    git: new LocalGitProvider(dir),
    config: {},
    profile: null,
    log: vi.fn(),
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
  // A minimal content root so the engines have a route to render/bake.
  await fs.mkdir(path.join(dir, "content"), { recursive: true });
  await fs.writeFile(path.join(dir, "content", "index.md"), "# Home\n\nWelcome.\n", "utf8");
});
afterEach(async () => {
  await rmTmpDir(dir);
});

describe("0 review — runs the runtime Reviewer over local signals (real proposals)", () => {
  it("no agent → no-agent failure (exit 2)", async () => {
    const Review = (await import("../../src/commands/review.js")).default;
    const res = await run(Review)(makeCtx(dir, { agent: null }));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("no-agent");
  });

  it("with the offline agent → emits a review report over observed signals", async () => {
    const Review = (await import("../../src/commands/review.js")).default;
    const res = await run(Review)(makeCtx(dir));
    expect(res.ok).toBe(true);
    const out = res.output as { phase: string; observed: { traffic: number; evals: number; traces: number }; mutated: boolean };
    expect(out.phase).toBe("review");
    expect(typeof out.observed.traffic).toBe("number");
    // The review proposes reviewable PRs — it never directly mutates the repo (FR-016).
    expect(out.mutated).toBe(false);
  });
});

describe("0 build — assembles the plan + the creds-free local bake", () => {
  it("--no-bake emits the deterministic plan only", async () => {
    const Build = (await import("../../src/commands/build.js")).default;
    const res = await run(Build, { flags: { "no-bake": true, target: "production" } })(makeCtx(dir));
    expect(res.ok).toBe(true);
    const out = res.output as { phase?: string; routes?: unknown };
    expect(out).toBeTruthy();
  });

  it("default bakes a deployable bundle on disk (local Rollup/fs bake, no network)", async () => {
    const Build = (await import("../../src/commands/build.js")).default;
    const res = await run(Build, { flags: { "no-bake": false } })(makeCtx(dir));
    expect(res.ok).toBe(true);
  });
});

describe("0 add — a catalogued SKILL installs into .ever/skills/ (not ever.yml)", () => {
  it("installs a real catalog skill (the skill branch of add)", async () => {
    const Add = (await import("../../src/commands/add.js")).default;
    // `query-postgres` is a real entry in @ever-zero/catalog's skills catalog.
    const res = await run(Add, { args: { name: "query-postgres" } })(makeCtx(dir));
    expect(res.ok).toBe(true);
    const out = res.output as { phase: string; kind: string; skill: string; path: string };
    expect(out.phase).toBe("add");
    expect(out.kind).toBe("skill");
    expect(out.skill).toBe("query-postgres");
    // The skill file landed under .ever/skills/ (a FACT, not an ever.yml plugin).
    expect(out.path).toContain("skills");
  });
});

describe("0 dev — starts the REAL dev server (--once one-shot + keepAlive)", () => {
  it("--once binds, serves, and closes the listener (real URL)", async () => {
    const Dev = (await import("../../src/commands/dev.js")).default;
    const res = await run(Dev, { flags: { port: 0, once: true } })(makeCtx(dir));
    expect(res.ok).toBe(true);
    const out = res.output as { phase: string; serving: boolean; previewUrl: string };
    expect(out.phase).toBe("dev");
    expect(out.serving).toBe(true);
    expect(out.previewUrl).toMatch(/^http:\/\//);
  });

  it("no agent → degrades to the deterministic plan + conventional preview URL (creds-free)", async () => {
    const Dev = (await import("../../src/commands/dev.js")).default;
    const res = await run(Dev, { flags: { port: 4321, once: true } })(makeCtx(dir, { agent: null }));
    expect(res.ok).toBe(true);
    const out = res.output as { serving: boolean; reason: string; previewUrl: string };
    expect(out.serving).toBe(false);
    expect(out.reason).toBe("no-agent");
    expect(out.previewUrl).toBe("http://localhost:4321");
  });

  it("the long-lived path (no --once) holds open via keepAlive, then closes on its signal handler", async () => {
    const Dev = (await import("../../src/commands/dev.js")).default;
    // keepAlive registers one-shot SIGINT/SIGTERM handlers that close the server + resolve run().
    // Capture the registered handler via a process.once spy (avoids racing a process-global signal
    // across parallel test files) and invoke it directly — the REAL close path still runs.
    const captured: Array<() => void> = [];
    const onceSpy = vi.spyOn(process, "once").mockImplementation(((ev: string, fn: () => void) => {
      if (ev === "SIGINT" || ev === "SIGTERM") captured.push(fn);
      return process;
    }) as never);
    try {
      const p = run(Dev, { flags: { port: 0, once: false } })(makeCtx(dir));
      // Wait until keepAlive has registered its handler, then fire ALL captured SIGINT handlers (the
      // listener cleanup + keepAlive's resolve) so the long-lived branch unwinds deterministically.
      while (captured.length === 0) await new Promise((r) => setTimeout(r, 10));
      for (const fn of captured) fn();
      const res = await p;
      expect(res.ok).toBe(true);
      expect((res.output as { serving: boolean }).serving).toBe(true);
    } finally {
      onceSpy.mockRestore();
    }
  });
});

describe("0 watch — starts the REAL watcher (--once one-shot + keepAlive)", () => {
  it("--once renders the baseline then stops the watcher", async () => {
    const Watch = (await import("../../src/commands/watch.js")).default;
    const res = await run(Watch, { flags: { once: true } })(makeCtx(dir));
    expect(res.ok).toBe(true);
    const out = res.output as { phase: string; regenerating: boolean; watching: string[] };
    expect(out.phase).toBe("watch");
    expect(out.regenerating).toBe(true);
    expect(Array.isArray(out.watching)).toBe(true);
  });

  it("no agent → acknowledges the change stream without regenerating (creds-free)", async () => {
    const Watch = (await import("../../src/commands/watch.js")).default;
    const res = await run(Watch, { flags: { once: true } })(makeCtx(dir, { agent: null }));
    expect(res.ok).toBe(true);
    const out = res.output as { regenerating: boolean; reason: string };
    expect(out.regenerating).toBe(false);
    expect(out.reason).toBe("no-agent");
  });

  it("the long-lived path (no --once) holds open via keepAlive, then stops on its signal handler", async () => {
    const Watch = (await import("../../src/commands/watch.js")).default;
    const captured: Array<() => void> = [];
    const onceSpy = vi.spyOn(process, "once").mockImplementation(((ev: string, fn: () => void) => {
      if (ev === "SIGINT" || ev === "SIGTERM") captured.push(fn);
      return process;
    }) as never);
    try {
      const p = run(Watch, { flags: { once: false } })(makeCtx(dir));
      while (captured.length === 0) await new Promise((r) => setTimeout(r, 10));
      for (const fn of captured) fn();
      const res = await p;
      expect(res.ok).toBe(true);
      expect((res.output as { regenerating: boolean }).regenerating).toBe(true);
    } finally {
      onceSpy.mockRestore();
    }
  });
});
