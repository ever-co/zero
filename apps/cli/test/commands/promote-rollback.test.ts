/**
 * `0 promote` / `0 rollback` — the command-level contract (closes the audit "no dedicated test" gap
 * for these two verbs). The live deploy list/inspect endpoints they sit beside are already proven by
 * the gated deploy-vercel LIVE suite (L19/L20); what was untested is the COMMAND surface itself: the
 * repo gate, the re-point delegation, the honest `rebuilt:false` claim, and the typed error → exit
 * code mapping. These tests assert the REAL `oneShot` path over a partial-mocked `resolveDeployOps`:
 *
 *   - `0 promote <id>`  → ok + `rebuilt:false` + `prodDomainReassigned:true`; `ops.promote(<id>)` called
 *     (re-point ONLY — no rebuild entry point on this path, FR-002/FR-004);
 *   - `0 promote status` → `ops.repointStatus()` + `action:"status"` (the pending re-point op, §62);
 *   - `0 promote <pruned>` → `RenderNotFoundError` surfaced as `error:"render-not-found"` + exit 4
 *     (promote NEVER silently rebuilds a pruned render, FR-004);
 *   - `0 rollback` (bare) → `ops.rollback(undefined)` + `rebuilt:false` (revert to previous, FR-003);
 *   - `0 rollback` "nothing to roll back to" → `error:"nothing-to-roll-back-to"` + exit 3 (first deploy);
 *   - `0 rollback status` → `ops.repointStatus()` + `action:"status"`;
 *   - both verbs OUTSIDE an Ever Zero repo (`isEverRepo:false` / `resolved:null`) → `error:"not-an-ever-repo"`
 *     + exit 2, BEFORE any ops resolution (the repo gate, Clarification 1).
 *
 * Creds-free by construction: `resolveDeployOps` is partial-mocked to return a fake `DeployTargetOps`
 * facade ({promote, rollback, repointStatus} spies) — no kernel boot, no deploy target, no network.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as path from "node:path";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import { RenderNotFoundError } from "../../src/ops/deploy-ops.js";

/**
 * The fake `DeployOps` facade the partial-mocked `resolveDeployOps` hands back. Only the three methods
 * promote/rollback exercise are spied; each test installs its own resolution via the spies below.
 */
interface FakeOps {
  promote: ReturnType<typeof vi.fn>;
  rollback: ReturnType<typeof vi.fn>;
  repointStatus: ReturnType<typeof vi.fn>;
}

/** Built fresh per-test in `beforeEach`; the mock factory returns THIS instance (hoist-safe). */
let fakeOps: FakeOps;

// Partial-mock the kernel bridge: keep every real export (the `CommandContext` type is type-only and
// erased; `makeContext` etc. stay real) EXCEPT `resolveDeployOpsWithNodeFallback`, which promote/
// rollback call to obtain the per-environment `DeployTargetOps` (with the OSS creds-free node fallback
// wired in). Returning a spy lets us drive the command body creds-free without booting the kernel or
// resolving a concrete deploy target (Principle 8). The factory reads `fakeOps` lazily (only when a
// command first imports the bridge, AFTER `beforeEach` runs), mirroring the `add-remove.test.ts` idiom.
vi.mock("../../src/kernel-bridge.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/kernel-bridge.js")>();
  return {
    ...actual,
    resolveDeployOpsWithNodeFallback: vi.fn(async () => fakeOps),
  };
});

// Import AFTER the mock is registered so the command modules bind to the mocked resolver.
const Promote = (await import("../../src/commands/promote.js")).default;
const Rollback = (await import("../../src/commands/rollback.js")).default;
const { resolveDeployOpsWithNodeFallback } = await import("../../src/kernel-bridge.js");

/** A minimal Ever Zero-repo CommandContext: the commands read `isEverRepo` + `resolved` (the gate), then
 *  hand the whole ctx to `resolveDeployOps` (which is mocked). `resolved` is non-null so the gate passes. */
function makeCtx(over: Partial<CommandContext> = {}): CommandContext {
  const dir = path.join("/", "repo");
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
    resolved: {} as never, // non-null so the deploy-family repo gate passes.
    journal: {} as never,
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
    ...over,
  };
}

