/**
 * Contract: PolicyGate — the pre-compile, pre-execution checkpoint.
 *
 * Feature 016-policy-gate. Spec ../spec.md · Plan ../plan.md · Data model ../data-model.md.
 * Design anchors: §9.3 (Tier-3 code, compiled by Oxc), §9.4 (no-iframe interactivity),
 * §58 (policy gate before compile), §76.5 (budgets / denial-of-wallet), Appendix F (threat
 * model), Appendix L (security engine + SRI pinning). Constitution P6.
 *
 * This is the SWAPPABLE SEAM (lives in @ever-zero/core). The default implementation ships INSIDE the
 * @ever-zero/kit-html plugin (packages/plugins/kit-html/src/policy/), NOT as a standalone
 * @ever-zero/plugin-policy-gate package — the kit's validate stage IS the §58 gate and its constrained-DSL
 * render IS the safe fallback. The seam carries no vendor: no Oxc, no
 * Zod-as-hard-dependency — only the interface shapes (feature-002 pattern).
 *
 * The rule the seam encodes (NFR-002, Constitution P6): regardless of tier, NOTHING reaches
 * the Transformer (Oxc) until `gate(...)` returns a Pass. There is no path around it.
 *
 * SHIPPED-SHAPE NOTES (additive; these contract types match the code 1:1):
 *  - `@ever-zero/core` carries a MINIMAL stable subset (packages/core/src/policy/gate.ts: Host/Sri/
 *    SafetyProfile/GateResult/GatePass/GateReject/SriManifest/PinnedDep); the FULL surface below
 *    (BannedPatternSet/Module+NetworkAllowlist/Budget/GateEvent) ships in the kit's policy/types.ts.
 *  - The static analyzer is currently a SOURCE-LEVEL scanner (analyze.ts); the research-D2 oxc-parser
 *    AST walk is a TODO(M2). The check set + reject reasons below are FINAL.
 *  - v2 PLACEMENT is a SEPARATE `PlacementDecision` constructed only over a `GatePass`
 *    ({ placement, boundary?, reason, cleared: GatePass }), NOT a field on `GatePass` (see
 *    ./placement axis types in core/kit `policy/placement.ts` + `profile.ts`). FR-021.
 *  - v2 HEAL-LOOP detail is the `CompileError` type owned by feature 029 (runtime
 *    tiers/synthesis/contracts.ts), mapped from a validate-stage `GateReject` — NOT a `detail` field
 *    added to `GateReject` below. FR-025.
 *  - SHIPPED additive seams (do not weaken the floor): configurable SRI algorithm
 *    (sha256|sha384|sha512, default sha384) with constant-time verify; `extraMatchers` + per-profile
 *    `extra` banned rules; fail-closed dependency resolution (`onResolveError`); optional `GateEventSink`.
 *    FR-028–FR-032.
 */

// ---- brands ----------------------------------------------------------------

/** Model-authored code is hostile input until proven safe (Appendix F, feature 002). */
export type Untrusted<T> = T & { readonly __untrusted: unique symbol };
/** A subresource-integrity digest, e.g. "sha384-<base64>" (FR-008/009). */
export type Sri = string & { readonly __sri: unique symbol };
/** A network host, e.g. "api.example.com" (FR-006). */
export type Host = string & { readonly __host: unique symbol };

// ---- the seam --------------------------------------------------------------

export interface PolicyGate {
  /**
   * Gate one unit of generated code under a chosen profile, BEFORE compile/execution
   * (FR-001/002). MUST be total: a reject yields no partial compile/execution (Acceptance #2).
   */
  gate(
    code: Untrusted<GeneratedCode>,
    profile: SafetyProfile,
    ctx: GateContext,
  ): Promise<GateResult>;
}

export interface GeneratedCode {
  /** TS/JSX the Agent emitted on the rare Tier-3 path (§9.3). */
  source: string;
  /** §9.3 codegen, or the §58.1 `.ever/kit/effects.js` escape-hatch asset (still gated, NFR-008). */
  origin: "tier-3" | "kit-escape-hatch";
}

export interface GateContext {
  routeId: string; // per-route budget caps (§76.5)
  clientId: string; // per-client budget caps (§76.5)
  spend: SpendSignal; // from the runtime budget subsystem (FR-020)
}

