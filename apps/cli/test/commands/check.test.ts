/**
 * `0 check` (alias `0 doctor`) — read-only diagnostics (FR-027, FR-030). A machine-readable health
 * snapshot so ANOTHER agent can drive `0`. These tests assert the REAL `oneShot` path: `0 check` is a
 * PURE function of the assembled `CommandContext` (+ the static `COMMAND_SURFACE`) — no kernel boot, no
 * model, no network — so the diagnostics object's fields are exercised directly over crafted contexts:
 *
 *   - `isEverRepo` / `dirState` / `detectedApp` — the repo gate + directory state, verbatim from ctx;
 *   - `agentResolved` — TRUE only when a REAL, model-backed AgentProvider is bound (`agent !== null`
 *     AND NOT the offline floor); FALSE for the creds-free offline floor and for a null agent;
 *   - `agentOffline` — distinguishes the deterministic offline floor from a real provider (Principle 8);
 *   - `booted` — whether the kernel boot result is present (`resolved !== null`);
 *   - `degraded` — the boot result's degraded-provider list (defaulting to `[]`);
 *   - `coreVerbs` — EXACTLY the `register: "verb"` names from `COMMAND_SURFACE` (the discoverable surface).
 *
 * The `doctor` alias is asserted on the command class so `0 doctor` resolves to the same diagnostics.
 */

import { describe, expect, it, vi } from "vitest";
import * as path from "node:path";
import Check from "../../src/commands/check.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import type { RepoContext } from "../../src/repo-context.js";
import { COMMAND_SURFACE } from "../../src/command-surface.js";
import { TeachingJournalStore } from "../../src/journal.js";
import { makeFakeAgent } from "../fakes.js";

/** The diagnostics shape `0 check` returns as its `output` (mirrors check.ts). */
interface Diagnostics {
  isEverRepo: boolean;
  dirState: RepoContext["dirState"];
  detectedApp: RepoContext["detectedApp"];
  agentResolved: boolean;
  agentOffline: boolean;
  booted: boolean;
  degraded: string[];
  coreVerbs: string[];
}

/** Build a CommandContext over the fields `0 check` reads; `over` tunes the diagnostics inputs. */
function makeCtx(over: Partial<CommandContext> = {}): CommandContext {
  const dir = path.join("/", "repo");
  // Pull `repo` out of the overrides so the merged RepoContext below always wins (no duplicate key).
  const { repo: repoOver, ...rest } = over;
  const repo: RepoContext = {
    cwd: dir,
    isEverRepo: true,
    dirState: "ever-repo",
    detectedApp: null,
    everYmlPath: path.join(dir, "ever.yml"),
    everDir: path.join(dir, ".ever"),
    ...(repoOver ?? {}),
  };
  return {
    cwd: dir,
    isEverRepo: repo.isEverRepo,
    agent: null,
    agentOffline: false,
    resolved: null,
    journal: new TeachingJournalStore(dir),
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
    ...rest,
    repo,
  };
}

/** Instantiate the REAL `Check` verb and run its `oneShot` against `ctx`, returning the diagnostics. */
async function runCheck(ctx: CommandContext): Promise<{ result: VerbResult; diag: Diagnostics }> {
  const inst = new (Check as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  const result = await (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
  return { result, diag: result.output as Diagnostics };
}

describe("0 check — read-only diagnostics object (FR-027/FR-030)", () => {
  it("exposes the `doctor` alias so `0 doctor` is the same command", () => {
    expect(Check.aliases).toContain("doctor");
  });

  it("succeeds read-only (ok + exit 0, no commit) — it never mutates the repo", async () => {
    const { result } = await runCheck(makeCtx());
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.commit).toBeUndefined();
  });

  it("echoes the repo gate + directory state verbatim from ctx (isEverRepo / dirState / detectedApp)", async () => {
    const { diag } = await runCheck(
      makeCtx({
        isEverRepo: false,
        repo: {
          cwd: "/x",
          isEverRepo: false,
          dirState: "detected-app",
          detectedApp: "next",
          everYmlPath: null,
          everDir: null,
        },
      }),
    );
    expect(diag.isEverRepo).toBe(false);
    expect(diag.dirState).toBe("detected-app");
    expect(diag.detectedApp).toBe("next");
  });

  describe("agentResolved / agentOffline truth table (Principle 8)", () => {
    it("real model-backed provider ⇒ agentResolved=true, agentOffline=false", async () => {
      const { diag } = await runCheck(makeCtx({ agent: makeFakeAgent(), agentOffline: false }));
      expect(diag.agentResolved).toBe(true);
      expect(diag.agentOffline).toBe(false);
    });

    it("creds-free OFFLINE FLOOR ⇒ agentResolved=false (not model-backed), agentOffline=true", async () => {
      // The offline floor IS a non-null agent, but it is NOT a real model — agentResolved must be false.
      const { diag } = await runCheck(makeCtx({ agent: makeFakeAgent(), agentOffline: true }));
      expect(diag.agentResolved).toBe(false);
      expect(diag.agentOffline).toBe(true);
    });

    it("no agent bound (null) ⇒ agentResolved=false, agentOffline=false", async () => {
      const { diag } = await runCheck(makeCtx({ agent: null, agentOffline: false }));
      expect(diag.agentResolved).toBe(false);
      expect(diag.agentOffline).toBe(false);
    });
  });

  describe("booted / degraded — straight from the boot result", () => {
    it("booted=false + degraded=[] when the kernel did not boot (resolved === null)", async () => {
      const { diag } = await runCheck(makeCtx({ resolved: null }));
      expect(diag.booted).toBe(false);
      expect(diag.degraded).toEqual([]);
    });

    it("booted=true + surfaces the boot result's degraded-provider list", async () => {
      const { diag } = await runCheck(
        makeCtx({ resolved: { degraded: ["deploy-vercel"] } as never }),
      );
      expect(diag.booted).toBe(true);
      expect(diag.degraded).toEqual(["deploy-vercel"]);
    });

    it("booted=true + degraded=[] when a clean boot reports no degraded providers", async () => {
      const { diag } = await runCheck(makeCtx({ resolved: {} as never }));
      expect(diag.booted).toBe(true);
      expect(diag.degraded).toEqual([]);
    });
  });

  describe("coreVerbs — EXACTLY the verb-register names from COMMAND_SURFACE", () => {
    it("equals the `register: 'verb'` names of COMMAND_SURFACE (order-preserving)", async () => {
      const { diag } = await runCheck(makeCtx());
      const expected = COMMAND_SURFACE.filter((v) => v.register === "verb").map((v) => v.name);
      expect(diag.coreVerbs).toEqual(expected);
    });

    it("includes the conventional verbs and EXCLUDES the console/bare register", async () => {
      const { diag } = await runCheck(makeCtx());
      // `init`/`dev`/`build`/`check` are conventional one-shot verbs; the bare console register is not.
      expect(diag.coreVerbs).toEqual(expect.arrayContaining(["init", "dev", "build", "check"]));
      expect(diag.coreVerbs).not.toContain("(bare)");
    });
  });
});
