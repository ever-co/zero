/**
 * The provider surface the runtime reaches through — boot-resolved tokens, never vendors (§75.3).
 *
 * `AgentProvider` and `GroundingProvider` are imported from `@ever-zero/core` (the real, shared
 * contracts). The remaining capability contracts the runtime consults — `CacheProvider`,
 * `RenderEngine`, `Transformer` — are also referenced by the runtime-api contract as living in
 * `@ever-zero/core`, and `@ever-zero/core` now DOES export interfaces by those names (D8 landed LOOSE
 * structural placeholders in `packages/core/src/lifecycle/index.ts`: `CacheProvider {get?,set?}`,
 * `RenderEngine {render?}`, `Transformer {transform?}` — the minimal shapes a `ProviderRef` is
 * typed against). But the contracts the runtime declares below are RICHER and genuinely DIVERGE
 * from those loose bases (a two-layer cache with `searchSemantic`/`indexSemantic`/`invalidateTags`;
 * `RenderEngine.project(plan, audience)` + `kitVersion`; `Transformer.compile → CompileResult` with
 * SRI). So this is NOT the behavior-neutral re-export the original M0 note assumed: collapsing onto
 * the loose core bases would DROP the behavioral surface the runtime relies on.
 *
 * DECISION (D9): whether `@ever-zero/core` should own these RICH
 * contracts (so these versions re-export from one canonical source) or keep the loose D8
 * placeholders (the rich versions structurally satisfy the ref and live where the behavior lives)
 * is a deliberate design call — not a mechanical collapse. Default: keep loose (the D8 status
 * quo). The runtime imports the INTERFACES only — never an implementation.
 *
 * Grounding: contracts/runtime-api.ts (ResolvedProviders), §30, §34–§37, §75.3, Constitution P8.
 */

import type { StandardSchemaV1 } from "@standard-schema/spec";
import type {
  AgentProvider,
  GroundingProvider,
  RuntimeProvider,
  RuntimeHandle,
} from "@ever-zero/core";
import type {
  Audience,
  CacheKey,
  RenderPlan,
  RenderRequest,
} from "./types.js";

export type { AgentProvider, GroundingProvider };
// 035-runtime-provider: re-export the active-runtime provider type for `ResolvedProviders.runtime`.
// NOTE: `RuntimeHandle` is intentionally NOT re-exported here — `@ever-zero/runtime`'s public surface
// already owns a DIFFERENT `RuntimeHandle` (the shadow request handler in `./shadow/branch.ts`).
// Consumers import the booted `@ever-zero/core` `RuntimeHandle` from `@ever-zero/core` directly (FR-015).
export type { RuntimeProvider } from "@ever-zero/core";

// ---------------------------------------------------------------------------
// CacheProvider — the two-layer (L1 exact KV + L2 semantic vector) store (§10).
// The runtime calls this contract; the storage DRIVER (unstorage) is feature 010.
// ---------------------------------------------------------------------------

/** A semantically-matched L2 hit: the stored plan plus its similarity score. */
export interface SemanticMatch {
  storageKey: string;
  plan: RenderPlan;
  /** Cosine (or provider-defined) similarity in [0,1]; compared to the route's threshold. */
  similarity: number;
  /** The dataVersion the entry was stored under — MUST equal the request's to serve (FR-023). */
  dataVersion: string;
}

/**
 * The two-layer cache contract. L1 is exact KV; L2 is semantic vector search. Both are reached
 * through ONE provider so the storage driver stays swappable (Appendix L.4).
 *
 * DIVERGENCE: `@ever-zero/core` now owns a LOOSE `CacheProvider {get?,set?}` base (D8,
 *   lifecycle/index.ts). This contract is a RICHER superset — `getExact`/`setExact`/`removeExact`
 *   (L1), optional `searchSemantic`/`indexSemantic` (L2), and `invalidateTags`/`clearAll` — so
 *   collapsing onto core's loose base is NOT behavior-neutral (it would drop the two-layer surface
 *   the runtime depends on). Making core's `CacheProvider` canonical-rich is a deliberate
 *   design decision; default keeps the loose base.
 */
