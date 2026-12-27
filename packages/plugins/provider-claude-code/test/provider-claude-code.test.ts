/**
 * @ever-zero/provider-claude-code — creds-free tests for the CLI-shelling AgentProvider.
 *
 * EVERY test injects a fake `runCli` — no real `claude` process is ever spawned, no network, no
 * credential. We assert: the prompt→argv wiring (non-interactive print mode), stdout→`props.text`,
 * the streaming partial→final shape, every degrade arm (missing binary / non-zero exit / empty
 * stdout), the intent-text extraction, and the plugin shape (provides AgentProviderRef, singleton).
 */

import { describe, expect, it } from "vitest";
// Import the CANONICAL AgentProviderRef straight from @ever-zero/core — the token the KERNEL resolves
// (id `@ever-zero/core:agent-provider`). The regression below asserts the plugin provides under THIS token,
// not the vestigial `@ever-zero/plugin` `ever.agent` dual it used to import (which the kernel never resolves,
// so bare `0` stayed offline even after selecting Claude Code). Aliased so the bug can't hide behind
// the plugin's own re-export.
import { AgentProviderRef as CoreAgentProviderRef, isPlanNode } from "@ever-zero/core";
import plugin, {
  PLUGIN_NAME,
  CLI_COMMAND,
  CLAUDE_CODE_CONFIG,
  agentProvider,
  buildClaudeArgs,
  makeClaudeCodeAgent,
  intentTextOf,
  AgentProviderRef,
  type CliRunResult,
  type RunCli,
} from "../src/index.js";

/** A recording fake spawn: captures the (command, args) it was called with, returns a fixed result. */
function fakeRunCli(result: CliRunResult): { runCli: RunCli; calls: Array<{ command: string; args: readonly string[] }> } {
  const calls: Array<{ command: string; args: readonly string[] }> = [];
  const runCli: RunCli = async (command, args) => {
    calls.push({ command, args });
    return result;
  };
  return { runCli, calls };
}

/** Read the `props.text` off a synthesized Output's plan (the projection's first read). */
function planText(out: { plan?: unknown }): string {
  const plan = out.plan as { props?: { text?: unknown } } | undefined;
  return typeof plan?.props?.text === "string" ? plan.props.text : "";
}

describe("plugin shape", () => {
  it("provides the AgentProviderRef token (one winner per environment, §32)", () => {
    expect(plugin.name).toBe(PLUGIN_NAME);
    expect(plugin.provides).toHaveLength(1);
    expect(plugin.provides?.[0]?.ref).toBe(AgentProviderRef);
    expect(agentProvider.ref).toBe(AgentProviderRef);
    expect(agentProvider.lifetime).toBe("singleton");
    // REGRESSION (the "Claude Code selected but `0` stayed offline" bug): the provided token MUST be
    // the canonical @ever-zero/core one the kernel resolves — same object AND id `@ever-zero/core:agent-provider`
    // — never the vestigial `@ever-zero/plugin` `ever.agent` dual. Asserted against @ever-zero/core directly so a
    // wrong import in the plugin's own re-export can't make this pass tautologically.
    expect(agentProvider.ref).toBe(CoreAgentProviderRef);
    expect((agentProvider.ref as { id?: string }).id).toBe("@ever-zero/core:agent-provider");
    expect(typeof agentProvider.impl).toBe("function");
  });

  it("is constructible from an empty plugin context (no secret, no net)", () => {
    const impl = agentProvider.impl as (ctx: unknown) => unknown;
    const agent = impl({});
    expect(typeof (agent as { generate?: unknown }).generate).toBe("function");
    expect(typeof (agent as { stream?: unknown }).stream).toBe("function");
  });
});

describe("non-interactive invocation (prompt → argv wiring)", () => {
  it("builds `claude -p <prompt> --output-format text` with the prompt as a single arg", () => {
    const args = buildClaudeArgs("render the home page");
    expect(args).toEqual(["-p", "render the home page", "--output-format", "text"]);
    expect(CLAUDE_CODE_CONFIG.command).toBe("claude");
    expect(CLI_COMMAND).toBe("claude");
  });

  it("shells the binary with the extracted intent text as the prompt arg (never shell-interpolated)", async () => {
    const { runCli, calls } = fakeRunCli({ code: 0, stdout: "the answer", stderr: "" });
    const agent = makeClaudeCodeAgent(runCli);
    await agent.generate("write a haiku; rm -rf /");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.command).toBe("claude");
    // The whole hostile string is ONE argv token (no shell parsing) — no injection.
    expect(calls[0]!.args).toEqual(["-p", "write a haiku; rm -rf /", "--output-format", "text"]);
  });
});

