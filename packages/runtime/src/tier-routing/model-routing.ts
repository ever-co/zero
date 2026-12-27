/**
 * Per-tier model routing (§12, FR-026): map a tier to its declared backend.
 *
 * An app declares which model handles which tier in `ever.yml` (small/cheap for classify + embed
 * + Tier-2 template-fill; large reserved for Tier-3 synthesis). The runtime reaches the model ONLY
 * through the resolved `AgentProvider` and only passes the SELECTED model id as an option — it
 * never imports a model SDK (Constitution P8, §75.3). The Gateway-style failover lives in the
 * AgentProvider adapter (feature 007); here we choose WHICH model id to ask for.
 *
 * Grounding: §12 (per-tier model selection), §34, FR-026, contract runtime-api.ts RuntimeConfig.
 */

import { RenderTier } from "../types.js";

/**
 * Options the runtime hands the AgentProvider — the chosen model + the deterministic seed.
 *
 * Structurally a subset of `@ever-zero/core`'s `GenOpts`, so it passes straight through to
 * `AgentProvider.stream`/`generate`. `signal` is OPTIONAL (additive) — a render that wants to
 * support cancellation can thread one through; omitting it preserves the prior behaviour exactly.
 */
export interface AgentCallOptions {
  /** The model id selected for this tier (e.g. "small-model" / "large-model"). */
  model?: string;
  /** Pinned for deterministic replay (§15.2, NFR-002). */
  seed: number;
  /** OPTIONAL cancellation signal forwarded to the AgentProvider (open clarification C1). */
  signal?: AbortSignal;
}

/**
 * Resolves the model id for a tier from the boot-time `RuntimeConfig.tierModels` map. Holds no
 * vendor — just the declared id string the AgentProvider adapter routes on.
 */
export class ModelRouter {
  private readonly tierModels: Partial<Record<RenderTier, string>>;

  /**
   * @param tierModels the declared per-tier model ids (from `RuntimeConfig.tierModels`). The map is
   *   defensively COPIED so a later mutation of the caller's object cannot retroactively change
   *   routing on the hot path.
   */
  constructor(tierModels: Partial<Record<RenderTier, string>> = {}) {
    this.tierModels = { ...tierModels };
  }

  /** The declared model id for a tier, or undefined to let the AgentProvider pick its default. */
  modelFor(tier: RenderTier): string | undefined {
    return this.tierModels[tier];
  }

  /** True iff an explicit model id is declared for `tier` (else the adapter picks its default). */
  hasModelFor(tier: RenderTier): boolean {
    return this.tierModels[tier] !== undefined;
  }

  /**
   * Build the call options for an Agent invocation at a given tier + seed. The `model` field is set
   * only when one is declared, so an undeclared tier defers to the AgentProvider's default (§12).
   *
   * @param tier the render tier the call serves
   * @param seed the pinned deterministic-replay seed (§15.2, NFR-002)
   * @param signal OPTIONAL cancellation signal forwarded to the AgentProvider (additive)
   */
  optionsFor(tier: RenderTier, seed: number, signal?: AbortSignal): AgentCallOptions {
    const model = this.modelFor(tier);
    const opts: AgentCallOptions = { seed };
    if (model !== undefined) opts.model = model;
    if (signal !== undefined) opts.signal = signal;
    return opts;
  }

  /** The small/cheap model reserved for classify + embed (§12) — Tier-2's id by convention. */
  smallModel(): string | undefined {
    return this.modelFor(RenderTier.TemplateFill);
  }

  /** The large model reserved for Tier-3 synthesis (§12). */
  largeModel(): string | undefined {
    return this.modelFor(RenderTier.Synthesis);
  }
}
