/**
 * @ever-zero/provider-codex — an {@link AgentProvider} that shells a locally-installed Codex CLI
 * (`codex exec`) in non-interactive mode, so bare `0` can use a model the developer ALREADY has on
 * their machine WITHOUT any Ever Zero-side API key ("detect locally installed … Codex … use it
 * via an Ever Zero plugin" gap).
 *
 * It PROVIDES the same `AgentProviderRef` token every other provider does (EXACTLY ONE AgentProvider
 * wins per environment, §32) — selecting this provider by token replaces the default with NO edit to
 * @ever-zero/core or any other plugin (additive). The model is one config field of the Agent, never the
 * contract (Principle 2): the provider extracts the prompt's intent, runs `codex exec` once, and wraps
 * stdout as the SAME render-IR `Output` the offline floor emits, so the projection/console read it.
 *
 * NON-INTERACTIVE INVOCATION: `codex exec "<prompt>"`. Codex's `exec` subcommand is its documented
 * non-interactive ("headless") run mode (the interactive TUI is the bare `codex`). The prompt is passed
 * as an ARGUMENT (never shell-interpolated), so a hostile intent cannot inject a shell command.
 * NOTE: the exact `exec` flag set was NOT verifiable on this machine (no `codex` on PATH); `codex exec
 * <prompt>` is the documented one-shot form — see the package README's "Invocation" note.
 *
 * CREDS-FREE + OSS-safe (Principle 9): a local CLI is a pure local process — the manifest declares
 * `needs: { net: [], secrets: [] }`. The `codex` binary owns its OWN auth out-of-band; Ever Zero references
 * no secret and opens no socket. With the binary absent the provider degrades to a clear, schema-valid
 * notice — it never throws raw.
 */

import { definePlugin } from "@ever-zero/plugin";
// CRITICAL: import the AgentProviderRef the KERNEL actually resolves — `@ever-zero/core`'s token
// (id `@ever-zero/core:agent-provider`). `@ever-zero/plugin`'s `AgentProviderRef` is the VESTIGIAL `ever.agent`
// dual the kernel does NOT resolve; providing under it leaves the agent unresolved → offline floor.
// Every working provider uses the `@ever-zero/core` token; this one must too.
import { AgentProviderRef } from "@ever-zero/core";
import type { ProviderRegistration, PluginContext } from "@ever-zero/plugin";
import { CliAgent, type CliAgentConfig, type RunCli } from "./cli-agent.js";
import { defaultRunCli } from "./run-cli.js";

/** This package's name (the catalog alias `codex` resolves to it). */
export const PLUGIN_NAME = "@ever-zero/provider-codex";

/** The executable looked up on PATH. */
export const CLI_COMMAND = "codex";

/**
 * The non-interactive argv for a one-shot prompt:
 *   `codex exec <prompt>`
 * The `exec` subcommand runs Codex non-interactively (its headless mode); the prompt is a single ARGV
 * element — never interpolated into a shell string (no injection surface).
 */
export function buildCodexArgs(promptText: string): readonly string[] {
  return ["exec", promptText];
}

/** The Codex CLI config: the binary, its label, and the one-shot `exec` argv builder. */
export const CODEX_CONFIG: CliAgentConfig = {
  command: CLI_COMMAND,
  label: "Codex",
  buildArgs: buildCodexArgs,
};

/**
 * Build the {@link CliAgent} for Codex. The spawn seam (`runCli`) defaults to the real
 * `execFile`-backed {@link defaultRunCli}; a host/test may inject a fake to avoid spawning a process.
 */
export function makeCodexAgent(runCli: RunCli = defaultRunCli): CliAgent {
  return new CliAgent({ config: CODEX_CONFIG, runCli });
}

/**
 * The single `provides` entry: the AgentProvider token → the CLI-backed agent. One winner per
 * environment (§32); selecting this provider replaces the default with no core edit. Singleton: the
 * agent holds only its (stateless) config + the spawn seam, so one instance serves every turn.
 */
export const agentProvider: ProviderRegistration = {
  ref: AgentProviderRef,
  impl: (_ctx: PluginContext) => makeCodexAgent(),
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
