/**
 * The fixed pipeline conductor (§7 Listing 2): the ONE ordered path every request takes.
 *
 * Ingress → Resolve → Ground → Cache → [Generate → Validate]* → Project → Persist.
 *
 * The order is the whole game (§7) and is NOT pluggable — it is the constitutional invariant
 * (Principle 4): the cache + cheap deterministic stages run BEFORE any large model, and the model
 * appears exactly ONCE, behind the cache. On a cache HIT the conductor short-circuits
 * generate→validate (the fast path) so NO AgentProvider call occurs on a hit.
 *
 * The conductor re-resolves NOTHING per request — every provider is bound into the stage closures
 * at construction (§75.3). It owns only ordering + tier/cache logic.
 *
 * Grounding: §7 (Listing 2), §55, §75.3, Constitution P4. Nothing invented.
 */

import { DEGRADED_HEADER } from "@ever-zero/core";
import { decideWebRequest, type WebRoutes, type WebDecision } from "./web/policy.js";
import type { DocumentHost } from "./web/routes.js";
import { RuntimeError } from "./errors.js";
import type { RuntimeHookable } from "./hooks.js";
import { ingress } from "./pipeline/ingress.js";
import { resolve } from "./pipeline/resolve.js";
import { initialContext, type PipelineContext, type Stage } from "./pipeline/context.js";
import { renderSkeleton } from "./instant-home/skeleton.js";
import { degradationKinds } from "./pipeline/degradation.js";
import type { Telemetry } from "./trace/telemetry.js";
import { withSpan } from "./trace/telemetry.js";

/** The stage closures the conductor runs, pre-bound to the resolved providers. */
export interface BoundStages {
  /**
   * OPTIONAL bound resolve stage (032 §56, FR-037). When supplied (e.g. `createRuntime` binds a
   * `makeResolve({ authSource, cohortPolicy })`), the conductor runs IT for the cohort-aware visitor
   * class. DEFAULT = absent ⇒ the conductor uses the bare module {@link resolve} — byte-identical to
   * before (the prior behaviour: a coarse-role-header visitor class, no auth source).
   */
  resolve?: Stage;
  ground: Stage;
  cache: Stage;
  generate: Stage;
  validate: Stage;
  project: Stage;
  persist: Stage;
}

/**
 * The build state of a route at request time (030 FR-003): `'live'` (built — serve normally),
 * `'building'` (a background tail is still building it — serve a stable indexable SKELETON instead of
 * forcing a full synthesis), or `undefined` (unknown → serve normally). A resolver MAY return an
 * intent string so the skeleton carries a crawlable label; absent, the route path is the stand-in.
 */
export type RouteBuildStatus =
  | "live"
  | "building"
  | undefined
  | { state: "live" | "building"; intent?: string };

/** Resolve a route's build state (030 FR-003). Injected; DEFAULT absent ⇒ no skeleton path. */
export type BuildStateResolver = (route: string) => RouteBuildStatus;

export interface ConductorDeps {
  documents?: DocumentHost;
  webRoutes?: WebRoutes;
  stages: BoundStages;
  telemetry: Telemetry;
  hooks: RuntimeHookable;
  /**
   * OPTIONAL build-state port (030 FR-003, NFR-006). When supplied, a request for a route reported
   * `'building'` that MISSES the cache is served a stable, crawlable 200 SKELETON (never a 404/redirect)
   * instead of forcing a full synthesis off the critical path — the page "resolves in place" once the
   * background tail completes (the URL is stable throughout). DEFAULT = absent ⇒ the conductor behaves
   * EXACTLY as before (no skeleton path; every miss generates). Purely additive.
   */
  buildState?: BuildStateResolver;
  /**
   * The synthetic user-agent the prebaker / background tail marks its OWN build requests with. The
   * skeleton path (above) is SKIPPED for a request carrying this UA — those requests ARE the build that
   * resolves a `building` route, so they must render for real (otherwise a building route could never
   * leave the skeleton state). Bound by `createRuntime` to `PREBAKE_USER_AGENT`. Only consulted when
   * `buildState` is set.
   */
  prebakeUserAgent?: string;
}

