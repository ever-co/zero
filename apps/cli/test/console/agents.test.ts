/**
 * `.ever/agents/<name>.md` defs validate against agent-def.schema.json; each agent carries its own
 * context window + a SCOPED tool set; an agent cannot touch an ungranted seam; a background agent is
 * dispatchable without blocking (T016, FR-016/-017/-018, NFR-004).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { SubAgentRegistry, AgentDefError, agentMayUse } from "../../src/console/agents/registry.js";
import { dispatchAgent, assertScopedTool } from "../../src/console/agents/dispatch.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";
import type { LoopBudget } from "../../src/contracts.js";

const EVAL_SWEEPER = [
  "---",
  "name: eval-sweeper",
  'description: "Run the golden evals; scoped to eval + why."',
  "tools: [eval, why]",
  "context: separate",
  "background: true",
  "---",
  "",
  "# eval-sweeper",
  "",
].join("\n");

const budget: LoopBudget = { evalBar: 0.8, toolCallCeiling: 10 };

describe("sub-agents (.ever/agents/) (FR-016/-017/-018, NFR-004)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await fs.mkdir(path.join(dir, ".ever", "agents"), { recursive: true });
    await fs.writeFile(path.join(dir, ".ever", "agents", "eval-sweeper.md"), EVAL_SWEEPER, "utf8");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("loads + validates a def against the schema; carries its own context + scoped tools", async () => {
    const reg = new SubAgentRegistry(dir);
    const def = await reg.load("eval-sweeper");
    expect(def.name).toBe("eval-sweeper");
    expect(def.context).toBe("separate"); // own context window.
    expect(def.tools).toEqual(["eval", "why"]); // scoped tool set.
    expect(def.background).toBe(true);
  });

  it("rejects a def that violates the schema (missing required `tools`)", async () => {
    await fs.writeFile(
      path.join(dir, ".ever", "agents", "broken.md"),
      "---\nname: broken\ndescription: nope\n---\n",
      "utf8",
    );
    const reg = new SubAgentRegistry(dir);
    await expect(reg.load("broken")).rejects.toBeInstanceOf(AgentDefError);
  });

  it("an agent CANNOT touch a seam its scope does not grant (FR-018, NFR-004)", async () => {
    const reg = new SubAgentRegistry(dir);
    const def = await reg.load("eval-sweeper");
    expect(agentMayUse(def, "eval")).toBe(true);
    expect(agentMayUse(def, "deploy")).toBe(false);
    expect(() => assertScopedTool(def, "deploy")).toThrow(/outside the agent's scoped set/i);
  });

  it("a background agent dispatches without blocking the console (FR-017)", async () => {
    const reg = new SubAgentRegistry(dir);
    const def = await reg.load("eval-sweeper");
    let ran = false;
    const dispatch = dispatchAgent(def, {
      budget,
      run: async () => {
        ran = true;
        return { stopped: false };
      },
    });
    expect(dispatch.background).toBe(true); // returned immediately, not blocked.
    await dispatch.done;
    expect(ran).toBe(true);
  });

  it("list returns every valid def, deterministically", async () => {
    const reg = new SubAgentRegistry(dir);
    const defs = await reg.list();
    expect(defs.map((d) => d.name)).toEqual(["eval-sweeper"]);
  });

  it("sub-agent isolation is CONFIGURABLE per agent — a def may declare `shared` (scoped-prompt) too", async () => {
    // RESOLVED: each .ever/agents/<name> def chooses its isolation. `separate` (own context window) is
    // the default, but `shared` (a scoped prompt over the same data repo) is equally valid — the
    // registry honors whichever the def declares, per-agent.
    const SHARED = [
      "---",
      "name: scoped-helper",
      'description: "A scoped-prompt helper sharing the console context."',
      "tools: [why]",
      "context: shared",
      "---",
      "",
      "# scoped-helper",
      "",
    ].join("\n");
    await fs.writeFile(path.join(dir, ".ever", "agents", "scoped-helper.md"), SHARED, "utf8");
    const reg = new SubAgentRegistry(dir);
    const shared = await reg.load("scoped-helper");
    const separate = await reg.load("eval-sweeper");
    expect(shared.context).toBe("shared"); // per-agent choice honored
    expect(separate.context).toBe("separate"); // the other agent keeps its own choice
    // a `shared` agent still enforces its scoped tool set (least privilege regardless of context mode).
    expect(agentMayUse(shared, "why")).toBe(true);
    expect(agentMayUse(shared, "deploy")).toBe(false);
  });
});
