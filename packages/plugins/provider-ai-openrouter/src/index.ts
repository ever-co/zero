/**
 * @ever-zero/provider-ai-openrouter — the OPT-IN OpenRouter neutral-gateway AgentProvider (pricing §5.2).
 *
 * It PROVIDES the same `AgentProviderRef` token as `@ever-zero/provider-ai-sdk` (EXACTLY ONE AgentProvider
 * wins per environment, §32) — selecting it by token replaces the default with NO edit to @ever-zero/core
 * or any other plugin (FR-010, NFR-004). It REUSES the existing provider seam wholesale:
 *   - the credential-aware `MaybeOfflineAgent` runner (the ONLY place `ai` is imported lives in
 *     `@ever-zero/provider-ai-sdk`, Principle 8) drives both the real call and the creds-free degradation;
 *   - the additive `gatewayFactory` seam routes the SAME `AiSdkAgent` through OpenRouter's
 *     OpenAI-compatible base URL via `resolveCustomGateway({ baseURL })` — no re-import of `ai`;
 *   - the additive `ambientCredentialEnv` seam points the selector at `OPENROUTER_API_KEY` so the
 *     opt-in gate keys off the RIGHT ambient credential (not the Vercel gateway's);
 *   - the `agent.generate` OTel span carries the turn's `cost.usd` AT COST, so Ever One meters
 *     OpenRouter usage with no markup (R110/R124). Each request turns on OpenRouter's usage
 *     accounting; the agent reads `usage.cost` and, on a BYOK call, adds the provider-billed
 *     `cost_details.upstream_inference_cost` (OpenRouter's `cost` is then only its fee). Cost is NOT
 *     zeroed here (this is a paid path — unlike the local OSS provider).
 *
 * OSS-only-defaults rule: this is OPT-IN and NEVER the default. With no `OPENROUTER_API_KEY` it
 * degrades to the deterministic, schema-valid OFFLINE plan (creds-free demo); a real call happens
 * ONLY when the env-gated key resolves. Generic naming: the only product edge is the integration
 * itself (the OpenRouter base URL + credential name).
 */

import { definePlugin } from "@ever-zero/plugin";
import type { ProviderRegistration, PluginContext } from "@ever-zero/plugin";
import {
  AgentProviderRef,
  MaybeOfflineAgent,
  resolveCustomGateway,
  resolveAgentBlock,
  type MaybeOfflineDeps,
  type AgentMode,
  type SecretHandle,
  type ResolvedGateway,
  type AgentConfig,
  type SpanSink,
  type AgentGenerateContext,
} from "@ever-zero/provider-ai-sdk";
import {
  parseOpenRouterAgentConfig,
  PROVIDER_ID,
  OPENROUTER_BASE_URL,
  OPENROUTER_SECRET_REF,
  OPENROUTER_USAGE_ACCOUNTING,
  DEFAULT_OPENROUTER_MODEL,
  type OpenRouterAgentConfig,
} from "./openrouter-config.js";

/** This package's name — no "model" in it (generic naming, FR-014). */
export const PLUGIN_NAME = "@ever-zero/provider-ai-openrouter";

/** The host `startSpan` opener shape (mirrors `@ever-zero/provider-ai-sdk`). */
export type StartSpan = (name: "agent.generate", context: AgentGenerateContext) => SpanSink;

/**
 * The boot-time surface the kernel supplies to the provider factory. Mirrors
 * `@ever-zero/provider-ai-sdk`'s `AgentBootContext`: the parsed `agent:` block, the by-name OpenRouter
 * secret handle, the host's OTel span opener (cost passes through), the §58 gate, and offline overrides.
 */
