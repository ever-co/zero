/**
 * @ever-zero/provider-ai-anthropic · anthropic-config.ts — the declarative `ever.yml` `agent:` slice for
 * the OPT-IN direct-vendor (gateway-bypass) provider.
 *
 * This is the direct-SDK path the plan names (§5.2): a DIRECT billing relationship with the vendor
 * instead of going through the Vercel AI Gateway or OpenRouter. It is OPT-IN and NEVER the default
 * (OSS-only-defaults rule): reached only when the env-gated `ANTHROPIC_API_KEY` resolves; with no key
 * it degrades to the deterministic creds-free OFFLINE plan. We reuse `@ever-zero/provider-ai-sdk`'s
 * `parseAgentConfig` for the shared `agent:` shape, then layer the vendor base URL + credential NAME.
 *
 * The route reuses the single `ai`/`@ai-sdk` vendor edge in `@ever-zero/provider-ai-sdk` via the
 * gatewayFactory seam, which builds the model with the REAL Anthropic client (`createAnthropic`,
 * Anthropic's own `/v1/messages` wire format) pointed at this base URL — so this plugin pulls in NO
 * additional vendor SDK directly (no second `ai`/`@ai-sdk/*` edge; Constitution Principle 8). Anthropic
 * is NOT OpenAI-compatible at its native base URL, hence the dedicated `protocol: "anthropic"` route.
 */

import {
  parseAgentConfig,
  type AgentConfig,
  type RawAgentConfig,
} from "@ever-zero/provider-ai-sdk";

/** This plugin's provider id; also the default `provider` value when the `agent:` block omits it. */
export const PROVIDER_ID = "provider-ai-anthropic";

/** Anthropic's native API base URL (its own `/v1/messages` wire format; overridable via `agent.direct.baseURL`). */
export const ANTHROPIC_BASE_URL = "https://api.anthropic.com/v1";

/** The credential NAME the kernel grants + the ambient env var the selector probes (a name, never a value). */
export const ANTHROPIC_SECRET_REF = "ANTHROPIC_API_KEY";

/**
 * A provisional default model FIELD. It is a FIELD, never mandated — the developer sets `agent.model`
 * to a model the vendor serves. No model is called unless the env-gated key is present (opt-in).
 */
export const DEFAULT_ANTHROPIC_MODEL = { vendor: "anthropic", name: "claude-sonnet-4-5" } as const;

/** The parsed direct-vendor config: the shared {@link AgentConfig} plus the resolved base URL. */
export interface AnthropicAgentConfig extends AgentConfig {
  /** The vendor's OpenAI-compatible base URL the real path routes to (a FIELD; §43). */
  baseURL: string;
}

/**
 * The default `agent:` block for the direct-vendor provider so the plugin is constructible with ZERO
 * `ever.yml` wiring (it then stays creds-free/offline until the env-gated key is set). The `secretRef`
 * NAMES the vendor credential.
 */
export function defaultAnthropicAgentBlock(): RawAgentConfig {
  return {
    provider: PROVIDER_ID,
    model: { ...DEFAULT_ANTHROPIC_MODEL },
    secretRef: ANTHROPIC_SECRET_REF,
  };
}

/**
 * Parse + validate a raw `ever.yml` `agent:` block for the direct-vendor provider. Falls back to
 * {@link defaultAnthropicAgentBlock} when absent, defaults the provider id + secretRef, and resolves
 * the base URL from an explicit `agent.direct.baseURL` field › {@link ANTHROPIC_BASE_URL}. The
 * model/routing/repair are parsed by the shared `@ever-zero/provider-ai-sdk` `parseAgentConfig` (no fork).
 */
export function parseAnthropicAgentConfig(raw: unknown): AnthropicAgentConfig {
  const block = (raw ?? defaultAnthropicAgentBlock()) as Record<string, unknown>;
  const base = parseAgentConfig({
    ...defaultAnthropicAgentBlock(),
    ...block,
    provider: typeof block.provider === "string" ? block.provider : PROVIDER_ID,
    secretRef: typeof block.secretRef === "string" ? block.secretRef : ANTHROPIC_SECRET_REF,
  });
  const slice = (block.direct ?? {}) as { baseURL?: unknown };
  const fromField =
    typeof slice.baseURL === "string" && slice.baseURL.trim().length > 0 ? slice.baseURL.trim() : undefined;
  return {
    ...base,
    baseURL: fromField ?? ANTHROPIC_BASE_URL,
  };
}
