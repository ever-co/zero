/**
 * Contract: the @ever-zero/runtime public surface.
 *
 * The runtime is the fixed orchestration band (§7, §15, §75.3). It owns ONLY ordering +
 * tier/cache logic and reaches every capability through providers the kernel resolved ONCE
 * at boot (§75.3) — never a vendor it imports. Provider contracts come from @ever-zero/core
 * (feature 002); this file references them as types only.
 *
 * Grounding: design doc §7 (Listing 2), §8, §10, §15, §55, §75.3, §8.1. Nothing invented.
 */

import type {
  AgentProvider,
  GroundingProvider,
  CacheProvider,
  RenderEngine,
  Transformer,
  // DeployTarget is consulted at warm/deploy, not on the hot path.
} from "@ever-zero/core";

import type {
  RenderRequest,
  RenderTier,
  CacheKey,
  CachePolicy,
  GenerationTrace,
  TrafficArtifact,
  RouteManifest,
} from "./pipeline";

/**
 * The providers the kernel hands the runtime at construction. The runtime holds typed
 * tokens, NOT vendor names, and never re-resolves on the request path (§75.3).
 */
export interface ResolvedProviders {
  agent: AgentProvider;          // invoked ONLY on a cache miss (§7)
  grounding: GroundingProvider;  // request-scoped retrieval (§13, §55 step 3); `embed` is OPTIONAL (FR-032)
  cache: CacheProvider;          // the two-layer L1/L2 store (§10); L2 (`searchSemantic`/`indexSemantic`) is OPTIONAL (FR-032)
  render: RenderEngine;          // lowers one plan to the audience surface (§55, §75.3)
  transformer: Transformer;      // compiles Tier-3 novel code once, behind the policy gate (§75.3)
}

/**
 * ALIGNMENT (FR-032, shipped src/providers.ts): the runtime narrows OPTIONAL provider capabilities
 * with type guards before using them, so an exact-only KV cache or a non-embedding grounding backend
 * is still valid — L2 is then skipped and a near match becomes a miss (NFR-012):
 *   - `hasSemanticLayer(cache)`  → cache implements `searchSemantic` + `indexSemantic`
 *   - `supportsEmbedding(grounding)` → grounding implements `embed`
 */

/**
 * Runtime-level configuration read from ever.yml at boot (declarative; never executable).
 *
 * ALIGNMENT (shipped `src/runtime.ts`): every field is OPTIONAL — `createRuntime(providers)` with no
 * config is valid and defaults to safe in-process behavior. The additive fields below
 * (`manifest`/`modelVersion`/`validate`/`telemetry`/`traceSink`/`promotion`) were added during
 * hardening (FR-033); omitting any preserves the baseline. The contract originally typed
 * `cachePolicy`/`tierModels` as required — the shipped runtime made them optional (additive widening).
 */
export interface RuntimeConfig {
  /** Per-route cache policy: exact-match-only, TTL, namespace, semantic threshold (§10, FR-022). */
  cachePolicy?: Record<string, CachePolicy>;
  /** Per-tier model selection: small for classify/embed/Tier-2; large for Tier-3 (§12, FR-026). */
  tierModels?: Partial<Record<RenderTier, string>>;
  /** The committed traffic artifact the prebaker reads at warm (§8.1). */
  trafficArtifactPath?: string; // e.g. ".ever/traffic/"

  // --- ADDITIVE fields (FR-033, shipped src/runtime.ts) — all OPTIONAL ---
  /** The route manifest (§11) — concrete + parameterized valid routes for link integrity. */
  manifest?: RouteManifest;
  /** Model/prompt version override; otherwise derived from the resolved providers (a cache-key field, §10). */
  modelVersion?: string;
  /** The Validate stage's kit schema + safe-template fallback (feature 004 owns the schema, FR-009). */
  validate?: unknown; // ValidateDeps in src/pipeline/validate.ts: { kitSchema?, safeTemplate? }
  /** Optional vendor-neutral telemetry exporter; defaults to a no-op (FR-034). */
  telemetry?: unknown; // Telemetry in src/trace/telemetry.ts
  /** Optional trace sink; defaults to an in-memory ring buffer (FR-024). */
  traceSink?: unknown; // TraceSink in src/trace/trace.ts
  /** Optional promotion thresholds (distill / prebake) (FR-013). */
  promotion?: { distillThreshold?: number; prebakeThreshold?: number };
}

