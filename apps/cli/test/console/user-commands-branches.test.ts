/**
 * console/commands/user-commands — the branches the existing `slash-set` suite does NOT reach
 * (FR-018, §39.1). All pure / creds-free (tmp `.ever/commands/` dirs + a
 * real `SlashRegistry`); no network, no model.
 *
 * Covers:
 *   - `parseFrontMatter`: no-fence (all body), quoted-value stripping, `key:`-less + blank-key skips;
 *   - `registerOf` / `permissionOf` front-matter narrowing (valid value vs fall-back to direct/write);
 *   - `userCommandFromFile`: the default summary when neither `summary` nor `description` is declared;
 *   - `userCommandToSlashCommand.run`: args appended to the body, AND the wired-`dispatch` path
 *     (a real `runTurn` is invoked) vs the bare-context side-effect-free fallback;
 *   - `registerUserCommands`: the `overwrite` path (a user file CAN replace a non-built-in claim) and
 *     a non-`BuiltinOverrideError` re-throw bubbling out;
 *   - `discoverUserCommands`: a MISSING `.ever/commands/` dir → `[]` (the common case);
 *   - `loadUserCommands`: the one-call discover+register convenience over a real dir.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import {
  parseFrontMatter,
  userCommandFromFile,
  userCommandToSlashCommand,
  registerUserCommands,
  discoverUserCommands,
  loadUserCommands,
  type UserCommand,
} from "../../src/console/commands/user-commands.js";
import { SlashRegistry } from "../../src/console/slash-registry.js";
import type { ConsoleContext, SlashCommand, Turn, UserInput } from "../../src/console/contracts.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

describe("parseFrontMatter — branch coverage (pure)", () => {
  it("a file with NO front-matter fence is treated as all-body (trimmed)", () => {
    const { meta, body } = parseFrontMatter("  Just a raw prompt body.  \n");
    expect(meta).toEqual({});
    expect(body).toBe("Just a raw prompt body.");
  });

  it("strips a single pair of surrounding double OR single quotes from a value", () => {
    const { meta } = parseFrontMatter('---\nsummary: "Quoted summary"\nregister: \'inspect\'\n---\nbody\n');
    expect(meta["summary"]).toBe("Quoted summary");
    expect(meta["register"]).toBe("inspect");
  });

  it("skips lines with no colon and lines whose key is blank (`: value`)", () => {
    const { meta, body } = parseFrontMatter("---\nnocolon line\n: blankkey\nreal: kept\n---\nthe body\n");
    expect(meta).toEqual({ real: "kept" });
    expect(body).toBe("the body");
  });
});

describe("userCommandFromFile — narrowing + default summary (pure)", () => {
  it("falls back register→direct + permission→write for unknown front-matter values", () => {
    const cmd = userCommandFromFile(
      path.join(".ever", "commands", "x.md"),
      "---\nregister: bogus\npermission: superuser\n---\nbody\n",
    );
    expect(cmd.register).toBe("direct");
    expect(cmd.permission).toBe("write");
  });

  it("honors a valid register + permission from front-matter", () => {
    const cmd = userCommandFromFile(
      path.join(".ever", "commands", "x.md"),
      "---\nregister: operate\npermission: deploy\n---\nbody\n",
    );
    expect(cmd.register).toBe("operate");
    expect(cmd.permission).toBe("deploy");
  });

  it("synthesizes a default summary when neither summary nor description is declared", () => {
    const cmd = userCommandFromFile(path.join(".ever", "commands", "freshen.md"), "raw body, no front-matter\n");
    expect(cmd.summary).toMatch(/^\/freshen \(user command from/);
    expect(cmd.name).toBe("freshen");
    expect(cmd.body).toBe("raw body, no front-matter");
  });

  it("prefers `description` when `summary` is absent", () => {
    const cmd = userCommandFromFile(
      path.join(".ever", "commands", "x.md"),
      "---\ndescription: From description\n---\nbody\n",
    );
    expect(cmd.summary).toBe("From description");
  });
});

describe("userCommandToSlashCommand.run — dispatch vs bare-context (pure)", () => {
  const base: UserCommand = {
    name: "freshen",
    body: "Refresh every stale fact.",
    register: "direct",
    permission: "write",
    summary: "Refresh stale facts",
    file: "/r/.ever/commands/freshen.md",
    source: "user-commands-dir",
  };

  it("appends trailing args to the body and drives a REAL turn when dispatch is wired", async () => {
    let captured: UserInput | undefined;
    const wiredTurn: Turn = {
      id: "t1",
      sessionId: "s1",
      prompt: { kind: "prompt", text: "x" },
      edits: [],
      status: "applied",
      startedAt: "now",
      endedAt: "now",
    };
    const ctx = {
      sessionId: "s1",
      mode: "prompt",
      repoRoot: "/r",
      dispatch: {
        async runTurn(input: UserInput): Promise<Turn> {
          captured = input;
          return wiredTurn;
        },
        help: () => "",
        transcript: () => [],
      },
    } as unknown as ConsoleContext;

    const cmd = userCommandToSlashCommand(base);
    const res = await cmd.run("focus on pricing", ctx);
    expect(res).toBe(wiredTurn); // the wired dispatch result is returned verbatim
    // The reusable named prompt = body + the trailing args appended.
    expect(captured?.kind).toBe("prompt");
    expect((captured as { text: string }).text).toBe("Refresh every stale fact.\n\nfocus on pricing");
  });

  it("with NO dispatch, returns a side-effect-free applied Turn carrying the slash prompt + args", async () => {
    const ctx: ConsoleContext = { sessionId: "s9", mode: "prompt", repoRoot: "/r" };
    const cmd = userCommandToSlashCommand(base);
    const res = (await cmd.run("", ctx)) as Turn;
    expect(res.status).toBe("applied");
    expect(res.edits).toEqual([]);
    expect(res.sessionId).toBe("s9");
    expect(res.prompt).toMatchObject({ kind: "slash", name: "freshen" });
  });
});

describe("registerUserCommands — overwrite + re-throw branches", () => {
  function nonBuiltin(name: string): SlashCommand {
    // A non-protected, already-registered command (e.g. a Skill/plugin claim) the user file collides with.
    return {
      name,
      register: "direct",
      source: "skill",
      permission: "read",
      summary: "from a Skill",
      async run() {
        return {} as Turn;
      },
    };
  }

  it("skips a user file whose name is already claimed (default), but REPLACES it with overwrite:true", () => {
    const skillCmd = nonBuiltin("summarize");
    const userCmd: UserCommand = {
      name: "summarize",
      body: "user summarize body",
      register: "direct",
      permission: "write",
      summary: "user summarize",
      file: "/r/.ever/commands/summarize.md",
      source: "user-commands-dir",
    };

    // Default: the existing (Skill) claim wins → the user file is skipped.
    const reg1 = new SlashRegistry();
    reg1.register(skillCmd);
    expect(registerUserCommands(reg1, [userCmd])).toEqual([]);
    expect(reg1.resolve("summarize")!.source).toBe("skill");

    // overwrite:true → the user file replaces the non-built-in claim.
    const reg2 = new SlashRegistry();
    reg2.register(skillCmd);
    expect(registerUserCommands(reg2, [userCmd], { overwrite: true })).toEqual(["summarize"]);
    expect(reg2.resolve("summarize")!.source).toBe("user");
  });

  it("re-throws a non-BuiltinOverrideError from registerStrict (overwrite cannot swallow a real bug)", () => {
    const reg = new SlashRegistry();
    // Force registerStrict to throw something OTHER than BuiltinOverrideError.
    (reg as unknown as { registerStrict: () => never }).registerStrict = () => {
      throw new TypeError("boom");
    };
    const userCmd: UserCommand = {
      name: "x",
      body: "b",
      register: "direct",
      permission: "write",
      summary: "s",
      file: "/r/.ever/commands/x.md",
      source: "user-commands-dir",
    };
    expect(() => registerUserCommands(reg, [userCmd], { overwrite: true })).toThrow(/boom/);
  });
});

describe("discoverUserCommands + loadUserCommands — filesystem branches", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("a MISSING .ever/commands/ directory yields [] (no user commands is not an error)", async () => {
    const cmds = await discoverUserCommands(dir); // dir exists but has no .ever/commands
    expect(cmds).toEqual([]);
  });

  it("loadUserCommands discovers + registers .ever/commands/*.md in one call onto a real registry", async () => {
    const cmdDir = path.join(dir, ".ever", "commands");
    await fs.mkdir(cmdDir, { recursive: true });
    await fs.writeFile(path.join(cmdDir, "freshen.md"), "Refresh stale facts.\n", "utf8");
    await fs.writeFile(path.join(cmdDir, "zeta.md"), "---\nregister: inspect\n---\nzeta body\n", "utf8");
    // A non-.md file must be ignored by the discover filter.
    await fs.writeFile(path.join(cmdDir, "notes.txt"), "ignore me", "utf8");

    const reg = new SlashRegistry();
    const registered = await loadUserCommands(reg, dir);
    // Deterministic, sorted by name; only the two .md files registered.
    expect(registered).toEqual(["freshen", "zeta"]);
    expect(reg.resolve("freshen")!.source).toBe("user");
    expect(reg.resolve("zeta")!.register).toBe("inspect");
  });
});
