# Phase 1 — Data Model: Shadow-mode adoption

**Feature**: `014-shadow-mode` · **Spec**: ./spec.md · **Plan**: ./plan.md

Entities below trace to the spec's Key Entities and to the design doc §24.6 (lines 2159–2210) / §71.3 (lines 4946–4978). TS interfaces are illustrative of shape and validation, not the final contract (the contract lives in `./contracts/shadow.contract.ts`).

**Storage rule (Constitution Principle 1 / spec NFR-002)**: every entity below is a **runtime artifact** persisted via unstorage, **not** a data-repo fact — except the confirmed outputs explicitly noted as "→ `.ever/`" (route config, confirmed kit schemas, bound data-source references), which enter the data repo as **declarative facts only, never code**, via a reviewable commit (Principle 10).

> **Implementation status:** the entities below are the **contracted target** for the feature-014 runtime (`packages/core/src/shadow/*` + `@ever-zero/shadow`), which is **not yet realized in code**. What ships today is the CLI verb surface, whose only model type in the tree is a thin `Cutover` (see "Shipped CLI surface types" at the end of this file). The shapes here remain the design contract; see spec "Implementation Status" and research.md "Known gaps / follow-ups".

---

## Enumerations

```ts
/** What kind of surface a route is — gates learnability and promotion (FR-013, R10). */
export type RouteKind = "read" | "mutation" | "unknown";

/** The cut-over lifecycle of a route (FR-011, FR-012, R4). */
export type RouteState =
  | "observed"     // seen in traffic, not yet learned
  | "cold"         // too little traffic to learn/evaluate (§8.1; FR-014)
  | "learning"     // corpus accumulating; render not yet stable
  | "shadowing"    // shadow-rendered on owner-only domain, being scored
  | "eligible"     // parity cleared the bar; awaiting owner promotion
  | "cutover"      // served by Ever Zero in front of origin; origin = fallback
  | "excluded";    // mutation/unknown — never auto-promoted

/** The body media kind captured from a response (FR-003). */
export type BodyKind = "html" | "json" | "other";
```

---

## OriginSite

The live, externally-owned site being adopted; the ground truth for parity. Ever Zero cannot read its source (spec Key Entities; §24.6 line 2161).

```ts
export interface OriginSite {
  id: string;
  url: string;              // reachable origin base URL (e.g. https://shop.acme.example)
  tenantId: string;         // isolation boundary; learning never crosses tenants (FR-015)
  reachable: boolean;       // last health probe result (informs R4 fallback)
}
```
**Validation**: `url` MUST be an absolute http(s) URL. `tenantId` REQUIRED — all derived entities inherit it; nothing may join across tenants.

---

## ReverseProxyFront

The transparent layer Ever Zero places in front of the origin; serves real traffic unchanged while observing (FR-002; §24.6 line 2162). Implemented as a Nitro/h3 handler.

```ts
export interface ReverseProxyFront {
  origin: OriginSite;
  shadowDomain: ShadowDomain;
  /** Routes currently served by Ever Zero instead of proxied (state === "cutover"). */
  cutoverRoutes: ReadonlySet<string>;  // route patterns
  passthroughFaithful: true;           // invariant: byte-faithful pass-through (NFR-007)
}
```
**Validation**: For any request NOT matching a `cutoverRoute`, the response served to the visitor MUST equal the origin response (transparent-proxy guarantee, AS-1). Capture is async/best-effort and MUST NOT alter or delay the served response (R7).

---

## RequestResponsePair

The atomic unit of the learning corpus: one recorded observation (FR-003; §24.6 lines 2166–2168).

```ts
export interface RequestResponsePair {
  id: string;
  tenantId: string;
  routePattern: string;            // inferred pattern, e.g. /product/:id
  request: {
    url: string;
    params: Record<string, string>;
    headers: Record<string, string>;   // PII/secret-stripped (FR-015)
    method: string;                    // used to classify RouteKind
    visitorClass: VisitorClassRef;     // §56 bucket
  };
  response: {
    status: number;
    bodyKind: BodyKind;
    body: string;                  // PII/secret-stripped; bucketed by visitor class
  };
  upstreamCallIds: string[];       // associated UpstreamCall ids (FR-004)
  observedAt: string;              // ISO timestamp
  piiStripped: true;               // invariant: only persisted after the privacy gate (R9)
}
```
**Validation**: MUST NOT be persisted until the PrivacyGate has run (`piiStripped` is true by construction). `request.method` other than safe/idempotent reads forces the owning route's `RouteKind` away from `read`. Mutations are recorded for *classification/visibility only* and MUST NOT be replayed (FR-013).

---

## UpstreamCall

An outbound call observed flowing through the proxy (SPA XHR/fetch, headless back-end), used to infer the endpoint→route call graph (FR-004; §24.6 lines 2167, 2171).

