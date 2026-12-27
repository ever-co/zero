/**
 * @ever-zero/proto-rest — the ProtocolContribution.build(): one data definition -> the REST Fetch
 * handler mounted at '/api' (§74.1; rest-openapi.surface.ts `buildRestSurface`).
 *
 * The handler:
 *   1. serves the OpenAPI 3.1 document at '/api/openapi.json' (FR-004),
 *   2. matches the request path to a GENERATED route (`/api/<collection>`) (FR-002),
 *   3. validates inbound query args against the route's query schema and REJECTS misses with 400
 *      (FR-013),
 *   4. brands args untrusted, normalizes them to the SHARED `Intent` (FR-010), enters the
 *      cache-first pipeline via the resolved `RenderEngine`, and lowers the plan to `agent-json`
 *      (FR-011),
 *   5. passes the projection through the provenance/injection guard before responding (FR-014).
 *
 * h3, Yoga, and the MCP SDK are all Fetch-native (§36), so the contribution IS a `FetchHandler`.
 * The Nitro/h3 server mounts it at `path` (Appendix L.1; fixed substrate).
 *
 * SUPPORTED MOUNT PATH — the Fetch handler is the contract. `buildRestSurface` returns a
 * `(Request) => Promise<Response>` that the Nitro/h3 server mounts directly; matching, validation,
 * the OpenAPI document, and the provenance guard all live inside it. This is the stable surface and
 * is what every test exercises. Hosts that drive an `h3` *app* (for shared middleware ordering with
 * the other proto-* surfaces) can mount the SAME handler on a router via {@link toRestH3App} below —
 * a real adapter, not a placeholder: it wraps this handler with h3's `fromWebHandler` and exposes it
 * back as a Fetch handler through `toWebHandler`, so the route set and validation are byte-identical
 * to mounting the handler directly.
 */

import {
  createApp,
  createRouter,
  fromWebHandler,
  toWebHandler,
  type App as H3App,
} from "h3";

import type { DataDefinition, FetchHandler } from "./data-definition.js";
import {
  defaultProvenanceGuard,
  normalizeIntent,
  type Intent,
  type Projection,
  type ProjectionEngine,
  type ProvenanceGuard,
} from "./projection.js";
import {
  OPENAPI_PATH,
  routesFromSchema,
  type RestRoute,
} from "./routes-from-schema.js";
import { openApiFromSchema, type OpenApiOptions } from "./openapi-from-schema.js";
import { validateQuery } from "./validate.js";

/** What the REST surface needs from the runtime to resolve an intent into a shared plan. */
export interface RestPipeline {
  /** Resolve a normalized intent through the cache-first pipeline to ONE shared plan (§42). */
  resolve(intent: Intent): unknown | Promise<unknown>;
  /** Lower that plan to the REST audience (`agent-json`). Re-uses 004's `RenderEngine.project`. */
  render: ProjectionEngine;
}

/**
 * How repeated query keys (`?team=a&team=b`) collapse into the single arg value the field schema
 * validates. `"last"` (default) keeps the historical behavior — the last value wins; `"first"`
 * keeps the first; `"array"` passes the full `string[]` so a field schema that accepts arrays can
 * validate it (and a scalar schema rejects it, surfacing the duplicate as a 400). Additive: the
 * default reproduces the prior collapse exactly.
 */
export type RepeatedParamPolicy = "last" | "first" | "array";

/** Options the host passes when building the surface (title/version for the OpenAPI doc, the pipeline). */
export interface BuildRestOptions {
  readonly pipeline?: RestPipeline;
  readonly openapi?: OpenApiOptions;
  readonly guard?: ProvenanceGuard;
  /**
   * How repeated query keys collapse before validation. Defaults to `"last"` (the historical
   * behavior). Additive — unset reproduces prior output exactly.
   */
  readonly repeatedParams?: RepeatedParamPolicy;
  /**
   * Extra response headers merged onto EVERY response (e.g. CORS, cache directives). Never
   * overrides `content-type`. Additive — unset adds nothing.
   */
  readonly headers?: Readonly<Record<string, string>>;
}

