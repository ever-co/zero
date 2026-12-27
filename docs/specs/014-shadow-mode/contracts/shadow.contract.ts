/**
 * Contract surface for feature 014-shadow-mode (Shadow-mode adoption).
 *
 * Spec:        ../spec.md
 * Plan:        ../plan.md
 * Data model:  ../data-model.md
 * Design doc: `docs/design/` §24.6, §71.3,
 *              command table p. 87, Appendix L.
 *
 * This file is the DESIGN-TIME contract sketch, not shipped code. It pins the public
 * interface surface so `packages/core/src/shadow/*` and the `@ever-zero/shadow` plugin can be
 * built against a stable shape. All Agent access goes through `AgentProvider` (AI SDK 6 +
 * AI Gateway default, Appendix L.2); all corpus/score storage goes through unstorage
 * (Appendix L.4). Nothing here writes code to the data repo (Constitution Principle 1).
 *
 * Zod is imported via Standard Schema (Appendix L.3); `z` sketches show validation only.
 *
 * IMPLEMENTATION STATUS: of this contract, only the CLI verb SURFACE
 * is realized in code today — `apps/cli/src/commands/shadow/{index,promote}.ts` (the `0 shadow`
 * + `0 shadow promote` verbs, as M2 surface stubs). The runtime interfaces (`ReverseProxyFront`,
 * `Observer`, `PrivacyGate`, `Learner`, `ShadowRenderer`, `ParityScorer`, `CutoverController`)
 * and `packages/core/src/shadow/*` / the `@ever-zero/shadow` plugin are NOT yet built; they remain
 * the contracted target. See ../spec.md "Implementation Status" and ../research.md
 * "Known gaps / follow-ups". The shipped surface shapes are appended at the end of this file
 * under "Shipped CLI surface (as in code)" — additive, not a replacement.
 */

import { z } from "zod";

// ---------------------------------------------------------------------------
// Shared enums / scalars
// ---------------------------------------------------------------------------

export type RouteKind = "read" | "mutation" | "unknown";
export type RouteState =
  | "observed"
  | "cold"
  | "learning"
  | "shadowing"
  | "eligible"
  | "cutover"
  | "excluded";
export type BodyKind = "html" | "json" | "other";

export const zRouteKind = z.enum(["read", "mutation", "unknown"]);
export const zRouteState = z.enum([
  "observed", "cold", "learning", "shadowing", "eligible", "cutover", "excluded",
]);

export const zVisitorClassRef = z.object({
  id: z.string(),               // §56 visitor-class id
  authenticated: z.boolean(),
  tenantId: z.string(),
});
export type VisitorClassRef = z.infer<typeof zVisitorClassRef>;

// ---------------------------------------------------------------------------
// Corpus entities (Zod sketch — validation shapes, FR-003/FR-004)
// ---------------------------------------------------------------------------

export const zRequestResponsePair = z.object({
  id: z.string(),
  tenantId: z.string(),
  routePattern: z.string(),
  request: z.object({
    url: z.string().url(),
    params: z.record(z.string(), z.string()),
    headers: z.record(z.string(), z.string()), // already PII/secret-stripped (FR-015)
    method: z.string(),
    visitorClass: zVisitorClassRef,
  }),
  response: z.object({
    status: z.number().int(),
    bodyKind: z.enum(["html", "json", "other"]),
    body: z.string(),                            // already PII/secret-stripped
  }),
  upstreamCallIds: z.array(z.string()),
  observedAt: z.string(),
  /** Invariant: only persisted AFTER the privacy gate (R9). */
  piiStripped: z.literal(true),
});
export type RequestResponsePair = z.infer<typeof zRequestResponsePair>;

export const zUpstreamCall = z.object({
  id: z.string(),
  tenantId: z.string(),
  servesRequestId: z.string(),
  endpoint: z.string(),
  method: z.string(),
  observable: z.boolean(),  // false ⇒ in-process/monolith invisible (FR-016)
});
export type UpstreamCall = z.infer<typeof zUpstreamCall>;

export const zParityScore = z.object({
  routePattern: z.string(),
  tenantId: z.string(),
  contentParity: z.number().min(0).max(1),  // content diff + coverage (§24.2)
  latencyVsOrigin: z.number().min(0),       // warm latency relative to origin
  scoredAt: z.string(),
});
export type ParityScore = z.infer<typeof zParityScore>;

export const zCutoverBar = z.object({
  routePattern: z.string().optional(),
  minContentParity: z.number().min(0).max(1), // [NEEDS CLARIFICATION: default — R2]
  maxLatencyVsOrigin: z.number().min(0).optional(),
  requireBoundDataSource: z.boolean(),         // bind-before-promote (R3)
});
export type CutoverBar = z.infer<typeof zCutoverBar>;