```ts
export interface UpstreamCall {
  id: string;
  tenantId: string;
  servesRequestId: string;   // the RequestResponsePair it helped serve
  endpoint: string;          // observed upstream endpoint
  method: string;
  observable: boolean;       // false ⇒ in-process/monolith path is invisible (FR-016, R11)
}
```
**Validation**: When `observable === false` for a route, the learner MUST fall back to response-diff inference and MAY combine with the source path §24.1 (FR-016).

---

## LearningCorpus

The accumulated set of pairs + upstream calls from which routes, data, shapes, and the call graph are inferred (spec Key Entities; §24.6 line 2170).

```ts
export interface LearningCorpus {
  tenantId: string;
  originId: string;
  pairCount: number;             // e.g. "4.1k pairs" (line 4964)
  pairs: RequestResponsePair[];  // persisted via unstorage, never the data repo
  upstreamCalls: UpstreamCall[];
}
```
**Validation**: Persisted via unstorage (NFR-002). Scoped per tenant; corpora MUST NOT be merged across tenants (FR-015).

---

## LearnedRoute

A route inferred from the corpus, with extracted data, repeated component shapes (candidate kit schemas), and backing endpoints (candidate skills/tools) (FR-005–FR-008; §24.6 lines 2170–2172).

```ts
export interface LearnedRoute {
  routePattern: string;          // e.g. /products, /product/:id
  tenantId: string;
  kind: RouteKind;               // read | mutation | unknown (R10)
  state: RouteState;
  extractedData: unknown;        // data behind the route, from responses (FR-006)
  candidateKitSchemas: KitSchemaProposal[];   // repeated shapes → kit schemas, §9.2 (FR-007)
  candidateTools: ToolProposal[];             // endpoint→route graph → skills/tools, §24.1 (FR-008)
  boundDataSourceRef?: string;   // §35 binding; required before promote for data-backed routes (R3)
  visitorClasses: VisitorClassRef[];          // classes seen for this route
}
```
**Validation**: A `mutation` (and, by default, `unknown`) route MUST have `state === "excluded"` and is never inferred-by-replay nor auto-promoted (FR-013). Confirmed `candidateKitSchemas` and `boundDataSourceRef` are the **facts** that may enter `.ever/` (declarative, never code).

---

## ShadowRender

An Ever Zero-rendered version of a learned route, published only on the owner-only shadow domain (FR-009; §24.6 line 2174).

```ts
export interface ShadowRender {
  routePattern: string;
  tenantId: string;
  /** Deterministic projection output (json-render IR → HTML/MD/JSON); NFR-003. */
  output: string;
  intent: string;
  dataVersion: string;
  seed: string;                  // (intent, dataVersion, seed) ⇒ reproducible (Principle 3)
}
```
**Validation**: MUST be produced through the standard deterministic render path (constrained kit, json-render) so parity compares stable output (NFR-003). MUST be reachable only on the `ShadowDomain` (FR-009, NFR-005).

---

## ShadowDomain

The private, owner-only domain where shadow renders are previewed; not reachable by ordinary visitors (spec Key Entities; §71.3 line 4960).

```ts
export interface ShadowDomain {
  url: string;            // e.g. https://shop-shadow.ever.internal (line 4960)
  ownerOnly: true;        // invariant (NFR-005); gated via Better Auth / host ACL (R8)
}
```
**Validation**: `ownerOnly` MUST be enforced; ordinary visitor requests to this domain MUST be denied.

---

## ParityScore

A per-route, over-time measure of how closely the shadow render matches the origin response; the eval that gates cut-over — a running §24.2 (FR-010; §24.6 line 2178; §24.2 lines 2031–2036).

```ts
export interface ParityScore {
  routePattern: string;
  tenantId: string;
  contentParity: number;     // content diff + coverage, 0..1 (§24.2 lines 2031–2032)
  latencyVsOrigin: number;   // warm latency relative to origin, e.g. 0.4 = 0.4× (line 4906)
  scoredAt: string;          // continuous time-series, not one-shot (FR-010)
}
```
**Validation**: `contentParity` in [0,1]. A series is retained over time (FR-010, FR-018). Mutation routes carry no parity score (never replayed) and are reported as excluded (line 4968 "/cart — (mutation, never replayed)").

---

## CutoverBar

The parity threshold a route must clear to be eligible for promotion (spec Key Entities; §24.6 line 2180).

```ts
export interface CutoverBar {
  routePattern?: string;       // per-route override; omitted ⇒ default bar
  minContentParity: number;    // [NEEDS CLARIFICATION: default value — doc illustrates only (R2)]
  maxLatencyVsOrigin?: number; // optional latency gate (warm ≤ origin)
  requireBoundDataSource: boolean; // bind-before-promote for data-backed routes (R3)
}
```
**Validation**: Owner-set; never auto-applied (Principle 10, NFR-004). A route is `eligible` only when its latest `ParityScore` meets the bar AND (if `requireBoundDataSource`) `boundDataSourceRef` is set.

