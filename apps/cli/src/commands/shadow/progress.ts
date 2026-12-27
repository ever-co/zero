/**
 * `0 shadow progress [--parity] [--dump-corpus]` — report the shadow loop's learned routes, their
 * per-route parity + latency scores, and the mutation exclusions (FR-018; feature 014; §71.3 lines
 * 4964-4971; shadow.contract.ts `ShadowCliSurface.progress`; tasks.md T055).
 *
 * This is the OBSERVE-side surface of the shadow loop: after `0 shadow <url>` has fronted a live
 * origin and traffic has been learned, `0 shadow progress` is what the console reports — "per-route
 * parity + latency scores" (§71.3 line 4944) and the routes EXCLUDED as mutations ("/cart — mutation,
 * never replayed", line 4968). The numbers come from the @ever-zero/shadow runtime store (corpus + parity
 * time-series); they are NEVER recomputed here and nothing is written to the data repo (Principle 1).
 *
 * CREDS-FREE BY CONSTRUCTION: the report is assembled by reading the REAL @ever-zero/shadow `ShadowStorage`
 * (the same `createShadowStorage` the plugin's own tests drive) over an in-memory unstorage driver. A
 * test injects the learned-route catalog + parity series via the {@link loadProgressData} seam (exactly
 * as `commands/shadow/index.ts` injects a loopback origin via its `learn` seam); the shipped path reads
 * the same store the runtime plugin persisted to. No model, no network, no credential.
 *
 *   --parity        include the FULL per-route parity TIME-SERIES (every score, not just the latest).
 *   --dump-corpus   include the learned corpus' request/response pairs (the observed traffic sample).
 */

import { Flags } from "@oclif/core";
import { createShadowStorage, type ShadowStorage } from "@ever-zero/shadow";
import { resolveShadowRuntime } from "../../ops/shadow-runtime.js";
import type {
  LearnedRoute,
  ParityScore,
  RequestResponsePair,
  RouteKind,
  RouteState,
} from "@ever-zero/core/shadow";
import { EverCommand } from "../../base-command.js";
import type { CommandContext } from "../../kernel-bridge.js";
import type { VerbResult } from "../../contracts.js";

/** One learned route as the progress report names it (the contract's `learnedRoutes[]` shape). */
export interface ProgressRoute {
  routePattern: string;
  kind: RouteKind;
  state: RouteState;
}

/** The data the report is rendered from — read from the @ever-zero/shadow store (never recomputed here). */
export interface ShadowProgressData {
  /** The tenant whose shadow progress is reported (the store's isolation boundary, FR-015). */
  readonly tenantId: string;
  /** The @ever-zero/shadow runtime store the catalog + parity series are read from. */
  readonly storage: ShadowStorage;
}

