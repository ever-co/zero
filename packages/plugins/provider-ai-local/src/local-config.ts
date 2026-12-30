/**
 * @ever-zero/provider-ai-local · local-config.ts — the declarative `ever.yml` `agent:` slice for the
 * OSS-default LOCAL inference provider (Ollama / llama.cpp / LM Studio, any OpenAI-compatible host).
 *
 * Selection + tuning is data, never code (Constitution Principle 1): the model is a FIELD and the
 * local server `baseURL` is a FIELD, both changeable with NO adapter-code edit. This is the OSS
 * DEFAULT AI path (OSS-only-defaults rule): it runs with NO credentials — a local server needs no
 * API key — and it is creds-free demoable (it degrades to the deterministic offline plan when no
 * local server is configured/enabled). It NEVER reaches a commercial gateway.
 *
 * We reuse `@ever-zero/provider-ai-sdk`'s `parseAgentConfig` for the shared `agent:` shape (model field,
 * routing/failover, repair policy), then layer the local-only defaults on top: a local model name,
 * a local OpenAI-compatible base URL, and a no-credential posture (the `secretRef` is OPTIONAL for
 * a local server; a server that DOES require a token can still name one).
 */

import {
  parseAgentConfig,
  type AgentConfig,
  type RawAgentConfig,
} from "@ever-zero/provider-ai-sdk";

/** This plugin's provider id; also the default `provider` value when the `agent:` block omits it. */
export const PROVIDER_ID = "provider-ai-local";

/**
 * The default local OpenAI-compatible inference endpoint (Ollama's default). Overridable via the
 * `agent.local.baseURL` field or the `EVER_LOCAL_AI_BASE_URL` env var. Loopback-only by default
 * (OSS, no egress) — the manifest `needs.net` is `127.0.0.1`/`localhost` to match.
 */
export const DEFAULT_LOCAL_BASE_URL = "http://127.0.0.1:11434/v1";

/** The env var an operator can set to point at a different local server without editing `ever.yml`. */
export const LOCAL_BASE_URL_ENV = "EVER_LOCAL_AI_BASE_URL";

/**
 * A provisional default local model name. Local servers expose model names like `llama3.1`,
 * `qwen2.5`, `mistral`; this is a FIELD, never mandated — the developer sets `agent.model` to a model
 * their local server actually has pulled. (No commercial default is shipped; OSS-only-defaults rule.)
 */
export const DEFAULT_LOCAL_MODEL = { vendor: "ollama", name: "llama3.1" } as const;

/** The parsed local-provider config: the shared {@link AgentConfig} plus the resolved local base URL. */
export interface LocalAgentConfig extends AgentConfig {
  /** The local OpenAI-compatible server base URL the real path routes to (a FIELD; §43). */
  baseURL: string;
  /** Model ID sent to the server. Routing and traces always use the qualified ID. */
  modelIdFormat?: "vendor/name" | "name";
}

/** Read an env var without throwing if `process` is absent (browser/edge-safe). */
function envRead(name: string): string | undefined {
  try {
    return typeof process !== "undefined" ? process.env?.[name] : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The default `agent:` block for the local provider so the plugin is constructible with ZERO
 * `ever.yml` wiring (it then runs creds-free/offline until a local server is configured). The
 * `secretRef` defaults to a benign placeholder name (NOT a value) because local servers need no
 * credential — `parseAgentConfig` requires the field to be a name; the local path never resolves it.
 */
export function defaultLocalAgentBlock(): RawAgentConfig {
  return {
    provider: PROVIDER_ID,
    model: { ...DEFAULT_LOCAL_MODEL },
    // A NAME, never a value. A local server needs no key; this is a harmless placeholder the local
    // path does not require to resolve. An operator MAY override it if their server gates with a key.
    secretRef: "LOCAL_AI_API_KEY",
  };
}

/**
 * Parse + validate a raw `ever.yml` `agent:` block for the local provider. Falls back to
 * {@link defaultLocalAgentBlock} when absent, then resolves the local server base URL with this
 * precedence: an explicit `agent.local.baseURL` field › the `EVER_LOCAL_AI_BASE_URL` env ›
 * {@link DEFAULT_LOCAL_BASE_URL}. The rest of the block (model, routing, repair) is parsed by the
 * shared `@ever-zero/provider-ai-sdk` `parseAgentConfig` so the local provider honors the SAME `agent:`
 * grammar (no forked schema).
 */
export function parseLocalAgentConfig(raw: unknown): LocalAgentConfig {
  const block = (raw ?? defaultLocalAgentBlock()) as Record<string, unknown>;
  const base = parseAgentConfig({
    ...defaultLocalAgentBlock(),
    ...block,
    // Default the provider id to this plugin when the block omits it (or carries the wrong one).
    provider: typeof block.provider === "string" ? block.provider : PROVIDER_ID,
  });
  const localSlice = (block.local ?? {}) as { baseURL?: unknown; modelIdFormat?: unknown };
  const { modelIdFormat } = localSlice;
  if (modelIdFormat !== undefined && modelIdFormat !== "vendor/name" && modelIdFormat !== "name") {
    throw new TypeError('agent.local.modelIdFormat must be "vendor/name" or "name".');
  }
  const fromField = typeof localSlice.baseURL === "string" && localSlice.baseURL.trim().length > 0
    ? localSlice.baseURL.trim()
    : undefined;
  const fromEnv = (() => {
    const v = envRead(LOCAL_BASE_URL_ENV);
    return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
  })();
  return {
    ...base,
    baseURL: fromField ?? fromEnv ?? DEFAULT_LOCAL_BASE_URL,
    ...(modelIdFormat !== undefined ? { modelIdFormat } : {}),
  };
}

/**
 * Whether the local server should be reached for real (the ONLINE path) vs. the creds-free offline
 * degradation. The local path is taken when the operator has EXPLICITLY enabled it — by setting a
 * local base URL (field or env) or by forcing online via `EVER_AGENT_OFFLINE=0`/the boot `mode`.
 * By DEFAULT (nothing configured) the provider degrades to the deterministic offline plan so `0`,
 * the examples, and the console run end-to-end with NO local server present (OSS-default, FR-024).
 */
export function localServerConfigured(raw: unknown): boolean {
  const block = (raw ?? {}) as Record<string, unknown>;
  const localSlice = (block.local ?? {}) as { baseURL?: unknown; enabled?: unknown };
  if (typeof localSlice.baseURL === "string" && localSlice.baseURL.trim().length > 0) return true;
  if (localSlice.enabled === true) return true;
  const fromEnv = envRead(LOCAL_BASE_URL_ENV);
  return typeof fromEnv === "string" && fromEnv.trim().length > 0;
}
