/**
 * @ever-zero/plugin-self-building — the typed surface of the offline route-synthesis pipeline (028).
 *
 * AUTHORITATIVE SHAPE: docs/specs/028-self-building-routes/contracts/self-building.ts. The SHARED
 * shapes the request path produces and the synthesis pipeline consumes (DemandEvent, UnmetSignal,
 * DemandLedger(+Entry), DemandCluster, GroundingCheck, RouteProposal, ContentGap, RouteManifest
 * (+Entry), LayoutRef) are owned by the runtime (@ever-zero/runtime, packages/runtime/src/demand) so
 * the serve-time harvest compiles standalone; this plugin RE-EXPORTS them and adds the OFFLINE-only
 * shapes the runtime does not carry: SeedData, GateResult, ShapeChange(+ShapeDimension), the
 * autonomy/anomaly/scrub policy shapes, and the integration seams (the eval harness, the preview
 * machinery, the grounding path, the .ever/ store).
 *
 * TODO(M0): when @ever-zero/core publishes the shared 028 contract, both the runtime mirror and this
 *   re-export collapse to a single import from @ever-zero/core (see contracts.ts §TODO(M0) in runtime).
 *
 * Everything written to `.ever/` is DATA, not code (Principle 1, NFR-001). The request path only
 * APPENDS a demand event; all clustering/grounding/synthesis/gating is OFFLINE (NFR-006).
 */

// ---- shared shapes (owned by the runtime; the harvest produces, synthesis consumes) --------

export type {
  UnmetSignal,
  DemandEvent,
  DemandLedgerEntry,
  DemandLedger,
  LayoutRef,
  RouteManifestEntry,
  DemandCluster,
  GroundingCheck,
  RouteProposal,
  ContentGap,
  DemandSpoolSink,
} from '@ever-zero/runtime';

/**
 * The self-building route set (spec 028, §14/§11): the authoritative, versioned, diffable `.ever/`
 * DATA the synthesis pipeline grows. ONE concept, ONE shape — distinct from the kernel's render-time
 * `@ever-zero/runtime` top-level `RouteManifest` (a `RouteEntry[]` over `RenderTier`s, owned by `types.ts`).
 *
 * NAMING (028 P2 — "two names for one concept", now aligned): the runtime barrel re-exports this
 * shape as `SelfBuildingRouteManifest` (to avoid colliding with the kernel manifest at the
 * `@ever-zero/runtime` top level). This package owns the OFFLINE pipeline, so `RouteManifest` is the
 * canonical spec-028 name here; we ALSO re-export `SelfBuildingRouteManifest` as an explicit,
 * type-IDENTICAL alias so a consumer that reaches for either name lands on the same type and never
 * has to re-alias at the call site (see apps/e2e/test/self-building.e2e.test.ts, which previously
 * aliased `RouteManifest as SelfBuildingRouteManifest` by hand). Both names resolve to the SAME
 * declaration: `RouteManifest === SelfBuildingRouteManifest`.
 */
export type {
  SelfBuildingRouteManifest,
  SelfBuildingRouteManifest as RouteManifest,
} from '@ever-zero/runtime';

export { isRouteProposal, isContentGap, UNMET_SIGNALS, normalizeIntent } from '@ever-zero/runtime';

import type {
  DemandEvent,
  DemandLedger,
  DemandCluster,
  GroundingCheck,
  RouteProposal,
  ContentGap,
  RouteManifestEntry,
  // Canonical spec-028 name in this package; identical to the runtime's SelfBuildingRouteManifest.
  SelfBuildingRouteManifest as RouteManifest,
} from '@ever-zero/runtime';

// ---- seed (genesis input — §14, FR-001) ----------------------------------------------------

/** The minimal initial input genesis derives the seed IA from. "Start from almost nothing." */
export interface SeedData {
  /** a handful of content/ files — the facts the site starts from. */
  content: string[];
  /** brand/style tokens (§9.2 kit inputs, not facts about the business). */
  brandTokens: Record<string, unknown>;
  /** one or two declared intents, e.g. "a jobs directory". */
  intents: string[];
}

// ---- gate (§8.1 "eval-gate + preview"; §14 Gate; §52) --------------------------------------