export interface CacheProvider {
  // --- L1: exact key/value over an unstorage-backed driver ---
  /** Read an exact entry by its hashed storage key. */
  getExact(storageKey: string): Promise<RenderPlan | undefined>;
  /** Write an exact entry, optionally with a TTL and invalidation tags. */
  setExact(
    storageKey: string,
    plan: RenderPlan,
    opts?: { ttlSeconds?: number; tags?: string[] },
  ): Promise<void>;
  /** Delete an exact entry. */
  removeExact(storageKey: string): Promise<void>;

  // --- L2: semantic vector search (optional — a driver may not support it) ---
  /**
   * Find the nearest semantic match for an embedding within a namespace, scoped to a
   * dataVersion. Returns undefined when L2 is unsupported or nothing is near.
   */
  searchSemantic?(
    embedding: number[],
    opts: { namespace: string; dataVersion: string; minSimilarity: number },
  ): Promise<SemanticMatch | undefined>;
  /** Index a plan into the L2 store under an embedding (promotion 3→1 stream-and-fill). */
  indexSemantic?(
    embedding: number[],
    plan: RenderPlan,
    opts: { namespace: string; dataVersion: string; tags?: string[] },
  ): Promise<void>;

  // --- invalidation ---
  /** Invalidate every entry carrying any of these tags (data-version sweep, §10). */
  invalidateTags(tags: string[]): Promise<number>;
  /** Clear everything (model/kit version bump — a global sweep, §10). */
  clearAll(): Promise<number>;
}

// ---------------------------------------------------------------------------
// RenderEngine — lowers ONE plan to the audience surface (§55, §75.3).
// ---------------------------------------------------------------------------

/** A projected response: a byte stream + the content type for the audience. */
export interface Projection {
  body: ReadableStream<Uint8Array>;
  contentType: string;
}

/**
 * The author-facing OUTPUT MODE the runtime resolves per route and passes to {@link RenderEngine.lower}
 * (018-output-modes, FR-010). `mode` is the lowering target the author set (`site` | `app` | `mobile`
 * in `@ever-zero/kit-html`, but typed as a bare `string` here so the runtime stays decoupled from any one
 * render kit's mode vocabulary — Constitution P8 / §75.3). `subMode` rides an `app` override (e.g.
 * `islands` | `rsc`). This is the runtime-side mirror of the kit's resolved `{ mode, subMode? }`.
 */
export interface OutputModeSelection {
  /** The effective lowering target for the route (a render-kit mode id, e.g. "site" | "app"). */
  mode: string;
  /** An optional sub-mode (e.g. an `app` renderer's "islands" | "rsc"). */
  subMode?: string;
}

/**
 * The render engine projects exactly one validated plan to a requested audience. The runtime
 * never owns the IR (feature 004) — it only invokes this contract (Constitution P7, §55).
 *
 * DIVERGENCE: `@ever-zero/core` now owns a LOOSE `RenderEngine {render?(ir, opts?)}` base (D8,
 *   lifecycle/index.ts). This contract is a RICHER superset — a typed `project(plan, audience)` plus
 *   a `kitVersion` cache-key field — so collapsing onto core's loose base is NOT behavior-neutral.
 *   Making core's `RenderEngine` canonical-rich is a deliberate design decision; the default keeps the loose base, this richer view local.
 */
