/**
 * Contract: the four render tiers, the cheapest-viable selection, and the promotion loop.
 *
 * Four tiers cheapest-at-top, with an automatic promotion loop that drives hot paths toward
 * the cheapest tier (§8 Figure 4/5, Table 3). On a miss the runtime picks the cheapest viable
 * tier: Tier-2 if a distilled template fits, else Tier-3 (§55 step 4). Promotion runs ACROSS
 * requests (3→1→2→0), never per-request (§75.3).
 *
 * Grounding: §8 (Figure 4/5, Table 3, "The promotion loop"), §8.1, §55 step 4, §75.3.
 * Nothing invented.
 */

/** The four tiers, cheapest first (§8 Figure 4). Latencies are the §8 table's stated targets. */
export enum RenderTier {
  Prebaked = 0,     // ~10–40 ms · free / fully deterministic · SSG analogue
  CachedGen = 1,    // ~10–60 ms · near-free / deterministic replay · ISR analogue
  TemplateFill = 2, // ~50–400 ms · low / bounded by schema · constrained decode into the DSL
  Synthesis = 3,    // ~0.3–3 s (TTFB low) · high / probabilistic · full streamed generation
}

/** The deterministic on-miss tier selection (§55 step 4: cheapest viable). */
export interface TierDecision {
  tier: RenderTier;                  // TemplateFill if a template fits, else Synthesis
  templateId?: string;               // set when tier === TemplateFill
  reason: "template-fit" | "novel";
}

/**
 * Select the cheapest viable tier for a miss. Tier-0/1 are NOT chosen here — they are
 * cache/warm outcomes served before selection is reached (§8).
 * INVARIANT: returns TemplateFill iff a distilled template fits the intent shape, else Synthesis.
 */
export declare function selectTier(intentShape: string): TierDecision;

/**
 * ALIGNMENT (shipped src/tiers/select.ts): `selectTier(shape, registry, versions)` — the cheapest-
 * viable selector consults a `TemplateRegistry` to find a distilled template that FITS the shape and
 * is pinned to the current (modelVersion, kitVersion); a fit → `TemplateFill` with its `templateId`,
 * else `Synthesis`. `intentShape(route, filterKeys)` computes the stable shape key. The single-arg form
 * above is the conceptual contract; the shipped form threads the registry + versions so a model/kit
 * bump correctly stops a pruned template from being selected.
 */

// ---------------------------------------------------------------------------
// The promotion loop (§8): Tier-3 → 1 (cache) → 2 (distill) → 0 (prebake).
// ---------------------------------------------------------------------------

/** The legal promotion transitions — ALWAYS toward a cheaper tier (§8 Figure 5). */
export const PROMOTIONS: ReadonlyArray<{ from: RenderTier; to: RenderTier; mechanism: string }> = [
  { from: RenderTier.Synthesis, to: RenderTier.CachedGen, mechanism: "cache-on-generate" }, // 3→1 (§10 stream-and-fill)
  { from: RenderTier.CachedGen, to: RenderTier.TemplateFill, mechanism: "distill-template" }, // 1→2 (recurring shape)
  { from: RenderTier.TemplateFill, to: RenderTier.Prebaked, mechanism: "prebake-at-warm" }, // 2→0 (stable high-traffic)
];

export interface Promotion {
  fromTier: RenderTier;
  toTier: RenderTier;
  routeKeyFamily: string;   // the (route, intent-shape) the promotion applies to
}

/**
 * Observe a recurring request shape and emit the next promotion, if any.
 * INVARIANTS:
 *  - Only ever returns a transition listed in PROMOTIONS (cheaper-only — §8, §52 Table 26).
 *  - Distillation (1→2) requires the shape to recur; prebake (2→0) requires a stable
 *    high-traffic route and happens "at the next warm", not on the hot path (§8).
 */
export declare function observe(routeKeyFamily: string): Promotion | null;

/**
 * ALIGNMENT (shipped src/tiers/promote.ts + distill.ts): the promotion loop is realized as a
 * `PromotionEngine` whose `observe(tier, routeKeyFamily, route)` emits the next cheaper-only
 * transition when recurrence/traffic thresholds are crossed (`DEFAULT_DISTILL_THRESHOLD`,
 * `DEFAULT_PREBAKE_THRESHOLD`, overridable via `RuntimeConfig.promotion`). `isLegalPromotion(from,to)`
 * guards the cheaper-only invariant against `PROMOTIONS`. `distill(shape, versions, registry)` (with a
 * `DistillTracker`) registers a `DistilledTemplate` so the next matching miss selects Tier-2; a 2→0
 * promotion marks the route a prebake candidate for the next `warm()`. The free `observe(family)` form
 * above remains the conceptual contract.
 */

/** A reusable template extracted from recurring Tier-3 generations (§8). Cached OUTSIDE the
 *  data repo — it is technology, not facts (Constitution Principle 1). */
export interface DistilledTemplate {
  id: string;
  intentShape: string;
  modelVersion: string; // pinned so a model change re-invalidates it (§10)
  kitVersion: string;
}
