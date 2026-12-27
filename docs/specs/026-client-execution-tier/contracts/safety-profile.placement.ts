/**
 * Contract: SafetyProfile placement extension.
 *
 * Feature 026-client-execution-tier. Spec ../spec.md · Data model ../data-model.md.
 * Design anchor: §58 — "The profile carries a clientExecution setting (deny | allow-worker |
 * allow-worker-quickjs) and an allowedExecutionProfiles allowlist; default
 * profiles deny client execution." Constitution P6 (no iframes), P8 (swappable seams).
 *
 * This is the precise, isolated statement of how feature 016's SafetyProfile gains a placement
 * axis. It EXTENDS, it does not fork (CON-001). The full PlacementProfile + decision live in
 * ./placement.ts; this file documents the profile delta and the default-deny invariant so the
 * extension can be reviewed against §58 line-by-line.
 */

import type { SafetyProfile } from '../../016-policy-gate/contracts/policy-gate';
import type {
  ClientExecution,
  ExecutionProfileName,
  PlacementFloor,
} from './placement';

// ---------------------------------------------------------------------------
// The delta added to 016's SafetyProfile (§58)
// ---------------------------------------------------------------------------

/** The two fields §58 adds to the profile, plus the placement floor. */
export interface SafetyProfilePlacementDelta {
  /**
   * Whether and how far the client tier may be used.
   *   'deny'                  — client execution forbidden; everything server-side (FR-010/012)
   *   'allow-worker'          — client execution permitted in a capability-stripped Worker (FR-008)
   *   'allow-worker-quickjs'  — untrusted code runs in QuickJS-WASM inside the Worker (FR-009)
   * Default/built-in profiles MUST be 'deny' (FR-010, §58: "default profiles deny client execution").
   */
  clientExecution: ClientExecution;

  /**
   * Permitted execution profiles. An output whose required
   * execution profile is not in this set is refused the client tier and falls back to server (FR-011).
   * NOTE: an iframe-based profile is NOT representable (ExecutionProfileName omits sandbox-iframe) —
   * the no-iframe rule (§9.4, P6, FR-017).
   */
  allowedExecutionProfiles: ExecutionProfileName[];

  /** The floor no profile — not even `trusted` — may drop below (NFR-001/002/004, FR-015/017). */
  placementFloor: PlacementFloor;
}

/** The extended profile: 016's SafetyProfile ∧ the placement delta. */
export type PlacementSafetyProfile = SafetyProfile & SafetyProfilePlacementDelta;

// ---------------------------------------------------------------------------
// Default profiles (the trust ladder of 016, now with placement) — §58 / §12.1
// ---------------------------------------------------------------------------

/**
 * Illustrative defaults. The exact membership (and which profile is the default for a
 * client-eligible route) is a tracked open item — [NEEDS CLARIFICATION] balanced vs strict, and
 * QuickJS-WASM vs SES as the default untrusted boundary. These show the SHAPE and the default-deny
 * invariant, not the final tuned values.
 */
export type DefaultPlacementProfiles = {
  // 'strict' — tightest; recommended for user-facing production.
  strict: { clientExecution: ClientExecution; allowedExecutionProfiles: ExecutionProfileName[] };
  // 'balanced' — the middle profile.
  balanced: { clientExecution: ClientExecution; allowedExecutionProfiles: ExecutionProfileName[] };
  // 'trusted' — loosest, but the placementFloor still holds (no iframe, gate-before-exec, etc.).
  trusted: { clientExecution: ClientExecution; allowedExecutionProfiles: ExecutionProfileName[] };
};

/**
 * INVARIANTS (asserted by contract tests):
 *  1. Every built-in profile sets clientExecution: 'deny' UNLESS a route/output-mode opts in (FR-010).
 *  2. No profile's allowedExecutionProfiles contains an iframe boundary (unrepresentable) (FR-017).
 *  3. placementFloor is identical and true across strict/balanced/trusted — `trusted` relaxes
 *     CHECKS, never the floor (edge case "over-trust", FR-015/017, NFR-004).
 *  4. clientExecution: 'allow-worker-quickjs' is only honored when allowedExecutionProfiles permits
 *     the QuickJS/sandbox-worker profile; otherwise the client tier is refused (FR-009/011).
 */
