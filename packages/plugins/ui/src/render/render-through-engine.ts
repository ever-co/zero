/**
 * Render the dashboard IR AS AN EVER ZERO APP through the framework's `RenderEngineRef`, over the runtime's
 * two-layer cache (019 FR-010/FR-017, NFR-002). This closes the M2 seam: when a `RenderEngine` is
 * resolved for the dashboard, the {@link RenderedView} IR is served at REQUEST TIME by the Agent —
 * cache-first (Principle 4), with provenance (the served tier + hit layer) like any normal Ever Zero route.
 *
 * WHY this exists alongside {@link projectDashboardHtml}: the hand-rolled serializer (project-html.ts)
 * stays the DEFAULT + the FALLBACK — when no engine resolves, the served bytes are unchanged. This
 * module is engaged ONLY when a `RenderEngine` IS resolved (threaded from the kernel-resolved
 * `RenderEngineRef`, or the package's own default dashboard engine). It is strictly ADDITIVE: it
 * never removes or alters the fallback path.
 *
 * HONESTY (Principle 5): the returned {@link EngineRenderResult} reports EXACTLY what happened —
 * `via` is the cache layer that served (`l1` exact / `miss` freshly rendered), `tier` is the render
 * tier the served bytes were produced at (`RenderTier.CachedGen` on a cache hit, else the fresh
 * render's tier), and `throughEngine` is `true` only when the bytes actually came out of the resolved
 * engine. A caller that gets `null` from {@link renderThroughEngine} MUST fall back to the hand-rolled
 * serializer — this module never fabricates a "went-through-the-engine" claim it did not earn.
 *
 * The cache is the runtime's REAL {@link TwoLayerCache} over a {@link CacheProvider} (the creds-free
 * in-memory default when none is injected). The key is the runtime's composite {@link CacheKey}
 * (route + audience + kitVersion + a content-hash dataVersion over the IR) — so a re-render of the
 * SAME view is an instant L1 hit with NO second engine call, exactly as a normal route is served.
 */

import { createHash } from 'node:crypto';

import {
  TwoLayerCache,
  cacheKey,
  createDefaultCache,
  DEFAULT_MODEL_VERSION,
  RenderTier as RuntimeRenderTier,
} from '@ever-zero/runtime';
import type {
  CacheKey,
  CachePolicy,
  CacheProvider,
  RenderPlan,
} from '@ever-zero/runtime';

// Re-export the runtime cache provider type so consumers (the server) can accept an injectable cache
// without importing `@ever-zero/runtime` directly — this module is the single seam onto the runtime here.
export type { CacheProvider } from '@ever-zero/runtime';

import type { DashboardNode } from './kit/catalog.js';
import { CATALOG } from './kit/catalog.js';
import type { HydrationAssets } from './project-html.js';
import type { RenderedView } from './render-dashboard.js';

/**
 * The MINIMAL render-engine shape this path drives — the loose `@ever-zero/core` `RenderEngine.render`
 * seam (`render?(ir, opts?): unknown`). Typed here structurally (NOT imported) so this module has NO
 * hard dependency on the exact engine surface: any resolved provider that can turn the dashboard IR
 * into an HTML string satisfies it. `render` receives the view's `nodes` (the {@link DashboardNode}
 * IR) plus an options bag carrying the audience + the full {@link RenderedView}; it returns the HTML
 * string (or a value coercible to one). An engine that returns a non-string is treated as "declined"
 * so the caller falls back — the path never serves a fabricated body.
 */
export interface DashboardRenderEngine {
  render(
    ir: readonly DashboardNode[],
    opts: {
      readonly audience: 'human-html';
      readonly view: RenderedView;
      /** OPTIONAL per-request hydration assets (token-gated client CSS/JS) the engine may embed. */
      readonly assets?: HydrationAssets;
    },
  ): unknown;
}

/** The audience the dashboard is served for — always the browser surface (human-html). */
const DASHBOARD_AUDIENCE = 'human-html' as const;

