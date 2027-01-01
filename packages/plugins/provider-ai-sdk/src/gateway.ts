/**
 * @ever-zero/provider-ai-sdk · gateway.ts — hosted-first routing via the Vercel AI Gateway (FR-006/7/8).
 *
 * A declarative `provider/model` string ("anthropic/claude-…", "openai/gpt-…") becomes a routed,
 * failover-capable inference call. The adapter assumes NO local GPU/runtime (FR-006, invariant 3):
 * every call goes through the gateway. Per-request failover walks `routing.fallbacks` in order;
 * on full exhaustion it raises a fatal `gateway-exhausted` error — never partial/fabricated output
 * (edge case, data-model §4).
 *
 * AI SDK v7 surface:
 *   - The AI Gateway is the DEFAULT global provider, so a plain `provider/model` string passed as
 *     `model:` to `generateText`/`streamText` is already a routed gateway call.
 *   - The gateway credential is the `AI_GATEWAY_API_KEY` env var; we resolve it BY NAME via the
 *     secrets boundary (secrets.ts) and hand it to the SDK through the gateway provider options.
 *   - `gateway` (from 'ai') lets us bind the resolved key explicitly rather than relying on ambient
 *     env, keeping the credential under the least-privilege grant (secrets.ts).
 */

import { gateway as defaultGateway, createGateway, wrapLanguageModel, generateText, jsonSchema, Output } from "ai";
import { bindTokenWindow, type PageLayoutRequest } from "@ever-zero/core";
import { modelData, type ModelWindow } from "./model-window.js";
import type { LanguageModel } from "ai";
import { strictChatFetch } from "./chat-stream.js";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createAnthropic } from "@ai-sdk/anthropic";
import { modelChain, type AgentConfig } from "./config.js";

/**
 * The well-known surfaced error codes. A FREE-FORM `string` is still accepted (the param type is
 * `AgentErrorCode | (string & {})`) so adapters/hosts can mint their own codes — but the named set
 * gives callers autocomplete + exhaustiveness without narrowing the existing `string` contract.
 */
export type AgentErrorCode =
  | "context-window"
  | "validation-exhausted"
  | "gateway-exhausted"
  | "tool-failed"
  | "aborted";

/** A fatal, surfaced agent error (mirrors the contract's AgentError, adapter-internal). */
export class AgentError extends Error {
  constructor(
    /** One of {@link AgentErrorCode} (or a host-minted string). */
    readonly code: AgentErrorCode | (string & {}),
    message: string,
    /** True only when NO valid output was produced; any streamed partial MUST be invalidated. */
    readonly fatal: boolean = true,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "AgentError";
  }
}

/** True when `err` is an abort (an `AbortError`/`DOMException` name, or our `aborted` code). */
export function isAbortError(err: unknown): boolean {
  if (err instanceof AgentError) return err.code === "aborted";
  const name = (err as { name?: unknown } | null)?.name;
  return name === "AbortError" || name === "TimeoutError";
}

/** A resolved gateway provider bound to the credential (or the ambient default). */
export interface ResolvedGateway {
  /** Turn a `provider/model` string into a routed language model the AI SDK can call. */
  model(id: string): LanguageModel;
  /** The ordered `provider/model` chain to try: primary, then failovers. */
  chain: string[];
}

/**
 * Build a gateway bound to the resolved credential. When `apiKey` is provided we create a scoped
 * gateway so the key stays under the plugin's grant; otherwise we fall back to the ambient default
 * provider (the SDK reads `AI_GATEWAY_API_KEY` itself), used in tests / OIDC deployments.
 */
export function resolveGateway(config: AgentConfig, apiKey?: string): ResolvedGateway {
  const provider = apiKey ? createGateway({ apiKey }) : defaultGateway;
  return {
    model: (id: string): LanguageModel => provider(id),
    chain: modelChain(config),
  };
}

