/**
 * Additive coverage for the hardened SlashRegistry: the enforced "built-ins cannot be removed"
 * invariant (`registerStrict` + `BuiltinOverrideError`, `unregister` protecting built-ins), the
 * `has`/`listByRegister`/`help` introspection, and the new `/help` built-in command. The permissive
 * `register` (overwrite-anyway) keeps its exact prior behavior.
 */

import { describe, expect, it } from "vitest";
import {
  SlashRegistry,
  createSlashRegistry,
  helpSlashCommand,
  BuiltinOverrideError,
} from "../../src/console/slash-registry.js";
import type { ConsoleContext, SlashCommand } from "../../src/console/contracts.js";

const ctx: ConsoleContext = { sessionId: "s1", mode: "prompt", repoRoot: "/r" };

function userCmd(name: string, register: SlashCommand["register"] = "teach"): SlashCommand {
  return {
    name,
    register,
    source: "user",
    permission: "write",
    summary: `/${name} (${register})`,
    async run() {
      return { kind: "diff", text: "x" };
    },
  };
}

describe("SlashRegistry.registerStrict — built-ins cannot be shadowed (§39.1)", () => {
  it("a plugin/user command may NOT shadow a built-in name", () => {
    const reg = createSlashRegistry();
    expect(() => reg.registerStrict(userCmd("plan", "operate"))).toThrow(BuiltinOverrideError);
    // The original built-in is untouched.
    expect(reg.resolve("plan")!.source).toBe("builtin");
  });

  it("re-registering the SAME built-in (idempotent boot) is allowed", () => {
    const reg = createSlashRegistry();
    const sameBuiltin: SlashCommand = { ...reg.resolve("plan")!, summary: "reboot" };
    expect(() => reg.registerStrict(sameBuiltin)).not.toThrow();
    expect(reg.resolve("plan")!.summary).toBe("reboot");
  });

  it("a fresh name registers fine via registerStrict", () => {
    const reg = createSlashRegistry();
    reg.registerStrict(userCmd("my-custom"));
    expect(reg.has("my-custom")).toBe(true);
  });

  it("the permissive register still overwrites anything (prior behavior preserved)", () => {
    const reg = createSlashRegistry();
    reg.register(userCmd("plan", "operate")); // permissive: clobbers even a builtin.
    expect(reg.resolve("plan")!.source).toBe("user");
  });
});

describe("SlashRegistry.unregister — protects built-ins", () => {
  it("removes a non-built-in command", () => {
    const reg = new SlashRegistry();
    reg.register(userCmd("temp"));
    expect(reg.unregister("temp")).toBe(true);
    expect(reg.has("temp")).toBe(false);
  });

  it("refuses to remove a built-in (no-op false)", () => {
    const reg = createSlashRegistry();
    expect(reg.unregister("plan")).toBe(false);
    expect(reg.has("plan")).toBe(true);
  });

  it("returns false for an unknown name", () => {
    expect(new SlashRegistry().unregister("nope")).toBe(false);
  });
});

describe("SlashRegistry.help + /help command", () => {
  it("listByRegister returns sorted commands for a register", () => {
    const reg = createSlashRegistry();
    const inspect = reg.listByRegister("inspect").map((c) => c.name);
    expect(inspect).toContain("why");
    expect(inspect).toContain("help"); // /help is an inspect command.
    // sorted
    expect([...inspect]).toEqual([...inspect].sort((a, b) => a.localeCompare(b)));
  });

  it("help() groups by register and lists every command", () => {
    const reg = createSlashRegistry();
    const text = reg.help();
    expect(text).toMatch(/teach:/);
    expect(text).toMatch(/operate:/);
    expect(text).toMatch(/\/plan —/);
    expect(text).toMatch(/\/help —/);
  });

  it("createSlashRegistry registers a resolvable /help command", () => {
    const reg = createSlashRegistry();
    expect(reg.resolve("help")).toBeDefined();
    expect(reg.resolve("help")!.register).toBe("inspect");
    expect(reg.resolve("help")!.permission).toBe("read");
  });

  it("/help.run returns an InspectionResult carrying the help listing (read-only)", async () => {
    const reg = createSlashRegistry();
    const res = await reg.resolve("help")!.run("", ctx);
    expect("kind" in res).toBe(true);
    if ("kind" in res) {
      expect(res.kind).toBe("sources");
      expect(res.text).toMatch(/\/plan —/);
    }
  });

  it("helpSlashCommand reflects later contributions (bound to its registry)", async () => {
    const reg = new SlashRegistry();
    reg.register(helpSlashCommand(reg));
    reg.register(userCmd("late-add", "operate"));
    const res = await reg.resolve("help")!.run("", ctx);
    if ("kind" in res) expect(res.text).toMatch(/\/late-add —/);
  });
});
