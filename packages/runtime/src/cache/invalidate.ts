/**
 * Invalidation (§10): tag-based on data-version; global on model/kit version.
 *
 * Invalidation is correct-by-construction from the key fields — there is no manual cache busting.
 *  - "data"  → recompute dataVersion, sweep affected keys tag-based (ISR revalidateTag analogue).
 *  - "model" → a model/prompt change bumps modelVersion; every entry is globally invalidated.
 *  - "kit"   → a component-kit change bumps kitVersion; every entry is globally invalidated.
 *
 * INVARIANT: a stale entry is never served after its cause fires (FR-017).
 *
 * Grounding: §10 (Invalidation), §13.1. Nothing invented.
 */

import type { RuntimeHookable } from "../hooks.js";
import type { CacheProvider } from "../providers.js";
import { dataTag, routeTag } from "./key.js";

export interface InvalidationEvent {
  /** "data" → tag-based sweep; "model" / "kit" → global sweep via the version field. */
  cause: "data" | "model" | "kit";
  /** For "data": the data-version(s) and/or route(s) whose keys are now stale. */
  dataVersions?: string[];
  routes?: string[];
  /**
   * For "data": OPTIONAL additional raw invalidation tags to sweep alongside the derived
   * data/route tags (e.g. a custom collection tag a plugin attached at fill time). Merged and
   * de-duplicated with the derived tags; omitting it preserves the prior behaviour exactly.
   */
  tags?: string[];
}

export interface InvalidationOutcome {
  invalidated: number;
}

/**
 * Apply an invalidation against a resolved CacheProvider. Data invalidation is tag-based and
 * surgical; model/kit invalidation is a global sweep (every key embeds the version field, so a
 * version bump makes all prior keys unreachable — clearing them is the cleanup of dead entries).
 *
 * For a "data" cause, the derived data/route tags plus any caller-supplied raw `tags` are merged
 * and DE-DUPLICATED before the single provider sweep, so a repeated version/route never triggers a
 * redundant tag pass.
 */
export async function invalidate(
  cache: CacheProvider,
  ev: InvalidationEvent,
  hooks?: RuntimeHookable,
): Promise<InvalidationOutcome> {
  let invalidated = 0;

  if (ev.cause === "data") {
    const tags = new Set<string>();
    for (const dv of ev.dataVersions ?? []) tags.add(dataTag(dv));
    for (const r of ev.routes ?? []) tags.add(routeTag(r));
    for (const t of ev.tags ?? []) tags.add(t);
    if (tags.size > 0) {
      invalidated = await cache.invalidateTags([...tags]);
    }
  } else {
    // model | kit: a version bump orphans every prior key; clear the store of dead entries.
    invalidated = await cache.clearAll();
  }

  // Fire-and-forget analytics hook; never blocks or fails the invalidation. A rejected tap is
  // swallowed so an analytics error can never surface as an unhandled rejection (the invalidation
  // itself has already succeeded by this point).
  void Promise.resolve(
    hooks?.callHook("cache:invalidated", { cause: ev.cause, count: invalidated }),
  ).catch(() => {
    /* analytics tap failure is non-fatal to invalidation */
  });
  return { invalidated };
}
