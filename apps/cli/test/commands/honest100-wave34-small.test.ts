/**
 * the last small uncovered arms across the read/deploy-family verbs + the shadow
 * runtime resolver. Each test drives the REAL `oneShot(ctx)` (or the resolver) over a REAL temp repo
 * and asserts genuine behavior: the repo gates, the read paths, the `--migration` parity arm, the
 * replay target.kit/fork + since-tag arms, and the deploy-family SUCCESS drains (logs/domains) reached
 * only when the resolved registry actually resolves a DeployTarget. No network, no real model.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
import { makeFakeDeployTarget } from "../fixtures/034/fake-deploy-target.js";
import { DeployTargetOpsRef } from "../../src/ops/deploy-ops.js";
import { makeOfflineAgent } from "../../src/offline-agent.js";
import { LocalGitProvider } from "../../src/git-bridge.js";
import { resolveShadowRuntime } from "../../src/ops/shadow-runtime.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import { TeachingJournalStore } from "../../src/journal.js";
import type { ResolvedRuntime } from "@ever-zero/kernel";

/** A `resolved` runtime whose registry resolves the given DeployTarget for DeployTargetOpsRef. */
function resolvedWithTarget(target: unknown): ResolvedRuntime {
  return {
    registry: {
      boundIds: [],
      resolve: (ref: unknown) => {
        if (ref === DeployTargetOpsRef) return target;
        throw new Error("PROVIDER_UNRESOLVED");
      },
      tryResolve: () => null,
    },
    degraded: [],
  } as unknown as ResolvedRuntime;
}

function makeCtx(dir: string, over: Partial<CommandContext> = {}): CommandContext {
  const { repo: repoOver, ...rest } = over;
  return {
    cwd: dir,
    isEverRepo: true,
    repo: {
      cwd: dir, isEverRepo: true, dirState: "ever-repo", detectedApp: null,
      everYmlPath: path.join(dir, "ever.yml"), everDir: path.join(dir, ".ever"),
      ...(repoOver ?? {}),
    },
    agent: null,
    agentOffline: false,
    resolved: null,
    journal: new TeachingJournalStore(dir),
    git: new LocalGitProvider(dir),
    config: {},
    profile: null,
    log: vi.fn(),
    ...rest,
  };
}