export interface RenderEngine {
  /** The kit version this engine projects against — a cache-key field (§10). */
  readonly kitVersion: string;
  /**
   * The Standard Schema describing this engine's VALID IR (P3 core-renderschema). OPTIONAL +
   * additive — mirrors the new `RenderEngine.schema` field on @ever-zero/core's loose base
   * (lifecycle/index.ts), so the resolved engine MAY advertise its OWN per-catalog schema and the
   * runtime PREFERS it at the validate gate over the conservative DEFAULT_RENDER_KIT_SCHEMA (see
   * runtime.ts {@link resolveKitSchema}; §13, §55 step 5, FR-009). An engine that advertises none is
   * unaffected — the runtime default still applies. A `StandardSchemaV1` so no validator vendor is
   * named here (§75.3, Constitution P8). Feature-004 owns the IR; the runtime only consults the seam.
   */
  readonly schema?: StandardSchemaV1<unknown>;
  /** Lower one plan to the audience surface. The contract FLOOR every engine satisfies. */
  project(plan: RenderPlan, audience: Audience): Promise<Projection> | Projection;
  /**
   * Lower one plan to the audience surface FOR A RESOLVED OUTPUT MODE (018-output-modes, FR-010):
   * the author's `output:` setting (global or per-route) selects the lowering target (e.g. `site`
   * static HTML vs `app` islands) via the render kit's renderer registry. OPTIONAL + additive — an
   * engine that does not implement `lower` (or a mode it cannot resolve) MUST be handled by the
   * caller falling back to {@link project}, so existing engines are unaffected and an unshipped mode
   * degrades safely (the documented Q1 policy → safe fallback). When present, the project stage calls
   * `lower(plan, audience, mode, subMode?)` instead of `project` so the author's mode actually drives
   * serve-time lowering. The same ONE plan is lowered — mode changes the TARGET, never the audience
   * (§55, P7). Returning `undefined` is also treated as "no concrete renderer" → the caller falls back.
   */
  lower?(
    plan: RenderPlan,
    audience: Audience,
    mode: string,
    subMode?: string,
  ): Promise<Projection | undefined> | Projection | undefined;
}

// ---------------------------------------------------------------------------
// Transformer — compiles Tier-3 novel code ONCE, behind the policy gate (§75.3, P6).
// ---------------------------------------------------------------------------

/** The result of compiling generated code, with the SRI hashes the policy gate pins (P6). */
export interface CompileResult {
  module: unknown; // the compiled, sandboxable artifact (never client-shipped on the default path)
  integrity: string; // subresource-integrity hash the policy gate pins (Constitution P6)
}

/**
 * Compiles the model's generated code (Oxc by default, swappable for SWC/esbuild — §Tech Baseline).
 * Consulted ONLY on a Tier-3 miss that emits novel code, and only AFTER the policy gate clears.
 *
 * DIVERGENCE: `@ever-zero/core` now owns a LOOSE `Transformer {transform?(source, opts?): {code}}`
 *   base (D8, lifecycle/index.ts). This contract diverges — `compile(source) → CompileResult`
 *   (the compiled module + the SRI integrity hash the policy gate pins, P6) — so collapsing onto
 *   core's loose `transform`-shaped base is NOT behavior-neutral. Making core's `Transformer`
 *   canonical-rich is a deliberate design decision; the default keeps the loose base, this richer view local.
 */
export interface Transformer {
  compile(source: string): Promise<CompileResult>;
}

// ---------------------------------------------------------------------------
// The boot-resolved provider bundle the kernel hands the runtime (runtime-api.ts).
// ---------------------------------------------------------------------------

/**
 * The providers the kernel resolves ONCE at boot and hands the runtime at construction. The
 * runtime holds typed tokens, NOT vendor names, and never re-resolves on the request path (§75.3).
 */
export interface ResolvedProviders {
  agent: AgentProvider; // invoked ONLY on a cache miss (§7)
  grounding: GroundingProvider; // request-scoped retrieval (§13, §55 step 3)
  cache: CacheProvider; // the two-layer L1/L2 store (§10)
  render: RenderEngine; // lowers one plan to the audience surface (§55, §75.3)
  transformer: Transformer; // compiles Tier-3 novel code once, behind the policy gate (§75.3)
  /**
   * THE ACTIVE RUNTIME (035-runtime-provider, FR-003). When the kernel resolved an `AgentRuntimeRef`
   * (native default or a selected guest) at boot, it hands the runtime the booted
   * `{ provider, handle }` here. The request pipeline then obtains its request-path facet from this
   * runtime via `provider.requestFacet(handle)` ({@link agentFacetFor}) instead of resolving an
   * `AgentProvider` independently — so the pipeline never knows which runtime produced the facet
   * (FR-002/FR-003, acceptance #2).
   *
   * DEFAULT = absent ⇒ the pipeline uses {@link ResolvedProviders.agent} directly, BYTE-IDENTICAL to
   * today (no added per-request resolution/indirection, NFR-001). For the NATIVE runtime
   * `requestFacet(handle)` returns the EXACT `agent` it wrapped, so wiring it in is also byte-identical
   * — the seam imposes zero hot-path cost (acceptance #8). Purely additive (FR-015): existing callers
   * that build `ResolvedProviders` without this field are unaffected.
   */
  runtime?: { provider: RuntimeProvider; handle: RuntimeHandle };
}

