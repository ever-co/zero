/**
 * Placement — the post-gate decision of WHERE cleared output runs.
 * @ever-zero/core · packages/core/src/policy/placement.ts
 *
 * Feature 026-client-execution-tier. Design anchors: §58 (the gate also decides PLACEMENT;
 * `clientExecution` + `allowedExecutionProfiles`), §58.2 (the three policy-selected places),
 * §9.4 (the Worker → QuickJS-WASM/SES client boundary; NO iframe; Trusted Types is
 * defense-in-depth), §12.1 (capability detection; server-fallback), §60 ("the
 * client can be a tier"). Constitution P6 (no iframes), P3 (deterministic output), P8 (swappable).
 *
 * This EXTENDS feature 016-policy-gate: it imports that gate's `GatePass`/`SafetyProfile` and adds
 * a placement axis; it does NOT fork the gate (CON-001). The decision is made ONLY over a
 * gate-cleared value (a {@link GatePass}) — there is NO path that places un-cleared output (FR-002,
 * NFR-002). Placement is a SWAPPABLE-SEAM concern living in @ever-zero/core; the concrete client and
 * server sandbox hosts are plugins (NFR-005). The seam carries NO vendor — only interface shapes.
 *
 * The rule this contract encodes (NFR-002, Constitution P6): regardless of tier OR placement,
 * nothing executes until policy clears, and nothing client-side runs that the gate did not clear.
 */

import type { GatePass, SafetyProfile } from "./gate.js";
import type {
  ClientExecution,
  ExecutionProfileName,
  PlacementFloor,
} from "./profile.js";
import type { ClientRuntimeCapabilities } from "./runtime-capabilities.js";
import type { ServerSandboxJob } from "./sandbox.js";

// ---- the three policy-selected places (§58.2) ------------------------------

/** WHERE cleared output runs. Ordered most-trusted-boundary-first as a ladder (§58.2). */
export type ExecutionPlacement =
  | "server-edge" // DEFAULT: trusted server (Nitro/Oxc) → inert HTML + Solid islands (FR-004)
  | "server-sandbox" // Vercel Sandbox Firecracker microVM — heavy/untrusted server runs (FR-005)
  | "client"; // governed client tier — Worker → QuickJS-WASM/SES, opt-in + detected (FR-006)

/** The concrete client boundary chosen when placement === 'client' (§9.4). NEVER an iframe (FR-017). */
export type ClientBoundary =
  | "worker" // capability-stripped Web Worker — default for allow-worker (FR-008)
  | "worker-quickjs" // QuickJS-in-WASM inside the Worker; ZERO host capabilities (FR-009)
  | "worker-ses"; // SES Compartment / lockdown() in-realm OCap (FR-009)

/** The exhaustive set of {@link ExecutionPlacement} values, ladder-ordered (§58.2). */
export const EXECUTION_PLACEMENTS: readonly ExecutionPlacement[] = [
  "server-edge",
  "server-sandbox",
  "client",
] as const;

/**
 * The exhaustive set of valid {@link ClientBoundary} values (§9.4). An iframe is NOT among them —
 * it is not even representable (FR-017, Constitution P6).
 */
export const CLIENT_BOUNDARIES: readonly ClientBoundary[] = [
  "worker",
  "worker-quickjs",
  "worker-ses",
] as const;

// ---- profile (§58) ----------------------------------------

/**
 * The placement axis added to feature 016's {@link SafetyProfile}. An EXTENSION, not a
 * redefinition: the banned-pattern / allowlist / budget / SRI fields are reused as-is (CON-001).
 * Default/built-in profiles MUST set `clientExecution: 'deny'` (FR-010). The precise delta lives in
 * `./profile.ts` ({@link import("./profile.js").SafetyProfilePlacementDelta}).
 */
export interface PlacementProfile extends SafetyProfile {
  readonly clientExecution: ClientExecution; // §58, default 'deny'
  readonly allowedExecutionProfiles: readonly ExecutionProfileName[]; // §58 (FR-011)
  /** Guarantees no profile — not even `trusted` — may drop below (NFR-001/002/004, FR-015/017). */
  readonly placementFloor: PlacementFloor;
}

// ---- the decision ----------------------------------------------------------

/** The route/output-mode opt-in surface (ever.yml). Declarative, Agent-editable (FR-020, P1). */
export interface PlacementOptIn {
  /** Which place to target (§58.2). 'auto' lets the decision pick; default behaves as server. */
  readonly placement: ExecutionPlacement | "auto";
  /** The named SafetyProfile to apply (e.g. 'strict'). */
  readonly profile: string;
}

