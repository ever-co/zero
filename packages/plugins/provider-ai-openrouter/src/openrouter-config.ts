/**
 * @ever-zero/provider-ai-openrouter · openrouter-config.ts — the declarative `ever.yml` `agent:` slice for
 * the OPT-IN OpenRouter neutral-gateway provider.
 *
 * OpenRouter is an OpenAI-compatible gateway in front of many vendors. This provider is OPT-IN and
 * NEVER the default (OSS-only-defaults rule): it is reached only when the env-gated `OPENROUTER_API_KEY`
 * resolves; with no key it degrades to the deterministic creds-free OFFLINE plan. We reuse
 * `@ever-zero/provider-ai-sdk`'s `parseAgentConfig` for the shared `agent:` shape, then layer the
 * OpenRouter base URL + the OpenRouter credential NAME (a name, never a value — Principle 9).
 */

import {
  parseAgentConfig,
  type AgentConfig,
  type RawAgentConfig,
} from "@ever-zero/provider-ai-sdk";

/** This plugin's provider id; also the default `provider` value when the `agent:` block omits it. */
export const PROVIDER_ID = "provider-ai-openrouter";

/** OpenRouter's OpenAI-compatible API base URL (overridable via the `agent.openrouter.baseURL` field). */
export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

/** The credential NAME the kernel grants + the ambient env var the selector probes (a name, never a value). */
export const OPENROUTER_SECRET_REF = "OPENROUTER_API_KEY";

/**
 * The request-body field that turns on OpenRouter's usage accounting, so every response (streamed
 * or not) reports the call's `usage.cost` and, on BYOK, `cost_details.upstream_inference_cost` —
 * what the agent's `cost.usd` reads at cost.
 */
export const OPENROUTER_USAGE_ACCOUNTING = { usage: { include: true } } as const;

/**
 * A provisional default model FIELD (an OpenRouter `provider/model` slug). It is a FIELD, never
 * mandated — the developer sets `agent.model` to a slug OpenRouter actually serves. No model is
 * called unless the env-gated key is present (opt-in).
 */
export const DEFAULT_OPENROUTER_MODEL = { vendor: "anthropic", name: "claude-sonnet-4.6" } as const;

/** The parsed OpenRouter config: the shared {@link AgentConfig} plus the resolved base URL. */
export interface OpenRouterAgentConfig extends AgentConfig {
  /** The OpenRouter OpenAI-compatible base URL the real path routes to (a FIELD; §43). */
  baseURL: string;
}

/**
 * The default `agent:` block for the OpenRouter provider so the plugin is constructible with ZERO
 * `ever.yml` wiring (it then stays creds-free/offline until the env-gated key is set). The `secretRef`
 * NAMES the OpenRouter credential.
 */
export function defaultOpenRouterAgentBlock(): RawAgentConfig {
  return {
    provider: PROVIDER_ID,
    model: { ...DEFAULT_OPENROUTER_MODEL },
    secretRef: OPENROUTER_SECRET_REF,
  };
}

/**
 * Parse + validate a raw `ever.yml` `agent:` block for the OpenRouter provider. Falls back to
 * {@link defaultOpenRouterAgentBlock} when absent, defaults the provider id + secretRef, and resolves
 * the base URL from an explicit `agent.openrouter.baseURL` field › {@link OPENROUTER_BASE_URL}. The
 * model/routing/repair are parsed by the shared `@ever-zero/provider-ai-sdk` `parseAgentConfig` (no fork).
 */
export function parseOpenRouterAgentConfig(raw: unknown): OpenRouterAgentConfig {
  const block = (raw ?? defaultOpenRouterAgentBlock()) as Record<string, unknown>;
  const base = parseAgentConfig({
    ...defaultOpenRouterAgentBlock(),
    ...block,
    provider: typeof block.provider === "string" ? block.provider : PROVIDER_ID,
    // Default the credential name to OpenRouter's unless the operator named another.
    secretRef: typeof block.secretRef === "string" ? block.secretRef : OPENROUTER_SECRET_REF,
  });
  const slice = (block.openrouter ?? {}) as { baseURL?: unknown };
  const fromField =
    typeof slice.baseURL === "string" && slice.baseURL.trim().length > 0 ? slice.baseURL.trim() : undefined;
  return {
    ...base,
    baseURL: fromField ?? OPENROUTER_BASE_URL,
  };
}
