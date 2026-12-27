/**
 * @ever-zero/provider-claude-code — an {@link AgentProvider} that shells a locally-installed Claude Code
 * CLI (`claude`) in non-interactive print mode, so bare `0` can use a model the developer ALREADY has
 * on their machine WITHOUT any Ever Zero-side API key ("detect locally installed Claude Code and
 * use it via an Ever Zero plugin" gap).
 *
 * It PROVIDES the same `AgentProviderRef` token every other provider does (EXACTLY ONE AgentProvider
 * wins per environment, §32) — selecting this provider by token replaces the default with NO edit to
 * @ever-zero/core or any other plugin (additive). The model is one config field of the Agent, never the
 * contract (Principle 2): the provider extracts the prompt's intent, runs `claude` once, and wraps
 * stdout as the SAME render-IR `Output` the offline floor emits, so the projection/console read it.
 *
 * NON-INTERACTIVE INVOCATION: `claude -p "<prompt>" --output-format text` (verified against
 * `claude --help`: `-p`/`--print` = "Print response and exit (useful for non-interactive)";
 * `--output-format text` = plain text on stdout). The prompt is passed as an ARGUMENT (never
 * shell-interpolated), so a hostile intent cannot inject a shell command.
 *
 * CREDS-FREE + OSS-safe (Principle 9): a local CLI is a pure local process — the manifest declares
 * `needs: { net: [], secrets: [] }`. The `claude` binary owns its OWN auth out-of-band (its login /
 * `ANTHROPIC_API_KEY`); Ever Zero references no secret and opens no socket. With the binary absent the
 * provider degrades to a clear, schema-valid notice — it never throws raw.
 */

import { definePlugin } from "@ever-zero/plugin";
// CRITICAL: import the AgentProviderRef the KERNEL actually resolves — `@ever-zero/core`'s token
// (id `@ever-zero/core:agent-provider`). `@ever-zero/plugin` ALSO exports an `AgentProviderRef`, but that is the
// VESTIGIAL `ever.agent` dual (see @ever-zero/plugin tokens.ts) the kernel does NOT resolve. Providing under
// the wrong token id silently bound this agent where nothing reads it → bare `0` stayed on the offline
// floor even after the user selected Claude Code. Every working provider (ai-sdk/local/openrouter) uses
// the `@ever-zero/core` token; this one must too.
import { AgentProviderRef } from "@ever-zero/core";
import type { ProviderRegistration, PluginContext } from "@ever-zero/plugin";
import { CliAgent, type CliAgentConfig, type RunCli } from "./cli-agent.js";
import { defaultRunCli } from "./run-cli.js";

/** This package's name (the catalog alias `claude-code` resolves to it). */
export const PLUGIN_NAME = "@ever-zero/provider-claude-code";

/** The executable looked up on PATH. */
export const CLI_COMMAND = "claude";

/**
 * The non-interactive print-mode argv for a one-shot prompt:
 *   `claude -p <prompt> --output-format text`
 * `-p`/`--print` makes `claude` print the response and exit (its documented non-interactive mode);
 * `--output-format text` yields plain text on stdout (no JSON envelope to parse). The prompt is a
 * single ARGV element — never interpolated into a shell string (no injection surface).
 */
export function buildClaudeArgs(promptText: string): readonly string[] {
  return ["-p", promptText, "--output-format", "text"];
}

/** The Claude Code CLI config: the binary, its label, and the one-shot print argv builder. */
export const CLAUDE_CODE_CONFIG: CliAgentConfig = {
  command: CLI_COMMAND,
  label: "Claude Code",
  buildArgs: buildClaudeArgs,
};

/**
 * Build the {@link CliAgent} for Claude Code. The spawn seam (`runCli`) defaults to the real
 * `execFile`-backed {@link defaultRunCli}; a host/test may inject a fake to avoid spawning a process.
 */
export function makeClaudeCodeAgent(runCli: RunCli = defaultRunCli): CliAgent {
  return new CliAgent({ config: CLAUDE_CODE_CONFIG, runCli });
}

/**
 * The single `provides` entry: the AgentProvider token → the CLI-backed agent. One winner per
 * environment (§32); selecting this provider replaces the default with no core edit. Singleton: the
 * agent holds only its (stateless) config + the spawn seam, so one instance serves every turn.
 */
export const agentProvider: ProviderRegistration = {
  ref: AgentProviderRef,
  // The plugin context carries no spawn override in normal boot, so the real `defaultRunCli` is used;
  // the `ctx` is accepted for parity with the factory signature (a future host could thread one).
  impl: (_ctx: PluginContext) => makeClaudeCodeAgent(),
  lifetime: "singleton",
};

/**
 * The plugin value the kernel discovers + loads. `provides` the AgentProvider token; the manifest
 * `needs` (NO net, NO secrets) is declared in package.json `ever`.
 */
export const plugin = definePlugin({
  name: PLUGIN_NAME,
  provides: [agentProvider],
});

export default plugin;

// --- Public re-exports (config/wiring surface for hosts + tests) ---
export { CliAgent, intentTextOf, degradedOutput, CLI_PROVENANCE_SOURCE } from "./cli-agent.js";
export type { CliAgentConfig, CliAgentDeps, CliRunResult, RunCli } from "./cli-agent.js";
export { defaultRunCli } from "./run-cli.js";
export { AgentProviderRef } from "@ever-zero/core";

/** Package version marker (pre-alpha), parity with sibling @ever-zero/* packages. */
export const VERSION = "0.1.0";