/**
 * Run one request through the fixed pipeline and return the projected Response. This is the body of
 * `Runtime.handle`. The fast path: when the cache stage sets `ctx.hit`, generate is SKIPPED entirely.
 *
 * 038 channels — inbound entry note (T035, FR-015; Constitution P7). An inbound CHANNEL turn (an
 * `InboundMessage` arriving on a mounted channel kind) shares THIS UNCHANGED render path: the
 * `@ever-zero/runtime` `ChannelBridge` (src/channels/bridge.ts) does NOT introduce a second renderer — it
 * reaches for the SAME active-runtime agent facet the request pipeline uses (035 `agentFacetFor`) and
 * threads the gate-cleared message as ONE Agent turn into the SAME `route → ground → constrain →
 * project` stages, returning the SAME structured `Output` a page render produces. This conductor is
 * NOT restructured for channels (purely additive): channels add only the inbound front-half (receive
 * → authenticate → verify → normalize → gate) ahead of `handle` and the reply back-half after it.
 * The bridge does NOT re-key the §10 cache for an inbound turn — whether an inbound turn participates
 * in the cache (and how it is keyed) is owned by 003/012, tracked as a TODO at channels/bridge.ts.
 */
export function makeConductor(deps: ConductorDeps): (raw: Request) => Promise<Response> {
  const { stages, telemetry, buildState, prebakeUserAgent } = deps;
  // The resolve stage: the cohort-aware bound stage when one was supplied (FR-037), else the bare
  // module resolve (byte-identical to before). Resolved once at construction — not per request (§75.3).
  const resolveStage: Stage = stages.resolve ?? resolve;

  return async function handle(raw: Request): Promise<Response> {
    let ctx: PipelineContext = initialContext(raw);

    try {
      // 1 · Ingress — terminate + parse.
      ctx = await withSpan(telemetry, "stage.ingress", {}, () => ingress(ctx));
      const path = ctx.parsed?.path;
      if (deps.documents) {
        if (!path) return rejectedDocument(400);
        const match = deps.documents.table.resolve(path);
        if (match.status !== 200) return rejectedDocument(match.status);
        ctx.document = match;
      }
      if (path && (ctx.document || (deps.webRoutes && Object.hasOwn(deps.webRoutes, path)))) {
        const decision = decideWebRequest({
          method: raw.method,
          accept: raw.headers.get("accept"),
          credentials: raw.headers.has("authorization") || raw.headers.has("cookie"),
          privateRoute: (ctx.document?.access ?? deps.webRoutes?.[path]) !== "public",
        });
        if (decision.status !== 200) {
          return webResponse(new Response(null, { status: decision.status }), decision);
        }
        ctx.web = decision;
        if (ctx.document?.access === "private" && await deps.documents?.authorize?.(raw, ctx.document) !== true) {
          return rejectedDocument(403);
        }
      }
      // 2 · Resolve — classify + normalize → RenderRequest (cohort-aware when an auth source is bound).
      ctx = await withSpan(telemetry, "stage.resolve", {}, () => resolveStage(ctx));
      // 3 · Ground — request-scoped retrieval + data-version hash (cheap, deterministic).
      ctx = await withSpan(telemetry, "stage.ground", {}, () => stages.ground(ctx));
      // 4 · Cache — L1 exact then L2 semantic. A HIT sets ctx.hit and short-circuits below.
      ctx = await withSpan(
        telemetry,
        "stage.cache",
        { route: ctx.request?.route ?? "" },
        () => stages.cache(ctx),
      );

      // The fast path: on a hit, skip generate+validate-of-fresh and go straight to project.
      // INVARIANT: no AgentProvider call occurs on a hit (§7, Constitution P4).
      if (!ctx.hit) {
        // 030 FR-003: a route the background tail is STILL BUILDING serves a stable, crawlable 200
        // SKELETON on a cache miss — never a 404/redirect, never a forced full synthesis off the
        // critical path. The page resolves IN PLACE once the tail caches the live render (the URL is
        // stable throughout, NFR-006). OPT-IN: only when a `buildState` resolver is bound AND it
        // reports `building` for this route; otherwise the miss generates exactly as before.
        const skeleton = buildState && (!ctx.web || (ctx.web.shared && ctx.web.audience === "human-html"))
          ? skeletonForBuildingRoute(buildState, ctx, prebakeUserAgent)
          : undefined;
        if (skeleton) return webResponse(skeleton, ctx.web);

        // 5 · Generate — MISS only: cheapest viable tier; the ONE model call.
        ctx = await withSpan(
          telemetry,
          "stage.generate",
          { route: ctx.request?.route ?? "" },
          () => stages.generate(ctx),
        );
      }

      // 6 · Validate — schema + faithfulness; never serve raw (run for hit + miss; hit is a no-op gate).
      ctx = await withSpan(telemetry, "stage.validate", {}, () => stages.validate(ctx));
      // 7 · Project — lower ONE plan to the audience surface; link integrity.
      ctx = await withSpan(
        telemetry,
        "stage.project",
        { audience: ctx.request?.audience ?? "" },
        () => stages.project(ctx),
      );
      if (ctx.web && ctx.contentType?.split(";")[0]?.trim().toLowerCase() !== ctx.web.mediaType) {
        void ctx.body?.cancel().catch(() => {});
        throw new RuntimeError("projection-failed", "Renderer returned a different representation", {
          stage: "project",
        });
      }
      // 8 · Persist — stream/cache-write/trace/demand. Does not block the body (already projected).
      ctx = await withSpan(
        telemetry,
        "stage.persist",
        { tier: ctx.tier ?? -1, cacheHit: ctx.cacheHit ?? "miss" },
        () => stages.persist(ctx),
      );

      return webResponse(toResponse(ctx), ctx.web);
    } catch (err) {
      return webResponse(errorResponse(err), ctx.web);
    }
  };
}