export default class ShadowProgress extends EverCommand {
  static override summary =
    "Report the shadow loop's learned routes, per-route parity + latency, and mutation exclusions.";
  static override description =
    "Reads the @ever-zero/shadow runtime store and reports, per route, the learned kind/state, the latest " +
    "parity + latency score (and, with --parity, the full time-series), and the routes EXCLUDED as " +
    "mutations (never replayed, FR-013). With --dump-corpus the observed request/response sample is " +
    "included. Read-only: nothing is written to the data repo (Principle 1).";
  static override examples = [
    "0 shadow progress                 # learned routes + latest parity/latency + mutation exclusions",
    "0 shadow progress --parity        # include the full per-route parity time-series",
    "0 shadow progress --dump-corpus   # include the observed request/response corpus",
  ];
  static override flags = {
    parity: Flags.boolean({
      description: "include the full per-route parity time-series (every score, not just the latest)",
      default: false,
    }),
    "dump-corpus": Flags.boolean({
      description: "include the learned corpus' request/response pairs (the observed traffic sample)",
      default: false,
    }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { flags } = await this.parse(ShadowProgress);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }

    const { tenantId, storage } = await this.loadProgressData(ctx);

    // Read the learned-route catalog from the store (NEVER recomputed here — FR-018). Sort by pattern
    // so the report is deterministic regardless of the store's key-iteration order.
    const routes = (await storage.getRoutes(tenantId)).sort((a, b) =>
      a.routePattern < b.routePattern ? -1 : a.routePattern > b.routePattern ? 1 : 0,
    );

    const learnedRoutes: ProgressRoute[] = routes.map((r) => ({
      routePattern: r.routePattern,
      kind: r.kind,
      state: r.state,
    }));

    // The mutation exclusions (line 4968 "/cart — mutation"): routes the learner default-denied as
    // mutation/unknown and forced to `excluded` — never replayed, never auto-promoted (FR-013).
    const mutationRoutes = routes
      .filter((r) => r.kind === "mutation" || r.kind === "unknown")
      .map((r) => r.routePattern);

    // Per-route parity + latency (§71.3 line 4944). A mutation route carries NO score (never replayed);
    // a read route reports its LATEST score by default, or — with --parity — its full time-series.
    const parity: ParityScore[] = [];
    const perRoute: Array<{
      routePattern: string;
      kind: RouteKind;
      state: RouteState;
      contentParity: number | null;
      latencyVsOrigin: number | null;
      scoredAt: string | null;
      mutation: boolean;
    }> = [];
    for (const r of routes) {
      const series = await storage.getParitySeries(tenantId, r.routePattern);
      const latest = series.length > 0 ? series[series.length - 1]! : null;
      // With --parity the FULL series is surfaced (FR-010/FR-018 time-series); otherwise the latest only.
      if (flags.parity) parity.push(...series);
      else if (latest) parity.push(latest);
      perRoute.push({
        routePattern: r.routePattern,
        kind: r.kind,
        state: r.state,
        contentParity: latest ? latest.contentParity : null,
        latencyVsOrigin: latest ? latest.latencyVsOrigin : null,
        scoredAt: latest ? latest.scoredAt : null,
        mutation: r.kind === "mutation" || r.kind === "unknown",
      });
    }

    // The base payload mirrors the `ShadowCliSurface.progress()` contract: learnedRoutes + parity +
    // mutationRoutes; `perRoute` is the readable join (kind/state + latest parity/latency) the console
    // renders. The optional corpus dump is added only when asked.
    const output: Record<string, unknown> = {
      phase: "shadow:progress",
      tenantId,
      learnedRoutes,
      parity,
      mutationRoutes,
      perRoute,
    };

    if (flags["dump-corpus"]) {
      const corpus = await storage.getCorpus(tenantId);
      const pairs: Array<Pick<RequestResponsePair, "routePattern" | "observedAt"> & {
        method: string;
        status: number;
        bodyKind: RequestResponsePair["response"]["bodyKind"];
      }> = corpus.pairs.map((p) => ({
        routePattern: p.routePattern,
        method: p.request.method,
        status: p.response.status,
        bodyKind: p.response.bodyKind,
        observedAt: p.observedAt,
      }));
      output["corpus"] = { pairCount: corpus.pairCount, pairs };
    }

    return this.ok(output);
  }

  /**
   * Resolve the @ever-zero/shadow runtime store the report reads from. A protected seam so a test points it
   * at an in-memory store pre-seeded with a learned catalog + parity series (the SAME `createShadowStorage`
   * the plugin's tests drive), exactly as `commands/shadow/index.ts` injects a loopback origin via its
   * `learn` seam.
   *
   * INTEGRATION (T055/T044): the shipped path now resolves the booted @ever-zero/shadow plugin's
   * `ShadowRuntime` bundle (the durable `ShadowStorage` the proxy/observe loop persisted the corpus +
   * parity series to) from `ctx.resolved` via the `ShadowRuntimeRef` token, so `0 shadow progress`
   * reports REAL observed traffic. Token-resolved only — no direct vendor wiring (NFR-008); pairs with
   * the runtime branch (T042, `config.shadow`). When no `shadow` plugin is bound (boot skipped / not
   * selected), it degrades CLEANLY to an empty tenant-scoped in-memory store (the prior surface
   * behavior) — additive, never a failure.
   */
  protected loadProgressData(ctx: CommandContext): Promise<ShadowProgressData> {
    const bundle = resolveShadowRuntime(ctx);
    if (bundle) {
      // The booted plugin's durable store — the SAME corpus + parity series the proxy/observe loop wrote.
      return Promise.resolve({ tenantId: bundle.tenantId, storage: bundle.storage });
    }
    // No shadow plugin bound → the prior surface behavior (an empty in-memory store).
    const tenantId = "default";
    return Promise.resolve({ tenantId, storage: createShadowStorage({ tenantId }) });
  }
}

/** Re-exported for the cross-route progress consumers/tests — the readable per-route join shape. */
export type { LearnedRoute, ParityScore };
