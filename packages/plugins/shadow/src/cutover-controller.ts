/**
 * @ever-zero/shadow · cutover-controller.ts — owner-driven promotion + origin-down fallback (T039 + T023).
 *
 * §24.6 / FR-011 / FR-012 / FR-013 / NFR-004 / NFR-006 / R4. Implements the core `CutoverController`:
 *   - `isEligible` is true ONLY when the route is a `read`, its latest `ParityScore` meets the
 *     `CutoverBar` (`minContentParity`, and the optional `maxLatencyVsOrigin` if set), AND — when the
 *     bar requires it (R3) — the route has a `boundDataSourceRef` (bind-before-promote). A
 *     mutation/unknown route is NEVER eligible (FR-013), whatever its score.
 *   - `promote` is the owner action (`0 shadow promote`). It REQUIRES eligibility (reading the route +
 *     its latest score from storage), produces a `Cutover` that retains the origin as fallback
 *     (`originFallback:true`) and is reversible (`reversible:true`), preserves the origin URL space
 *     (the route pattern is unchanged — NFR-006), flips the stored route to `state:"cutover"`, and
 *     REFUSES a below-bar route or a mutation.
 *   - `demote` reverses a cut-over: the route returns to being served by the origin (NFR-004).
 *   - `onOriginUnavailable` is the R4 default when a cut-over route's origin fallback is itself
 *     unreachable: serve the LAST-GOOD render (with provenance) rather than a hard 5xx, keeping the
 *     route addressable at the same URL (NFR-006).
 *   - `bindDataSource` sets a route's §35 `boundDataSourceRef` (FR-017, R3 bind-before-promote): the
 *     "fresh, not frozen" binding the `requireBoundDataSource` bar demands before a data-backed route
 *     is eligible. A route with no bound source stays serving its static `extractedData` snapshot.
 *
 * CONFIRMED-FACTS-ON-CUT-OVER WRITER (T045 / FR-017 / NFR-002; Constitution Principles 1 & 10). When
 * an optional `factsWriter` (a structural reviewable-commit `commit(CommitInput)` seam — token-resolved
 * by the boot seam from the host `GitProvider`, NEVER a vendor import here) is supplied, a CLEARED
 * cut-over commits ONLY the confirmed FACTS into `.ever/` — the confirmed route config, the confirmed
 * kit schemas, and the bound data-source ref — as a reviewable, reversible Git commit. It writes
 * NEVER the corpus, NEVER a render, and NEVER code (NFR-002): the committed file is declarative JSON
 * facts under `.ever/shadow/routes/`. Absent the writer the cut-over is STORAGE-ONLY and touches no
 * data repo at all (the default; the T045 guard proves it writes nothing executable).
 */

import type {
  CutoverController,
  Cutover,
  CutoverBar,
  LearnedRoute,
  ParityScore,
} from "@ever-zero/core/shadow";
import type { CommitInput, CommitResult } from "@ever-zero/core/git";
import type { ShadowStorage } from "./storage.js";

/**
 * The reviewable-commit seam the confirmed-facts writer commits through (T045 / FR-017). Structural —
 * the SAME `commit(CommitInput)` shape every host `GitProvider` exposes (the teaching git seam), but
 * named here as a minimal interface so the plugin NEVER imports a git-host adapter (NFR-008,
 * Constitution Principle 8). The boot seam token-resolves the host provider and threads it in.
 */
export interface FactsCommitter {
  commit(input: CommitInput): Promise<CommitResult>;
}

/** The confirmed facts committed for a cleared cut-over — declarative route config ONLY (FR-017). */
export interface ConfirmedRouteFacts {
  /** The route pattern the facts describe (the URL space preserved on cut-over — NFR-006). */
  readonly routePattern: string;
  /** The confirmed route kind (only a `read` route is ever cut over — FR-013). */
  readonly kind: LearnedRoute["kind"];
  /** The confirmed kit schemas (repeated component shapes; FR-007). NEVER a render, NEVER code. */
  readonly kitSchemas: LearnedRoute["candidateKitSchemas"];
  /** The bound §35 data-source reference (R3 bind-before-promote); omitted when unbound. */
  readonly boundDataSourceRef?: string;
  /** Who promoted the route + when (audit trail; Principle 10). */
  readonly promotedBy: string;
  readonly promotedAt: string;
}

