/**
 * The accumulating context threaded through the fixed eight-stage pipeline (pipeline.ts contract).
 *
 * The ORDER of stages is the constitutional invariant (Principle 4): cache + cheap tiers BEFORE any
 * large model. The context accumulates as each stage runs; an early `hit` short-circuits
 * generate→validate (the fast path, §7 Listing 2).
 *
 * Grounding: §7 (Listing 2), §55, §75.3. Nothing invented.
 */

import type { CacheProbeResult } from "../cache/two-layer.js";
import type { WebDecision } from "../web/policy.js";
import type { DocumentMatch } from "../web/routes.js";
import type {
  CacheHit,
  CacheKey,
  GenerationTrace,
  GroundingSnapshot,
  RenderPlan,
  RenderRequest,
  RenderTier,
  ValidationResult,
} from "../types.js";

/** The eight named stages, in their immutable order (§7, §55). */
export type StageName =
  | "ingress" // 1 · terminate HTTP/HTTPS/WS; parse URL/headers/cookies/auth
  | "resolve" // 2 · classify human|agent; derive intent + visitor → RenderRequest
  | "ground" // 3 · retrieve grounding (miss only); compute data-version hash
  | "cache" // 4 · L1 exact then L2 semantic; HIT → skip to project (the fast path)
  | "generate" // 5 · MISS only: cheapest viable tier; the ONE model call
  | "validate" // 6 · schema + faithfulness; repair or safe-template fallback
  | "project" // 7 · lower ONE plan to the audience surface
  | "persist"; // 8 · stream to client; write to cache; emit trace + telemetry

/** The fixed stage order — the single source of truth the conductor iterates (FIXED, not pluggable). */
export const STAGE_ORDER: readonly StageName[] = [
  "ingress",
  "resolve",
  "ground",
  "cache",
  "generate",
  "validate",
  "project",
  "persist",
] as const;

/** What the cache produced — the plan + the layer it came from (drives Tier-1 serve). */
export interface CacheHitInfo {
  tier: RenderTier;
  plan: RenderPlan;
  via: "l1" | "l2";
}