/**
 * The wire protocol a custom gateway host speaks. The AI-SDK-supported surfaces differ:
 *   - `"ai-gateway"` — the Vercel AI Gateway protocol (`createGateway`), the historical default. The
 *     base URL (if any) must itself be an AI-Gateway endpoint.
 *   - `"openai-compatible"` — a plain OpenAI `/chat/completions` host (`createOpenAICompatible`), which
 *     is what OpenRouter, a local Ollama (`/v1`), LM Studio, vLLM, Together, Groq, etc. actually serve.
 *     The model slug (e.g. `openai/gpt-4o-mini`) is forwarded verbatim as the request `model` field.
 *   - `"anthropic"` — Anthropic's OWN wire format (`createAnthropic`, `@ai-sdk/anthropic`): the
 *     `/v1/messages` endpoint, the `x-api-key` + `anthropic-version` headers, and Anthropic's distinct
 *     request/response shape. Anthropic is NOT OpenAI-compatible at its native base URL, so a direct
 *     billing relationship MUST use the real Anthropic client, not the OpenAI-compatible one. The
 *     vendor-prefixed slug (e.g. `anthropic/claude-sonnet-4-5`) has its leading `anthropic/` stripped
 *     so the bare model id Anthropic expects (`claude-sonnet-4-5`) is sent.
 */
export type GatewayProtocol = "ai-gateway" | "openai-compatible" | "anthropic";

/** Options for a custom-endpoint gateway (a sibling provider's OpenAI/gateway-compatible host). */
export interface CustomGatewayOptions {
  /** The resolved by-name credential, or `undefined` for ambient/OIDC (host-dependent). */
  apiKey?: string;
  /**
   * The provider's OpenAI/gateway-compatible base URL (e.g. OpenRouter `https://openrouter.ai/api/v1`,
   * a local Ollama `http://127.0.0.1:11434/v1`, or a direct vendor base). When OMITTED, the default
   * Vercel AI Gateway host is used — i.e. this collapses to {@link resolveGateway}'s behavior.
   */
  baseURL?: string;
  /**
   * Which wire protocol the host at `baseURL` speaks (see {@link GatewayProtocol}). Defaults to
   * `"ai-gateway"` so EVERY existing caller is byte-for-byte unchanged. A sibling provider whose host
   * is a plain OpenAI `/chat/completions` server (OpenRouter, Ollama, …) passes `"openai-compatible"`
   * so the request actually reaches that host's protocol instead of the AI-Gateway one.
   */
  protocol?: GatewayProtocol;
  /**
   * A human-readable provider name stamped on the OpenAI-compatible client (telemetry / error context).
   * Used ONLY when `protocol` is `"openai-compatible"`; defaults to `"openai-compatible"`.
   */
  name?: string;
  /**
   * Whether the OpenAI-compatible host supports STRICT structured outputs (`response_format:
   * { type: "json_schema", … }`). Used ONLY when `protocol` is `"openai-compatible"`; defaults to
   * `true`. This matters for the framework's structured-`Output.object` path: with it OFF the SDK falls
   * back to the looser `json_object` mode, which OpenAI/Azure REJECT unless the literal word "json"
   * appears in the messages (`'messages' must contain the word 'json' …`, HTTP 400). The `json_schema`
   * mode has no such constraint and returns a schema-valid object directly. A host whose endpoint lacks
   * `json_schema` support can pass `false` to opt back into `json_object`.
   */
  supportsStructuredOutputs?: boolean;
  /** Require a bounded, single-choice event stream and complete tool decisions at EOF. */
  strictChatStream?: boolean;
  /**
   * Extra top-level fields merged into EVERY chat request body (streamed or not) the OpenAI-compatible
   * client sends. Used ONLY when `protocol` is `"openai-compatible"`; absent ⇒ the body is unchanged.
   * OpenRouter passes `{ usage: { include: true } }` (usage accounting) so each response reports the
   * call's `usage.cost` — and, on BYOK, `cost_details.upstream_inference_cost` — which `cost.usd` reads
   * at cost (cost.ts). A host that rejects unknown fields (OpenAI itself) must leave it unset.
   */
  extraBody?: Readonly<Record<string, unknown>>;
}

/**
 * Build a gateway pointed at a CUSTOM OpenAI/gateway-compatible endpoint — the ONE additive seam the
 * sibling AI-provider plugins (`provider-ai-openrouter`, `provider-ai-anthropic`, `provider-ai-local`)
 * reuse to route the SAME {@link "./agent".AiSdkAgent} through their own host WITHOUT re-importing
 * `ai`. The single vendor edge stays in THIS package (Constitution Principle 8): siblings depend on
 * `@ever-zero/provider-ai-sdk` and pass `{ baseURL, apiKey }` rather than constructing a vendor provider.
 *
 * Strictly ADDITIVE: the default {@link resolveGateway} (Vercel AI Gateway) is unchanged; this is only
 * reached when a sibling injects {@link AgentDeps.gatewayFactory} (or a host calls it directly). When
 * `baseURL` is omitted it behaves exactly like {@link resolveGateway} (default host), so a sibling that
 * relies on the gateway's native routing for a vendor still works. The AI Gateway is itself
 * OpenAI-compatible, so a custom `baseURL` lets the same routed `provider/model` call reach OpenRouter,
 * a local Ollama server, or a direct vendor proxy with no change to the Agent or the core contract.
 */
