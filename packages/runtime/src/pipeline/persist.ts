/**
 * Stage 8 · Persist (§7 step 8, §10, §15.2, §8.1): stream to client; write to cache; emit trace + telemetry.
 *
 * Persist closes the loop. On a MISS it writes the freshly-generated plan into the two-layer cache
 * (the 3→1 stream-and-fill promotion, §10) — for Tier-3 it consumes the tee'd cache branch so the
 * cache fills independent of client pace (§15.1). It writes the replayable generation trace for
 * EVERY response (hit or miss, §15.2) and fires the per-route demand hook (the TPR signal, §8.1) so
 * the recorder + promotion loop observe the request — all WITHOUT blocking the response.
 *
 * INVARIANT: a trace is written for every response so (intent, dataVersion, seed) replays exactly.
 *
 * Grounding: §7 step 8, §10 (stream-and-fill), §15.2 (trace), §8.1 (demand). Nothing invented.
 */

import { teeForStreamAndFill } from "../concurrency/backpressure.js";
import { intentToQuery, type TwoLayerCache } from "../cache/two-layer.js";
import type { PolicyResolver } from "../cache/policy.js";
import { asRuntimeError, RuntimeError } from "../errors.js";
import { routeKeyFamily, type DemandSignal, type RuntimeHookable } from "../hooks.js";
import type { SynthesisResult } from "../tiers/tier3-synthesis.js";
import { buildTrace, type TraceSink } from "../trace/trace.js";
import {
  buildStructuralTrace,
  NOOP_GENERATION_TRACE_SINK,
  type AgentUsage,
  type GenerationTraceSink,
} from "../trace/structural-trace.js";
import { AUDIENCES, RenderTier } from "../types.js";
import type { Audience, CacheKey, CachePolicy, RenderPlan } from "../types.js";
import type { PipelineContext } from "./context.js";
import { degradationKinds } from "./degradation.js";

export interface PersistDeps {
  cache: TwoLayerCache;
  policies: PolicyResolver;
  traceSink: TraceSink;
  hooks: RuntimeHookable;
  versions: { modelVersion: string; kitVersion: string };
  /**
   * The STRUCTURAL OTel-trace sink (§76.2, FR-018) — receives one correlated span tree per served
   * request so a host (the `@ever-zero/e2e` plugin) can forward it to `otel.record(trace)`. DEFAULT = a
   * no-op (the runtime renders exactly as before; FR-020, ABSENCE_DOES_NOT_BREAK_RENDER). Invoked
   * defensively so a misbehaving sink can never break the response.
   */
  onGenerationTrace?: GenerationTraceSink;
}