/** The four gated eval dimensions every proposal MUST clear (synthesis-gate.policy.md §2). */
export interface ProposalEvals {
  /** judge score; a floor applies — below-floor degrades to a content gap (FR-017). */
  faithfulness: number;
  /** the policy/sandbox gate (016-policy-gate); no bypass, no iframe (Principle 6). */
  policy: 'pass' | 'fail';
  /** a11y checks enforceable by the kit (Principle 11, §9.1). */
  a11y: 'pass' | 'fail';
  /** all in/out links resolve against the route manifest — no orphan/dangling (§14 IA). */
  linkIntegrity: 'pass' | 'fail';
}

/** reviewed-PR by default; autonomous only where evals are trusted (FR-010, FR-011). */
export type ReviewMode = 'reviewed-pr' | 'autonomous';

/**
 * A DETERMINISTIC binary check (a11y or policy) — pass/fail + violations, "never a score" (FR-005).
 * Re-declared here (structurally identical to `gate/deterministic-gate.ts`'s `DeterministicCheck`) so
 * the shared `GateResult` shape carries it without a circular import.
 */
export interface DeterministicCheckResult {
  readonly pass: boolean;
  readonly violations: readonly string[];
}

/** The deterministic a11y + policy verdict attached to a gate decision when the hard gate ran (R4). */
export interface DeterministicVerdict {
  readonly a11y: DeterministicCheckResult;
  readonly policy: DeterministicCheckResult;
}

/** The admit/reject outcome for a proposal: an immutable preview render + eval scores (§8.1, §14). */
export interface GateResult {
  proposal: RouteProposal;
  /** one immutable preview URL per proposal (§76.3/§62). */
  previewUrl: string;
  evals: ProposalEvals;
  decision: 'admit' | 'reject';
  reviewMode: ReviewMode;
  /** when rejected/just-under-floor: the gap the demand degrades to instead of a thin page (FR-017). */
  degradedTo?: ContentGap;
  /**
   * the DETERMINISTIC a11y + policy verdict (R4, FR-005) — present ONLY when a deterministic gate was
   * injected. When present it was the BINDING a11y/policy decision (binary, beats the judge); absent ⇒
   * the judge's `evals.policy`/`evals.a11y` gated (the prior behaviour).
   */
  deterministic?: DeterministicVerdict;
  /**
   * the ADVISORY model-judge opinion (R5, FR-006) recorded when the deterministic gate took over the
   * a11y/policy decision. These are reported for TRENDS and never gate — a reviewer sees what the model
   * thought without it having influenced admit/reject (`GATE_BEATS_JUDGE`).
   */
  advisory?: {
    readonly judgePolicy: 'pass' | 'fail';
    readonly judgeA11y: 'pass' | 'fail';
    readonly judgeFaithfulness: number;
  };
}

// ---- shape vs. truth (§14 "Bounded autonomy over shape, not truth"; §52) -------------------

export type ShapeDimension =
  | 'route-set' // add demand-synthesized routes; retire dead ones
  | 'ia-linking' // re-derive semantic IA / internal linking (not a folder tree)
  | 'composition' // which sections a page carries and in what order
  | 'island' // island/component selection & promotion (§9.2)
  | 'rendering'; // tier assignment, prebake set, cache policy

export interface ShapeChange {
  dimension: ShapeDimension;
  /** dimension-specific; always gated + preview-rendered + reversible (FR-012/013). */
  proposal: unknown;
  gate: GateResult;
}

// ---- abuse & privacy gates (pre-synthesis — FR-016, synthesis-gate.policy.md §4) ------------

/** An anomaly/rate-gating verdict for one cluster's aggregate demand weight. */
export interface AnomalyVerdict {
  /** true ⇒ the cluster's weight looks organic enough to be allowed to drive creation. */
  allowed: boolean;
  /** the weight AFTER anomaly-discounting (manufactured spikes are damped, never raw). */
  effectiveWeight: number;
  /** machine reason for the decision (operator-facing, surfaced in the gap log when blocked). */
  reason:
    | 'organic'
    | 'below-min-demand'
    | 'spike-anomaly'
    | 'too-few-exemplars'
    | 'too-recent-burst'
    // The cluster's weight is concentrated in too few SOURCES (low Shannon source-diversity entropy)
    // to look organic — astroturfed demand from one/few origins (FR-016, the source-diversity detector).
    | 'low-source-diversity';
}