/** The accumulating context threaded through the pipeline (pipeline.ts contract). */
export interface PipelineContext {
  /** Accepted document request only. Rejections never reach resolution or grounding. */
  web?: Extract<WebDecision, { status: 200 }>;
  document?: DocumentMatch;
  /** The raw request (stage 1 input). */
  raw: Request;
  /**
   * Parsed URL/headers/path from ingress. `method` is OPTIONAL (additive) — the HTTP method the
   * request arrived with, surfaced for downstream classification without re-parsing the raw request.
   */
  parsed?: { url: URL; path: string; headers: Headers; method?: string };
  /** The resolved render request (after resolve). */
  request?: RenderRequest;
  /** The composite cache key (after the data version is known). */
  key?: CacheKey;
  /** The grounding snapshot (after ground — miss path only). */
  snapshot?: GroundingSnapshot;
  /** The raw two-layer probe result (after cache). */
  probe?: CacheProbeResult;
  /** A cache hit, short-circuiting generate→validate (the fast path). */
  hit?: CacheHitInfo;
  /** The generated/validated plan (after generate, or lifted from a hit). */
  plan?: RenderPlan;
  /** The tier actually served at. */
  tier?: RenderTier;
  /** Which cache layer served (or "miss"). */
  cacheHit?: CacheHit;
  /** The validation outcome (after validate). */
  validation?: ValidationResult;
  /** The streamable response body (after project). */
  body?: ReadableStream<Uint8Array>;
  /** The content type for the projected audience. */
  contentType?: string;
  /**
   * The post-gate PLACEMENT decision for this request — WHERE the projected output runs
   * (server-edge default, server-sandbox, or the governed client tier; 026 §58.2). Decided around
   * the project stage. Typed as `unknown` to avoid a context→placement import cycle; the project
   * stage narrows it. Absent until the project stage runs (additive — `placement` was not present
   * on the prior context shape, so existing readers are unaffected).
   */
  placement?: unknown;
  /**
   * The Content-Security-Policy header VALUE to set on the served human-html response (016 FR-013 /
   * FR-006 runtime half; 026 FR-013). Built around the project stage from the strict CSP + Trusted-
   * Types policy + the resolved placement profile's connect-src host allowlist. Present ONLY when CSP
   * is enabled (the default) AND the audience is `human-html`; absent otherwise (additive — `csp` was
   * not on the prior context shape, so existing readers are unaffected). `toResponse` reads it and
   * sets `content-security-policy`. Typed as `string` (the final header value); the project stage owns
   * its construction so the conductor stays config-agnostic.
   */
  csp?: string;
  /** The generation trace (after persist). */
  trace?: GenerationTrace;
  /** Wall-clock generation cost in ms for this request (0 on a hit). */
  generationCostMs?: number;
  /**
   * OPTIONAL metered generation cost in USD for this request, when a tier handler or the agent
   * adapter reports one. Flows into the `request:served` demand signal to feed denial-of-wallet
   * budgets (§76.5). Absent on a hit and whenever no USD metering is available.
   */
  generationCostUsd?: number;
  /**
   * OPTIONAL metered AGENT usage for the structural OTel `agent.generate` subtree (§76.2, FR-018):
   * prompt/output token counts, the provider/model that served, fallback hops, and the constrained-
   * decode backend (local tier). Set by a tier/agent adapter that meters usage; ABSENT ⇒ the
   * structural trace fills the offline/zero subtree (provider "offline", 0 tokens, 0 cost) — the
   * creds-free default. Typed as `unknown` to avoid a context→trace import cycle; persist narrows it.
   */
  agentUsage?: unknown;
  /**
   * Tier-3 stream-and-fill artifact: the tee'd client/cache branches of the synthesis stream.
   * Present ONLY on a Tier-3 miss; persist may use the cache branch for the durable fill (§10).
   * Typed as `unknown` here to avoid a context→tier import cycle; persist narrows it.
   */
  synthesis?: unknown;
  /**
   * The outcome of the Tier-3 CODEGEN self-healing loop (§9.3) — present ONLY on a Tier-3 miss when
   * the heal seam is bound: `first-pass` (cleared attempt 1) | `healed` (re-prompted with the EXACT
   * error and recovered) | `fallback` (exhausted N≈3 / the §25 budget → a safe Tier-2 template, never
   * broken code). Typed as `unknown` to avoid a context→synthesis import cycle; readers narrow it.
   * Surfaced so the wiring is observable end-to-end (the loop ran, and re-ran on a forced failure).
   */
  heal?: unknown;
  /**
   * How this answer was degraded (050 FR-028), accumulated across stages: `offline-agent` from
   * generate; persist folds in the validate/heal outcome and any kinds a cached plan carried, and
   * the response lists the result in `x-ever-degraded`. Absent on a clean render.
   */
  degradation?: string[];
}

/** A pipeline stage: a pure-ish transform of the accumulating context. */
export type Stage = (ctx: PipelineContext) => Promise<PipelineContext>;

/**
 * Construct the initial pipeline context from a raw request. The single place the conductor seeds
 * its accumulator, so the seed shape lives in exactly one location (DRY).
 */
export function initialContext(raw: Request): PipelineContext {
  return { raw };
}

/**
 * True iff the context carries a resolved {@link RenderRequest} (after Resolve). A typed guard so
 * stages can narrow `ctx.request` to non-undefined without an inline truthiness check.
 */
export function isResolved(
  ctx: PipelineContext,
): ctx is PipelineContext & { request: RenderRequest } {
  return ctx.request !== undefined;
}

/**
 * True iff the cache stage produced a hit — the fast path that short-circuits generate→validate.
 * Narrows `ctx.hit` to a present {@link CacheHitInfo} (§7 Listing 2).
 */
export function isCacheHit(
  ctx: PipelineContext,
): ctx is PipelineContext & { hit: CacheHitInfo } {
  return ctx.hit !== undefined;
}