/** The route/output-mode opt-in + context the decision is made under (FR-006, FR-020). */
export interface PlacementRequest {
  readonly routeId: string;
  readonly clientId: string;
  /** The route/output-mode opt-in, read from ever.yml (declarative, FR-020). */
  readonly optIn: PlacementOptIn;
  /** The kind of work, when it is a server-side execution (selects server-sandbox). */
  readonly job?: ServerSandboxJob;
}

/** Why a placement / boundary was chosen or downgraded (drives {@link PlacementEvent}, FR-016). */
export type PlacementReason =
  | "default-server" // FR-004, acceptance #1
  | "heavy-server-run" // FR-005, acceptance #2
  | "client-eligible" // FR-006, acceptance #3
  | "denied-by-profile" // FR-010/012, acceptance #6
  | "profile-not-allowlisted" // FR-011, acceptance #7
  | "no-runtime-detected" // FR-006, acceptance #4
  | "capability-unavailable" // FR-015, edge case
  | "trusted-types-unenforceable" // FR-013, acceptance #8 — see locked default below
  | "tt-unenforceable-server-sanitized"; // re-audit #9 LOCKED fallback: §58 server-sanitize + CSP

/**
 * The post-gate decision. Constructed ONLY from a {@link GatePass} (proof the gate ran first) —
 * there is no overload over a GateReject or raw output (FR-002, NFR-002). Placement changes WHERE
 * projection runs, never WHAT it produces (determinism preserved across placement, FR-019, P3).
 */
export interface PlacementDecision {
  readonly placement: ExecutionPlacement;
  /** Present iff placement === 'client' (FR-008). */
  readonly boundary?: ClientBoundary;
  readonly reason: PlacementReason;
  /** The gate-cleared input this decision was made over. */
  readonly cleared: GatePass;
}

/**
 * The placement seam. Decide WHERE the cleared output runs (FR-001). MUST:
 *  - accept ONLY a {@link GatePass} (FR-002, NFR-002);
 *  - default to 'server-edge' (FR-004);
 *  - select 'client' ONLY when the profile's `clientExecution !== 'deny'`, the required execution
 *    profile is in `allowedExecutionProfiles`, AND caps report a runtime (FR-006/010/011);
 *  - escalate the client boundary UP the ladder only — never downgrade isolation; on a missing
 *    boundary fall back to 'server-edge' (FR-015);
 *  - emit a {@link PlacementEvent} on any refusal/downgrade and resolve to 'server-edge' (FR-012/16).
 *
 * The DECISION LOGIC lives in `@ever-zero/runtime` (`placement/decide.ts`); this is the core seam.
 *
 * GOVERNANCE DEFAULT (re-audit #9, locked): when Trusted Types is UNENFORCEABLE (non-Chromium /
 * `require-trusted-types-for` not honored), the placement does NOT proceed on the Worker boundary
 * alone NOR silently drop the hardening — it FALLS BACK to the real §58 server-side sanitizer + CSP
 * and TAGS the placement `tt-unenforceable→server-sanitized` (reason
 * `'tt-unenforceable-server-sanitized'`, marker {@link TT_UNENFORCEABLE_MARKER}). The chooser is
 * {@link resolveTrustedTypesFallback}. Rationale: Trusted Types is defense-in-depth (§9.4), so its
 * absence must be COMPENSATED server-side (sanitize + CSP), never ignored. Configurable via
 * {@link TrustedTypesFallback} for a deployment that would rather refuse the placement outright.
 */
export interface PlacementDecider {
  decide(
    cleared: GatePass,
    profile: PlacementProfile,
    caps: ClientRuntimeCapabilities,
    req: PlacementRequest,
  ): PlacementDecision;
}

/** Is this decision a CLIENT-tier placement (the only placement carrying a {@link ClientBoundary})? */
export function isClientPlacement(
  decision: PlacementDecision,
): decision is PlacementDecision & { boundary: ClientBoundary } {
  return decision.placement === "client";
}

/**
 * Check the structural invariant a well-formed {@link PlacementDecision} must hold: a
 * {@link ClientBoundary} is present IFF the placement is `'client'` (FR-008). A server placement
 * carrying a boundary, or a client placement missing one, is malformed.
 */
export function isWellFormedPlacement(decision: PlacementDecision): boolean {
  return decision.placement === "client"
    ? decision.boundary !== undefined
    : decision.boundary === undefined;
}

// ---- Trusted-Types-unenforceable fallback (LOCKED governance default) -------

/**
 * The placement marker stamped when Trusted Types could not be enforced and the §58 server-side
 * sanitizer + CSP compensated (re-audit #9 locked default). Surfaced on the {@link PlacementEvent}
 * note / trace so the compensation is ATTRIBUTABLE, never silent.
 */
export const TT_UNENFORCEABLE_MARKER = "tt-unenforceable→server-sanitized" as const;