/** Build the persist stage. Writes cache (miss only), trace (always), and the demand hook (always). */
export function makePersist(deps: PersistDeps) {
  return async function persist(ctx: PipelineContext): Promise<PipelineContext> {
    if (!ctx.request || !ctx.key || !ctx.snapshot || !ctx.plan || ctx.tier === undefined) {
      throw new RuntimeError(
        "persist-failed",
        "Persist ran before the context carried request+key+snapshot+plan+tier",
        { stage: "persist" },
      );
    }

    // Neither plan fanout nor traces, demand and promotion may persist private inputs.
    if (ctx.web?.shared === false) return ctx;
    try {
      const semanticQuery = intentToQuery(ctx.key);
      // 050 FR-028: decide the degradation ONCE, before anything is written, so the cached plan, the
      // structural trace and the response header all carry the same kinds.
      const degradation = degradationKinds(ctx);

      // --- Cache write (MISS only): the 3→1 stream-and-fill promotion (§10). ---
      if (!ctx.hit) {
        const policy = deps.policies.policyFor(ctx.request.route);
        // For Tier-3 the body is a tee'd stream; the cache branch was already split at synthesis,
        // so writing the plan object here is the durable record. The streamed bytes are the SAME
        // generation (the conductor served the client branch). cache.fill is the L1/L2 write.
        // A degraded plan is cached WITH its kinds, so a later hit serves them too (a clean plan is
        // cached byte-identically to before).
        const cachedPlan = degradation.length > 0 ? { ...ctx.plan, degradation } : ctx.plan;
        await deps.cache.fill(ctx.key, policy, cachedPlan, semanticQuery);

        // --- Cross-audience reuse (§55, FR-025): a generation is paid ONCE and reused across
        //     audiences. The validated plan is audience-AGNOSTIC (Project lowers it per audience at
        //     serve time, P7), and the cache key differs only in the `audience` field, so the SAME
        //     plan is a valid cache entry for every sibling surface. Fan the fill out to the siblings
        //     so a follow-on request for a different audience (e.g. an agent call after a human GET)
        //     is an instant L1 hit with NO second model call. Fire-and-forget + per-sibling isolated:
        //     the load-bearing response was already served; a sibling write MUST NOT fail it. ---
        if (policy.crossAudienceReuse !== false) {
          void fanOutSiblingAudiences(deps.cache, ctx.key, policy, cachedPlan);
        }
      }

      // --- Trace (ALWAYS, hit or miss): the replayable record (§15.2). ---
      const trace = buildTrace({
        intent: ctx.request.intent,
        groundingSnapshot: ctx.snapshot,
        modelVersion: deps.versions.modelVersion,
        kitVersion: deps.versions.kitVersion,
        seed: ctx.request.seed,
        tier: ctx.tier,
        cacheHit: ctx.cacheHit ?? "miss",
        audience: ctx.request.audience,
      });
      // Trace write MUST NOT fail the response (§15.2) — swallow sink errors.
      void Promise.resolve(deps.traceSink.write(trace)).catch(() => {});
      // A misbehaving tap MUST NOT surface as an unhandled rejection — swallow per fire-and-forget.
      void Promise.resolve(deps.hooks.callHook("trace:written", trace)).catch(() => {});

      // --- Structural OTel trace (§76.2, FR-018): build the correlated span tree for this served
      //     request and hand it to the observability sink (default no-op). This is the SECOND trace
      //     shape (the span tree, distinct from the flat replay trace above) that the OTel hook
      //     records. The sink MUST NOT break render — wrapped in try/catch (ABSENCE_DOES_NOT_BREAK_RENDER,
      //     FR-020). Built only when a sink is wired so the default render path does zero extra work. ---
      const onGenerationTrace = deps.onGenerationTrace ?? NOOP_GENERATION_TRACE_SINK;
      if (onGenerationTrace !== NOOP_GENERATION_TRACE_SINK) {
        try {
          const structural = buildStructuralTrace({
            route: ctx.request.route,
            intent: ctx.request.intent,
            snapshot: ctx.snapshot,
            modelVersion: deps.versions.modelVersion,
            kitVersion: deps.versions.kitVersion,
            seed: ctx.request.seed,
            tier: ctx.tier,
            cacheHit: ctx.cacheHit ?? "miss",
            audience: ctx.request.audience,
            generationCostMs: ctx.generationCostMs ?? 0,
            ...(ctx.generationCostUsd !== undefined ? { generationCostUsd: ctx.generationCostUsd } : {}),
            ...(readAgentUsage(ctx) ? { agentUsage: readAgentUsage(ctx)! } : {}),
            ...(degradation.length > 0 ? { degradation } : {}),
          });
          onGenerationTrace(structural);
        } catch {
          // Observability MUST NOT break render (FR-020) — swallow.
        }
      }

      // --- Demand hook (ALWAYS): the TPR signal the recorder + promotion loop observe (§8.1). ---
      const signal: DemandSignal = {
        route: ctx.request.route,
        routeKeyFamily: routeKeyFamily(ctx.request.route, ctx.request.intent),
        intent: ctx.request.intent,
        tier: ctx.tier,
        cacheHit: ctx.cacheHit ?? "miss",
        generationCostMs: ctx.generationCostMs ?? 0,
        at: trace.timestamp,
      };
      if (ctx.generationCostUsd !== undefined) signal.generationCostUsd = ctx.generationCostUsd;
      // Forward the request's user-agent so the FR-030 speculative pre-gen loop can self-exclude a
      // speculation's own served signal (it marks its synthetic requests with a known user-agent).
      const userAgent = ctx.parsed?.headers.get("user-agent");
      if (userAgent) signal.userAgent = userAgent;
      // The manifest-resolved next-route links the served plan emitted (integrity-checked at Project,
      // §11) — the candidate next routes the FR-030 speculative pre-generation loop reads off the
      // demand signal. Only RESOLVED links are forwarded (a dropped/dangling link is never speculated).
      const nextRoutes = resolvedNextRoutes(ctx.plan);
      if (nextRoutes.length > 0) signal.links = nextRoutes;
      // Fire-and-forget the TPR demand atom; a throwing tap never breaks the response (§8.1).
      void Promise.resolve(deps.hooks.callHook("request:served", signal)).catch(() => {});

      return degradation.length > 0 ? { ...ctx, trace, degradation } : { ...ctx, trace };
    } catch (err) {
      // A persist failure must not corrupt an already-streamed response; surface it for telemetry
      // but the body was already handed to the client at project.
      throw asRuntimeError(err, "persist-failed", "persist");
    }
  };
}

/**
 * Narrow the context's OPTIONAL metered {@link AgentUsage} for the structural `agent.generate` subtree.
 * Returns `undefined` when no tier/adapter reported usage (the creds-free offline path), so the
 * structural trace fills the deterministic offline subtree (provider "offline", 0 tokens, 0 cost).
 * Reads only the conventional numeric/string fields and ignores anything else on the opaque value.
 */