/** Build a JSON response body with the standard content type plus any host-supplied headers. */
function jsonResponder(extra?: Readonly<Record<string, string>>) {
  return (body: unknown, status = 200): Response => {
    const headers: Record<string, string> = { ...(extra ?? {}), "content-type": "application/json" };
    return new Response(JSON.stringify(body), { status, headers });
  };
}

/** Collapse a route lookup over exact pathnames into a `Map` for O(1) matching (FR-002, perf). */
function indexRoutes(routes: readonly RestRoute[]): ReadonlyMap<string, RestRoute> {
  const byPath = new Map<string, RestRoute>();
  for (const r of routes) byPath.set(r.path, r);
  return byPath;
}

/**
 * Collect query args from the URL, applying the repeated-key policy.
 *
 * Default (`"last"`) preserves the historical collapse where a repeated key keeps the last value.
 * `"first"` keeps the first; `"array"` keeps the full `string[]` so an array-accepting field
 * schema can validate it (and a scalar schema rejects it as a 400 — never silently dropped).
 */
function collectArgs(
  params: URLSearchParams,
  policy: RepeatedParamPolicy,
): Record<string, unknown> {
  if (policy === "last") {
    const out: Record<string, unknown> = {};
    params.forEach((value, key) => {
      out[key] = value;
    });
    return out;
  }
  const grouped = new Map<string, string[]>();
  params.forEach((value, key) => {
    const list = grouped.get(key);
    if (list === undefined) grouped.set(key, [value]);
    else list.push(value);
  });
  const out: Record<string, unknown> = {};
  for (const [key, values] of grouped) {
    // `policy === "last"` already returned at the top of the function, so here `policy` is only ever
    // "array" or "first"; the final `: values[values.length - 1]` arm is unreachable defense-in-depth.
    out[key] =
      /* v8 ignore next */
      policy === "array" ? values : policy === "first" ? values[0] : values[values.length - 1];
  }
  return out;
}

/**
 * Build the REST Fetch handler from the one data definition (the ProtocolContribution.build).
 *
 * The `pipeline` is optional so the surface is constructable (and unit-testable) before the kernel
 * has resolved the runtime; when absent, a resolved request returns 503 rather than fabricating an
 * ungrounded answer (Constitution Principle 5) — it never invents data.
 */
