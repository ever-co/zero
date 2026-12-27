/**
 * @ever-zero/provider-codex — creds-free tests for the CLI-shelling AgentProvider.
 *
 * EVERY test injects a fake `runCli` — no real `codex` process is ever spawned, no network, no
 * credential. We assert: the prompt→argv wiring (`codex exec <prompt>`), stdout→`props.text`, the
 * streaming partial→final shape, every degrade arm (missing binary / non-zero exit / empty stdout),
 * the intent-text extraction, and the plugin shape (provides AgentProviderRef, singleton).
 */

import { describe, expect, it } from "vitest";
// Canonical kernel-resolved token (id `@ever-zero/core:agent-provider`) — see the regression assertion below.
import { AgentProviderRef as CoreAgentProviderRef, isPlanNode } from "@ever-zero/core";
import plugin, {
  PLUGIN_NAME,
  CLI_COMMAND,
  CODEX_CONFIG,
  agentProvider,
  buildCodexArgs,
  makeCodexAgent,
  intentTextOf,
  AgentProviderRef,
  type CliRunResult,
  type RunCli,
} from "../src/index.js";

function fakeRunCli(result: CliRunResult): { runCli: RunCli; calls: Array<{ command: string; args: readonly string[] }> } {
  const calls: Array<{ command: string; args: readonly string[] }> = [];
  const runCli: RunCli = async (command, args) => {
    calls.push({ command, args });
    return result;
  };
  return { runCli, calls };
}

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
    // REGRESSION (the "provider selected but `0` stayed offline" bug): must provide under the canonical
    // @ever-zero/core token the kernel resolves (id `@ever-zero/core:agent-provider`), never the vestigial
    // `@ever-zero/plugin` `ever.agent` dual. Asserted against @ever-zero/core directly.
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
  it("builds `codex exec <prompt>` with the prompt as a single arg", () => {
    const args = buildCodexArgs("render the home page");
    expect(args).toEqual(["exec", "render the home page"]);
    expect(CODEX_CONFIG.command).toBe("codex");
    expect(CLI_COMMAND).toBe("codex");
  });

  it("shells the binary with the extracted intent text as the prompt arg (never shell-interpolated)", async () => {
    const { runCli, calls } = fakeRunCli({ code: 0, stdout: "the answer", stderr: "" });
    const agent = makeCodexAgent(runCli);
    await agent.generate("write a haiku; rm -rf /");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.command).toBe("codex");
    expect(calls[0]!.args).toEqual(["exec", "write a haiku; rm -rf /"]);
  });
});

describe("stdout → render-IR Output", () => {
  it("wraps the CLI's stdout verbatim as props.text (the projection reads it)", async () => {
    const { runCli } = fakeRunCli({ code: 0, stdout: "  Hello from Codex.\n", stderr: "" });
    const out = (await makeCodexAgent(runCli).generate("hi")) as { plan?: unknown; meta?: unknown };
    expect(isPlanNode(out.plan)).toBe(true);
    expect((out.plan as { type: string }).type).toBe("Text");
    expect(planText(out)).toBe("Hello from Codex."); // trimmed
    expect((out.meta as { cliAgent?: { degraded?: boolean } }).cliAgent?.degraded).toBe(false);
  });
});

describe("streaming — one-shot wrapped in partial → final", () => {
  it("emits exactly one partial then one final carrying the same Output", async () => {
    const { runCli } = fakeRunCli({ code: 0, stdout: "streamed answer", stderr: "" });
    const agent = makeCodexAgent(runCli);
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
      error: { code: "ENOENT", message: "spawn codex ENOENT" },
    });
    const out = (await makeCodexAgent(runCli).generate("hi")) as { plan?: unknown; meta?: unknown };
    expect(isPlanNode(out.plan)).toBe(true);
    expect(planText(out)).toMatch(/not installed or not on PATH/);
    expect((out.meta as { cliAgent?: { reason?: string } }).cliAgent?.reason).toBe("missing");
  });

  it("NON-ZERO exit → a degraded Output carrying the stderr detail", async () => {
    const { runCli } = fakeRunCli({ code: 1, stdout: "", stderr: "not logged in" });
    const out = (await makeCodexAgent(runCli).generate("hi")) as { plan?: unknown; meta?: unknown };
    expect(planText(out)).toMatch(/exited with an error/);
    expect(planText(out)).toMatch(/not logged in/);
    expect((out.meta as { cliAgent?: { reason?: string } }).cliAgent?.reason).toBe("exit");
  });

  it("EMPTY stdout (exit 0, no output) → a degraded 'no output' Output", async () => {
    const { runCli } = fakeRunCli({ code: 0, stdout: "", stderr: "" });
    const out = (await makeCodexAgent(runCli).generate("hi")) as { plan?: unknown; meta?: unknown };
    expect(planText(out)).toMatch(/returned no output/);
    expect((out.meta as { cliAgent?: { reason?: string } }).cliAgent?.reason).toBe("empty");
  });
});

describe("intent-text extraction (mirrors the offline floor)", () => {
  it("uses a bare string prompt verbatim (trimmed)", () => {
    expect(intentTextOf("  hello  ")).toBe("hello");
  });

  it("reads the structured prompt's intent.text / goal fields", () => {
    expect(intentTextOf({ intent: { verb: "fact", text: "the sky is blue" } })).toBe("the sky is blue");
  });
});