/**
 * The cache policy for a dashboard render: the SHARED namespace (the list/settings views are
 * anonymous, deterministic derivations of the workspace YAML — no PII), exact-match only (no
 * semantic serving of a control surface), and no TTL (invalidation is by dataVersion — a new IR
 * hashes to a new key). Mirrors the runtime's cache-first posture (Principle 4).
 */
const DASHBOARD_CACHE_POLICY: CachePolicy = {
  exactMatchOnly: true,
  namespace: 'shared',
};

/**
 * A stable, order-independent content hash over the view's IR — the runtime `dataVersion` for the
 * cache key. Two byte-identical IRs hash identically (an L1 hit); any change to the projected nodes
 * (a new project, a changed field) yields a new key, so a stale render is never served (the §13.1
 * data-version-is-cache-truth rule, applied to the dashboard's derived IR).
 */
export function dashboardDataVersion(view: RenderedView): string {
  return createHash('sha256').update(JSON.stringify(view.nodes)).digest('hex');
}

/** Build the runtime cache key for a dashboard view (route + audience + kitVersion + dataVersion). */
function keyFor(view: RenderedView): CacheKey {
  return {
    route: view.route,
    resolvedIntent: { locale: 'en' },
    audience: DASHBOARD_AUDIENCE,
    visitorClass: { locale: 'en', role: 'anon' },
    dataVersion: dashboardDataVersion(view),
    modelVersion: DEFAULT_MODEL_VERSION,
    kitVersion: CATALOG.version,
  };
}

/**
 * Wrap the engine-produced HTML string in the minimal {@link RenderPlan} shape the two-layer cache
 * stores. The dashboard IR carries its own provenance (it is a pure derivation of the workspace
 * facts, no model call), so `provenance`/`links` are empty — the plan's `ir` is the HTML body the
 * cache round-trips. This keeps the dashboard on the SAME cache substrate every Ever Zero route uses,
 * rather than a bespoke store (Principle 4, FR-017).
 */
function planForHtml(html: string): RenderPlan {
  return { ir: html, provenance: [], links: [] };
}

/** Read the cached HTML body back out of a stored plan, or `undefined` when it is not a string. */
function htmlFromPlan(plan: RenderPlan | undefined): string | undefined {
  return typeof plan?.ir === 'string' ? plan.ir : undefined;
}

/** The cache layer that served a dashboard render — mirrors the runtime's {@link CacheProbeResult}. */
export type DashboardRenderVia = 'l1' | 'miss';

/**
 * The HONEST result of a request-time dashboard render through the engine + cache. Every field
 * reports what ACTUALLY happened so a caller (and a test) can assert the render went through the
 * tiers/cache, never a fabricated claim (Principle 5).
 */
export interface EngineRenderResult {
  /** The projected HTML body the server writes to the response. */
  readonly html: string;
  /** The render tier the served bytes were produced at (CachedGen on a hit, else the fresh tier). */
  readonly tier: RuntimeRenderTier;
  /** The cache layer that served: `l1` (exact hit — no engine call) or `miss` (freshly rendered). */
  readonly via: DashboardRenderVia;
  /** Always `true` here — the bytes came out of the resolved engine (the earned provenance claim). */
  readonly throughEngine: true;
}

/** Options for {@link renderThroughEngine} — the resolved engine + an optional shared cache. */
export interface RenderThroughEngineOptions {
  /**
   * The resolved dashboard {@link DashboardRenderEngine} (from the kernel-resolved `RenderEngineRef`,
   * or the package default). Absent ⇒ the whole path is skipped and {@link renderThroughEngine}
   * returns `null` so the caller uses the hand-rolled fallback (byte-unchanged).
   */
  readonly engine?: DashboardRenderEngine;
  /**
   * The two-layer cache substrate. Absent ⇒ the creds-free in-memory {@link createDefaultCache}
   * default (per-process, so a re-render of the same view is still an L1 hit). A host that wants a
   * durable/shared cache injects its own {@link CacheProvider}.
   */
  readonly cache?: CacheProvider;
}

