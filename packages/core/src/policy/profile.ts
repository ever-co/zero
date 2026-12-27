/**
 * SafetyProfile placement extension — the `clientExecution` + `allowedExecutionProfiles` axis.
 * @ever-zero/core · packages/core/src/policy/profile.ts
 *
 * Feature 026-client-execution-tier. Design anchor: §58 — "The profile carries a
 * clientExecution setting (deny | allow-worker | allow-worker-quickjs) and an
 * allowedExecutionProfiles allowlist; default profiles deny client execution."
 * Constitution P6 (no iframes), P8 (swappable seams).
 *
 * This EXTENDS feature 016's {@link SafetyProfile}; it does NOT fork it (CON-001). The 016
 * banned-pattern / allowlist / budget / SRI fields are reused as-is. Default/built-in profiles
 * MUST set `clientExecution: 'deny'` (FR-010); only an explicit route/output-mode opt-in raises it.
 */

import type { SafetyProfile } from "./gate.js";

/**
 * Whether and how far the client tier may be used (§58). Default profiles: `'deny'` (FR-010).
 *   - `'deny'`                 — client execution forbidden; everything server-side (FR-010/012);
 *   - `'allow-worker'`         — permitted in a capability-stripped Worker (FR-008);
 *   - `'allow-worker-quickjs'` — untrusted code runs in QuickJS-WASM inside the Worker (FR-009).
 */
export type ClientExecution = "deny" | "allow-worker" | "allow-worker-quickjs";

/**
 * The permitted execution profiles. `sandbox-iframe` is INTENTIONALLY
 * OMITTED — the no-iframe rule (§9.4, Constitution P6, FR-017) forbids it as a boundary, so it is
 * not even representable.
 */
export type ExecutionProfileName =
  | "standard"
  | "sandbox-worker"
  | "sandbox-shadowrealm"
  | "isolated-vm";

/**
 * The exhaustive set of valid {@link ExecutionProfileName} values. An iframe-based profile
 * (`sandbox-iframe`) is INTENTIONALLY ABSENT — the no-iframe rule (§9.4, P6, FR-017) makes it
 * unrepresentable. Useful for iteration / conformance assertions.
 */
export const EXECUTION_PROFILE_NAMES: readonly ExecutionProfileName[] = [
  "standard",
  "sandbox-worker",
  "sandbox-shadowrealm",
  "isolated-vm",
] as const;

/**
 * The floor no profile — not even `trusted` — may drop below (NFR-001/002/004, FR-015/017).
 * `trusted` relaxes CHECKS, never the floor. Sits on top of 016's `AbsoluteFloor`.
 */
export interface PlacementFloor {
  readonly noIframeEver: true; // §9.4 / P6 / FR-017
  readonly gateBeforeExecution: true; // §58 / NFR-002 — any tier, any placement
  readonly noClientExecOfUnclearedOutput: true; // §58.2 / FR-012 — client never the fallback-of-record
  readonly ladderNeverDowngradesIsolation: true; // FR-015
}

/** The canonical, always-true {@link PlacementFloor} (identical across strict/balanced/trusted). */
export const PLACEMENT_FLOOR: PlacementFloor = {
  noIframeEver: true,
  gateBeforeExecution: true,
  noClientExecOfUnclearedOutput: true,
  ladderNeverDowngradesIsolation: true,
};

/** The delta §58 adds to 016's profile — the two fields plus the placement floor. */
export interface SafetyProfilePlacementDelta {
  /** Whether/how far the client tier may be used (§58, default `'deny'` for built-ins, FR-010). */
  readonly clientExecution: ClientExecution;
  /**
   * Permitted execution profiles. An output whose
   * required execution profile is not in this set is refused the client tier and falls back to the
   * server (FR-011). An iframe-based profile is NOT representable (FR-017).
   */
  readonly allowedExecutionProfiles: readonly ExecutionProfileName[];
  /** The floor no profile may drop below (FR-015/017, NFR-001/002/004). */
  readonly placementFloor: PlacementFloor;
}