/**
 * The result of serving one request.
 *
 * ALIGNMENT (shipped `src/runtime.ts`): `handle(req)` returns a web-standard `Response`; `RenderResult`
 * is retained as an exported descriptor type. The shipped shape is `{ body, tier, cacheHit }` — the
 * trace is delivered via the configured trace sink and the `trace:written` hook (FR-031) rather than on
 * the per-call result, so `trace` below is documented as the source-of-record location, not a returned
 * field. A trace is STILL written for every response (§15.2, FR-024) — only the delivery channel moved.
 */
export interface RenderResult {
  /** A readable stream of the projected response (chunked/SSE/WS); low TTFB on Tier-3 (§15.1). */
  body: ReadableStream<Uint8Array>;
  tier: RenderTier;
  cacheHit: "l1" | "l2" | "miss";
  /**
   * The replayable trace for this response (§15.2). DELIVERED via the trace sink / `trace:written`
   * hook in the shipped runtime (not a field of the returned `Response`); kept here to document that
   * a trace exists for every response.
   */
  trace?: GenerationTrace;
}

/** A cache invalidation event the runtime applies (§10). Mirrors `cache-key.ts` InvalidationEvent. */
export interface InvalidationEvent {
  cause: "data" | "model" | "kit";
  tags?: string[];
}

/** The outcome of {@link Runtime.warm} (shipped). `prebaked` is required; the rest are additive diagnostics. */
export interface WarmResult {
  /** How many routes were successfully pre-baked into the cache (the original `{ prebaked }` field). */
  prebaked: number;
  /** How many prebake targets were attempted in total (additive diagnostic). */
  attempted?: number;
  /** How many targets failed to prebake — a single failure never aborts the pass (additive diagnostic). */
  failed?: number;
}

/**
 * The runtime instance. Construction injects the boot-resolved providers; the public
 * surface is intentionally tiny — the runtime is a conductor, not a capability owner.
 */
export interface Runtime {
  /**
   * Serve one request through the fixed pipeline:
   *   Ingress → Resolve → Ground → Cache → Generate(miss) → Validate → Project → Persist.
   * The cache and cheap tiers are consulted BEFORE any large model (§7, Constitution P4).
   * INVARIANT: no AgentProvider call occurs on a cache hit.
   */
  handle(req: Request): Promise<Response>;

  /**
   * Warm/prebake: read the COMMITTED traffic artifact + COMMITTED data and bake the head of
   * the demand curve to Tier-0. MUST NOT reach a production database (§8.1, FR-016, NFR-007).
   * ALIGNMENT: shipped return is {@link WarmResult} (`{ prebaked, attempted?, failed? }`); the
   * required `prebaked` field is preserved, so callers reading `{ prebaked }` are unaffected.
   */
  warm(manifest: RouteManifest): Promise<WarmResult>;

  /**
   * Roll up recorded per-route demand into a versioned, diffable artifact written back to the
   * data repo under .ever/traffic/ on a schedule (§8.1, FR-014).
   */
  rollupTraffic(): Promise<TrafficArtifact>;

  // --- ADDITIVE surface (FR-031, shipped src/runtime.ts) ---
  /**
   * Apply a cache invalidation (data tag / model / kit) against the two-layer cache (§10). Exposed
   * so the data-repo watch + self-improvement loop can drive invalidation without a redeploy (FR-039).
   */
  invalidate(ev: InvalidationEvent): Promise<{ invalidated: number }>;

  /**
   * The read-only lifecycle hook bus (the TPR signal): observers tap `request:served` /
   * `trace:written` / `promotion:emitted` / `route:prebake-candidate` / `cache:invalidated`
   * WITHOUT touching the hot path; taps are fire-and-forget and never block the response (FR-031).
   */
  readonly hooks: unknown; // RuntimeHookable (Hookable<RuntimeHooks>) in src/hooks.ts
}

/**
 * Construct a runtime from boot-resolved providers + config. The kernel calls this once;
 * the returned Runtime re-resolves nothing per request (§75.3).
 *
 * ALIGNMENT: shipped `config` is OPTIONAL (defaults to `{}`) — `createRuntime(providers)` is valid.
 */
export declare function createRuntime(
  providers: ResolvedProviders,
  config?: RuntimeConfig,
): Runtime;

/** Re-export the cache-key constructor so callers can mirror Listing 3 exactly. */
export type { CacheKey };