function readAgentUsage(ctx: PipelineContext): AgentUsage | undefined {
  const raw = ctx.agentUsage;
  if (raw === null || typeof raw !== "object") return undefined;
  const u = raw as Record<string, unknown>;
  const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);
  const usage: AgentUsage = {};
  const promptTokens = num(u.promptTokens);
  const outputTokens = num(u.outputTokens);
  const provider = str(u.provider);
  const model = str(u.model);
  const fallbackHops = num(u.fallbackHops);
  const costUsd = num(u.costUsd);
  const constrainBackend = str(u.constrainBackend);
  if (promptTokens !== undefined) usage.promptTokens = promptTokens;
  if (outputTokens !== undefined) usage.outputTokens = outputTokens;
  if (provider !== undefined) usage.provider = provider;
  if (model !== undefined) usage.model = model;
  if (fallbackHops !== undefined) usage.fallbackHops = fallbackHops;
  if (costUsd !== undefined) usage.costUsd = costUsd;
  if (constrainBackend !== undefined) usage.constrainBackend = constrainBackend;
  // Only return a usage object when at least one field was present (else the offline default applies).
  return Object.keys(usage).length > 0 ? usage : undefined;
}

/**
 * Fan the miss-path cache fill out to the SIBLING audiences (§55, FR-025: "a generation paid once
 * MUST be reusable across audiences"). The validated plan is audience-agnostic — Project lowers it
 * per audience at serve time (P7) — and the cache key differs ONLY in the `audience` field, so the
 * SAME plan is a correct cache entry for every other surface. We compute the sibling key by swapping
 * just `audience` (every other field, incl. the visitor class + dataVersion, is preserved), then run
 * the normal {@link TwoLayerCache.fill} so the sibling write reuses the exact same L1 keying, L2
 * embedding/namespace, and invalidation tags as the primary write.
 *
 * INVARIANTS preserved:
 *  - Shared-vs-per-visitor namespace: untouched — only `audience` changes, and the crawler audience
 *    still collapses to the shared namespace via the existing `namespaceFor` rule (cache/namespace).
 *  - Identity safety: no claims/PII are introduced — the sibling carries the SAME visitor class.
 *  - Determinism: the sibling entry projects to its own surface from the same plan, byte-for-byte as
 *    if it had generated independently.
 *
 * It is BEST-EFFORT + PER-SIBLING ISOLATED: the requesting audience's response was already served and
 * its own fill awaited; a sibling write failing (e.g. a flaky L2 index) MUST NEVER surface — each is
 * wrapped so one failure neither rejects the returned promise nor blocks the other siblings. The
 * returned promise settles when every sibling has been attempted (a test can await it via the cache
 * spy), but the caller fires it `void` so it never gates the response (Principle 4, NFR-006).
 *
 * The semantic query is recomputed per sibling key (audience does not fold into `intentToQuery`, so it
 * is identical across siblings; recomputing keeps the write self-contained rather than assuming it).
 */
export async function fanOutSiblingAudiences(
  cache: TwoLayerCache,
  primaryKey: CacheKey,
  policy: CachePolicy,
  plan: RenderPlan,
): Promise<void> {
  const siblings: Audience[] = AUDIENCES.filter((a) => a !== primaryKey.audience);
  await Promise.all(
    siblings.map(async (audience) => {
      const siblingKey: CacheKey = { ...primaryKey, audience };
      try {
        await cache.fill(siblingKey, policy, plan, intentToQuery(siblingKey));
      } catch {
        // A sibling fan-out write is purely opportunistic — swallow so it can never fail the
        // already-served response nor abort the remaining siblings (§8.1 fire-and-forget discipline).
      }
    }),
  );
}

/**
 * The DISTINCT, manifest-RESOLVED next-route targets the served plan emitted (§11). The project stage
 * already ran link integrity (integrity.ts) so every `resolved` link points at a real manifest route;
 * we forward only those (a dropped/dangling link is never a speculation candidate, FR-019/FR-030). The
 * result is deduped + order-stable so the demand signal carries a clean candidate set. Defensive over a
 * malformed plan with no `links` array (the hot path never re-validates upstream output).
 */
function resolvedNextRoutes(plan: { links?: { toRoute: string; resolved: boolean }[] }): string[] {
  const links = plan.links ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const link of links) {
    if (!link.resolved || typeof link.toRoute !== "string" || link.toRoute.length === 0) continue;
    if (seen.has(link.toRoute)) continue;
    seen.add(link.toRoute);
    out.push(link.toRoute);
  }
  return out;
}

/**
 * Split a Tier-3 synthesis stream into a client body + a cache-fill collector. Used by the conductor
 * when it wants to await the FULL generation for the durable cache write while the client streams.
 */
export function streamAndFill(synthesis: SynthesisResult): {
  body: ReadableStream<Uint8Array>;
  collected: Promise<Uint8Array>;
} {
  // synthesize() already tee'd; re-expose its branches for the conductor. If a caller needs a fresh
  // tee (e.g. the body was reconstructed), this helper makes the intent explicit.
  return { body: synthesis.tee.toClient, collected: synthesis.tee.collected };
}

/** Re-export so callers can tee an arbitrary stream the same way (§15.1). */
export { teeForStreamAndFill };
/** Re-export the tier enum so persist consumers can compare without importing types directly. */
export { RenderTier };
