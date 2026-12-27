/**
 * `0 loop` now DRIVES the observe→propose→gate loop (audit Tier-2 #7/#9): it previously validated the
 * LoopBudget then returned `proposals: []` (the loop body was deferred to M2). These tests assert
 * REAL effects:
 *   - the loop ACTUALLY EXECUTES: the resolved AgentProvider's generate() is called once per
 *     iteration (one proposal per tool call), bounded by the budget ceiling;
 *   - it returns REAL proposals (never an empty list), each a reviewable candidate with a score;
 *   - it STOPS on the eval bar when a proposal clears it, and `stoppedBy` names the bound (traced);
 *   - it STOPS on the tool-call ceiling when no proposal clears the bar (a cap hit, never silent);
 *   - it never auto-promotes (FR-030): proposals are surfaced, not adopted;
 *   - it still REFUSES to start uncapped (NFR-004) and with no agent (Principle 8).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as path from "node:path";
import { promises as fs } from "node:fs";
import Loop from "../../src/commands/loop.js";
import { driveLoop, lowerProposal, type LoopProposal } from "../../src/loop-driver.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import { makeOfflineEchoAgent, makeFakeAgent, makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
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
    resolved: {} as never, // non-null so the loop repo gate passes.
    journal: {} as never,
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
  };
}

function run(
  parsed: { args: Record<string, string>; flags: Record<string, unknown> },
  ctx: CommandContext,
): Promise<{ ok: boolean; exitCode: number; output: unknown }> {
  const inst = new (Loop as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => parsed;
  return (inst.oneShot as (c: CommandContext) => Promise<{ ok: boolean; exitCode: number; output: unknown }>)(ctx);
}

describe("lowerProposal — lowers a structured Output to a reviewable proposal", () => {
  it("scores at the ceiling when the proposal mentions the goal terms", async () => {
    const out = await makeOfflineEchoAgent().generate({ intent: { goal: "tighten pricing copy" } });
    const { summary, score } = lowerProposal("tighten pricing copy", out);
    expect(summary).toContain("tighten pricing copy");
    expect(score).toBe(1);
  });

  it("returns a zero score + placeholder for a non-well-formed Output", () => {
    const { summary, score } = lowerProposal("anything", { plan: 42 } as never);
    expect(score).toBe(0);
    expect(summary).toContain("no proposal");
  });
});

describe("driveLoop — observe→propose→gate to a bound (Tier-2 #7/#9)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "index.md"), "# Home", "utf8");
    await fs.writeFile(path.join(dir, "content", "pricing.md"), "# Pricing", "utf8");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("STOPS on the eval bar when a proposal clears it (the goal-aware echo agent)", async () => {
    const agent = makeOfflineEchoAgent();
    const run_ = await driveLoop(dir, agent, "tighten the pricing copy", {
      evalBar: 0.9,
      toolCallCeiling: 10,
    });
    // the offline echo reflects the goal terms → the FIRST proposal clears 0.9 → stop on eval-bar.
    expect(run_.stoppedBy).toBe("eval-bar");
    expect(run_.proposals.length).toBeGreaterThanOrEqual(1);
    expect(agent.generate).toHaveBeenCalledTimes(run_.proposals.length);
    const first = run_.proposals[0]!;
    expect(first.accepted).toBe(true);
    expect(first.score).toBeGreaterThanOrEqual(0.9);
    expect(first.summary).toContain("pricing");
  });

  it("EXECUTES one generate() per iteration and STOPS on the tool-call ceiling when the bar is unmet", async () => {
    // makeFakeAgent returns a fixed plan with NO goal-term overlap → no proposal clears a high bar →
    // the loop runs until the tool-call ceiling, a TRACED stop (never silent).
    const agent = makeFakeAgent("unrelated canned text");
    const run_ = await driveLoop(dir, agent, "improve the onboarding funnel", {
      evalBar: 0.99,
      toolCallCeiling: 3,
    });
    expect(run_.stoppedBy).toBe("tool-calls");
    // exactly the ceiling's worth of iterations executed — each a real generate() call.
    expect(run_.iterations).toBe(3);
    expect(agent.generate).toHaveBeenCalledTimes(3);
    expect(run_.proposals).toHaveLength(3);
    expect(run_.proposals.every((p: LoopProposal) => !p.accepted)).toBe(true);
  });

  it("STOPS on the file-touch ceiling when it is the tighter bound", async () => {
    const agent = makeFakeAgent("unrelated");
    const run_ = await driveLoop(dir, agent, "raise conversion", {
      evalBar: 0.99,
      fileTouchCeiling: 2,
      toolCallCeiling: 10,
    });
    expect(run_.stoppedBy).toBe("file-touch");
    expect(run_.iterations).toBe(2);
  });

  it("produces REAL proposals (never an empty list) even when none clears the bar", async () => {
    const run_ = await driveLoop(dir, makeFakeAgent("x"), "g", { evalBar: 0.99, toolCallCeiling: 2 });
    expect(run_.proposals.length).toBeGreaterThan(0);
    for (const p of run_.proposals) {
      expect(typeof p.summary).toBe("string");
      expect(p.route).toBeTruthy();
      expect(p.score).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("0 loop — wires driveLoop and surfaces real proposals", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "index.md"), "# Home", "utf8");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("returns REAL proposals from the bounded loop (not an empty array)", async () => {
    const result = await run(
      { args: { goal: "tighten the pricing copy" }, flags: { "eval-bar": "0.9", "max-tool-calls": "5" } },
      makeCtx(dir, makeOfflineEchoAgent()),
    );
    expect(result.ok).toBe(true);
    const out = result.output as { proposals: LoopProposal[]; stoppedBy: string; iterations: number };
    expect(out.proposals.length).toBeGreaterThan(0);
    expect(out.iterations).toBe(out.proposals.length);
    expect(["eval-bar", "tool-calls", "file-touch", "budget"]).toContain(out.stoppedBy);
  });

  it("REFUSES to start uncapped (NFR-004) — no eval bar", async () => {
    const result = await run(
      { args: { goal: "x" }, flags: {} },
      makeCtx(dir, makeOfflineEchoAgent()),
    );
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    expect((result.output as { error: string }).error).toBe("missing-budget");
  });

  it("REFUSES with no agent resolved (Principle 8)", async () => {
    const result = await run(
      { args: { goal: "x" }, flags: { "eval-bar": "0.9", "max-tool-calls": "5" } },
      makeCtx(dir, null),
    );
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    expect((result.output as { error: string }).error).toBe("no-agent");
  });
});

/**
 * FR-017 / acceptance #10 — `0 loop --agent <name>` DISPATCHES a `.ever/agents/<name>.md` specialist
 * sub-agent as a BACKGROUND worker. THE GAP: `dispatchAgent` was a tested-in-a-vacuum library helper
 * that NO command imported, so no `0 loop`/`0 workflow` invocation could actually dispatch a sub-agent.
 * These tests drive the dispatch THROUGH the real command: the agent def is loaded via SubAgentRegistry,
 * the loop runs behind the dispatch handle (background), and the handle + proposals surface in the result.
 */