export interface OpenRouterAgentBootContext {
  /** Raw `ever.yml` `agent:` block (parsed + validated here, with OpenRouter defaults). */
  agent?: unknown;
  /**
   * The kernel threads the FULL parsed `ever.yml` here (its least-privilege `PluginContext` carries
   * `config`, not a top-level `agent`), so at real boot the block is `config.agent`. {@link resolveAgentBlock}
   * reads `agent` (tests/direct) or `config.agent` (kernel) — without it the kernel path always used the
   * DEFAULT model and ignored the operator's `agent.model`.
   */
  config?: unknown;
  /** The kernel-granted by-name OpenRouter secret handle (scoped to the declared `secretRef`). */
  secret?: SecretHandle;
  /** OPTIONAL OTel span opener; cost.usd flows through UNCHANGED (at cost — metered with no markup). */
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

/** Read an env var via the injected reader or `process.env` (no throw if `process` is absent). */
function readAmbientEnv(name: string, readEnv?: (n: string) => string | undefined): string | undefined {
  if (readEnv) return readEnv(name);
  try {
    return typeof process !== "undefined" ? process.env?.[name] : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The OpenRouter gateway factory: route the parsed `provider/model` chain through OpenRouter's
 * OpenAI-compatible base URL (`resolveCustomGateway` with `protocol: "openai-compatible"`). OpenRouter
 * serves a plain OpenAI `/chat/completions` API, NOT the Vercel AI-Gateway protocol — so we MUST select
 * the OpenAI-compatible client (`createOpenAICompatible`) or every live call fails `gateway-exhausted`
 * (the BUG 1 root cause). The model slug (e.g. `openai/gpt-4o-mini`) is forwarded verbatim as the
 * request `model` field, exactly what OpenRouter expects. Reuses the single `ai`/`@ai-sdk` vendor edge
 * in `@ever-zero/provider-ai-sdk` — this plugin imports no SDK.
 *
 * CREDENTIAL: the by-name handle's resolved key wins; when the kernel granted no handle value the
 * factory falls back to the ambient `secretRef` env var (e.g. `OPENROUTER_API_KEY`). This mirrors the
 * Vercel AI-Gateway path, where `createGateway()` reads its ambient `AI_GATEWAY_API_KEY` itself — the
 * OpenAI-compatible client does NOT auto-read any env var, so without this fallback an ambient-only key
 * (the creds-free demo / CI case) would send an UNAUTHENTICATED request and get a 401. `readEnv` is an
 * additive test seam (defaults to `process.env`); the credential value is read here and never logged.
 *
 * USAGE ACCOUNTING: every request carries {@link OPENROUTER_USAGE_ACCOUNTING} (`usage: { include:
 * true }`), so OpenRouter reports the call's cost (and a BYOK call's upstream inference cost) in the
 * response `usage` — the figures the agent's at-cost `cost.usd` is built from.
 */
export function openRouterGatewayFactory(
  baseURL: string,
  secretRef: string = OPENROUTER_SECRET_REF,
  readEnv?: (name: string) => string | undefined,
): (config: AgentConfig, apiKey?: string) => ResolvedGateway {
  return (config, apiKey) => {
    const ambient = readAmbientEnv(secretRef, readEnv);
    const resolvedKey = apiKey ?? (ambient && ambient.trim().length > 0 ? ambient.trim() : undefined);
    return resolveCustomGateway(config, {
      baseURL,
      protocol: "openai-compatible",
      name: "openrouter",
      extraBody: OPENROUTER_USAGE_ACCOUNTING,
      ...(resolvedKey !== undefined ? { apiKey: resolvedKey } : {}),
    });
  };
}

/**
 * Build the {@link MaybeOfflineDeps} the OpenRouter provider runs on, from the (augmented) plugin
 * context. Parses the OpenRouter `agent:` block, wires the OpenRouter gateway factory + the
 * OpenRouter ambient-env name (so the opt-in gate probes `OPENROUTER_API_KEY`), and leaves the span
 * UNWRAPPED so the turn's at-cost `cost.usd` reaches the host (metered with no markup). Strictly
 * additive — it composes the existing `@ever-zero/provider-ai-sdk` deps; no SDK is re-imported.
 */
export function openRouterDepsFromContext(ctx: OpenRouterAgentBootContext): MaybeOfflineDeps {
  // Read the `agent:` block from whichever shape the caller passed: the kernel threads the merged
  // ever.yml at `ctx.config` (block = `ctx.config.agent`), direct/test callers pass `ctx.agent`.
  // Without this the kernel boot saw `ctx.agent === undefined` → DEFAULT model, ignoring the
  // operator's configured `agent.model` (the retired-default hosted-console outage root cause).
  const config: OpenRouterAgentConfig = parseOpenRouterAgentConfig(resolveAgentBlock(ctx));
  const secret = ctx.secret ?? denyingSecret(config.secretRef);
  return {
    config,
    secret,
    // Thread the credential NAME + the same ambient-env reader the selector uses so the factory can
    // fall back to the ambient key when the kernel granted no handle value (matches the AI-Gateway
    // path's ambient resolution; without it an ambient-only key would 401 on the OpenAI-compatible host).
    gatewayFactory: openRouterGatewayFactory(config.baseURL, config.secretRef, ctx.readEnv),
    // The opt-in gate keys off the OpenRouter credential, not the Vercel gateway's default env.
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
 * wired for OpenRouter. One winner per environment (§32); selecting this provider replaces the default.
 */
export const agentProvider: ProviderRegistration = {
  ref: AgentProviderRef,
  impl: (ctx: PluginContext) =>
    new MaybeOfflineAgent(openRouterDepsFromContext(ctx as OpenRouterAgentBootContext)),
  lifetime: "singleton",
};

/**
 * The plugin value the kernel discovers + loads. `provides` the AgentProvider token; the manifest
 * `needs` (OpenRouter host + the named secret) is declared in package.json `ever`.
 */
export const plugin = definePlugin({
  name: PLUGIN_NAME,
  provides: [agentProvider],
});

export default plugin;

// --- Public re-exports (config/wiring surface for hosts + tests) ---
export {
  parseOpenRouterAgentConfig,
  PROVIDER_ID,
  OPENROUTER_BASE_URL,
  OPENROUTER_SECRET_REF,
  OPENROUTER_USAGE_ACCOUNTING,
  DEFAULT_OPENROUTER_MODEL,
} from "./openrouter-config.js";
export type { OpenRouterAgentConfig } from "./openrouter-config.js";
export { AgentProviderRef } from "@ever-zero/provider-ai-sdk";

/** Package version marker (pre-alpha), parity with sibling @ever-zero/* packages. */
export const VERSION = "0.0.0";