function rejectedDocument(status: 400 | 403 | 404): Response {
  return new Response(null, { status, headers: { "cache-control": "private, no-store" } });
}

/** Apply cache and method semantics to every document path, including errors and skeletons. */
function webResponse(response: Response, decision?: WebDecision): Response {
  if (!decision) return response;
  response.headers.append("vary", "Accept, Accept-Language, User-Agent, Cookie, Authorization, X-Ever-Role");
  if (!decision.shared || !response.ok) response.headers.set("cache-control", "private, no-store");
  else if (!response.headers.has("cache-control")) response.headers.set("cache-control", "no-cache");
  if (decision.status === 405) response.headers.set("allow", "GET, HEAD");
  if (decision.sendBody || !response.body) return response;
  void response.body.cancel().catch(() => {});
  return new Response(null, { status: response.status, headers: response.headers });
}

/**
 * If the route is reported `building`, render its 030 skeleton as a `Response` (a stable indexable
 * 200 carrying `x-ever-build-state: building` + `data-ever-skeleton="true"`); otherwise `undefined`
 * (the caller proceeds to generate). The skeleton's crawlable intent label is the resolver-supplied
 * `intent`, else the request's intent collection, else the route path — always a real, addressable page.
 */
function skeletonForBuildingRoute(
  buildState: BuildStateResolver,
  ctx: PipelineContext,
  prebakeUserAgent?: string,
): Response | undefined {
  const route = ctx.request?.route;
  if (!route) return undefined;
  // The prebaker / background tail's OWN build requests must render for real — they are what resolves
  // a `building` route. Skip the skeleton for a request carrying the prebake UA (else a building route
  // could never leave the skeleton state).
  if (prebakeUserAgent && ctx.parsed?.headers.get("user-agent") === prebakeUserAgent) return undefined;
  const status = buildState(route);
  const state = typeof status === "string" ? status : status?.state;
  if (state !== "building") return undefined;
  // a crawlable intent label: explicit from the resolver, else the request's collection, else the path.
  const intent =
    (typeof status === "object" && status?.intent) || ctx.request?.intent?.collection || route;
  const rendered = renderSkeleton({ path: route, intent });
  const headers = new Headers(rendered.headers);
  // mark the cache outcome so observers see this was a build-state miss, not a served generation.
  if (!headers.has("x-ever-cache")) headers.set("x-ever-cache", "miss");
  // 050 FR-028: a skeleton is a degraded answer (the route is still building) — list it.
  headers.set(DEGRADED_HEADER, "skeleton");
  return new Response(rendered.body, { status: rendered.status, headers });
}