describe("0 loop --agent — dispatch a .ever/agents specialist as a background worker (FR-017)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "index.md"), "# Home", "utf8");
    await fs.writeFile(path.join(dir, "content", "pricing.md"), "# Pricing", "utf8");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  /** Author a valid `.ever/agents/<name>.md` def (front-matter validated by the registry schema). */
  async function writeAgentDef(name: string, background = true): Promise<void> {
    const agentsDir = path.join(dir, ".ever", "agents");
    await fs.mkdir(agentsDir, { recursive: true });
    const fm = [
      "---",
      `name: ${name}`,
      `description: "a copy-tightening specialist"`,
      "tools: [read, propose]",
      "context: separate",
      `background: ${background}`,
      "---",
      "",
      `# ${name}`,
      "",
    ].join("\n");
    await fs.writeFile(path.join(agentsDir, `${name}.md`), fm, "utf8");
  }

  it("DISPATCHES the loaded sub-agent as a background worker and surfaces the handle + real proposals", async () => {
    await writeAgentDef("copy-tightener");
    const agent = makeOfflineEchoAgent();
    const result = await run(
      {
        args: { goal: "tighten the pricing copy" },
        flags: { "eval-bar": "0.9", "max-tool-calls": "5", agent: "copy-tightener" },
      },
      makeCtx(dir, agent),
    );
    expect(result.ok).toBe(true);
    const out = result.output as {
      agent: { name: string; background: boolean; stopped: boolean };
      proposals: LoopProposal[];
      iterations: number;
    };
    // The dispatch handle is surfaced: it names the loaded agent + confirms it ran in the background.
    expect(out.agent.name).toBe("copy-tightener");
    expect(out.agent.background).toBe(true);
    // The dispatched loop actually EXECUTED behind the handle — real proposals, the generate() seam ran.
    expect(out.proposals.length).toBeGreaterThan(0);
    expect(out.iterations).toBe(out.proposals.length);
    expect(agent.generate).toHaveBeenCalled();
  });

  it("fails clearly when the named agent def does not exist (never silent)", async () => {
    const result = await run(
      {
        args: { goal: "x" },
        flags: { "eval-bar": "0.9", "max-tool-calls": "5", agent: "does-not-exist" },
      },
      makeCtx(dir, makeOfflineEchoAgent()),
    );
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    expect((result.output as { error: string }).error).toBe("agent-not-found");
  });
});
