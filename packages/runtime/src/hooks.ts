/**
 * Per-route demand hooks — the TPR (Traffic / Promotion / Recording) signal bus.
 *
 * The runtime emits a typed event at each load-bearing point of a request's life so that
 * the traffic recorder (record.ts), the promotion loop (promote.ts), telemetry, and the
 * eval/improvement loop can observe demand WITHOUT the hot path knowing about them.
 *
 * Built on `hookable` (UnJS) — the same typed lifecycle-bus mechanism the kernel uses,
 * NOT a vendor of any swappable capability. Taps are synchronous-or-async and MUST NOT
 * block the response: the conductor calls them fire-and-forget at Persist (§8.1, §15.2).
 *
 * Grounding: §8 (promotion loop), §8.1 (per-route demand → traffic artifact), §15.2 (trace).
 */

import { createHooks, type Hookable } from "hookable";
import type {
  CacheHit,
  GenerationTrace,
  Intent,
  Promotion,
  RenderTier,
  RouteDemand,
} from "./types.js";

/** A single observed request outcome — the atom the recorder folds into RouteDemand. */
export interface DemandSignal {
  route: string;
  /** The (route, intent-shape) family the promotion loop reasons over. */
  routeKeyFamily: string;
  intent: Intent;
  tier: RenderTier;
  cacheHit: CacheHit;
  /** Wall-clock generation cost for THIS request in ms (0 on a cache hit). */
  generationCostMs: number;
  /** Optional metered cost in USD, feeding denial-of-wallet budgets (§76.5). */
  generationCostUsd?: number;
  /**
   * The manifest-resolved next-route links the served plan emitted (each already integrity-checked +
   * resolved at Project, §11). The speculative pre-generation loop (FR-030) consults these as the
   * candidate "next routes" to pre-generate ahead of dwell time. OPTIONAL + additive: absent on
   * signals from a plan that emitted no links, and ignored by every existing tap.
   */
  links?: string[];
  /**
   * The served request's `user-agent` header, when present. Carries the synthetic marker a
   * speculative pre-gen ({@link links/pre-generate}) or prebake stamps its own requests with, so the
   * FR-030 pre-generation loop SELF-EXCLUDES a speculation's own served signal (no speculation off a
   * speculation). OPTIONAL + additive: absent when the request carried no user-agent; ignored by
   * every existing tap.
   */
  userAgent?: string;
  /** When the request was served (ISO 8601). */
  at: string;
}

/** The cause of a cache invalidation — a data-version sweep or a model/kit version bump (§10). */
export type InvalidationCause = "data" | "model" | "kit";

/** The payload of the `cache:invalidated` hook — the cause and how many entries were swept (§10). */
export interface CacheInvalidatedInfo {
  cause: InvalidationCause;
  count: number;
}

/**
 * The typed hook surface. Each key is a hook name; the value is the tap signature.
 * Consumers `hooks.hook("request:served", fn)`; the runtime `hooks.callHook(...)`.
 */
export interface RuntimeHooks {
  /** Fired once per served response (hit OR miss) at Persist — the TPR demand atom (§8.1). */
  "request:served": (signal: DemandSignal) => void | Promise<void>;
  /** Fired when the full generation trace is written (§15.2). */
  "trace:written": (trace: GenerationTrace) => void | Promise<void>;
  /** Fired when the promotion loop emits a tier transition (3→1→2→0) (§8). */
  "promotion:emitted": (promotion: Promotion) => void | Promise<void>;
  /** Fired when a route's rolled-up demand crosses the prebake threshold (FR-013). */
  "route:prebake-candidate": (demand: RouteDemand) => void | Promise<void>;
  /** Fired when a cache entry is invalidated (data/model/kit) — for cache analytics (§10). */
  "cache:invalidated": (info: CacheInvalidatedInfo) => void | Promise<void>;
}

/** The set of hook names the runtime bus carries — derived from {@link RuntimeHooks} (additive). */
export type RuntimeHookName = keyof RuntimeHooks;

/** The concrete hook bus type the runtime threads through its stages. */
export type RuntimeHookable = Hookable<RuntimeHooks>;

/** Construct an isolated hook bus. The kernel may pass one in to merge with global hooks. */
export function createRuntimeHooks(): RuntimeHookable {
  return createHooks<RuntimeHooks>();
}

/**
 * Compute the promotion "family" key for a (route, intent) pair — the unit demand is
 * aggregated and promoted by (§8 "the (route, intent-shape)"). Stable & order-independent
 * over the intent's filter set so two equivalent intents share a family.
 *
 * Defensive over a malformed `intent` (the hot path never re-validates upstream output): a missing
 * `filters`/`collection` degrades to the empty segment, and a missing `locale` to `""`, so the key
 * is always a well-formed 4-segment string rather than throwing or interpolating `undefined`.
 *
 * @param route the stable route path, e.g. "/jobs"
 * @param intent the normalized intent whose (collection, filter-key-set, locale) form the family
 */
export function routeKeyFamily(route: string, intent: Intent): string {
  const filters = intent.filters ?? {};
  const shape = Object.keys(filters).sort().join(",");
  return `${route}::${intent.collection ?? ""}::${shape}::${intent.locale ?? ""}`;
}
