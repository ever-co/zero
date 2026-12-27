/**
 * @ever-zero/provider-ai-anthropic — the OPT-IN, direct-vendor (gateway-bypass) AgentProvider for a
 * DIRECT vendor billing relationship (pricing plan §5.2).
 *
 * It PROVIDES the same `AgentProviderRef` token as `@ever-zero/provider-ai-sdk` (EXACTLY ONE AgentProvider
 * wins per environment, §32) — selecting it by token replaces the default with NO edit to @ever-zero/core
 * or any other plugin (FR-010, NFR-004). It REUSES the existing provider seam wholesale:
 *   - the credential-aware `MaybeOfflineAgent` runner (the ONLY place `ai` is imported lives in
 *     `@ever-zero/provider-ai-sdk`, Principle 8) drives both the real call and the creds-free degradation;
 *   - the additive `gatewayFactory` seam routes the SAME `AiSdkAgent` through the REAL Anthropic client
 *     (`createAnthropic`, Anthropic's own `/v1/messages` wire format) via `resolveCustomGateway({
 *     baseURL, protocol: "anthropic" })` — the single vendor edge stays in `@ever-zero/provider-ai-sdk`,
 *     so this plugin imports NO SDK directly (no second `ai`/`@ai-sdk/*` edge);
 *   - the additive `ambientCredentialEnv` seam points the selector at `ANTHROPIC_API_KEY`;
 *   - the `agent.generate` OTel span carries `cost.usd` UNCHANGED — at cost, never marked up (Ever
 *     One meters it with no markup, R110/R124). Cost is NOT zeroed here (paid path), but Anthropic's
 *     Messages API reports tokens and no price, so a direct call's cost is unreported and reads 0:
 *     the agent never invents a figure (FR-012). The token counts ride the same span.
 *
 * OSS-only-defaults rule: this is OPT-IN and NEVER the default. With no `ANTHROPIC_API_KEY` it
 * degrades to the deterministic, schema-valid OFFLINE plan (creds-free demo); a real call happens
 * ONLY when the env-gated key resolves. Generic naming: the only product edge is the integration
 * itself (the vendor base URL + credential name).
 */

import { definePlugin } from "@ever-zero/plugin";
import type { ProviderRegistration, PluginContext } from "@ever-zero/plugin";
import {
  AgentProviderRef,
  MaybeOfflineAgent,
  resolveCustomGateway,
  type MaybeOfflineDeps,
  type AgentMode,
  type SecretHandle,
  type ResolvedGateway,
  type AgentConfig,
  type SpanSink,
  type AgentGenerateContext,
} from "@ever-zero/provider-ai-sdk";
import {
  parseAnthropicAgentConfig,
  PROVIDER_ID,
  ANTHROPIC_BASE_URL,
  ANTHROPIC_SECRET_REF,
  DEFAULT_ANTHROPIC_MODEL,
  type AnthropicAgentConfig,
} from "./anthropic-config.js";

/** This package's name — no "model" in it (generic naming, FR-014). */
export const PLUGIN_NAME = "@ever-zero/provider-ai-anthropic";

/** The host `startSpan` opener shape (mirrors `@ever-zero/provider-ai-sdk`). */
export type StartSpan = (name: "agent.generate", context: AgentGenerateContext) => SpanSink;

/**
 * The boot-time surface the kernel supplies to the provider factory. Mirrors
 * `@ever-zero/provider-ai-sdk`'s `AgentBootContext`: the parsed `agent:` block, the by-name vendor secret
 * handle, the host's OTel span opener (cost passes through), the §58 gate, and offline overrides.
 */
export interface AnthropicAgentBootContext {
  /** Raw `ever.yml` `agent:` block (parsed + validated here, with direct-vendor defaults). */
  agent?: unknown;
  /** The kernel-granted by-name vendor secret handle (scoped to the declared `secretRef`). */
  secret?: SecretHandle;
  /** OPTIONAL OTel span opener; cost.usd flows through UNCHANGED (at cost — no markup). */
  startSpan?: StartSpan;
  /** OPTIONAL §58 policy-before-execution gate (016) forwarded to the runner. */
  gate?: MaybeOfflineDeps["gate"];
  /** OPTIONAL explicit selection mode override; defaults to AUTO (opt-in: online only when keyed). */
  mode?: AgentMode;
  /** OPTIONAL deps forwarded to the deterministic OFFLINE Agent when the offline path is taken. */
  offline?: MaybeOfflineDeps["offline"];
  /** OPTIONAL ambient-env reader seam (tests inject it so they need not mutate the environment). */
  readEnv?: MaybeOfflineDeps["readEnv"];
}