/**
 * Resolve the request-path `AgentProvider` the synthesis stages call on a cache miss (FR-003). When
 * `providers.runtime` is present the facet comes FROM THE ACTIVE RUNTIME
 * (`provider.requestFacet(handle)`); otherwise it is the bare `providers.agent` — byte-identical to
 * the prior behaviour (NFR-001). The native runtime's `requestFacet` returns the EXACT agent it
 * wrapped, so the wired native path and the bare path yield the SAME instance (zero hot-path cost).
 *
 * NOTE: the resolution happens ONCE at `createRuntime` construction (the kernel already decided the
 * active runtime at boot, §75.3) — never per request. The pipeline closes over the resolved facet.
 */
export function agentFacetFor(providers: ResolvedProviders): AgentProvider {
  return providers.runtime
    ? providers.runtime.provider.requestFacet(providers.runtime.handle)
    : providers.agent;
}

// ---------------------------------------------------------------------------
// Capability guards — narrow optional CacheProvider/GroundingProvider seams.
// ---------------------------------------------------------------------------

/**
 * True iff `cache` implements the OPTIONAL L2 semantic layer (`searchSemantic` + `indexSemantic`).
 * A driver may support exact-only KV; this guard lets callers narrow before reaching for L2 (§10).
 */
export function hasSemanticLayer(
  cache: CacheProvider,
): cache is CacheProvider &
  Required<Pick<CacheProvider, "searchSemantic" | "indexSemantic">> {
  return typeof cache.searchSemantic === "function" && typeof cache.indexSemantic === "function";
}

/**
 * True iff `grounding` exposes the OPTIONAL `embed` capability — required to run L2 probes/fills.
 * A backend that cannot embed is still a valid GroundingProvider (FR-007); this just narrows it.
 */
export function supportsEmbedding(
  grounding: GroundingProvider,
): grounding is GroundingProvider &
  Required<Pick<GroundingProvider, "embed">> {
  return typeof grounding.embed === "function";
}

// ---------------------------------------------------------------------------
// Adapter helpers — bridge the runtime's structural needs onto the core contracts.
// ---------------------------------------------------------------------------

/**
 * Drive an AgentProvider stream to completion, collecting the streamed deltas and resolving the
 * final structured plan. The runtime calls `stream` for low TTFB (§15.1); callers that want the
 * whole plan (validate/cache) await this.
 *
 * The `@ever-zero/core` AgentProvider declares `stream(prompt, opts?)` yielding deltas; the runtime
 * treats the LAST yielded value as the structured Output and the rest as stream deltas.
 *
 * Robustness: an `opts.signal` already aborted before the first iteration short-circuits without
 * touching the provider, and the loop checks for abort each tick so a cancelled render stops
 * draining promptly (open clarification C1). The signal is OPTIONAL — omitting it preserves the
 * prior unconditional drain behaviour exactly.
 *
 * @param agent the boot-resolved AgentProvider (reached only through this token, §75.3)
 * @param request the resolved RenderRequest handed to the provider as the prompt
 * @param opts optional GenOpts passthrough (model id, seed, signal, providerOptions, …)
 * @returns the terminal yielded value — the structured Output the caller coerces to a RenderPlan
 */
export async function collectAgentStream(
  agent: AgentProvider,
  request: RenderRequest,
  opts?: Parameters<AgentProvider["stream"]>[1],
): Promise<unknown> {
  const signal = opts?.signal;
  if (signal?.aborted) throw signalAbortReason(signal);
  let last: unknown;
  for await (const delta of agent.stream(request, opts)) {
    if (signal?.aborted) throw signalAbortReason(signal);
    last = delta;
  }
  return last;
}

/** The reason an AbortSignal carries, or a generic AbortError when none was supplied. */
function signalAbortReason(signal: AbortSignal): unknown {
  const reason = (signal as AbortSignal & { reason?: unknown }).reason;
  if (reason !== undefined) return reason;
  const err = new Error("The agent stream was aborted");
  err.name = "AbortError";
  return err;
}
