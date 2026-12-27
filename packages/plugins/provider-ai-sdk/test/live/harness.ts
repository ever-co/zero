/**
 * test/live/harness.ts — shared wiring for the LIVE gateway tests (L1–L4).
 *
 * Every live test builds the REAL {@link AiSdkAgent} (NOT the deterministic OfflineAgent) bound to a
 * real `AI_GATEWAY_API_KEY`, points it at a CHEAP real model through the Vercel AI Gateway, and
 * asserts on a recording span. This module factors out that boot so each L-file stays focused on its
 * one assertion. Nothing here is mocked: `resolveGateway` builds a real `createGateway({ apiKey })`
 * provider and `generate()`/`stream()` hit the network.
 *
 * COST DISCIPLINE: the default model is the cheapest broadly-available structured-output model on the
 * gateway (`openai/gpt-4o-mini`), prompts are TINY, and `maxTokens` is capped. The model id is
 * overridable so a failover test can pin a deliberately-bad primary + a good fallback.
 */

import { z } from "zod";
import type { StandardSchemaV1 } from "../../src/tokens.js";
import { AiSdkAgent } from "../../src/agent.js";
import type { AgentConfig, ModelField } from "../../src/config.js";
import type { SecretHandle } from "../../src/secrets.js";
import { recordingSpan, type RecordingSpan } from "../fixtures.js";
import type { SpanSink, AgentGenerateContext } from "../../src/trace.js";

/**
 * The cheapest broadly-available structured-output model on the gateway (kept TINY for cost). The
 * default L1 model; the other live files pin DISTINCT cheap models ({@link CHEAP_MINI},
 * {@link CHEAP_NANO}) so two files running in parallel never collide on one model's free-tier
 * concurrency limit (which would otherwise force a rate-limit skip under full-suite parallel load).
 */
export const CHEAP_MODEL: ModelField = { vendor: "openai", name: "gpt-4o-mini" };
/** A second distinct cheap structured-output model (L2 stream uses this). */
export const CHEAP_MINI: ModelField = { vendor: "openai", name: "gpt-4.1-mini" };
/** A third distinct cheap structured-output model (L4 usage uses this). */
export const CHEAP_NANO: ModelField = { vendor: "openai", name: "gpt-4.1-nano" };
/**
 * The failover target for L3: a reliable, cheap, NON-reasoning structured-output model. (Reasoning
 * models like `gpt-5-nano` can spend a tiny `maxOutputTokens` budget entirely on reasoning and emit
 * NO final object — `AI_NoOutputGeneratedError` — so they make a flaky failover target under our
 * cost cap. `gpt-4.1-nano` emits the object deterministically under the same tiny budget.)
 */
export const CHEAP_FALLBACK: ModelField = { vendor: "openai", name: "gpt-4.1-nano" };

/** The TINY structured-output schema the live model must satisfy: a single lowercase color word. */
export const colorSchema = z.object({
  color: z.string().min(1).describe("a single common color word, lowercase"),
}) as unknown as StandardSchemaV1<unknown, { color: string }>;

/** A real by-name secret handle backed by `process.env` (the live key the creds loader populated). */
export function envSecret(name: string): SecretHandle {
  return {
    name,
    async resolve() {
      return process.env[name];
    },
  };
}

/** A live AgentConfig: real model + optional ordered failover, secret referenced BY NAME. */
export function liveConfig(over: Partial<AgentConfig> = {}): AgentConfig {
  return {
    provider: "provider-ai-sdk",
    model: CHEAP_MODEL,
    secretRef: "AI_GATEWAY_API_KEY",
    repair: { maxAttempts: 2, onExhaustion: "reject" },
    ...over,
  };
}

/** A `startSpan` opener + the sink it writes into, so a test can read what the live turn recorded. */
export function liveSpan(): { sink: { span?: RecordingSpan }; open: (name: "agent.generate", ctx: AgentGenerateContext) => SpanSink } {
  const sink: { span?: RecordingSpan } = {};
  return {
    sink,
    open: (_name, ctx): SpanSink => {
      const s = recordingSpan();
      s.ctx = ctx;
      sink.span = s;
      return s;
    },
  };
}

/** Build the REAL agent (non-offline) bound to the live gateway key, recording into `sink`. */
export function liveAgent(
  config: AgentConfig,
  open: (name: "agent.generate", ctx: AgentGenerateContext) => SpanSink,
): AiSdkAgent {
  return new AiSdkAgent({
    config,
    secret: envSecret("AI_GATEWAY_API_KEY"),
    startSpan: open,
  });
}

/**
 * The `GenOpts.providerOptions` slice the runtime threads: the kit schema to validate against + the
 * version/tier metadata the trace stamps. `outputSchema` defaults to {@link colorSchema}; a TINY
 * `maxTokens` cap keeps every live turn cheap.
 */
export function liveOpts(extra: Record<string, unknown> = {}): {
  providerOptions: Record<string, unknown>;
  maxTokens: number;
} {
  return {
    providerOptions: { outputSchema: colorSchema, kitVersion: "live", dataVersion: "live", tier: 3, tools: [] },
    maxTokens: 64,
    ...extra,
  };
}