export function buildRestSurface(
  dataSchema: DataDefinition,
  opts: BuildRestOptions = {},
): FetchHandler {
  const routes = routesFromSchema(dataSchema);
  const routesByPath = indexRoutes(routes);
  const collectionsByName = new Map(dataSchema.collections.map((c) => [c.name, c]));
  const openApiDoc = openApiFromSchema(dataSchema, opts.openapi);
  const openApiBody = JSON.stringify(openApiDoc);
  const guard = opts.guard ?? defaultProvenanceGuard;
  const repeatedParams = opts.repeatedParams ?? "last";
  const json = jsonResponder(opts.headers);

  return async function restHandler(req: Request): Promise<Response> {
    let url: URL;
    try {
      url = new URL(req.url);
      /* v8 ignore start */
    } catch {
      // A WHATWG `Request` always carries an already-validated absolute `.url`, so re-parsing it with
      // `new URL` never throws — this catch is defense-in-depth and unreachable by any real Request.
      return json({ error: "bad_request", detail: "Malformed request URL." }, 400);
    }
    /* v8 ignore stop */

    // (1) The published OpenAPI document (FR-004). Serialized once at build time (perf).
    if (url.pathname === OPENAPI_PATH) {
      const headers: Record<string, string> = {
        ...(opts.headers ?? {}),
        "content-type": "application/json",
      };
      return new Response(openApiBody, { status: 200, headers });
    }

    // (2) Match a generated read route.
    const route = routesByPath.get(url.pathname);
    if (route === undefined) {
      return json({ error: "not_found", path: url.pathname }, 404);
    }
    if (req.method !== route.method) {
      return json({ error: "method_not_allowed", allow: route.method }, 405);
    }

    const collection = collectionsByName.get(route.collection.name);
    // Both `routes` and `collectionsByName` are derived from the SAME `dataSchema.collections`, so a
    // matched route always references a known collection; this guard is defense-in-depth no real
    // schema can trigger.
    /* v8 ignore start */
    if (collection === undefined) {
      return json({ error: "not_found", collection: route.collection.name }, 404);
    }
    /* v8 ignore stop */

    // Raw args from the query string, collapsed per the repeated-key policy. A field schema that
    // does not accept the resulting shape will reject it in (3).
    const rawArgs = collectArgs(url.searchParams, repeatedParams);

    // Brand inbound args untrusted at ingress (FR-014; §5). They are validated below before use.
    guard.sanitizeInbound(rawArgs);

    // (3) Validate + reject non-conforming requests (FR-013).
    const validation = await validateQuery(collection, rawArgs);
    if (!validation.ok) {
      return json({ error: "validation_failed", issues: validation.issues }, 400);
    }

    // (4) Normalize to the SHARED intent (FR-010), then enter the cache-first pipeline (§42).
    const intent = normalizeIntent(collection.name, validation.value);

    if (opts.pipeline === undefined) {
      // No runtime wired yet — refuse to fabricate output (Principle 5), never 200 with junk.
      return json(
        {
          error: "pipeline_unavailable",
          intent,
          detail: "The REST surface is built but no runtime pipeline is resolved yet.",
        },
        503,
      );
    }

    const plan = await opts.pipeline.resolve(intent);
    const projection: Projection = await opts.pipeline.render.project(plan, "agent-json");

    // (5) Guard the outbound projection (FR-014) before it leaves the surface.
    guard.assertGrounded(projection, plan);

    const headers: Record<string, string> = {
      ...(opts.headers ?? {}),
      "content-type": projection.contentType,
    };
    return new Response(projection.body, { status: 200, headers });
  };
}

/** A REST surface mounted on an `h3` app: the app (for further middleware) + its Fetch handler. */
export interface RestH3App {
  /** The h3 app the REST handler is mounted on — add CORS/logging/etc. middleware before it. */
  readonly app: H3App;
  /**
   * The Fetch handler the Nitro/h3 server serves. Routing through the h3 app is byte-identical to
   * the bare {@link buildRestSurface} handler — h3 only owns middleware ordering and the mount.
   */
  readonly fetch: FetchHandler;
}

/**
 * Mount the REST surface on a real `h3` app — this realizes the former M2 h3-mount deferral.
 *
 * This is the path a host uses when it wants the REST surface to share h3 middleware ordering with
 * the other proto-* surfaces, rather than serving the bare {@link buildRestSurface} handler. The
 * generated Fetch handler is adapted onto an h3 router via `fromWebHandler` under a catch-all route,
 * so EVERY generated path (`/api/<collection>`, `/api/openapi.json`) is served by the SAME audited
 * handler — the route set, validation, and provenance guard are identical to mounting it directly.
 * `toWebHandler(app)` then re-exposes the app as the Fetch handler the server runs.
 *
 * The returned `app` is handed back so a caller can register additional middleware BEFORE the
 * surface; the Fetch handler is the supported contract either way.
 */
export function toRestH3App(
  dataSchema: DataDefinition,
  opts: BuildRestOptions = {},
): RestH3App {
  const restHandler = buildRestSurface(dataSchema, opts);
  const app = createApp();
  const router = createRouter();
  // Catch-all: the REST handler does its own exact-path matching (FR-002), so h3 only needs to hand
  // it every request under the surface. `fromWebHandler` bridges `(Request) => Response` into h3 —
  // it requires a `Promise<Response>`, so the (possibly-sync) handler is awaited into one.
  router.use(
    "/**",
    fromWebHandler(async (req: Request): Promise<Response> => restHandler(req)),
  );
  app.use(router);
  const webHandler = toWebHandler(app);
  return { app, fetch: (req: Request) => webHandler(req) };
}
