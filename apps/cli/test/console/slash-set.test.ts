/**
 * The v2 grouped slash-command set is registered and grouped by purpose (Teach / Direct / Inspect /
 * Operate), including the new Operate entries /plan, /agents, /rewind plus /mcp__<server>__<prompt>,
 * and /memory maps to the memory verb (T022, FR-027).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { createSlashRegistry, v2SlashCommandSet } from "../../src/console/slash-registry.js";
import { registerMcpPrompts, discoverMcpPrompts } from "../../src/console/commands/mcp-prompts.js";
import {
  discoverUserCommands,
  registerUserCommands,
} from "../../src/console/commands/user-commands.js";
import type { ConsoleContext, SlashCommand } from "../../src/console/contracts.js";
import { makeFakeMcpServer, makeTmpDir, rmTmpDir } from "../fakes.js";

/** A Skill-contributed slash command (a curated named prompt the Skills surface registers). */
function skillCmd(name: string): SlashCommand {
  return {
    name,
    register: "direct",
    source: "user", // Skill commands register as a dynamic (user-class) contribution alongside built-ins.
    permission: "write",
    summary: `/${name} (from a Skill)`,
    async run() {
      return { kind: "diff", text: `skill:${name}` };
    },
  };
}

describe("v2 grouped slash set (FR-027, §39.1)", () => {
  it("groups commands by purpose and includes the new Operate primitives", () => {
    const set = v2SlashCommandSet();
    expect(set.operate).toContain("/plan");
    expect(set.operate).toContain("/agents");
    expect(set.operate).toContain("/rewind");
    expect(set.inspect).toContain("/eval");
    expect(set.inspect).toContain("/review");
    expect(set.inspect).toContain("/usage");
    expect(set.teach).toContain("/fact");
    expect(set.direct).toContain("/goal");
  });

  it("the registry resolves the new operate commands and /memory", () => {
    const reg = createSlashRegistry();
    for (const name of ["plan", "agents", "rewind", "memory"]) {
      expect(reg.resolve(name), `missing /${name}`).toBeDefined();
    }
  });

  it("the set carries discovered MCP prompts alongside built-in groups", async () => {
    const cmds = await discoverMcpPrompts([makeFakeMcpServer("ever", ["expose_graphql"])]);
    const set = v2SlashCommandSet(cmds);
    expect(set.mcp.map((m) => m.slash)).toContain("/mcp__ever__expose_graphql");
    const reg = createSlashRegistry();
    registerMcpPrompts(reg, cmds);
    expect(reg.resolve("mcp__ever__expose_graphql")).toBeDefined();
  });

  describe("custom-commands-vs-Skills", () => {
    // RESOLVED: `.ever/commands/*.md` raw-prompt user commands SHIP, additively, alongside
    // Skill-provided commands AND the built-in v2 set. A user command and a Skill command BOTH resolve
    // through the same registry as the built-ins; precedence on a clash is built-in > Skill > user.
    let dir: string;
    const ctx: ConsoleContext = { sessionId: "s1", mode: "prompt", repoRoot: "/r" };

    beforeEach(async () => {
      dir = await makeTmpDir();
      await fs.mkdir(path.join(dir, ".ever", "commands"), { recursive: true });
    });
    afterEach(async () => {
      await rmTmpDir(dir);
    });

    it("a user `.ever/commands/freshen.md` AND a Skill command AND a built-in all coexist + resolve", async () => {
      // A user-defined raw-prompt command: optional front-matter, the BODY is the raw prompt.
      await fs.writeFile(
        path.join(dir, ".ever", "commands", "freshen.md"),
        "---\nsummary: Refresh stale facts\n---\nReview every fact and refresh anything stale.\n",
        "utf8",
      );

      const reg = createSlashRegistry();
      // A Skill-contributed command registers alongside the built-ins (the curated named-prompt unit).
      reg.register(skillCmd("summarize"));

      // Discover + register the user `.ever/commands/` commands.
      const userCmds = await discoverUserCommands(dir);
      expect(userCmds.map((c) => c.name)).toContain("freshen");
      expect(userCmds.find((c) => c.name === "freshen")!.body).toMatch(/refresh anything stale/i);
      const registered = registerUserCommands(reg, userCmds);
      expect(registered).toContain("freshen");

      // The COLLAPSE/coexistence assertion: a user command resolves...
      const freshen = reg.resolve("freshen");
      expect(freshen, "user `.ever/commands/freshen.md` must resolve").toBeDefined();
      expect(freshen!.source).toBe("user");

      // ...a Skill-contributed command resolves...
      expect(reg.resolve("summarize"), "Skill-contributed command must resolve").toBeDefined();

      // ...AND a built-in still resolves (all three sources coexist in the one registry).
      expect(reg.resolve("plan"), "built-in /plan must still resolve").toBeDefined();
      expect(reg.resolve("plan")!.source).toBe("builtin");

      // The user command runs its raw prompt body (bare context → side-effect-free Turn, honest).
      const res = await freshen!.run("", ctx);
      expect("status" in res).toBe(true);
    });

    it("precedence built-in > Skill > user: a user file may NOT shadow a built-in; Skill wins over a user file", async () => {
      // Two user files that COLLIDE with a built-in (`plan`) and with a Skill command (`summarize`).
      await fs.writeFile(
        path.join(dir, ".ever", "commands", "plan.md"),
        "I am a user override of plan.\n",
        "utf8",
      );
      await fs.writeFile(
        path.join(dir, ".ever", "commands", "summarize.md"),
        "I am a user summarize.\n",
        "utf8",
      );

      const reg = createSlashRegistry();
      reg.register(skillCmd("summarize")); // the Skill command claims `summarize` first.

      registerUserCommands(reg, await discoverUserCommands(dir));

      // built-in wins: the user `plan.md` never shadows the protected built-in.
      expect(reg.resolve("plan")!.source).toBe("builtin");
      // Skill wins over the user file of the same name.
      expect(reg.resolve("summarize")!.summary).toMatch(/from a Skill/);
    });
  });
});