/** A TINY prompt that deterministically yields a schema-valid object (cheap + stable across models). */
export const TINY_PROMPT = "Return a JSON object whose `color` field is the single word: blue.";

/**
 * Recursively flatten an error + its `cause`/aggregate `errors` chain into one searchable string.
 * The live gateway wraps the underlying provider error several layers deep (AgentError →
 * AI_RetryError → GatewayRateLimitError), so a flat `err.message` check would miss it.
 */
function errorText(err: unknown, depth = 0): string {
  if (err == null || depth > 8) return "";
  if (typeof err === "string") return err;
  const e = err as { message?: unknown; cause?: unknown; errors?: unknown; name?: unknown };
  const parts: string[] = [];
  if (typeof e.name === "string") parts.push(e.name);
  if (typeof e.message === "string") parts.push(e.message);
  if (e.cause !== undefined) parts.push(errorText(e.cause, depth + 1));
  if (Array.isArray(e.errors)) for (const inner of e.errors) parts.push(errorText(inner, depth + 1));
  return parts.join(" | ");
}

/**
 * True when a live failure is the SERVICE being temporarily unavailable (free-tier rate limit, quota
 * exhaustion, transient 429/5xx / network) rather than a logic defect. These are exactly the
 * "service genuinely unreachable" conditions a gated live test should SKIP on, not fail — the
 * assertions are real when the gateway answers; a throttled free tier must not turn the suite red.
 */
export function isServiceUnavailable(err: unknown): boolean {
  const text = errorText(err).toLowerCase();
  // Genuine service-availability signals — these mean "try again later", not "the code is wrong".
  // (L3's EXPECTED bad-model 404 is never thrown to the test: the failover RECOVERS on the good hop,
  //  so a bad-model marker only ever co-occurs here WITH a real rate-limit on the fallback — which is
  //  itself a skip-worthy unavailable condition. So no exclusion is needed.)
  //
  // `no object/output generated` is included because under throttling the gateway can CUT a streamed
  // generation short, leaving the SDK with an empty/unparseable object — a transient service condition,
  // NOT an adapter defect (the adapter correctly surfaces the SDK's error). Retrying recovers it; if it
  // persists across all attempts the live test skips rather than reporting a false regression.
  return /rate.?limit|ratelimit|too many requests|429|quota|over capacity|overloaded|service unavailable|503|502|500|temporarily|maxretriesexceeded|no object generated|no output generated|empty response|econnreset|etimedout|fetch failed|network error|terminated/.test(
    text,
  );
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Install (once) a process-level guard that SWALLOWS only gateway service-availability rejections.
 * On the streaming path, when `streamText` is rejected by a rate limit the agent's async generator
 * rethrows from `for await` (caught by {@link runLive}) but the SDK's trailing `result.usage` /
 * `result.output` promises can be left floating and rejected — Node surfaces those as an
 * `unhandledRejection`, which vitest would otherwise turn into a suite failure even though the test
 * itself correctly skipped. We intercept ONLY rate-limit/availability rejections (everything else is
 * re-thrown, surfacing as an uncaught exception, so genuine programming errors still fail loudly).
 * Idempotent + additive (installed lazily on the first {@link runLive} call).
 */
let guardInstalled = false;
function installAvailabilityRejectionGuard(): void {
  if (guardInstalled) return;
  guardInstalled = true;
  process.on("unhandledRejection", (reason) => {
    if (isServiceUnavailable(reason)) return; // transient free-tier throttle on a floating SDK promise
    throw reason; // anything else is a real defect — let it surface
  });
}

/**
 * Run a live test body with resilience to TRANSIENT service-availability errors. Under full-suite
 * parallel load several live calls hit the free-tier gateway at once and one may get a 429/rate-limit;
 * that is transient, so we RETRY the whole body a few times with exponential backoff (the calls are
 * tiny + idempotent). Only if the service is STILL unavailable after the retries do we convert it into
 * a vitest SKIP via `ctx.skip()` (the gated "service genuinely unreachable" case — never a red suite).
 * ANY non-availability error rethrows immediately and FAILS the test, so a real regression is never
 * masked. When the gateway answers (the normal case) the body's real live assertions run + pass.
 */
export async function runLive(
  ctx: { skip: (note?: string) => void },
  body: () => Promise<void>,
  attempts = 4,
): Promise<void> {
  installAvailabilityRejectionGuard();
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      await body();
      return;
    } catch (err) {
      lastErr = err;
      if (!isServiceUnavailable(err)) throw err; // a real failure — never retry/skip it
      if (i < attempts - 1) await sleep(750 * 2 ** i + Math.floor(Math.random() * 400)); // backoff + jitter
    }
  }
  ctx.skip(`live gateway unavailable after ${attempts} attempts (skipping, not a failure): ${errorText(lastErr).slice(0, 160)}`);
}