export { degradationKinds } from "./pipeline/degradation.js";

/** The default content type when the RenderEngine did not declare one (unchanged behaviour). */
const DEFAULT_CONTENT_TYPE = "text/html; charset=utf-8";

/** Build the HTTP Response from a completed context. */
function toResponse(ctx: PipelineContext): Response {
  if (!ctx.body) {
    throw new RuntimeError("projection-failed", "Pipeline produced no response body", {
      stage: "project",
    });
  }
  const headers = new Headers();
  headers.set("content-type", ctx.contentType ?? DEFAULT_CONTENT_TYPE);
  if (ctx.tier !== undefined) headers.set("x-ever-tier", String(ctx.tier));
  if (ctx.cacheHit) headers.set("x-ever-cache", ctx.cacheHit);
  // Additive: surface the post-gate PLACEMENT (026 §58.2) decided around the project stage, when one
  // was made (the decider is bound by default). Existing clients that ignore the header are unaffected.
  const placement = (ctx.placement as { placement?: string } | undefined)?.placement;
  if (placement) headers.set("x-ever-placement", placement);
  // Additive: the strict human-render-path CSP + Trusted-Types header (016 FR-013 + the runtime half of
  // FR-006/Acceptance-9, NFR-004; 026 FR-013), built around the project stage from the resolved
  // placement profile's host allowlist. Present ONLY on a `human-html` response with CSP enabled (the
  // default); absent for non-human audiences / when disabled. Existing clients that ignore it are
  // unaffected. `require-trusted-types-for 'script'` + `trusted-types <policy>` enforce Trusted Types;
  // `frame-src 'none'` carries the constitutional no-iframe floor (FR-017).
  if (ctx.csp) headers.set("content-security-policy", ctx.csp);
  // Additive: surface the Tier-3 CODEGEN heal-loop OUTCOME (029 §9.3) when the loop ran on this
  // request (first-pass | healed | fallback). Present only on a Tier-3 miss with the heal seam bound;
  // existing clients that ignore the header are unaffected. Proves the loop ran/re-ran on the path.
  const heal = (ctx.heal as { kind?: string } | undefined)?.kind;
  if (heal) headers.set("x-ever-heal", heal);
  // Additive (050 FR-028): list how this answer was degraded, when it was, so a log producer can
  // stamp `LogEntry.degradation` and a logs column can show it. Absent on a clean render.
  const degraded = degradationKinds(ctx);
  if (degraded.length > 0) headers.set(DEGRADED_HEADER, degraded.join(","));
  return new Response(ctx.body, { status: 200, headers });
}

/**
 * The HTTP status each upstream-attributable error code maps to. Codes NOT listed here fall back to
 * 500 (a runtime/internal fault). Centralized so the mapping lives in exactly one place; the values
 * preserve the prior behaviour byte-for-byte (validation/manifest → 502, everything else → 500).
 */
const ERROR_STATUS: Partial<Record<string, number>> = {
  "validation-failed": 502, // generation could not be made safe → upstream/bad-gateway class
  "manifest-miss": 502, // an emitted link resolved to no manifest route
};

/** The default status for any error code not in {@link ERROR_STATUS}. */
const DEFAULT_ERROR_STATUS = 500;

/**
 * Map a thrown error to a safe HTTP error response. NEVER leaks raw model output: the body is only
 * the typed error code. A {@link RuntimeError} contributes its `code` (and `stage`, when known, as a
 * diagnostic header); anything else is reported as an `invariant-violation` (defensive default).
 */
function errorResponse(err: unknown): Response {
  const runtimeErr = err instanceof RuntimeError ? err : undefined;
  const code = runtimeErr?.code ?? "invariant-violation";
  const status = ERROR_STATUS[code] ?? DEFAULT_ERROR_STATUS;
  const headers = new Headers({ "content-type": "application/json; charset=utf-8" });
  headers.set("x-ever-error", code);
  // Additive diagnostic header — the stage that raised, when the error carried one. Existing
  // clients that only read `x-ever-error` are unaffected.
  if (runtimeErr?.stage) headers.set("x-ever-error-stage", runtimeErr.stage);
  const body = JSON.stringify({ error: code });
  return new Response(body, { status, headers });
}
