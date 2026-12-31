/**
 * @ever-zero/provider-ai-local — the OSS-DEFAULT AgentProvider: local OpenAI-compatible inference
 * (Ollama / llama.cpp / LM Studio) with NO credentials and NO markup (pricing plan §5.2, D6).
 *
 * It PROVIDES the same `AgentProviderRef` token as `@ever-zero/provider-ai-sdk` (EXACTLY ONE AgentProvider
 * wins per environment, §32) — selecting this provider by token replaces the default with NO edit to
 * @ever-zero/core or any other plugin (FR-010, NFR-004). It REUSES the existing provider seam wholesale:
 *   - the credential-aware `MaybeOfflineAgent` runner (the ONLY place `ai` is imported lives in
 *     `@ever-zero/provider-ai-sdk`, Principle 8) drives both the real call and the creds-free degradation;
 *   - the additive `gatewayFactory` seam routes the SAME `AiSdkAgent` through the LOCAL server's
 *     OpenAI-compatible base URL via `resolveCustomGateway({ baseURL })` — no re-import of `ai`;
 *   - the `agent.generate` OTel span carries `cost.usd` for Platform metering; here we wrap it so
 *     `cost.usd = 0` (local = free, never marked up) — the Platform meters it at zero.
 *
 * OSS-only-defaults rule: this is selectable as the DEFAULT with NO credentials. With nothing
 * configured it degrades to the deterministic, schema-valid OFFLINE plan (so `0`, the examples, and
 * the console run end-to-end creds-free); when an operator points it at a local server (a base URL
 * field/env, or `local.enabled: true`) it routes REAL local inference. It NEVER reaches a commercial
 * gateway. Generic naming: no product/vendor edge in this file beyond the local-server concept.
 */

import { definePlugin } from "@ever-zero/plugin";
import type { ProviderRegistration, PluginContext } from "@ever-zero/plugin";
import {
  AgentProviderRef,
  MaybeOfflineAgent,
  modelFieldToString,
  resolveCustomGateway,
  type MaybeOfflineDeps,
  type AgentMode,
  type SecretHandle,
  type ResolvedGateway,
  type AgentConfig,
} from "@ever-zero/provider-ai-sdk";
import {
  parseLocalAgentConfig,
  localServerConfigured,
  PROVIDER_ID,
  DEFAULT_LOCAL_BASE_URL,
  DEFAULT_LOCAL_MODEL,
  LOCAL_BASE_URL_ENV,
  type LocalAgentConfig,
} from "./local-config.js";
import { zeroCostStartSpan, type StartSpan } from "./zero-cost-span.js";

/** This package's name — no "model" in it (generic naming, FR-014). */
export const PLUGIN_NAME = "@ever-zero/provider-ai-local";

/**
 * The boot-time surface the kernel supplies to the provider factory. Mirrors
 * `@ever-zero/provider-ai-sdk`'s `AgentBootContext` (same fields the kernel threads through
 * `PluginContext`): the parsed `agent:` block, the (optional) by-name secret handle for a
 * key-gated local server, the host's OTel span opener, the §58 gate, and the offline overrides.
 */
export interface LocalAgentBootContext {
  /** Raw `ever.yml` `agent:` block (parsed + validated here, with local defaults). */
  agent?: unknown;
  /** OPTIONAL by-name secret handle — only used by a local server that gates with a token. */
  secret?: SecretHandle;
  /** OPTIONAL OTel span opener; wrapped so `cost.usd = 0` on the local path. */
  startSpan?: StartSpan;
  /** OPTIONAL §58 policy-before-execution gate (016) forwarded to the runner. */
  gate?: MaybeOfflineDeps["gate"];
  /** OPTIONAL explicit selection mode override; defaults to local-when-configured, else offline. */
  mode?: AgentMode;
  /** OPTIONAL deps forwarded to the deterministic OFFLINE Agent when the offline path is taken. */
  offline?: MaybeOfflineDeps["offline"];
}

/** A by-name secret handle that always denies — the safe default (a local server needs no key). */
function denyingSecret(name: string): SecretHandle {
  return { name, async resolve() { return undefined; } };
}

/**
 * The local gateway factory: route the parsed `provider/model` chain through the LOCAL server's
 * OpenAI-compatible base URL (`resolveCustomGateway` with `protocol: "openai-compatible"`). Reuses the
 * single `ai`/`@ai-sdk` vendor edge in `@ever-zero/provider-ai-sdk` — this plugin imports no SDK. A key is
 * passed only if the operator named one for a key-gated local server; a bare local server is reached
 * with no credential.
 *
 * SAME BUG CLASS AS BUG 1 (the OpenRouter fix): a local server — Ollama (`/v1`), llama.cpp,
 * LM Studio, vLLM — serves a PLAIN OpenAI `/chat/completions` API, NOT the Vercel AI-Gateway protocol.
 * Without `protocol: "openai-compatible"` the factory defaulted to the AI-Gateway path (`createGateway`),
 * which POSTs the wrong wire shape at the local base URL, so every real local call would fail
 * `gateway-exhausted`. Selecting the OpenAI-compatible client (`createOpenAICompatible`) sends the
 * request in the shape the local server actually speaks; the model slug (e.g. `ollama/llama3.1`) is
 * forwarded verbatim by default. Some servers accept only the exact configured name.
 */