/**
 * A minimal oclif `Config` stub. `Command.parse` calls `this.config.runHook('preparse', …)` before
 * delegating to the REAL `@oclif/core` `Parser` — we no-op that hook (no plugins to consult) so the
 * genuine parser resolves the positional `deployment` arg straight from `this.argv`. Everything else
 * on the parse path (`Parser.parse`, the args contract) runs unmocked: the verb's REAL arg shape is
 * exercised, not a hand-stubbed `{ args }`.
 */
const oclifConfig = { runHook: async () => ({ successes: [], failures: [] }) } as never;

/**
 * Instantiate a verb (oclif `Command(argv, config)`) with the given argv and run its `oneShot`. The
 * command's own `this.parse(<Class>)` resolves the positional arg from `argv` through the real parser —
 * argv is the only input, so `0 promote rnd_x`, `0 promote status`, and bare `0 rollback` are driven
 * exactly as the binary would.
 */
function run(
  Cmd: typeof Promote | typeof Rollback,
  argv: string[],
  ctx: CommandContext,
): Promise<VerbResult> {
  const inst = new (Cmd as never as { new (a: unknown[], b: unknown): Record<string, unknown> })(argv, oclifConfig);
  return (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

beforeEach(() => {
  fakeOps = {
    promote: vi.fn(async (): Promise<void> => undefined),
    rollback: vi.fn(async (): Promise<void> => undefined),
    repointStatus: vi.fn(async () => ({ pending: false })),
  };
  // Re-point the (hoisted) mock at the fresh fakeOps for every test.
  vi.mocked(resolveDeployOpsWithNodeFallback).mockImplementation(async () => fakeOps as never);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("0 promote — re-point production at an EXISTING render (FR-002/FR-004)", () => {
  it("promote <id> → ok, rebuilt:false, prodDomainReassigned:true, and ops.promote(<id>) is called", async () => {
    const result = await run(Promote, ["rnd_abc123"], makeCtx());
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    const out = result.output as Record<string, unknown>;
    expect(out.phase).toBe("promote");
    expect(out.deployment).toBe("rnd_abc123");
    // The HONEST claim: a promote re-points an alias, it NEVER rebuilds (FR-002/FR-004) …
    expect(out.rebuilt).toBe(false);
    // … and it re-enables production-domain auto-assignment (FR-002).
    expect(out.prodDomainReassigned).toBe(true);
    // The render id was delegated to the resolved target's re-point — and ONLY that (no rebuild path).
    expect(fakeOps.promote).toHaveBeenCalledTimes(1);
    expect(fakeOps.promote).toHaveBeenCalledWith("rnd_abc123");
    expect(fakeOps.rollback).not.toHaveBeenCalled();
  });

  it("promote status → reports the pending re-point op (action:'status', rebuilt:false), never a promote", async () => {
    fakeOps.repointStatus.mockResolvedValueOnce({ pending: true, from: "rnd_old", to: "rnd_new" });
    const result = await run(Promote, ["status"], makeCtx());
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    const out = result.output as Record<string, unknown>;
    expect(out.phase).toBe("promote");
    expect(out.action).toBe("status");
    expect(out.rebuilt).toBe(false);
    // The status fields are spread verbatim from the target's repointStatus().
    expect(out.pending).toBe(true);
    expect(out.from).toBe("rnd_old");
    expect(out.to).toBe("rnd_new");
    expect(fakeOps.repointStatus).toHaveBeenCalledTimes(1);
    // `status` is the status path — it must NOT trigger a re-point.
    expect(fakeOps.promote).not.toHaveBeenCalled();
  });

  it("promote <pruned> → RenderNotFoundError surfaced as error:'render-not-found' + exit 4 (never rebuilds, FR-004)", async () => {
    fakeOps.promote.mockRejectedValueOnce(new RenderNotFoundError("rnd_pruned"));
    const result = await run(Promote, ["rnd_pruned"], makeCtx());
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(4);
    const out = result.output as Record<string, unknown>;
    expect(out.error).toBe("render-not-found");
    expect(out.renderId).toBe("rnd_pruned");
    expect(String(out.message)).toMatch(/never rebuild|FR-004/i);
  });

  it("promote <id> with a GENERIC ops failure → error:'promote-failed' + exit 1 (the non-RenderNotFound catch arm)", async () => {
    // An unexpected, non-RenderNotFoundError rejection from the target's re-point → the generic catch
    // surfaces `promote-failed` (exit 1), carrying the error message, rather than swallowing it.
    fakeOps.promote.mockRejectedValueOnce(new Error("target unreachable"));
    const result = await run(Promote, ["rnd_x"], makeCtx());
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
    const out = result.output as Record<string, unknown>;
    expect(out.error).toBe("promote-failed");
    expect(String(out.message)).toMatch(/target unreachable/);
  });

  it("promote OUTSIDE an Ever Zero repo (isEverRepo:false / resolved:null) → error:'not-an-ever-repo' + exit 2, before any ops resolution", async () => {
    const result = await run(Promote, ["rnd_abc123"], makeCtx({ isEverRepo: false, resolved: null }));
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    expect((result.output as Record<string, unknown>).error).toBe("not-an-ever-repo");
    // The repo gate fires BEFORE the deploy ops are resolved (Principle 8 / Clarification 1).
    expect(resolveDeployOpsWithNodeFallback).not.toHaveBeenCalled();
    expect(fakeOps.promote).not.toHaveBeenCalled();
  });
});

describe("0 rollback — instant revert by re-point, no rebuild (FR-003)", () => {
  it("rollback (bare) → ops.rollback(undefined) + rebuilt:false + deployment:'previous'", async () => {
    const result = await run(Rollback, [], makeCtx());
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    const out = result.output as Record<string, unknown>;
    expect(out.phase).toBe("rollback");
    // Bare rollback reverts to the PREVIOUS production render — the id passed to the target is undefined.
    expect(out.deployment).toBe("previous");
    expect(out.rebuilt).toBe(false);
    expect(fakeOps.rollback).toHaveBeenCalledTimes(1);
    expect(fakeOps.rollback).toHaveBeenCalledWith(undefined);
    expect(fakeOps.promote).not.toHaveBeenCalled();
  });

  it("rollback <id> → ops.rollback(<id>) + the explicit deployment id, rebuilt:false", async () => {
    const result = await run(Rollback, ["rnd_prev"], makeCtx());
    expect(result.ok).toBe(true);
    const out = result.output as Record<string, unknown>;
    expect(out.deployment).toBe("rnd_prev");
    expect(out.rebuilt).toBe(false);
    expect(fakeOps.rollback).toHaveBeenCalledWith("rnd_prev");
  });

  it("rollback with 'nothing to roll back to' → error:'nothing-to-roll-back-to' + exit 3 (first deploy)", async () => {
    fakeOps.rollback.mockRejectedValueOnce(
      new Error("nothing to roll back to — no previous production render (FR-003)."),
    );
    const result = await run(Rollback, [], makeCtx());
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(3);
    const out = result.output as Record<string, unknown>;
    expect(out.error).toBe("nothing-to-roll-back-to");
    expect(String(out.message)).toMatch(/nothing to roll back to/);
  });

  it("rollback <pruned> → RenderNotFoundError surfaced as error:'render-not-found' + exit 4", async () => {
    fakeOps.rollback.mockRejectedValueOnce(new RenderNotFoundError("rnd_pruned"));
    const result = await run(Rollback, ["rnd_pruned"], makeCtx());
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(4);
    const out = result.output as Record<string, unknown>;
    expect(out.error).toBe("render-not-found");
    expect(out.renderId).toBe("rnd_pruned");
  });

  it("rollback status → reports the pending re-point op (action:'status', rebuilt:false)", async () => {
    fakeOps.repointStatus.mockResolvedValueOnce({ pending: true, from: "rnd_cur", to: "rnd_prev" });
    const result = await run(Rollback, ["status"], makeCtx());
    expect(result.ok).toBe(true);
    const out = result.output as Record<string, unknown>;
    expect(out.phase).toBe("rollback");
    expect(out.action).toBe("status");
    expect(out.rebuilt).toBe(false);
    expect(out.pending).toBe(true);
    expect(out.from).toBe("rnd_cur");
    expect(out.to).toBe("rnd_prev");
    expect(fakeOps.repointStatus).toHaveBeenCalledTimes(1);
    expect(fakeOps.rollback).not.toHaveBeenCalled();
  });

  it("rollback OUTSIDE an Ever Zero repo (isEverRepo:false / resolved:null) → error:'not-an-ever-repo' + exit 2, before any ops resolution", async () => {
    const result = await run(Rollback, [], makeCtx({ isEverRepo: false, resolved: null }));
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    expect((result.output as Record<string, unknown>).error).toBe("not-an-ever-repo");
    expect(resolveDeployOpsWithNodeFallback).not.toHaveBeenCalled();
    expect(fakeOps.rollback).not.toHaveBeenCalled();
  });
});