export function resolveCustomGateway(config: AgentConfig, options: CustomGatewayOptions): ResolvedGateway {
  // An OpenAI-compatible host speaks a DIFFERENT wire protocol than the AI Gateway, so route it
  // through {@link resolveOpenAICompatibleGateway} (createOpenAICompatible) instead of createGateway.
  // This is the branch OpenRouter / Ollama / vLLM / Groq etc. take — they serve `/chat/completions`,
  // NOT the AI-Gateway protocol, so `createGateway({ baseURL })` would POST the wrong shape and the
  // call would fail with `gateway-exhausted` (the BUG 1 root cause). Default stays AI-Gateway.
  if (options.strictChatStream && options.protocol !== "openai-compatible") {
    throw new Error("Strict chat streaming requires the compatible chat protocol");
  }
  if (options.protocol === "openai-compatible") {
    return resolveOpenAICompatibleGateway(config, options);
  }
  // Anthropic speaks its OWN wire format (`/v1/messages`, `x-api-key`), NOT OpenAI-compatible nor the
  // AI-Gateway protocol — so a DIRECT vendor relationship routes through the real Anthropic client
  // (`createAnthropic`). `createGateway`/`createOpenAICompatible` would POST the wrong shape at
  // api.anthropic.com and fail `gateway-exhausted`. Default stays AI-Gateway for every other caller.
  if (options.protocol === "anthropic") {
    return resolveAnthropicGateway(config, options);
  }
  const { apiKey, baseURL } = options;
  // Only `createGateway` accepts a `baseURL`; the ambient default has none. When neither apiKey nor
  // baseURL is set we keep the ambient default provider (test-safe / OIDC) — identical to resolveGateway.
  const provider =
    apiKey !== undefined || baseURL !== undefined
      ? createGateway({
          ...(apiKey !== undefined ? { apiKey } : {}),
          ...(baseURL !== undefined ? { baseURL } : {}),
        })
      : defaultGateway;
  return {
    model: (id: string): LanguageModel => provider(id),
    chain: modelChain(config),
  };
}

/**
 * Build a gateway pointed at a plain OpenAI-COMPATIBLE host (`/chat/completions`) — the protocol
 * OpenRouter, a local Ollama (`/v1`), LM Studio, vLLM, Together, Groq, etc. actually serve. This is
 * the additive seam introduced to FIX `@ever-zero/provider-ai-openrouter` (and any sibling whose host is
 * NOT the Vercel AI Gateway): `createOpenAICompatible({ baseURL, name, apiKey })` returns a provider
 * whose `provider(modelId)` is a {@link LanguageModel} the existing {@link "./agent".AiSdkAgent} path
 * consumes UNCHANGED, and the model slug (e.g. `openai/gpt-4o-mini`) is forwarded verbatim as the
 * request `model` field — exactly what an OpenAI-compatible host expects.
 *
 * Strictly ADDITIVE: the default {@link resolveGateway} (Vercel AI Gateway) and the `"ai-gateway"`
 * branch of {@link resolveCustomGateway} are unchanged; this is reached only when a caller opts in via
 * `protocol: "openai-compatible"` (or calls this directly). The single vendor edge still lives in THIS
 * package (Constitution Principle 8) — siblings inject `{ baseURL, apiKey, protocol }`, never the SDK.
 *
 * A `baseURL` is REQUIRED for the OpenAI-compatible surface (there is no ambient default host); a
 * caller that omits it falls back to the AI-Gateway behavior via {@link resolveCustomGateway} above.
 */
