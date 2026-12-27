/**
 * Speculative pre-generation (§11 / FR-030): pre-generate manifest-valid NEXT routes ahead of dwell.
 *
 * §11 describes hover/viewport/traffic-pattern pre-generation — when a route is in DEMAND and the served
 * plan emits links to other manifest routes, the runtime can speculatively generate those next routes
 * BEFORE the user navigates, so the follow-on request is an instant Tier-1 (L1) cache hit. The
 * {@link import('./manifest.js').ManifestResolver#preGenerate} seam answers "is this next route eligible?";
 * this module is the loop that DRIVES it on the live serve path.
 *
 * The loop is fed one served-request signal at a time (off the hot path, at Persist's `request:served`
 * fire-and-forget). It:
 *   1. folds per-route demand so a route is "hot" once it crosses {@link SpeculationConfig.demandThreshold},
 *   2. for a hot route, reads the served plan's RESOLVED next-route links (the `signal.links` the persist
 *      stage forwards), asks `manifest.preGenerate(nextRoute)` for each, and
 *   3. for each ELIGIBLE next route NOT already speculated this epoch, runs the SAME pipeline behind a
 *      synthetic origin to pre-fill the cache (a real generation through the creds-free offline provider).
 *
 * Every guarantee the speculation must keep:
 *  - NEVER on the synchronous request path — the runtime calls {@link SpeculativePreGenerator.onServed}
 *    fire-and-forget, and the speculation itself runs as a detached task (NFR-006, Principle 4).
 *  - BOUNDED — a per-epoch dedupe set + a `maxPerServe` fan-out cap stop a runaway speculation storm.
 *  - SELF-EXCLUDING — a speculative pre-gen is marked with a user-agent so its own served signal is
 *    ignored (a speculation never speculates off another speculation).
 *  - CREDS-FREE — pre-generation is just another `handle()` through the offline provider (FR-020, §11).
 *
 * Grounding: §11 (route manifest + pre-generation), FR-019 (only resolved links), FR-020 (following a
 * link is another RenderRequest), FR-030 (speculative pre-generation), NFR-006/Principle 4 (off the hot
 * path). Nothing invented.
 */

import type { DemandSignal } from "../hooks.js";
import type { ManifestResolver } from "./manifest.js";

/** The synthetic origin speculative pre-generation renders behind (never a real host — parity with prebake). */
export const PREGEN_ORIGIN = "https://pregen.local";

/** The user-agent a speculative pre-gen request carries, so its served signal is self-excluded + traceable. */
export const PREGEN_USER_AGENT = "ever-pregenerator";

/** How many distinct served requests to a route before it is "hot" enough to speculate its links (FR-030). */
export const DEFAULT_DEMAND_THRESHOLD = 3;

/** The default per-serve fan-out cap — at most this many next routes are speculated per served request. */
export const DEFAULT_MAX_PER_SERVE = 4;

/** Declarative knobs for the speculative pre-generator — all OPTIONAL with sane creds-free defaults. */
export interface SpeculationConfig {
  /**
   * Demand threshold: a route must be served this many times before its emitted links are speculated
   * (FR-030 "traffic-pattern" gating — we do not speculate off a single cold request). Clamped to ≥ 1;
   * a non-positive/non-finite value falls back to {@link DEFAULT_DEMAND_THRESHOLD}.
   */
  demandThreshold?: number;
  /** Per-serve fan-out cap (≥ 1). Bounds how many next routes one served request may speculate. */
  maxPerServe?: number;
}

/**
 * The re-run seam: pre-generate one route by running the SAME pipeline behind the synthetic origin so
 * the cache fills. Identical signature to the runtime's own `handle`-driven prebake (the runtime binds
 * its conductor here). Returns the served Response; the caller drains it so the cache-fill completes.
 */
export type PreGenerateRoute = (request: Request) => Promise<Response>;

/** An optional observability sink — fired once per speculative pre-gen attempt (for tests/telemetry). */
export interface SpeculationEvents {
  /** A next route was deemed eligible + scheduled for speculative pre-generation. */
  onSpeculate?: (info: { from: string; route: string }) => void;
  /** A scheduled speculative pre-gen completed (ok) or failed (a single failure is swallowed). */
  onSpeculated?: (info: { route: string; ok: boolean }) => void;
}

export interface SpeculativePreGeneratorDeps {
  /** The manifest resolver whose {@link ManifestResolver#preGenerate} gates eligibility (§11). */
  manifest: ManifestResolver;
  /** Re-run one route through the pipeline (the runtime binds its conductor — creds-free, offline). */
  preGenerate: PreGenerateRoute;
  /** Optional speculation knobs (threshold + fan-out cap). */
  config?: SpeculationConfig;
  /** Optional observability events. */
  events?: SpeculationEvents;
}

/**
 * Drives FR-030 speculative pre-generation off the per-route demand signal. Fed one served signal at a
 * time via {@link onServed} (the runtime taps it on `request:served`, fire-and-forget). Owns ONLY
 * across-request demand counters + a per-epoch dedupe set — NO per-request state on the hot path (§75.3).
 */