/** A by-name secret handle that always denies — the safe default before the kernel grants one. */
function denyingSecret(name: string): SecretHandle {
  return { name, async resolve() { return undefined; } };
}

/**
 * The direct-vendor gateway factory: route the parsed `provider/model` chain through the REAL Anthropic
 * client (`resolveCustomGateway` with `protocol: "anthropic"` → `createAnthropic`). Reuses the single
 * `ai`/`@ai-sdk` vendor edge in `@ever-zero/provider-ai-sdk` — this plugin imports no SDK. The resolved
 * by-name key is passed through.
 *
 * Anthropic is NOT OpenAI-compatible at its native base URL (`https://api.anthropic.com/v1`): it serves
 * the `/v1/messages` endpoint with the `x-api-key` + `anthropic-version` headers and its OWN
 * request/response shape. Routing it through the AI-Gateway protocol (`createGateway`) — as this factory
 * previously did — or through the OpenAI-compatible client POSTs the WRONG wire format, so every real
 * `generate()` would fail `gateway-exhausted` (the SAME class of defect BUG 1 fixed for OpenRouter).
 * Selecting `protocol: "anthropic"` builds the model via `@ai-sdk/anthropic`, which speaks Anthropic's
 * actual protocol; the routed slug's `anthropic/` vendor prefix is stripped to the bare model id.
 */
export function anthropicGatewayFactory(
  baseURL: string,
): (config: AgentConfig, apiKey?: string) => ResolvedGateway {
  return (config, apiKey) =>
    resolveCustomGateway(config, {
      baseURL,
      protocol: "anthropic",
      name: "anthropic",
      ...(apiKey !== undefined ? { apiKey } : {}),
    });
}

/**
 * Build the {@link MaybeOfflineDeps} the direct-vendor provider runs on, from the (augmented) plugin
 * context. Parses the direct-vendor `agent:` block, wires the vendor gateway factory + the vendor
 * ambient-env name (so the opt-in gate probes `ANTHROPIC_API_KEY`), and leaves the span UNWRAPPED so
 * whatever `cost.usd` the agent reports reaches the host unchanged (no markup). Strictly additive — it
 * composes the existing `@ever-zero/provider-ai-sdk` deps; no SDK is re-imported.
 */
export function anthropicDepsFromContext(ctx: AnthropicAgentBootContext): MaybeOfflineDeps {
  const config: AnthropicAgentConfig = parseAnthropicAgentConfig(ctx.agent);
  const secret = ctx.secret ?? denyingSecret(config.secretRef);
  return {
    config,
    secret,
    gatewayFactory: anthropicGatewayFactory(config.baseURL),
    ambientCredentialEnv: config.secretRef,
    ...(ctx.mode ? { mode: ctx.mode } : {}),
    ...(ctx.startSpan ? { startSpan: ctx.startSpan } : {}),
    ...(ctx.gate ? { gate: ctx.gate } : {}),
    ...(ctx.offline ? { offline: ctx.offline } : {}),
    ...(ctx.readEnv ? { readEnv: ctx.readEnv } : {}),
  };
}

/**
 * The single `provides` entry: the AgentProvider token → the credential-aware {@link MaybeOfflineAgent}
 * wired for the direct vendor. One winner per environment (§32); selecting this provider replaces the
 * default.
 */
export const agentProvider: ProviderRegistration = {
  ref: AgentProviderRef,
  impl: (ctx: PluginContext) =>
    new MaybeOfflineAgent(anthropicDepsFromContext(ctx as AnthropicAgentBootContext)),
  lifetime: "singleton",
};

/**
 * The plugin value the kernel discovers + loads. `provides` the AgentProvider token; the manifest
 * `needs` (vendor host + the named secret) is declared in package.json `ever`.
 */
export const plugin = definePlugin({
  name: PLUGIN_NAME,
  provides: [agentProvider],
});

export default plugin;

// --- Public re-exports (config/wiring surface for hosts + tests) ---
export {
  parseAnthropicAgentConfig,
  PROVIDER_ID,
  ANTHROPIC_BASE_URL,
  ANTHROPIC_SECRET_REF,
  DEFAULT_ANTHROPIC_MODEL,
} from "./anthropic-config.js";
export type { AnthropicAgentConfig } from "./anthropic-config.js";
export { AgentProviderRef } from "@ever-zero/provider-ai-sdk";

/** Package version marker (pre-alpha), parity with sibling @ever-zero/* packages. */
export const VERSION = "0.0.0";