---

## Cutover (promotion record)

The route-by-route flip from shadow to Ever Zero-served-in-front-of-origin, origin kept as fallback (FR-011, FR-012; §24.6 lines 2180–2181; §71.3 lines 4969–4971).

```ts
export interface Cutover {
  routePattern: string;
  tenantId: string;
  promotedAt: string;
  promotedBy: string;          // owner identity — explicit action (0 shadow promote)
  originFallback: true;        // invariant: origin retained as fallback (FR-012)
  reversible: true;            // can flip back; reversible (NFR-004)
}
```
**Validation**: Promotion REQUIRES the route to be `eligible`. After cut-over the route MUST remain addressable/crawlable at the same URL (NFR-006). Reversible by construction (NFR-004).

---

## MutationRoute (specialisation of LearnedRoute)

A side-effecting route (checkout, login, form post) never replayed, never inferred, never auto-promoted (FR-013, AS-7; §24.6 lines 2196–2198, 4972–4973).

```ts
export interface MutationRoute extends LearnedRoute {
  kind: "mutation";
  state: "excluded";
  authorAsTool: boolean;       // surfaced for owner to author an explicit tool (§24.1)
}
```
**Validation**: Hard invariant — `kind === "mutation"` ⇒ never in `cutoverRoutes`, never replayed, no `ParityScore`.

---

## ColdRoute (specialisation of LearnedRoute)

A route with little or no traffic, left on the origin until traffic teaches it (FR-014, AS-8; §24.6 lines 2181–2182).

```ts
export interface ColdRoute extends LearnedRoute {
  state: "cold";
  trafficSignalRef: string;    // reuses §8.1 traffic-aware signal (R5)
}
```
**Validation**: A `cold` route MUST NOT block promotion of other `eligible` routes (FR-014). It leaves `cold` only when the §8.1 signal marks enough traffic (R5).

---

## VisitorClassRef (§56)

The bucket assigned to a request, used to segment personalised/authenticated traffic and scope learning safely (FR-015; §24.6 line 2208).

```ts
export interface VisitorClassRef {
  id: string;                  // §56 visitor-class identifier
  authenticated: boolean;
  tenantId: string;
}
```
**Validation**: Personalised/authenticated responses MUST be bucketed by visitor class and PII/secret-stripped before persistence (FR-015, NFR-005). Learning scoped per visitor class; classes are not merged across tenants.

---

## Relationships

```
OriginSite 1───1 ReverseProxyFront 1───1 ShadowDomain
OriginSite 1───* RequestResponsePair  *───* UpstreamCall   (servesRequestId)
RequestResponsePair *───1 VisitorClassRef
LearningCorpus 1───* RequestResponsePair, 1───* UpstreamCall
LearningCorpus ──learn──> LearnedRoute (1 per routePattern)
LearnedRoute 1───* ShadowRender  1───* ParityScore (time-series)
LearnedRoute 1───0..1 boundDataSourceRef (§35)
CutoverBar ──gates──> LearnedRoute.state ("eligible")
LearnedRoute ──promote──> Cutover (origin retained as fallback)
LearnedRoute ⊂ { MutationRoute | ColdRoute }   (specialisations by kind/state)
```

**Tenant isolation invariant (FR-015, NFR-005)**: every entity carries `tenantId`; no relationship above may join entities of different tenants.

---

## Shipped CLI surface types (as in code)

These are the only shadow model types currently realized in the tree — on the CLI verb surface (`apps/cli/src/commands/shadow/promote.ts`), pending the feature-014 runtime. They are additive, not a replacement for the contracted `Cutover` above.

```ts
/** The CLI cut-over record emitted by `0 shadow promote` (apps/cli/.../shadow/promote.ts).
 *  NOTE: the shipped surface record carries NO tenantId — tenancy is added when the
 *  feature-014 runtime CutoverController takes over (data-model "Cutover" above). */
export interface Cutover {
  routePattern: string;
  promotedAt: string;          // ISO timestamp
  promotedBy: string;          // resolveAuthor()
  originFallback: true;        // origin retained as fallback (FR-012, FR-021)
  reversible: true;            // can be demoted (NFR-004)
}

/** Conventional-path mutation guard on the CLI surface (apps/cli/.../shadow/promote.ts).
 *  Interim heuristic; superseded by the default-deny Learner.classifyKind (R10, FR-022). */
export function isMutationRoute(route: string): boolean; // keyword match, case-insensitive
```

**Validation (shipped):** `0 shadow promote` excludes any `isMutationRoute(route) === true` route from `cutovers` (reported under `excludedMutations`), and the eligibility/parity gate is a `TODO(M2)` (see FR-023, tasks T044). The shipped `Cutover` is a strict subset of the contracted `Cutover`; reconcile (add `tenantId`) when T039 lands.