/** Options for {@link createCutoverController}. */
export interface CutoverControllerOptions {
  /** The runtime store holding the route catalog, parity series, and last-good renders. */
  readonly storage: ShadowStorage;
  /** The tenant this controller scopes promotion to (FR-015). REQUIRED. */
  readonly tenantId: string;
  /** The cut-over bar a route must clear to be eligible (owner-set; never auto-applied — NFR-004). */
  readonly bar: CutoverBar;
  /**
   * OPTIONAL reviewable-commit seam (T045 / FR-017). When supplied, a cleared cut-over commits ONLY
   * the confirmed FACTS (route config + kit schemas + bound data-source ref) into `.ever/` — never the
   * corpus, never a render, never code (NFR-002, Principles 1 & 10). Absent it, the cut-over is
   * STORAGE-ONLY (the default — the T045 guard proves nothing is written to the data repo).
   */
  readonly factsWriter?: FactsCommitter;
  /** The commit author the facts writer stamps (defaults to a generic shadow-bot identity). */
  readonly author?: { name: string; email: string };
  /** The branch the facts commit targets (defaults to the provider's default branch when omitted). */
  readonly branch?: string;
  /** Clock for `promotedAt`/render timestamps (injectable; defaults to wall clock). */
  readonly now?: () => Date;
}

/** The latest score in a per-route series, or undefined when none has been recorded yet. */
function latestOf(series: ParityScore[]): ParityScore | undefined {
  return series.length > 0 ? series[series.length - 1] : undefined;
}

/**
 * Core eligibility predicate (R2/R3, FR-013). Pure over (route, latest, bar):
 *   - a non-`read` route (mutation/unknown) is never eligible;
 *   - the latest content parity must meet the bar;
 *   - the optional latency gate, when set, must also be met (warm ≤ the configured ratio);
 *   - when the bar requires a bound data source, the route must carry a `boundDataSourceRef`.
 */
function eligible(route: LearnedRoute, latest: ParityScore | undefined, bar: CutoverBar): boolean {
  if (route.kind !== "read") return false; // mutation/unknown — never auto-promoted (FR-013)
  if (!latest) return false; // no parity evidence yet → not eligible
  if (latest.contentParity < bar.minContentParity) return false;
  if (bar.maxLatencyVsOrigin !== undefined && latest.latencyVsOrigin > bar.maxLatencyVsOrigin) return false;
  if (bar.requireBoundDataSource && !route.boundDataSourceRef) return false; // bind-before-promote (R3)
  return true;
}

/**
 * The `CutoverController` extended with the additive §35 data-source binder (FR-017, R3). The binder is
 * NOT part of the core `CutoverController` contract — it is surfaced here so a caller (the boot seam /
 * a §35 data-source binder / the `0 shadow` verbs) can set `boundDataSourceRef` before promote without
 * a second store handle. Structurally assignable to `CutoverController` (additive — NFR / Principle 8).
 */
export interface ShadowCutoverControllerExt extends CutoverController {
  /**
   * Bind a route to a real §35 data source (FR-017, R3): set its `boundDataSourceRef` so the
   * `requireBoundDataSource` bar admits it (the "fresh, not frozen" binding). No-op for an unknown
   * route. Returns the updated route, or undefined when the route is not in the catalog.
   */
  bindDataSource(routePattern: string, boundDataSourceRef: string): Promise<LearnedRoute | undefined>;
}

const SHADOW_BOT_AUTHOR = { name: "ever-shadow", email: "shadow@ever-zero.local" } as const;

/** Encode a route pattern into a filesystem-safe, reviewable `.ever/` fact-file path fragment. */
function factFileFor(routePattern: string): string {
  const slug = routePattern.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "root";
  return `.ever/shadow/routes/${slug}.json`;
}