export class SpeculativePreGenerator {
  private readonly manifest: ManifestResolver;
  private readonly preGenerate: PreGenerateRoute;
  private readonly events: SpeculationEvents;
  private readonly demandThreshold: number;
  private readonly maxPerServe: number;

  /** Across-request served counts per route — the "is this route hot?" demand fold. */
  private readonly served = new Map<string, number>();
  /** Routes already speculated this epoch — a route is pre-generated at most once until {@link reset}. */
  private readonly speculated = new Set<string>();
  /** Outstanding speculation tasks — awaitable for deterministic tests via {@link settle}. */
  private readonly inflight = new Set<Promise<void>>();

  constructor(deps: SpeculativePreGeneratorDeps) {
    this.manifest = deps.manifest;
    this.preGenerate = deps.preGenerate;
    this.events = deps.events ?? {};
    const t = deps.config?.demandThreshold;
    this.demandThreshold =
      typeof t === "number" && Number.isFinite(t) && t >= 1 ? Math.trunc(t) : DEFAULT_DEMAND_THRESHOLD;
    const m = deps.config?.maxPerServe;
    this.maxPerServe =
      typeof m === "number" && Number.isFinite(m) && m >= 1 ? Math.trunc(m) : DEFAULT_MAX_PER_SERVE;
  }

  /**
   * Observe one served request. When the route has crossed the demand threshold, speculatively
   * pre-generate each ELIGIBLE, not-yet-speculated next route the served plan emitted (FR-030). This is
   * SYNCHRONOUS + side-effect-only: it schedules detached pre-gen tasks and returns immediately so it
   * never blocks the response (Principle 4). A speculative pre-gen's OWN served signal is ignored (the
   * synthetic user-agent self-excludes), so a speculation never recurses into another speculation.
   *
   * @param signal the served-request demand atom (carries `route` + the resolved `links`)
   */
  onServed(signal: DemandSignal): void {
    // Self-exclude a speculation's own served signal (no speculation off a speculation).
    if (signal.userAgent === PREGEN_USER_AGENT) return;

    // Fold demand; a route must be hot (≥ threshold served) before we speculate its links.
    const count = (this.served.get(signal.route) ?? 0) + 1;
    this.served.set(signal.route, count);
    if (count < this.demandThreshold) return;

    const candidates = signal.links ?? [];
    if (candidates.length === 0) return;

    let scheduled = 0;
    for (const next of candidates) {
      if (scheduled >= this.maxPerServe) break;
      // The §11 eligibility gate: ManifestResolver.preGenerate — only a manifest-valid next route is
      // eligible. This is the seam that was previously NEVER consulted on the hot path (FR-030).
      const decision = this.manifest.preGenerate(next);
      if (!decision.eligible) continue;
      const route = decision.route;
      if (this.speculated.has(route) || route === signal.route) continue;
      this.speculated.add(route);
      scheduled += 1;
      this.events.onSpeculate?.({ from: signal.route, route });
      this.schedule(route);
    }
  }

  /** Schedule one detached, fire-and-forget speculative pre-gen task (never throws onto the caller). */
  private schedule(route: string): void {
    const task = this.run(route).then(
      () => this.events.onSpeculated?.({ route, ok: true }),
      () => this.events.onSpeculated?.({ route, ok: false }),
    );
    this.inflight.add(task);
    void task.finally(() => this.inflight.delete(task));
  }

  /** Run ONE speculative pre-generation through the pipeline + drain its body so the cache fills. */
  private async run(route: string): Promise<void> {
    const url = `${PREGEN_ORIGIN}${route}`;
    const res = await this.preGenerate(
      new Request(url, { headers: { "user-agent": PREGEN_USER_AGENT } }),
    );
    // Drain the body so the persist stage's cache-fill completes before the task settles (otherwise a
    // follow-on live request could race the speculation's cache write).
    await res.text().catch(() => {});
  }

  /** Await all in-flight speculative pre-gen tasks — for deterministic tests (never used on the hot path). */
  async settle(): Promise<void> {
    // A speculation can itself schedule nothing (self-excluded), so one drain of the current set suffices;
    // loop defensively in case a future change schedules transitively.
    while (this.inflight.size > 0) {
      await Promise.all([...this.inflight]);
    }
  }

  /** How many distinct routes have been speculatively pre-generated this epoch (telemetry/tests). */
  speculatedCount(): number {
    return this.speculated.size;
  }

  /** True once a route has been speculatively pre-generated this epoch. */
  hasSpeculated(route: string): boolean {
    return this.speculated.has(route);
  }

  /** The running served count for a route (the demand fold) — 0 if never observed. */
  servedCount(route: string): number {
    return this.served.get(route) ?? 0;
  }

  /**
   * Reset the per-epoch dedupe set (and optionally the demand fold) — e.g. after a cache invalidation,
   * when a previously-speculated route may have gone stale and should be eligible to re-speculate.
   *
   * @param opts.demand also clear the served-count demand fold (default: keep it)
   */
  reset(opts: { demand?: boolean } = {}): void {
    this.speculated.clear();
    if (opts.demand) this.served.clear();
  }
}