export function localGatewayFactory(baseURL: string): (
  config: AgentConfig & Pick<LocalAgentConfig, "modelIdFormat">,
  apiKey?: string,
) => ResolvedGateway {
  return (config, apiKey) => {
    const gateway = resolveCustomGateway(config, {
      baseURL,
      protocol: "openai-compatible",
      name: "local",
      ...(apiKey !== undefined ? { apiKey } : {}),
    });
    if (config.modelIdFormat !== "name") return gateway;

    // Keep the chain qualified for failover and reporting. Map only configured IDs so
    // that names containing slashes survive and independent step overrides pass through.
    const names = new Map<string, string>();
    for (const field of [config.model, ...(config.routing?.fallbacks ?? [])]) {
      const id = modelFieldToString(field);
      if (!names.has(id)) names.set(id, field.name);
    }
    return { ...gateway, model: (id) => gateway.model(names.get(id) ?? id) };
  };
}

/**
 * Decide the runner mode for the local provider:
 *   - an explicit `mode` override always wins;
 *   - else ONLINE when a local server is configured (base URL field/env or `local.enabled: true`) —
 *     route REAL local inference;
 *   - else AUTO, which (with no resolvable credential) degrades to the deterministic OFFLINE plan,
 *     so the provider is selectable as the DEFAULT with NO credentials and NO local server (OSS rule).
 */
export function resolveLocalMode(ctx: LocalAgentBootContext): AgentMode {
  if (ctx.mode) return ctx.mode;
  return localServerConfigured(ctx.agent) ? "online" : "auto";
}

/**
 * Build the {@link MaybeOfflineDeps} the local provider runs on, from the (augmented) plugin context.
 * Parses the local `agent:` block, wires the local gateway factory + the zero-cost span, and picks
 * the mode (local-when-configured, else creds-free offline). Strictly additive — it composes the
 * existing `@ever-zero/provider-ai-sdk` deps; no SDK is re-imported and no core/provider edit is made.
 */
export function localDepsFromContext(ctx: LocalAgentBootContext): MaybeOfflineDeps {
  const config: LocalAgentConfig = parseLocalAgentConfig(ctx.agent);
  const secret = ctx.secret ?? denyingSecret(config.secretRef);
  const startSpan = zeroCostStartSpan(ctx.startSpan);
  return {
    config,
    secret,
    gatewayFactory: localGatewayFactory(config.baseURL),
    ...(typeof process !== "undefined" && process.env?.EVER_LOCAL_AI_TOOL_MODE === "separate"
      ? { separateToolSelection: true }
      : {}),
    mode: resolveLocalMode(ctx),
    ...(startSpan ? { startSpan } : {}),
    ...(ctx.gate ? { gate: ctx.gate } : {}),
    ...(ctx.offline ? { offline: ctx.offline } : {}),
  };
}

/**
 * The single `provides` entry: the AgentProvider token → the credential-aware {@link MaybeOfflineAgent}
 * wired for LOCAL inference. One winner per environment (§32); selecting this provider replaces the
 * default Vercel-gateway provider with no core edit.
 */
export const agentProvider: ProviderRegistration = {
  ref: AgentProviderRef,
  impl: (ctx: PluginContext) => new MaybeOfflineAgent(localDepsFromContext(ctx as LocalAgentBootContext)),
  lifetime: "singleton",
};

/**
 * The plugin value the kernel discovers + loads. `provides` the AgentProvider token; the manifest
 * `needs` (loopback hosts and one optional named credential) is declared in package.json `ever`.
 */
export const plugin = definePlugin({
  name: PLUGIN_NAME,
  provides: [agentProvider],
});

export default plugin;

// --- Public re-exports (config/wiring surface for hosts + tests) ---
export {
  parseLocalAgentConfig,
  localServerConfigured,
  PROVIDER_ID,
  DEFAULT_LOCAL_BASE_URL,
  DEFAULT_LOCAL_MODEL,
  LOCAL_BASE_URL_ENV,
} from "./local-config.js";
export type { LocalAgentConfig } from "./local-config.js";
export { zeroCostSink, zeroCostStartSpan } from "./zero-cost-span.js";
export type { StartSpan } from "./zero-cost-span.js";
export { AgentProviderRef } from "@ever-zero/provider-ai-sdk";

/** Package version marker (pre-alpha), parity with sibling @ever-zero/* packages. */
export const VERSION = "0.0.0";