export function resolveOpenAICompatibleGateway(
  config: AgentConfig,
  options: CustomGatewayOptions,
): ResolvedGateway {
  const { apiKey, baseURL, name, supportsStructuredOutputs, extraBody } = options;
  if (options.strictChatStream) {
    if (!baseURL?.trim() || (options.protocol && options.protocol !== "openai-compatible")) {
      throw new Error("Strict chat streaming requires a compatible chat endpoint");
    }
    if (extraBody && ["stream", "stream_options", "n"].some(key => Object.hasOwn(extraBody, key))) {
      throw new Error("Strict chat streaming owns stream options and choice count");
    }
  }
  // No base URL → nothing OpenAI-compatible to point at; degrade to the AI-Gateway path (keeps the
  // ambient-default / OIDC behavior intact rather than constructing a host-less client that 404s).
  if (baseURL === undefined) {
    return resolveCustomGateway(config, { ...options, protocol: "ai-gateway" });
  }
  const provider = createOpenAICompatible({
    baseURL,
    name: name ?? "openai-compatible",
    ...(options.strictChatStream ? { includeUsage: true, fetch: strictChatFetch } : {}),
    // Default ON: use strict `json_schema` structured outputs so the framework's `Output.object` path
    // returns a schema-valid object directly. Without it the SDK uses `json_object`, which OpenAI/Azure
    // reject unless "json" is in the messages (HTTP 400). Hosts without `json_schema` can opt out.
    supportsStructuredOutputs: supportsStructuredOutputs ?? true,
    ...(apiKey !== undefined ? { apiKey } : {}),
    // Host-specific body fields (e.g. OpenRouter's usage accounting) ride every request.
    ...(extraBody !== undefined ? { transformRequestBody: (body: Record<string, unknown>) => ({ ...body, ...extraBody }) } : {}),
  });
  return {
    model: (id: string): LanguageModel => provider(id),
    chain: modelChain(config),
  };
}

/** Strip a leading `anthropic/` vendor prefix from a routed slug → the bare model id Anthropic wants. */
function stripAnthropicVendorPrefix(id: string): string {
  return id.startsWith("anthropic/") ? id.slice("anthropic/".length) : id;
}

/**
 * Build a gateway pointed at Anthropic's REAL wire format (`createAnthropic`, `@ai-sdk/anthropic`) —
 * the DIRECT-vendor (gateway-bypass) path `@ever-zero/provider-ai-anthropic` reuses. Anthropic is NOT
 * OpenAI-compatible at its native base URL (`https://api.anthropic.com/v1`): it serves `/v1/messages`
 * with the `x-api-key` + `anthropic-version` headers and Anthropic's own request/response shape. Routing
 * it through `createGateway` (the AI-Gateway protocol) or `createOpenAICompatible` (the OpenAI
 * `/chat/completions` shape) POSTs the WRONG wire format and every live call fails `gateway-exhausted`
 * — the SAME class of defect BUG 1 (the OpenRouter fix) addressed, here for the direct Anthropic edge.
 *
 * `createAnthropic({ apiKey, baseURL })` returns a provider whose `provider(modelId)` is a
 * {@link LanguageModel} the existing {@link "./agent".AiSdkAgent} path consumes UNCHANGED. The routed
 * slug (e.g. `anthropic/claude-sonnet-4-5`) has its leading `anthropic/` stripped so the bare model id
 * Anthropic's API expects (`claude-sonnet-4-5`) is sent — the failover `chain` itself is unchanged so
 * the trace still records the canonical `provider/model` slug.
 *
 * Strictly ADDITIVE: reached only when a caller opts in via `protocol: "anthropic"`; the default
 * {@link resolveGateway} (Vercel AI Gateway) and every other branch are byte-for-byte unchanged. The
 * single vendor edge still lives in THIS package (Constitution Principle 8) — `@ever-zero/provider-ai-anthropic`
 * injects `{ apiKey, baseURL, protocol: "anthropic" }` and re-imports no SDK.
 */
export function resolveAnthropicGateway(config: AgentConfig, options: CustomGatewayOptions): ResolvedGateway {
  const { apiKey, baseURL } = options;
  const provider = createAnthropic({
    ...(apiKey !== undefined ? { apiKey } : {}),
    ...(baseURL !== undefined ? { baseURL } : {}),
  });
  return {
    model: (id: string): LanguageModel => provider(stripAnthropicVendorPrefix(id)),
    chain: modelChain(config),
  };
}