/**
 * The placement-aware profile: 016's {@link SafetyProfile} ∧ the placement delta. The
 * authoritative `PlacementProfile` (declared as an `extends SafetyProfile` interface) lives in
 * `./placement.ts`; this intersection alias is the precise statement of the delta for review.
 */
export type PlacementSafetyProfile = SafetyProfile & SafetyProfilePlacementDelta;

/**
 * INVARIANTS (asserted by contract tests, safety-profile.placement contract):
 *  1. Every built-in profile sets `clientExecution: 'deny'` UNLESS a route/output-mode opts in.
 *  2. No profile's `allowedExecutionProfiles` contains an iframe boundary (unrepresentable).
 *  3. `placementFloor` is identical and true across strict/balanced/trusted — `trusted` relaxes
 *     CHECKS, never the floor.
 *  4. `clientExecution: 'allow-worker-quickjs'` is only honored when `allowedExecutionProfiles`
 *     permits a `sandbox-worker` profile; otherwise the client tier is refused (FR-009/011).
 *
 * GOVERNANCE DEFAULT (re-audit #9, locked): the DEFAULT-PROFILE MEMBERSHIP is `baseline read +
 * guidance-edit` — see {@link DEFAULT_PROFILE_GRANTS}. The default profile GRANTS `read` and
 * `guidance-edit` (proposing/editing guidance content), and WITHHOLDS `write` and `deploy`: those
 * require an EXPLICIT grant ({@link grantsCapability}). The default profile name for a client-
 * eligible route is `'balanced'` ({@link DEFAULT_PROFILE_NAME}). Rationale: an agent should be able
 * to read context and shape guidance without a standing license to mutate state or ship — least
 * privilege by default. Configurable: a profile adds `write`/`deploy` to its grant set deliberately;
 * this is additive (the `clientExecution`/`allowedExecutionProfiles`/floor fields are unchanged).
 */
export interface PlacementProfileInvariants {
  readonly defaultDeny: true;
  readonly noIframeProfile: true;
  readonly floorHoldsForTrusted: true;
}

// ---- default-profile membership (LOCKED governance default) -----------------

/**
 * A capability a profile may grant the render Agent. `read` and `guidance-edit` are the baseline
 * default grants; `write` (mutating durable state) and `deploy` (shipping output) require an EXPLICIT
 * grant — never implied by the default profile (re-audit #9). Open string union so a deployment can
 * name a custom capability without forking the contract (Principle 8).
 */
export type ProfileCapability = "read" | "guidance-edit" | "write" | "deploy" | (string & {});

/**
 * The LOCKED default-profile membership (re-audit #9): `read` + `guidance-edit` ONLY. `write` and
 * `deploy` are deliberately ABSENT — a profile must add them explicitly to grant them. Frozen so the
 * baseline set cannot be mutated in place by a caller.
 */
export const DEFAULT_PROFILE_GRANTS: readonly ProfileCapability[] = Object.freeze([
  "read",
  "guidance-edit",
]);

/**
 * The LOCKED default profile name for a client-eligible route (re-audit #9): `'balanced'`. `'strict'`
 * and `'trusted'` are opted into deliberately. (`trusted` relaxes CHECKS, never the placement floor.)
 */
export const DEFAULT_PROFILE_NAME = "balanced" as const;

/**
 * Does a profile's grant set permit `capability`? Encapsulates the default-membership rule so a gate
 * does not re-derive it: an absent grant set defaults to {@link DEFAULT_PROFILE_GRANTS} (baseline
 * read + guidance-edit), so `write`/`deploy` are denied unless the profile EXPLICITLY lists them.
 */
export function grantsCapability(
  capability: ProfileCapability,
  grants: readonly ProfileCapability[] = DEFAULT_PROFILE_GRANTS,
): boolean {
  return grants.includes(capability);
}