/** A PII scrub seam over a single intent/exemplar string before it enters committed `.ever/`. */
export interface PiiScrubber {
  /** Return a scrubbed copy. MUST be idempotent (the request path light-scrubs too, FR-016). */
  scrub(text: string): string;
}

// ---- integration seams (consumed, never re-implemented here — CON-001) ---------------------

/**
 * The eval harness (017-eval-harnesses), consumed as the faithfulness judge for grounding-check
 * AND as the proposal scorer at the gate. This feature CALLS it; it does not implement it.
 */
export interface EvalHarness {
  /** Faithfulness of a candidate intent given the grounding refs the data returned (§9.1). */
  judgeFaithfulness(intent: string, groundingRefs: readonly unknown[]): Promise<number>;
  /** Score a rendered preview on the four gated dimensions (§8.1 "eval-gate"). */
  scoreProposal(proposal: RouteProposal, previewUrl: string): Promise<ProposalEvals>;
}

/** The preview/environment machinery (§76.3/§62): one immutable preview URL per proposal. */
export interface PreviewRenderer {
  /** Render the proposal into its own immutable preview and return its URL. */
  render(proposal: RouteProposal): Promise<string>;
}

/** The committed `.ever/` store: the route manifest, the demand ledger, and content-gap logs. */
export interface EverStore {
  readManifest(): Promise<RouteManifest | undefined>;
  writeManifest(manifest: RouteManifest): Promise<void>;
  readLedger(): Promise<DemandLedger | undefined>;
  writeLedger(ledger: DemandLedger): Promise<void>;
  appendGap(gap: ContentGap): Promise<void>;
}

/**
 * The grounding/retrieval path (Principle 5). Mirrors @ever-zero/core's `GroundingProvider.retrieve`
 * structurally so the plugin compiles against a vendor-free shape (the kernel injects the real one).
 */
export interface GroundingPath {
  /** Retrieve grounding refs for a query — a WELL-FORMED EMPTY array when nothing matches. */
  retrieve(query: string): Promise<readonly unknown[]>;
}

// ---- the offline pipeline surface (impl in this package) -----------------------------------

/**
 * The synthesis pipeline (028). The runtime IMPLEMENTS only `harvest` (serve-time); this plugin
 * implements the rest as the OFFLINE pass. A SUPERSET of the runtime's `SynthesisPipeline` (which
 * stops at `propose`): this adds `gate` + `commit` (the spec-028 contract) — see self-building.ts.
 */
export interface SynthesisPipeline {
  /** GENESIS — seed IA → initial route manifest (FR-001, FR-018; the loop's first turn). */
  genesis(seed: SeedData): Promise<RouteManifest>;
  /** HARVEST — serve-time side-effect: append one unmet-demand event (FR-002; impl in runtime). */
  harvest(event: DemandEvent): void;
  /** ROLLUP — OFFLINE: fold spooled events into the versioned .ever/demand/ ledger, PII-scrubbed. */
  rollup(): Promise<DemandLedger>;
  /** CLUSTER — coalesce semantically related misses into candidate clusters (FR-004). */
  cluster(ledger: DemandLedger): Promise<DemandCluster[]>;
  /** GROUND-CHECK — the decisive yes/no against the REAL grounding data (FR-005). */
  groundCheck(cluster: DemandCluster): Promise<GroundingCheck>;
  /** PROPOSE — viable → RouteProposal; unviable → ContentGap (never a page) (FR-006/007/017). */
  propose(check: GroundingCheck): Promise<RouteProposal | ContentGap>;
  /** GATE — preview + eval-score + admit/reject; route CREATION is STRICTER (FR-008/009/011). */
  gate(proposal: RouteProposal): Promise<GateResult>;
  /** COMMIT — admitted → a reviewable data diff to the route manifest in .ever/ (FR-010). */
  commit(result: GateResult): Promise<RouteManifestEntry>;
}
