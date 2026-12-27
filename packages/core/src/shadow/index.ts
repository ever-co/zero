/**
 * @ever-zero/core · shadow/index.ts — the single stable shadow-contract entry (014-shadow-mode).
 *
 * Re-exports the full shadow contract surface — the enums (`RouteKind`/`RouteState`/`BodyKind`),
 * every model type, the six runtime interfaces (`ReverseProxyFront`, `Observer`, `Learner`,
 * `ShadowRenderer`, `ParityScorer`, `CutoverController`) + `PrivacyGate` — so `@ever-zero/shadow` consumes
 * one import surface (`@ever-zero/core/shadow`). It also pins the `ShadowPluginManifest` +
 * `ShadowCliSurface` design contracts (mirroring docs/specs/014-shadow-mode/contracts/shadow.contract.ts).
 *
 * PURE TYPES + member-list constants — NO Nitro/h3, NO AI SDK, NO render engine, NO unstorage, and
 * (per the @ever-zero/core vendor-free invariant, D4s / FR-016 / Constitution Principle 8) NO `zod` value
 * import. The Zod VALIDATION sketches that mirror this surface 1:1 live in the `@ever-zero/shadow` plugin
 * (`src/schemas.ts`), the only place zod is a legitimate dependency. The Agent + render engine are
 * reached only through provider tokens IN THE PLUGIN (NFR-008).
 */

// --- Enums + scalars + corpus entities (T025) --------------------------------
export type { RouteKind, RouteState, BodyKind, VisitorClassRef, RequestResponsePair, UpstreamCall, LearningCorpus } from "./corpus.js";
export { ROUTE_KINDS, ROUTE_STATES, BODY_KINDS, SAFE_METHODS } from "./corpus.js";

// --- Learned routes + the Learner interface (T026) ---------------------------
export type {
  KitSchemaProposal,
  ToolProposal,
  LearnedRoute,
  MutationRoute,
  ColdRoute,
  Learner,
} from "./learn.js";

// --- Proxy / observe / render entities + interfaces (T027) -------------------
export type {
  OriginSite,
  ShadowDomain,
  ShadowRender,
  ReverseProxyFront,
  Observer,
  ShadowRenderer,
  ObservationInput,
  UnstrippedPair,
} from "./proxy.js";

// --- Parity eval + cut-over bar (T028) ---------------------------------------
export type { ParityScore, CutoverBar, ParityScorer } from "./parity.js";
export { CUTOVER_BAR_DEFAULT } from "./parity.js";

// --- Cut-over record + controller (T029) -------------------------------------
export type { Cutover, CutoverController } from "./cutover.js";

// --- Privacy gate (T030) -----------------------------------------------------
export type { PrivacyGate } from "./privacy.js";
export { DEFAULT_REDACTED_KEYS } from "./privacy.js";

// ---------------------------------------------------------------------------
// Plugin manifest + CLI surface design contracts (mirror shadow.contract.ts)
// ---------------------------------------------------------------------------

/**
 * Declared to the kernel: the provided token + least-privilege capabilities (R1, FR-015). Selected
 * by token in ever.yml; NOT build-wired. The network grant is scoped to the single origin host;
 * secrets are referenced by name (never stored in ever.yml).
 */
export interface ShadowPluginManifest {
  token: "shadow";
  provides: ["ReverseProxyFront", "Observer", "Learner", "ShadowRenderer", "ParityScorer", "CutoverController"];
  capabilities: {
    /** Exactly the origin host(s). */
    networkHosts: string[];
    /** Referenced by name only. */
    secrets: string[];
    /** Corpus + parity series; never the data repo (NFR-002). */
    storage: "unstorage";
  };
}

/**
 * The `0 shadow` CLI surface (oclif + Ink). `shadow(url)` fronts a live site and returns the
 * owner-only shadow-domain URL; `promote(routes)` cuts routes over (origin = fallback); `progress()`
 * reports learned routes + per-route parity/latency + mutation exclusions (FR-018; §71.3). The CLI
 * wiring itself lives in apps/cli (deferred here); this is the shared contract it implements.
 */
export interface ShadowCliSurface {
  shadow(url: string): Promise<{ shadowDomainUrl: string }>;
  promote(routePatterns: string[]): Promise<import("./cutover.js").Cutover[]>;
  progress(): Promise<{
    learnedRoutes: Array<{ routePattern: string; kind: RouteKindRe; state: RouteStateRe }>;
    parity: import("./parity.js").ParityScore[];
    mutationRoutes: string[];
  }>;
}

// Local type aliases so the CLI-surface signature does not need value imports of the enums.
type RouteKindRe = import("./corpus.js").RouteKind;
type RouteStateRe = import("./corpus.js").RouteState;