/**
 * How the decider reacts when Trusted Types is unenforceable (re-audit #9):
 *   - `'server-sanitize'` — DEFAULT. Fall back to the real §58 server-side sanitizer + CSP and tag
 *                           the placement {@link TT_UNENFORCEABLE_MARKER}; the render proceeds with
 *                           compensated hardening rather than losing defense-in-depth.
 *   - `'refuse'`          — refuse the placement outright (only for a route that treats TT as
 *                           mandatory rather than defense-in-depth).
 */
export type TrustedTypesFallback = "server-sanitize" | "refuse";

/**
 * The LOCKED default {@link TrustedTypesFallback}: `'server-sanitize'`. Rationale: §9.4 fixes Trusted
 * Types as defense-in-depth (Chromium-enforced only), so on a runtime that cannot enforce it the
 * hardening must be COMPENSATED — the real §58 server-side sanitizer + CSP — not dropped and not a
 * hard refusal. Configurable via {@link resolveTrustedTypesFallback}.
 */
export const defaultTrustedTypesFallback: TrustedTypesFallback = "server-sanitize";

/**
 * The outcome of applying the Trusted-Types fallback rule. On the default path it reports the
 * `'tt-unenforceable-server-sanitized'` reason + the {@link TT_UNENFORCEABLE_MARKER} so the
 * compensation is traceable; `sanitize`/`csp` are `true` to assert both compensations applied.
 */
export interface TrustedTypesFallbackResult {
  readonly reason: PlacementReason;
  readonly marker?: typeof TT_UNENFORCEABLE_MARKER;
  /** §58 server-side sanitizer ran (the real sanitize, not Trusted Types). */
  readonly sanitize: boolean;
  /** A locked CSP was applied as the second compensation. */
  readonly csp: boolean;
}

/**
 * Resolve the Trusted-Types-unenforceable fallback under the LOCKED rule. When TT is enforceable this
 * is a no-op (the caller keeps its chosen placement). When TT is UNENFORCEABLE the behavior
 * (default {@link defaultTrustedTypesFallback}) decides: `'server-sanitize'` compensates with the
 * §58 sanitizer + CSP and marks the placement `tt-unenforceable→server-sanitized`; `'refuse'` yields
 * the bare `'trusted-types-unenforceable'` reason with no compensation so the caller refuses.
 *
 * @param trustedTypesEnforced whether `require-trusted-types-for` is honored (from caps, FR-013)
 * @param behavior the configurable fallback (default `'server-sanitize'`)
 */
export function resolveTrustedTypesFallback(
  trustedTypesEnforced: boolean,
  behavior: TrustedTypesFallback = defaultTrustedTypesFallback,
): TrustedTypesFallbackResult {
  if (trustedTypesEnforced) {
    // TT is enforced — no compensation needed; the caller proceeds with TT as the hardening.
    return { reason: "client-eligible", sanitize: false, csp: false };
  }
  if (behavior === "refuse") {
    return { reason: "trusted-types-unenforceable", sanitize: false, csp: false };
  }
  // Default: compensate server-side (real §58 sanitize + CSP) and mark the placement.
  return {
    reason: "tt-unenforceable-server-sanitized",
    marker: TT_UNENFORCEABLE_MARKER,
    sanitize: true,
    csp: true,
  };
}

// ---- the in-browser model tier (§12.1, §60) --------------------------------

/**
 * The in-browser model path (§12.1, §60) — a shipped data slice + a small model doing Tier-2
 * template-fill, riding the SAME governed client tier under the SAME gate and Worker/WASM boundary.
 * Heavy Tier-3 synthesis stays on the server (FR-014). The `AgentProvider` adapter implementing
 * this backend is 007/§34 (out of scope); this is only the detected-and-gated shape.
 */
export interface ClientModelTier {
  /** WebLLM / WebGPU / browser Prompt API — detected via {@link ClientRuntimeCapabilities}. */
  readonly backend: "webllm" | "prompt-api";
  /** The shipped, grounded data slice the model renders over (§12.1). */
  readonly dataSlice: unknown;
  /** Rides the same client boundary + gate; this tier does Tier-2 ONLY (FR-014). */
  readonly tier: "tier-2-template-fill";
}

// ---- observability ---------------------------------------------------------

/**
 * A traced downgrade/refusal of client execution — not a silent failure (FR-016, §12.1). Consumed
 * by the observability/traffic sinks (013/017), out of scope here.
 */
export interface PlacementEvent {
  readonly kind: "placement-downgrade" | "placement-refused";
  readonly reason: PlacementReason;
  /** 'server-edge' for a downgrade — the client is never the fallback-of-record (FR-012, NFR-004). */
  readonly resolvedTo: ExecutionPlacement;
  readonly routeId: string;
  readonly clientId: string;
  readonly at: string; // ISO
}