/**
 * A pre-built {@link TwoLayerCache} + its policy, so a caller (the server) can reuse ONE cache across
 * every request rather than constructing a fresh in-memory store per render (which would never hit).
 */
export interface DashboardRenderTiers {
  readonly cache: TwoLayerCache;
  readonly policy: CachePolicy;
}

/** Build the reusable two-layer cache + policy for the dashboard render path (call ONCE per server). */
export function createDashboardRenderTiers(provider?: CacheProvider): DashboardRenderTiers {
  return {
    cache: new TwoLayerCache(provider ?? createDefaultCache()),
    policy: DASHBOARD_CACHE_POLICY,
  };
}

/**
 * Render a {@link RenderedView} through the resolved engine over the two-layer cache — a REAL
 * request-time Ever Zero render (cache-first, provenance-carrying). Returns the {@link EngineRenderResult}
 * when an engine is resolved AND produced a string body, or `null` when NO engine is resolved OR the
 * engine declined (returned a non-string) — in which case the caller MUST fall back to the
 * hand-rolled serializer, byte-unchanged (Principle 5: no fabricated engine claim).
 *
 * The flow mirrors a normal route's project stage: probe L1 (exact) → on a hit, serve the cached
 * body at {@link RuntimeRenderTier.CachedGen}; on a miss, call the engine, fill BOTH cache layers,
 * and serve at the fresh render's tier. Determinism: the key is content-hashed over the IR, so the
 * SAME view is a stable L1 hit and a CHANGED view re-renders.
 *
 * @param tiers the shared cache + policy from {@link createDashboardRenderTiers}
 * @param engine the resolved dashboard engine (absent ⇒ `null`, caller falls back)
 * @param view the dashboard IR to render
 */
export async function renderThroughEngine(
  tiers: DashboardRenderTiers,
  engine: DashboardRenderEngine | undefined,
  view: RenderedView,
  assets?: HydrationAssets,
): Promise<EngineRenderResult | null> {
  if (!engine) return null; // no resolved RenderEngineRef → the caller uses the hand-rolled fallback.

  const key = keyFor(view);

  // --- Cache-first (Principle 4): probe L1 before invoking the engine (a normal route's tier-1). ---
  const probe = await tiers.cache.probe(key, tiers.policy);
  const cachedHtml = probe.hit ? htmlFromPlan(probe.plan) : undefined;
  if (probe.hit && cachedHtml !== undefined) {
    return {
      html: cachedHtml,
      tier: RuntimeRenderTier.CachedGen, // served from cache — the prior generation reused (§8).
      via: 'l1',
      throughEngine: true,
    };
  }

  // --- Miss: render the IR THROUGH the engine, then fill the cache (the 3→1 stream-and-fill, §10). ---
  const rendered = engine.render(view.nodes, {
    audience: DASHBOARD_AUDIENCE,
    view,
    ...(assets ? { assets } : {}),
  });
  if (typeof rendered !== 'string') {
    // The engine declined (no concrete renderer for this IR) — HONESTLY fall back, never serve a
    // non-string body or a fabricated claim (Principle 5). The caller uses the hand-rolled path.
    return null;
  }

  await tiers.cache.fill(key, tiers.policy, planForHtml(rendered));

  return {
    html: rendered,
    // A live view (the streamed console page) is produced fresh each request (Synthesis-equivalent
    // for the dashboard); a cached-tier view is a fresh generation on this miss (TemplateFill-band —
    // a deterministic derivation, not a model synthesis). Reported honestly per the view's own tier.
    tier: view.tier === 'live' ? RuntimeRenderTier.Synthesis : RuntimeRenderTier.TemplateFill,
    via: 'miss',
    throughEngine: true,
  };
}
