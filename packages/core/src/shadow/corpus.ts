/**
 * @ever-zero/core · shadow/corpus.ts — the shadow learning-corpus contracts (014-shadow-mode §24.6).
 *
 * Pins the shared ENUMS (`RouteKind` / `RouteState` / `BodyKind`), the visitor-class reference
 * (§56), and the corpus entities `RequestResponsePair` / `UpstreamCall` / `LearningCorpus`. The
 * load-bearing invariant is `RequestResponsePair.piiStripped: true` (a LITERAL `true`): a pair is
 * only ever constructed — and only ever persisted — AFTER the privacy gate has stripped PII/secrets
 * (FR-015, NFR-005, data-model "RequestResponsePair", R9).
 *
 * PURE TYPES ONLY — NO Nitro/h3, NO AI SDK, NO render engine, NO unstorage, and (per the @ever-zero/core
 * vendor-free invariant enforced by test/edge-and-boundary.test.ts — D4s / FR-016 / Constitution
 * Principle 8) NO `zod` value import either. The runtime Zod VALIDATION sketches for this contract
 * therefore live in the `@ever-zero/shadow` plugin (`packages/plugins/shadow/src/schemas.ts`), where zod
 * is a legitimate dependency; they mirror these types 1:1. See AUDIT-TODO-QUESTIONS Section E
 * (tasks.md T001 asked for zod IN core, but the shipped core no-vendor guard forbids
 * it — the guard wins; sketches relocated to the plugin, additively). No plugin dependency here.
 */

// ---------------------------------------------------------------------------
// Enumerations (data-model "Enumerations")
// ---------------------------------------------------------------------------

/** What kind of surface a route is — gates learnability and promotion (FR-013, R10). */
export type RouteKind = "read" | "mutation" | "unknown";

/** The cut-over lifecycle of a route (FR-011, FR-012, R4). */
export type RouteState =
  | "observed" // seen in traffic, not yet learned
  | "cold" // too little traffic to learn/evaluate (§8.1; FR-014)
  | "learning" // corpus accumulating; render not yet stable
  | "shadowing" // shadow-rendered on owner-only domain, being scored
  | "eligible" // parity cleared the bar; awaiting owner promotion
  | "cutover" // served by Ever Zero in front of origin; origin = fallback
  | "excluded"; // mutation/unknown — never auto-promoted

/** The body media kind captured from a response (FR-003). */
export type BodyKind = "html" | "json" | "other";

/** The canonical member lists, exported as runtime values so the plugin's Zod sketches + any
 *  validator can stay in lockstep with these unions WITHOUT a zod import in core. */
export const ROUTE_KINDS: readonly RouteKind[] = ["read", "mutation", "unknown"] as const;
export const ROUTE_STATES: readonly RouteState[] = [
  "observed",
  "cold",
  "learning",
  "shadowing",
  "eligible",
  "cutover",
  "excluded",
] as const;
export const BODY_KINDS: readonly BodyKind[] = ["html", "json", "other"] as const;

/** The safe/idempotent HTTP methods that, alone, justify classifying a route as a `read` (R10). */
export const SAFE_METHODS: readonly string[] = ["GET", "HEAD", "OPTIONS"] as const;

// ---------------------------------------------------------------------------
// VisitorClassRef (§56) — the bucket that scopes personalised/authenticated traffic
// ---------------------------------------------------------------------------

/**
 * The bucket assigned to a request, used to segment personalised/authenticated traffic and scope
 * learning safely (FR-015; §24.6). Classes are NEVER merged across tenants.
 */
export interface VisitorClassRef {
  /** §56 visitor-class identifier. */
  id: string;
  authenticated: boolean;
  /** Isolation boundary — learning never crosses tenants (FR-015). */
  tenantId: string;
}

// ---------------------------------------------------------------------------
// RequestResponsePair — the atomic unit of the learning corpus (FR-003)
// ---------------------------------------------------------------------------

/**
 * One recorded observation: the request (URL, params, headers, method, visitor class) and the
 * response (status, body kind, body). The atomic unit of the learning corpus.
 *
 * `piiStripped: true` is a LITERAL `true` (not a `boolean`): the type system therefore makes it
 * impossible to construct a persistable pair that has not been through the privacy gate (FR-015,
 * R9). The headers + body are ALREADY PII/secret-stripped by construction.
 */
export interface RequestResponsePair {
  id: string;
  tenantId: string;
  /** Inferred pattern, e.g. /product/:id. */
  routePattern: string;
  request: {
    url: string;
    params: Record<string, string>;
    /** PII/secret-stripped (FR-015). */
    headers: Record<string, string>;
    /** Used to classify RouteKind. */
    method: string;
    /** §56 bucket. */
    visitorClass: VisitorClassRef;
  };
  response: {
    status: number;
    bodyKind: BodyKind;
    /** PII/secret-stripped; bucketed by visitor class. */
    body: string;
  };
  /** Associated UpstreamCall ids (FR-004). */
  upstreamCallIds: string[];
  /** ISO timestamp. */
  observedAt: string;
  /** Invariant: only persisted AFTER the privacy gate (R9). */
  piiStripped: true;
}

// ---------------------------------------------------------------------------
// UpstreamCall — an observed outbound call used to infer the call graph (FR-004)
// ---------------------------------------------------------------------------

/**
 * An outbound call observed flowing through the proxy (SPA XHR/fetch, headless back-end), used to
 * infer the endpoint→route call graph (FR-004). `observable: false` ⇒ in-process/monolith path is
 * invisible and the learner MUST fall back to response-diff inference (FR-016, R11).
 */
export interface UpstreamCall {
  id: string;
  tenantId: string;
  /** The RequestResponsePair it helped serve. */
  servesRequestId: string;
  endpoint: string;
  method: string;
  /** false ⇒ in-process/monolith invisible (FR-016). */
  observable: boolean;
}

// ---------------------------------------------------------------------------
// LearningCorpus — the accumulated pairs + upstream calls (FR-005)
// ---------------------------------------------------------------------------

/**
 * The accumulated set of pairs + upstream calls from which routes, data, shapes, and the call graph
 * are inferred. Persisted via unstorage (never the data repo, NFR-002); scoped per tenant — corpora
 * MUST NOT be merged across tenants (FR-015).
 */
export interface LearningCorpus {
  tenantId: string;
  originId: string;
  /** e.g. "4.1k pairs". */
  pairCount: number;
  /** Persisted via unstorage, never the data repo. */
  pairs: RequestResponsePair[];
  upstreamCalls: UpstreamCall[];
}