// Forward-declared model types (full shapes in ../data-model.md)
export interface OriginSite { id: string; url: string; tenantId: string; reachable: boolean; }
export interface ShadowDomain { url: string; ownerOnly: true; }
export interface LearningCorpus {
  tenantId: string; originId: string; pairCount: number;
  pairs: RequestResponsePair[]; upstreamCalls: UpstreamCall[];
}
export interface KitSchemaProposal { name: string; schema: unknown; } // §9.2
export interface ToolProposal { endpoint: string; routePattern: string; } // §24.1
export interface LearnedRoute {
  routePattern: string; tenantId: string; kind: RouteKind; state: RouteState;
  extractedData: unknown;
  candidateKitSchemas: KitSchemaProposal[];
  candidateTools: ToolProposal[];
  boundDataSourceRef?: string;
  visitorClasses: VisitorClassRef[];
}
export interface ShadowRender {
  routePattern: string; tenantId: string; output: string;
  intent: string; dataVersion: string; seed: string;
}
export interface Cutover {
  routePattern: string; tenantId: string; promotedAt: string; promotedBy: string;
  originFallback: true; reversible: true;
}

// ---------------------------------------------------------------------------
// Step 1 — Proxy & observe (FR-002, FR-003, FR-004; §24.6 lines 2166-2168)
// ---------------------------------------------------------------------------

/** The transparent reverse-proxy front. Built on Nitro/h3 (fixed substrate). */
export interface ReverseProxyFront {
  readonly origin: OriginSite;
  readonly shadowDomain: ShadowDomain;
  /**
   * Handle one incoming request. For a route NOT cut over, the visitor MUST receive the
   * byte-faithful origin response (AS-1). Observation happens off the hot path (R7).
   * Web-standard Request/Response (h3 v2, Appendix L.1).
   */
  handle(req: Request): Promise<Response>;
  /** Route patterns currently served by Ever Zero instead of proxied. */
  cutoverRoutes(): ReadonlySet<string>;
}

/** Records the pair + upstream calls AFTER the response is served (best-effort). */
export interface Observer {
  /** Capture a served exchange. MUST run the PrivacyGate before persisting (FR-015). */
  capture(input: {
    req: Request;
    res: Response;
    upstream: UpstreamCall[];
    visitorClass: VisitorClassRef;
  }): Promise<void>;
}

/**
 * Visitor-class bucketing (§56) + PII/secret stripping (Appendix F) — a hard gate that
 * runs BEFORE anything is persisted (FR-015, NFR-005, R9).
 */
export interface PrivacyGate {
  classify(req: Request): VisitorClassRef;                  // §56
  strip(pair: Omit<RequestResponsePair, "piiStripped">): RequestResponsePair; // Appendix F
}

// ---------------------------------------------------------------------------
// Step 2 — Learn (FR-005..FR-008; §24.6 lines 2170-2172)
// ---------------------------------------------------------------------------

export interface Learner {
  /**
   * Infer routes, the data behind each, repeated component shapes (→ kit schemas, §9.2),
   * and the endpoint→route call graph (→ candidate skills/tools, §24.1). Uses the Agent
   * ONLY via AgentProvider. Where upstream calls are unobservable, falls back to
   * response-diff inference and may combine with the source path §24.1 (FR-016).
   */
  learn(corpus: LearningCorpus): Promise<LearnedRoute[]>;
  /** Default-deny mutation classification (FR-013, R10). */
  classifyKind(routePattern: string, pairs: RequestResponsePair[]): RouteKind;
}

// ---------------------------------------------------------------------------
// Step 3 — Shadow-render (FR-009; §24.6 line 2174)
// ---------------------------------------------------------------------------

export interface ShadowRenderer {
  /**
   * Render a learned route on the owner-only shadow domain via the deterministic render
   * path (json-render IR + constrained kit; NFR-003). Owner-only (NFR-005).
   */
  render(route: LearnedRoute): Promise<ShadowRender>;
}

// ---------------------------------------------------------------------------
// Step 4 — Continuously evaluate (FR-010, FR-018; §24.6 line 2178, §24.2)
// ---------------------------------------------------------------------------

export interface ParityScorer {
  /**
   * Diff a shadow render against the live origin response for the same route; produce a
   * per-route score (content diff + coverage + warm latency vs origin). Runs continuously,
   * not one-shot (FR-010). Mutation routes are NOT scored (never replayed; FR-013).
   */
  score(input: { route: LearnedRoute; render: ShadowRender; origin: OriginSite }): Promise<ParityScore>;
}

// ---------------------------------------------------------------------------
// Step 5 — Cut over (FR-011, FR-012; §24.6 lines 2180-2181, §71.3 4969-4971)
// ---------------------------------------------------------------------------

