/**
 * @ever-zero/core · shadow/learn.ts — the learned-route contracts (014-shadow-mode §24.6).
 *
 * `LearnedRoute` + its specialisations `MutationRoute` (kind "mutation" ⇒ state "excluded", the hard
 * default-deny invariant of FR-013) and `ColdRoute` (state "cold", never blocks an eligible sibling,
 * FR-014), the `KitSchemaProposal` (§9.2, FR-007) / `ToolProposal` (§24.1, FR-008) candidate shapes,
 * and the `Learner` interface (`learn` / `classifyKind`). The literal `kind`/`state` on the
 * specialisations is load-bearing: `tsc` rejects a `MutationRoute` in any non-`excluded` state
 * (data-model "MutationRoute"; proven by the T010 `@ts-expect-error` fixtures).
 *
 * Pure types — NO vendor dependency (Constitution Principle 8). The Agent is reached only through
 * the injected `AgentProvider` token in the PLUGIN (NFR-008); this contract names no SDK.
 */

import type { RouteKind, RouteState, VisitorClassRef, RequestResponsePair, LearningCorpus } from "./corpus.js";

// ---------------------------------------------------------------------------
// Candidate proposals (FR-007 / FR-008)
// ---------------------------------------------------------------------------

/** A repeated component shape proposed as a kit schema (§9.2, FR-007). */
export interface KitSchemaProposal {
  name: string;
  /** The proposed schema shape (validated/confirmed downstream; opaque here). */
  schema: unknown;
}

/** A backing endpoint proposed as a candidate skill/tool for a route (§24.1, FR-008). */
export interface ToolProposal {
  endpoint: string;
  routePattern: string;
}

// ---------------------------------------------------------------------------
// LearnedRoute + specialisations (FR-005..FR-008, FR-013, FR-014)
// ---------------------------------------------------------------------------

/**
 * A route inferred from the corpus, with its extracted data (from responses, FR-006), repeated
 * component shapes (candidate kit schemas, FR-007), and backing endpoints (candidate skills/tools,
 * FR-008). `boundDataSourceRef` is the §35 binding required before promote for data-backed routes
 * (R3). A `mutation` (and, by default, `unknown`) route MUST be `state:"excluded"` (FR-013).
 */
export interface LearnedRoute {
  /** e.g. /products, /product/:id. */
  routePattern: string;
  tenantId: string;
  kind: RouteKind;
  state: RouteState;
  /** Data behind the route, extracted from responses (FR-006). */
  extractedData: unknown;
  /** Repeated shapes → kit schemas, §9.2 (FR-007). */
  candidateKitSchemas: KitSchemaProposal[];
  /** Endpoint→route graph → skills/tools, §24.1 (FR-008). */
  candidateTools: ToolProposal[];
  /** §35 binding; required before promote for data-backed routes (R3). */
  boundDataSourceRef?: string;
  /** Classes seen for this route. */
  visitorClasses: VisitorClassRef[];
}

/**
 * A side-effecting route (checkout, login, form post) — never replayed, never inferred-by-replay,
 * never auto-promoted (FR-013, AS-7). The discriminant `kind:"mutation"` PINS `state:"excluded"`:
 * `tsc` rejects any other state for a `MutationRoute` (data-model "MutationRoute").
 */
export interface MutationRoute extends LearnedRoute {
  kind: "mutation";
  state: "excluded";
  /** Surfaced for the owner to author an explicit tool (§24.1). */
  authorAsTool: boolean;
}

/**
 * A route with little or no traffic, left on the origin until traffic teaches it (FR-014, AS-8). A
 * `cold` route MUST NOT block promotion of other `eligible` routes; it leaves `cold` only when the
 * §8.1 signal marks enough traffic (R5).
 */
export interface ColdRoute extends LearnedRoute {
  state: "cold";
  /** Reuses the §8.1 traffic-aware signal (R5). */
  trafficSignalRef: string;
}

// ---------------------------------------------------------------------------
// Learner interface (FR-005..FR-008, FR-013, FR-016)
// ---------------------------------------------------------------------------

/**
 * Infers routes, the data behind each, repeated component shapes (→ kit schemas, §9.2), and the
 * endpoint→route call graph (→ candidate skills/tools, §24.1) from the corpus. Uses the Agent ONLY
 * via the injected `AgentProvider` (no direct SDK import — NFR-008). Where upstream calls are
 * unobservable, falls back to response-diff inference and may combine with the source path §24.1
 * (FR-016).
 */
export interface Learner {
  learn(corpus: LearningCorpus): Promise<LearnedRoute[]>;
  /** Default-deny mutation classification: ambiguous ⇒ "unknown", never "read" (FR-013, R10). */
  classifyKind(routePattern: string, pairs: RequestResponsePair[]): RouteKind;
}