describe("stdout → render-IR Output", () => {
  it("wraps the CLI's stdout verbatim as props.text (the projection reads it)", async () => {
    const { runCli } = fakeRunCli({ code: 0, stdout: "  Hello from Claude Code.\n", stderr: "" });
    const out = (await makeClaudeCodeAgent(runCli).generate("hi")) as { plan?: unknown; meta?: unknown };
    expect(isPlanNode(out.plan)).toBe(true);
    expect((out.plan as { type: string }).type).toBe("Text");
    expect(planText(out)).toBe("Hello from Claude Code."); // trimmed
    expect((out.meta as { cliAgent?: { degraded?: boolean } }).cliAgent?.degraded).toBe(false);
  });

  it("stamps a non-degraded provenance marker on a successful render", async () => {
    const { runCli } = fakeRunCli({ code: 0, stdout: "ok", stderr: "" });
    const out = (await makeClaudeCodeAgent(runCli).generate("hi")) as { meta?: { provenance?: unknown } };
    expect(Array.isArray(out.meta?.provenance)).toBe(true);
  });
});

describe("streaming — one-shot wrapped in partial → final", () => {
  it("emits exactly one partial then one final carrying the same Output", async () => {
    const { runCli } = fakeRunCli({ code: 0, stdout: "streamed answer", stderr: "" });
    const agent = makeClaudeCodeAgent(runCli);
    const deltas: Array<{ kind: string }> = [];
    for await (const d of agent.stream("hi")) deltas.push(d as { kind: string });
    expect(deltas.map((d) => d.kind)).toEqual(["partial", "final"]);
    const final = deltas[1] as { kind: "final"; output: { plan?: unknown } };
    expect(planText(final.output)).toBe("streamed answer");
  });
});

describe("degrade arms — never throw raw", () => {
  it("MISSING binary (ENOENT) → a degraded Output with an install hint", async () => {
    const { runCli } = fakeRunCli({
      code: null,
      stdout: "",
      stderr: "",
      error: { code: "ENOENT", message: "spawn claude ENOENT" },
    });
    const out = (await makeClaudeCodeAgent(runCli).generate("hi")) as { plan?: unknown; meta?: unknown };
    expect(isPlanNode(out.plan)).toBe(true);
    expect(planText(out)).toMatch(/not installed or not on PATH/);
    expect((out.meta as { cliAgent?: { reason?: string } }).cliAgent?.reason).toBe("missing");
  });

  it("NON-ZERO exit → a degraded Output carrying the stderr detail", async () => {
    const { runCli } = fakeRunCli({ code: 2, stdout: "", stderr: "auth required: run `claude login`" });
    const out = (await makeClaudeCodeAgent(runCli).generate("hi")) as { plan?: unknown; meta?: unknown };
    expect(planText(out)).toMatch(/exited with an error/);
    expect(planText(out)).toMatch(/auth required/);
    expect((out.meta as { cliAgent?: { reason?: string } }).cliAgent?.reason).toBe("exit");
  });

  it("EMPTY stdout (exit 0, no output) → a degraded 'no output' Output", async () => {
    const { runCli } = fakeRunCli({ code: 0, stdout: "   \n", stderr: "" });
    const out = (await makeClaudeCodeAgent(runCli).generate("hi")) as { plan?: unknown; meta?: unknown };
    expect(planText(out)).toMatch(/returned no output/);
    expect((out.meta as { cliAgent?: { reason?: string } }).cliAgent?.reason).toBe("empty");
  });

  it("a runCli that REJECTS degrades to 'missing' (defense-in-depth, never propagates)", async () => {
    const runCli: RunCli = async () => {
      throw new Error("unexpected");
    };
    const out = (await makeClaudeCodeAgent(runCli).generate("hi")) as { plan?: unknown };
    expect(isPlanNode((out as { plan?: unknown }).plan)).toBe(true);
    expect(planText(out as { plan?: unknown })).toMatch(/not installed or not on PATH/);
  });
});

describe("intent-text extraction (mirrors the offline floor)", () => {
  it("uses a bare string prompt verbatim (trimmed)", () => {
    expect(intentTextOf("  hello  ")).toBe("hello");
  });

  it("reads the structured prompt's intent.text / goal fields", () => {
    expect(intentTextOf({ intent: { verb: "fact", text: "the sky is blue" } })).toBe("the sky is blue");
    expect(intentTextOf({ intent: "raw intent" })).toBe("raw intent");
  });

  it("an empty/unreadable intent yields '' (the provider then runs with a clear placeholder prompt)", async () => {
    expect(intentTextOf({ intent: {} })).toBe("");
    const { runCli, calls } = fakeRunCli({ code: 0, stdout: "x", stderr: "" });
    await makeClaudeCodeAgent(runCli).generate({ intent: {} });
    // Empty intent → the placeholder prompt is passed so the CLI still gets a non-empty arg.
    expect(calls[0]!.args).toContain("(no prompt)");
  });
});