/**
 * Run `attempt` against each model in the failover chain in order. The first success wins;
 * `onAttempt` reports the routed id + hop index so the trace can record `gateway.fallback`.
 * If every provider errors, raise a fatal `gateway-exhausted` error (FR-008, edge case).
 *
 * `attempt` receives the routed {@link LanguageModel} and the hop index (0 = primary).
 *
 * ABORT short-circuit: if an attempt throws because the caller's {@link AbortSignal} fired, the
 * chain STOPS immediately and an `aborted` AgentError is raised — an explicit cancel must NOT burn
 * every fallback hop (it is not a provider failure; §conformance C1 / A6). Pass `opts.signal` so the
 * loop can also reject BEFORE the next hop if the signal fires between attempts.
 */
export async function withFailover<T>(
  gw: ResolvedGateway,
  attempt: (model: LanguageModel, modelId: string, hop: number) => Promise<T>,
  onAttempt?: (modelId: string, hop: number) => void,
  opts?: { signal?: AbortSignal },
): Promise<{ value: T; modelId: string; hop: number }> {
  // A chain MUST have at least one model; an empty chain is a config error, surfaced clearly.
  if (gw.chain.length === 0) {
    throw new AgentError("gateway-exhausted", "no gateway model configured (empty failover chain)", true);
  }
  let lastError: unknown;
  for (let hop = 0; hop < gw.chain.length; hop++) {
    const modelId = gw.chain[hop];
    if (modelId === undefined) continue;
    // Cancelled between hops → reject with `aborted` rather than starting another provider.
    if (opts?.signal?.aborted) {
      throw new AgentError("aborted", "request aborted before completing", true, { cause: lastError });
    }
    onAttempt?.(modelId, hop);
    try {
      const value = await attempt(gw.model(modelId), modelId, hop);
      return { value, modelId, hop };
    } catch (err) {
      if (err instanceof AgentError && err.code === "context-window") throw err;
      lastError = err;
      // An abort is a cancel, not a provider failure: stop the chain immediately (don't fail over).
      if (isAbortError(err) || opts?.signal?.aborted) {
        throw new AgentError("aborted", "request aborted during generation", true, { cause: err });
      }
      // otherwise try the next failover; the loop exhausting means all providers failed.
    }
  }
  throw new AgentError(
    "gateway-exhausted",
    `all ${gw.chain.length} gateway provider(s) failed: [${gw.chain.join(", ")}]`,
    true,
    { cause: lastError },
  );
}

/** Scope one refusal to this generation, including retries, fallback routes and repairs. */
export function guardModelWindow(gateway: ResolvedGateway, resolve: ModelWindow): ResolvedGateway {
  let refused = false;
  function deny(): never {
    refused = true;
    throw new AgentError("context-window", "Model context unavailable");
  }
  return {
    chain: gateway.chain,
    model(id) {
      if (refused) return deny();
      const model = gateway.model(id);
      // A global model name would be resolved outside the guarded provider.
      if (typeof model === "string") return deny();
      return wrapLanguageModel({
        model,
        middleware: {
          specificationVersion: "v4",
          async transformParams({ params }) {
            if (refused) return deny();
            params.abortSignal?.throwIfAborted();
            let maximum: number;
            try {
              const profile = resolve(id);
              if (!profile) return deny();
              const meter = bindTokenWindow(profile);
              if (!meter.fits(modelData(params))) return deny();
              maximum = Math.min(params.maxOutputTokens ?? meter.outputTokens, meter.outputTokens);
              if (!Number.isSafeInteger(maximum) || maximum < 1) return deny();
            } catch { return deny(); }
            params.abortSignal?.throwIfAborted();
            return { ...params, maxOutputTokens: maximum };
          },
        },
      });
    },
  };
}

/** Internal structured turn on exactly one bound receiver. */
export async function requestPageLayout(
  route: ResolvedGateway, model: string, { prompt, schema }: PageLayoutRequest, limit: number, abortSignal: AbortSignal,
): Promise<unknown> {
  const receiver = route.model(model);
  if (typeof receiver === "string") throw new Error();
  const result = await generateText({
    model: receiver, prompt, maxRetries: 0, maxOutputTokens: limit, abortSignal,
    output: Output.object({ name: "ever_page_layout", schema: jsonSchema(schema) }),
  });
  abortSignal.throwIfAborted();
  if (result.finishReason !== "stop" || (result.usage.outputTokens ?? 0) > limit) throw new Error();
  return result.output;
}
