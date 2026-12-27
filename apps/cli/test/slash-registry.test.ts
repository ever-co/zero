/**
 * SlashRegistry + built-in slash commands (§39.1, FR-009).
 *
 * Key invariant: a malformed `/name` is rejected WITH GUIDANCE — it NEVER falls through to a
 * free-text prompt. Built-ins span the four registers (teach/direct/inspect/operate); inspect
 * commands return an InspectionResult (read-only), the rest start a Turn.
 */

import { describe, expect, it } from "vitest";
import {
  SlashRegistry,
  createSlashRegistry,
  builtinSlashCommands,
} from "../src/console/slash-registry.js";
import { BUILTIN_SLASH_COMMANDS } from "../src/console/contracts.js";
import type { ConsoleContext, SlashCommand } from "../src/console/contracts.js";

const ctx: ConsoleContext = { sessionId: "sess-1", mode: "prompt", repoRoot: "/r" };

function fakeCmd(name: string): SlashCommand {
  return {
    name,
    register: "teach",
    source: "user",
    permission: "write",
    summary: `/${name}`,
    async run() {
      return { kind: "diff", text: "x" };
    },
  };
}

describe("SlashRegistry.parse — never falls through to free text", () => {
  const reg = createSlashRegistry();

  it("parses a known command and its args", () => {
    const r = reg.parse("/fact SF headcount is 200");
    expect(r).toEqual({ ok: true, name: "fact", args: "SF headcount is 200" });
  });

  it("parses a known command with no args", () => {
    expect(reg.parse("/clear")).toEqual({ ok: true, name: "clear", args: "" });
  });

  it("rejects input that does not start with '/'", () => {
    const r = reg.parse("just a sentence");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/must start with '\/'/);
  });

  it("rejects a bare slash with guidance", () => {
    const r = reg.parse("/");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/empty slash command/i);
  });

  it("rejects an unknown command with a /help hint (not a prompt fall-through)", () => {
    const r = reg.parse("/definitely-not-real do stuff");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/unknown command \/definitely-not-real/);
  });

  it("trims surrounding whitespace before parsing", () => {
    expect(reg.parse("   /why http://x   ")).toEqual({ ok: true, name: "why", args: "http://x" });
  });
});

describe("SlashRegistry — registration & resolution", () => {
  it("register + resolve + list round-trip", () => {
    const reg = new SlashRegistry();
    expect(reg.resolve("custom")).toBeUndefined();
    reg.register(fakeCmd("custom"));
    expect(reg.resolve("custom")?.name).toBe("custom");
    expect(reg.list().map((c) => c.name)).toContain("custom");
  });

  it("a later registration with the same name overrides the earlier one", () => {
    const reg = new SlashRegistry();
    reg.register({ ...fakeCmd("dup"), summary: "first" });
    reg.register({ ...fakeCmd("dup"), summary: "second" });
    expect(reg.resolve("dup")?.summary).toBe("second");
  });
});

describe("builtinSlashCommands — registers, permissions, run() shape (§39.1)", () => {
  const builtins = builtinSlashCommands();
  const byName = new Map(builtins.map((c) => [c.name, c]));

  it("includes every canonical built-in name across the four registers", () => {
    const expected = Object.values(BUILTIN_SLASH_COMMANDS).flat();
    for (const name of expected) {
      expect(byName.has(name), `missing builtin /${name}`).toBe(true);
    }
  });

  it("assigns inspect commands the read permission", () => {
    for (const name of BUILTIN_SLASH_COMMANDS.inspect) {
      expect(byName.get(name)!.permission).toBe("read");
      expect(byName.get(name)!.register).toBe("inspect");
    }
  });

  it("assigns /deploy the deploy permission and /preview the build permission", () => {
    expect(byName.get("deploy")!.permission).toBe("deploy");
    expect(byName.get("preview")!.permission).toBe("build");
  });

  it("v2: /eval is now an inspect command (read); /plan and /memory are writes", () => {
    expect(byName.get("eval")!.permission).toBe("read");
    expect(byName.get("eval")!.register).toBe("inspect");
    expect(byName.get("plan")!.permission).toBe("write");
    expect(byName.get("memory")!.permission).toBe("write");
  });

  it("v2: the Operate group includes the agentic-console primitives /plan, /agents, /rewind", () => {
    for (const name of ["plan", "agents", "rewind"]) {
      expect(byName.has(name), `missing operate /${name}`).toBe(true);
      expect(byName.get(name)!.register).toBe("operate");
    }
  });

  it("teach commands carry the write permission", () => {
    for (const name of BUILTIN_SLASH_COMMANDS.teach) {
      expect(byName.get(name)!.permission).toBe("write");
    }
  });

  it("an inspect command's run() returns an InspectionResult (read-only)", async () => {
    const res = await byName.get("why")!.run("http://x", ctx);
    expect("kind" in res && res.kind).toBe("why");
  });

  it("/undo (inspect) reports its kind as diff", async () => {
    const res = await byName.get("undo")!.run("", ctx);
    expect("kind" in res && res.kind).toBe("diff");
  });

  it("a teach command's run() starts a Turn carrying the slash prompt", async () => {
    const res = await byName.get("fact")!.run("SF headcount is 200", ctx);
    expect("status" in res).toBe(true);
    if ("status" in res) {
      expect(res.sessionId).toBe(ctx.sessionId);
      expect(res.prompt).toEqual({ kind: "slash", name: "fact", args: "SF headcount is 200" });
    }
  });
});