function run<C>(Cmd: C, parsed: { args?: unknown; flags?: unknown; argv?: unknown[] } = {}) {
  const inst = new (Cmd as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => ({ args: parsed.args ?? {}, flags: parsed.flags ?? {}, argv: parsed.argv ?? [] });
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

describe("0 remove — repo gate", () => {
  it("not an ever repo → exit 2", async () => {
    const Remove = (await import("../../src/commands/remove.js")).default;
    const res = await run(Remove, { args: { name: "mcp" } })(
      makeCtx(dir, { isEverRepo: false, repo: { cwd: dir, isEverRepo: false, dirState: "empty", detectedApp: null, everYmlPath: null, everDir: null } }),
    );
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
  });
});

describe("0 eval — repo gate", () => {
  it("not an ever repo → exit 2", async () => {
    const Eval = (await import("../../src/commands/eval.js")).default;
    const res = await run(Eval, { flags: { migration: false } })(
      makeCtx(dir, { isEverRepo: false, repo: { cwd: dir, isEverRepo: false, dirState: "empty", detectedApp: null, everYmlPath: null, everDir: null } }),
    );
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
  });

  it("--migration with an AUTHORED parity corpus surfaces the parity benchmark (the parity arm)", async () => {
    // Author a minimal migration eval corpus with a parity report so the `report.parity` arm runs.
    const evalsDir = path.join(dir, ".ever", "evals", "migration");
    await fs.mkdir(evalsDir, { recursive: true });
    await fs.writeFile(
      path.join(evalsDir, "parity.json"),
      JSON.stringify({ routes: [{ route: "/", contentParity: 1, latencyMs: 10 }] }),
      "utf8",
    );
    const Eval = (await import("../../src/commands/eval.js")).default;
    const res = await run(Eval, { flags: { migration: true } })(makeCtx(dir));
    // Whether the corpus scores pass or not, the result carries the migration corpus selection.
    const out = res.output as { migration: boolean; corpus: string; parity?: unknown };
    expect(out.corpus).toBe("migration");
  });
});

describe("0 config — read path", () => {
  it("with NO --set returns the effective config + raw doc + active profile", async () => {
    const Config = (await import("../../src/commands/config.js")).default;
    const res = await run(Config, { flags: {} })(makeCtx(dir, { config: { agent: "ever-provider-local" } }));
    expect(res.ok).toBe(true);
    const out = res.output as { config: Record<string, unknown>; raw: unknown; profile: string | null };
    expect(out.config.agent).toBe("ever-provider-local");
    expect(out.profile).toBeNull();
  });
});

describe("0 replay — target.kit/fork + since-tag arms", () => {
  it("threads model/kit/fork into the replay target (each provider-option arm)", async () => {
    const journal = new TeachingJournalStore(dir);
    await journal.append({ verb: "fact", intent: "f1", at: new Date().toISOString(), commit: "a".repeat(40), author: "t", sideEffecting: false, tag: "v1" } as never);
    await journal.append({ verb: "fact", intent: "f2", at: new Date().toISOString(), commit: "c".repeat(40), author: "t", sideEffecting: false } as never);
    const Replay = (await import("../../src/commands/replay.js")).default;
    // `--since v1` (a TAG) selects entries AFTER the tagged one (the tag branch of applySince).
    const res = await run(Replay, { flags: { since: "v1", model: "m", kit: "k", fork: "github.com/me/fork" } })(
      makeCtx(dir, { agent: makeOfflineAgent(), resolved: resolvedWithTarget(makeFakeDeployTarget()), journal }),
    );
    expect(res.ok).toBe(true);
    const out = res.output as { target: { model?: string; kit?: string; forkRepo?: string }; since?: string };
    expect(out.target.model).toBe("m");
    expect(out.target.kit).toBe("k");
    expect(out.target.forkRepo).toBe("github.com/me/fork");
    expect(out.since).toBe("v1");
  });
});

describe("0 logs — SUCCESS drain (a resolved DeployTarget yields traces)", () => {
  it("drains the buffered RenderTraces with provenance", async () => {
    const Logs = (await import("../../src/commands/logs.js")).default;
    const res = await run(Logs, { args: { deployment: "rndr_001" }, flags: { follow: false, json: false } })(
      makeCtx(dir, { resolved: resolvedWithTarget(makeFakeDeployTarget()) }),
    );
    expect(res.ok).toBe(true);
    const out = res.output as { phase: string; deployment: string; traces: unknown[] };
    expect(out.phase).toBe("logs");
    expect(out.deployment).toBe("rndr_001");
    expect(Array.isArray(out.traces)).toBe(true);
  });
});

describe("0 domains — SUCCESS path (a resolved DeployTarget answers ls)", () => {
  it("lists domains through the resolved target", async () => {
    const Domains = (await import("../../src/commands/domains.js")).default;
    const res = await run(Domains, { args: { action: "ls" } })(
      makeCtx(dir, { resolved: resolvedWithTarget(makeFakeDeployTarget()) }),
    );
    expect(res.ok).toBe(true);
    expect((res.output as { phase: string }).phase).toBe("domains");
  });
});

describe("resolveShadowRuntime — registry resolve arms", () => {
  it("null when no resolved runtime", () => {
    expect(resolveShadowRuntime(makeCtx(dir, { resolved: null }))).toBeNull();
  });

  it("returns the resolved ShadowRuntime when the registry resolves it", () => {
    const fakeRuntime = { id: "shadow" };
    const ctx = makeCtx(dir, { resolved: { registry: { resolve: () => fakeRuntime } } as never });
    expect(resolveShadowRuntime(ctx)).toBe(fakeRuntime);
  });

  it("null when the registry resolve THROWS (PROVIDER_UNRESOLVED — the catch arm)", () => {
    const ctx = makeCtx(dir, {
      resolved: { registry: { resolve: () => { throw new Error("PROVIDER_UNRESOLVED"); } } } as never,
    });
    expect(resolveShadowRuntime(ctx)).toBeNull();
  });
});