// ---- profiles --------------------------------------------------------------

/** Ordered by strictness: strict ⊇ balanced ⊇ trusted (FR-003, Acceptance #7). */
export type ProfileName = "strict" | "balanced" | "trusted";

export interface SafetyProfile {
  name: ProfileName;
  banned: BannedPatternSet; // FR-004
  modules: ModuleAllowlist; // FR-005
  network: NetworkAllowlist; // FR-006
  budget: Budget; // FR-007
  /** Guarantees no profile — not even `trusted` — may drop below (NFR-001/002). */
  floor: AbsoluteFloor;
}

/**
 * [NEEDS CLARIFICATION: exact membership — §58 orders the profiles but names no absolute floor.
 * Candidates below; routed to Governance. Constitution P6 strongly implies noIframeEver is in.]
 */
export interface AbsoluteFloor {
  noIframeEver: true; // Constitution P6 / FR-017 / NFR-001
  inertHtmlDefault: true; // FR-011
  sriPinningRequired: true; // FR-008/009
}

export interface BannedPatternSet {
  // The §58 minimum — present in every profile, never removable:
  eval: true;
  newFunction: true;
  rawFetch: true;
  cookieAccess: true;
  storageAccess: true;
  processAccess: true;
  /** A profile MAY add rules; it MUST NOT remove the minimum. */
  extra?: { id: string; description: string }[];
}

export interface ModuleAllowlist {
  /** Only these import specifiers are permitted under the active profile (FR-005). */
  allow: string[];
}

export interface NetworkAllowlist {
  /**
   * Only these hosts may be connected to (FR-006). Enforced statically AND at runtime via the
   * CSP-locked connect-src + the Worker connect-allowlist (§9.4).
   * [NEEDS CLARIFICATION: exact static-vs-runtime division — spec Clarifications #1]
   */
  allow: Host[];
}

export interface Budget {
  // Code budgets — enforced at the gate (§58):
  maxImports: number;
  maxExecutionMs: number;
  maxNodeCount: number;
  // Spend budgets — read from the runtime, enforced by degrade-to-cheap-tier (§76.5, FR-020):
  perClientCap: SpendCap;
  perRouteCap: SpendCap;
}

export interface SpendCap {
  window: "minute" | "hour" | "day";
  maxTier3: number;
}

export interface SpendSignal {
  clientOverCap: boolean;
  routeOverCap: boolean;
}

// ---- result ----------------------------------------------------------------

export type GateResult = GatePass | GateReject;

export interface GatePass {
  ok: true;
  /** The frozen deps; input to the post-gate Oxc compile (§9.3). The ONLY entry to the Transformer. */
  manifest: SriManifest;
}

export interface GateReject {
  ok: false;
  reason: RejectReason; // drives the GateEvent (FR-019) + the SafeFallback (FR-010)
  ruleId?: string; // the banned rule / allowlist entry / budget that tripped
}

export type RejectReason =
  | "banned-pattern" // FR-004 / Acceptance #2
  | "module-not-allowed" // FR-005 / Acceptance #3
  | "network-not-allowed" // FR-006 / Acceptance #4
  | "budget-exceeded" // FR-007 / Acceptance #5
  | "sri-mismatch" // FR-009 / Acceptance #6
  | "spend-cap-exceeded"; // FR-020 / §76.5

// ---- supply chain ----------------------------------------------------------

/** Reviewable, frozen dependency record. Lives in the OUT-OF-REPO code cache (Constitution P1). */
export interface SriManifest {
  generatedAt: string; // ISO
  deps: PinnedDep[]; // resolve-latest-then-freeze (§58)
}

export interface PinnedDep {
  name: string;
  version: string; // the frozen, resolved version
  integrity: Sri; // SRI digest of the fetched content; mismatch ⇒ reject (FR-009)
}

// ---- observability ---------------------------------------------------------

/** A traced anomaly signal, not a silent failure (§76.5, FR-019, NFR-007). */
export interface GateEvent {
  kind: "policy-reject" | "budget-cap-breach";
  reason: RejectReason;
  routeId: string;
  clientId: string;
  ruleId?: string;
  at: string; // ISO
}