export interface CutoverController {
  /** A route is eligible only when its latest score meets the bar AND (if required) is bound. */
  isEligible(route: LearnedRoute, latest: ParityScore, bar: CutoverBar): boolean;
  /**
   * Owner-driven promotion (0 shadow promote). REQUIRES isEligible. Retains origin as
   * fallback (FR-012). Never promotes a mutation/unknown route (FR-013). Reversible (NFR-004).
   * Preserves the origin URL (NFR-006).
   */
  promote(routePattern: string, by: string): Promise<Cutover>;
  /** Reverse a cut-over; the route returns to being served by the origin (NFR-004). */
  demote(routePattern: string): Promise<void>;
  /**
   * Fallback policy when a cut-over route's origin fallback is itself unreachable.
   * [NEEDS CLARIFICATION: not specified in the doc — default: serve last-good render (R4)].
   */
  onOriginUnavailable(routePattern: string): Promise<Response>;
}

// ---------------------------------------------------------------------------
// Plugin manifest contract (@ever-zero/shadow) — runtime-installed (Principle 9, R1)
// ---------------------------------------------------------------------------

/**
 * Declared to the kernel: provided token + least-privilege capabilities. Selected by token
 * in ever.yml; NOT build-wired. Network grant is scoped to the single origin host;
 * secrets referenced by name (never stored in ever.yml).
 */
export interface ShadowPluginManifest {
  token: "shadow";
  provides: ["ReverseProxyFront", "Observer", "Learner", "ShadowRenderer", "ParityScorer", "CutoverController"];
  capabilities: {
    networkHosts: string[]; // exactly the origin host(s)
    secrets: string[];      // referenced by name
    storage: "unstorage";   // corpus + parity series; never the data repo (NFR-002)
  };
}

// ---------------------------------------------------------------------------
// CLI surface (oclif + Ink, Appendix L.4; command table p. 87, lines 4449-4452)
// ---------------------------------------------------------------------------

/**
 * `0 shadow <url>`             — front a live site, learn an Ever Zero copy from its traffic.
 * `0 shadow promote <route...>`— cut a route over (origin = fallback).
 * Progress report shows learned routes, per-route parity + latency, and mutation
 * exclusions (FR-018; §71.3 lines 4964-4971).
 */
export interface ShadowCliSurface {
  shadow(url: string): Promise<{ shadowDomainUrl: string }>;
  promote(routePatterns: string[]): Promise<Cutover[]>;
  /** What the console reports (line 4944: "per-route parity + latency scores"). */
  progress(): Promise<{
    learnedRoutes: Array<{ routePattern: string; kind: RouteKind; state: RouteState }>;
    parity: ParityScore[];
    mutationRoutes: string[]; // excluded from promotion (line 4968 "/cart — mutation")
  }>;
}

// ---------------------------------------------------------------------------
// Shipped CLI surface (as in code) — ADDITIVE, documents reality.
// These mirror apps/cli/src/commands/shadow/{index,promote}.ts. The verb results
// are wrapped in the CLI-wide VerbResult envelope (apps/cli/src/contracts.ts); the
// payload shapes are recorded here. The runtime ShadowCliSurface above remains the
// richer target once `@ever-zero/shadow` lands. Differences are noted as drift to reconcile.
// ---------------------------------------------------------------------------

/** Payload of `0 shadow <url>` (commands/shadow/index.ts). M2 surface stub — the
 *  ReverseProxyFront standup is a TODO(M2). The verb derives the owner-only domain. */
export interface ShadowStartResult {
  phase: "shadow";
  origin: string;          // normalized absolute http(s) origin
  shadowDomainUrl: string; // e.g. https://shop-example-com-shadow.ever.internal
  ownerOnly: true;
}

/** The cut-over record emitted by `0 shadow promote` (commands/shadow/promote.ts).
 *  DRIFT: this shipped record carries NO `tenantId` (the runtime `Cutover` above does);
 *  reconcile when CutoverController lands (T039). */
export interface ShippedCutover {
  routePattern: string;
  promotedAt: string;   // ISO timestamp
  promotedBy: string;   // resolveAuthor()
  originFallback: true;
  reversible: true;
}

/** Payload of `0 shadow promote <route…>` (commands/shadow/promote.ts). M2 surface stub —
 *  the CutoverController.isEligible parity gate is a TODO(M2). */
export interface ShadowPromoteResult {
  phase: "shadow:promote";
  cutovers: ShippedCutover[];
  excludedMutations: string[]; // routes flagged by isMutationRoute (never promoted)
}

/** Conventional-path mutation guard exported from commands/shadow/promote.ts.
 *  Interim heuristic — superseded by the default-deny `Learner.classifyKind` (R10, FR-022).
 *  Matches keywords: cart|checkout|login|logout|signup|account|order|payment (case-insensitive). */
export type IsMutationRoute = (route: string) => boolean;

/**
 * PLANNED verbs implied by the quickstart but NOT yet built in the tree:
 *   `0 shadow progress [--parity] [--dump-corpus]`  → tasks T055 (the `progress()` method above)
 *   `0 shadow demote <route>`                        → tasks T056 (reverse a cut-over; NFR-004)
 */