export function createCutoverController(opts: CutoverControllerOptions): ShadowCutoverControllerExt {
  if (typeof opts.tenantId !== "string" || opts.tenantId.length === 0) {
    throw new TypeError("@ever-zero/shadow: createCutoverController requires a non-empty tenantId (FR-015).");
  }
  const now = opts.now ?? (() => new Date());
  const author = opts.author ?? SHADOW_BOT_AUTHOR;

  /** Load a route from the catalog by pattern, or undefined if it has not been learned/stored. */
  async function loadRoute(routePattern: string): Promise<LearnedRoute | undefined> {
    const routes = await opts.storage.getRoutes(opts.tenantId);
    return routes.find((r) => r.routePattern === routePattern);
  }

  /**
   * Commit the confirmed FACTS for a cleared cut-over (T045 / FR-017). ONLY route config + kit schemas
   * + bound data-source ref — a declarative JSON file under `.ever/shadow/routes/`. NEVER the corpus,
   * NEVER a render, NEVER code (NFR-002). No-op when no `factsWriter` is wired (storage-only default).
   */
  async function commitConfirmedFacts(route: LearnedRoute, cutover: Cutover): Promise<void> {
    if (!opts.factsWriter) return; // storage-only default — nothing reaches the data repo (T045 guard)
    const facts: ConfirmedRouteFacts = {
      routePattern: route.routePattern,
      kind: route.kind,
      kitSchemas: route.candidateKitSchemas,
      ...(route.boundDataSourceRef ? { boundDataSourceRef: route.boundDataSourceRef } : {}),
      promotedBy: cutover.promotedBy,
      promotedAt: cutover.promotedAt,
    };
    const bytes = new TextEncoder().encode(`${JSON.stringify(facts, null, 2)}\n`);
    const input: CommitInput = {
      files: [{ path: factFileFor(route.routePattern), bytes }],
      message: `shadow: cut over ${route.routePattern} (confirmed facts)`,
      author,
      ...(opts.branch ? { branch: opts.branch } : {}),
    };
    await opts.factsWriter.commit(input);
  }

  return {
    isEligible(route: LearnedRoute, latest: ParityScore, bar: CutoverBar): boolean {
      return eligible(route, latest, bar);
    },

    async bindDataSource(
      routePattern: string,
      boundDataSourceRef: string,
    ): Promise<LearnedRoute | undefined> {
      const route = await loadRoute(routePattern);
      if (!route) return undefined; // nothing to bind — unknown route
      const bound: LearnedRoute = { ...route, boundDataSourceRef };
      await opts.storage.putRoute(bound);
      return bound;
    },

    async promote(routePattern: string, by: string): Promise<Cutover> {
      const route = await loadRoute(routePattern);
      if (!route) {
        throw new Error(
          `@ever-zero/shadow: cannot promote unknown route "${routePattern}" — it is not in the catalog (eligibility unverifiable).`,
        );
      }

      // A mutation/unknown route is refused outright (FR-013) — never replayed, never promoted. The
      // message names the reason so the CLI surfaces it (test asserts /mutation|eligib/).
      if (route.kind !== "read") {
        throw new Error(
          `@ever-zero/shadow: refusing to promote a ${route.kind} route "${routePattern}" — mutations are not eligible for cut-over (FR-013).`,
        );
      }

      const latest = latestOf(await opts.storage.getParitySeries(opts.tenantId, routePattern));
      if (!eligible(route, latest, opts.bar)) {
        // Below the bar (or unbound where required) — refuse. The message names the bar/eligibility so
        // the CLI surfaces it (test asserts /bar|eligib/).
        throw new Error(
          `@ever-zero/shadow: route "${routePattern}" is not eligible — its latest parity ${
            latest ? latest.contentParity.toFixed(2) : "(none)"
          } does not clear the cut-over bar (minContentParity ${opts.bar.minContentParity}).`,
        );
      }

      // Promote: the origin is ALWAYS retained as fallback (FR-012) and the cut-over is ALWAYS
      // reversible (NFR-004) — these are literal-`true` invariants of the Cutover contract.
      const cutover: Cutover = {
        routePattern, // preserved URL space — the route stays addressable here (NFR-006)
        tenantId: opts.tenantId,
        promotedAt: now().toISOString(),
        promotedBy: by,
        originFallback: true,
        reversible: true,
      };

      // Flip the stored route to the cut-over state (now served by Ever Zero in front of the origin).
      const cutRoute: LearnedRoute = { ...route, state: "cutover" };
      await opts.storage.putRoute(cutRoute);

      // Commit the confirmed FACTS for this cleared cut-over as a reviewable, reversible Git commit
      // (T045 / FR-017): ONLY route config + kit schemas + bound data-source ref into `.ever/`, never
      // the corpus/render/code (NFR-002, Principles 1 & 10). No-op when no factsWriter is wired
      // (storage-only default). Deliberately AFTER the store flip so a facts-commit failure surfaces
      // to the owner without silently rolling back a promotion the store already recorded.
      await commitConfirmedFacts(cutRoute, cutover);
      return cutover;
    },

    async demote(routePattern: string): Promise<void> {
      const route = await loadRoute(routePattern);
      if (!route) return; // nothing to reverse — already served by the origin
      // Reverse the cut-over: the route returns to being served by the origin (NFR-004). It drops back
      // to `eligible` (it still cleared the bar) so the owner can re-promote without re-earning parity.
      await opts.storage.putRoute({ ...route, state: "eligible" });
    },

    async onOriginUnavailable(routePattern: string): Promise<Response> {
      // R4 default (spec Clarification 3): when the origin fallback is itself unreachable, serve the
      // LAST-GOOD render with provenance rather than a hard 5xx — the route stays answerable at the
      // same URL (NFR-006).
      const lastGood = await opts.storage.getRender(opts.tenantId, routePattern);
      if (lastGood) {
        return new Response(lastGood.output, {
          status: 200,
          headers: {
            "content-type": "text/html; charset=utf-8",
            // Provenance: this body is a cached shadow render served while the origin is down.
            "x-ever-served-by": "shadow-last-good",
            "x-ever-origin-status": "unavailable",
            "x-ever-data-version": lastGood.dataVersion,
          },
        });
      }

      // No cached render to fall back to: degrade gracefully (still NOT a hard 5xx) with a 503 so the
      // route remains addressable and a caller can retry.
      return new Response(
        JSON.stringify({ error: "origin_unavailable", routePattern, servedBy: "shadow", lastGood: false }),
        { status: 503, headers: { "content-type": "application/json", "retry-after": "5" } },
      );
    },
  };
}
