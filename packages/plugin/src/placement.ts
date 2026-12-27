/**
 * @ever-zero/plugin — the EXECUTION-PLACEMENT policy types a plugin / route can SET (026-client-execution-tier).
 *
 * Feature 026 adds a PLACEMENT axis over the policy gate (016): after the gate clears WHAT runs, a
 * placement decision picks WHERE it runs — `server-edge` (the default), `server-sandbox` (a heavy
 * Firecracker microVM run), or the governed `client` tier (Worker → QuickJS-WASM/SES, opt-in +
 * capability-detected, NEVER an iframe). The placement DECISION + sandbox HOSTS live in @ever-zero/core
 * (the seam) and @ever-zero/runtime / backend plugins (the concrete deciders). This package re-exports the
 * declarative POLICY shapes so a plugin author can set an execution profile / placement opt-in with
 * full type inference (e.g. contribute a route whose output runs in a capability-stripped Worker).
 *
 * The rule this encodes (NFR-002, Constitution Principle 6): regardless of tier OR placement, nothing
 * executes until policy clears, and nothing client-side runs that the gate did not clear. iframes are
 * NOT representable as a boundary — the no-iframe rule (§9.4, FR-017).
 *
 * NO vendor dependency lives here (CON-001, Principle 8): no `@vercel/sandbox`, no `quickjs-emscripten`,
 * no `ses` — only the interface shapes. The concrete client/server sandbox hosts are plugins (NFR-005).
 *
 * M0 DONE: 026's `packages/core/src/policy/placement.ts` (+ `profile.ts`,
 * `runtime-capabilities.ts`, `sandbox.ts`) HAS landed, so the placement POLICY TYPES whose shapes are
 * identical to (or a safe `readonly`-widened mirror of) core's now `export type { … } from '@ever-zero/core'`
 * — `ExecutionPlacement`, `ClientBoundary`, `ClientExecution`, `ExecutionProfileName`, `ServerSandboxJob`,
 * `PlacementFloor`, `ClientRuntimeCapabilities`. The authoring helpers (definePlacementOptIn/
 * definePlacementPolicy) and the runtime mirror consts below did NOT change — only the source of these
 * types did. @ever-zero/core is a dependency of @ever-zero/plugin (not vice-versa), so no import cycle.
 *
 * Three types stay LOCAL (re-annotated at each definition with the exact reason): `PlacementOptIn`
 * (core's requires `profile` and lacks the per-route raise fields), `PlacementPolicy` (core has no
 * standalone equivalent — only `PlacementProfile extends SafetyProfile`), and `PlacementReason` (core's
 * is a strict SUPERSET with a runtime-only ninth reason; re-exporting would widen the authoring union).
 */

// ---------------------------------------------------------------------------
// M0 RESOLVED: 026's `packages/core/src/policy/placement.ts` (+ `profile.ts`,
// `runtime-capabilities.ts`, `sandbox.ts`) HAS landed, so the placement POLICY TYPES whose shapes are
// IDENTICAL to (or a safe `readonly`-widened mirror of) core's now re-export from `@ever-zero/core`:
// `ExecutionPlacement`, `ClientBoundary`, `ClientExecution`, `ExecutionProfileName`, `ServerSandboxJob`
// (string-literal unions, byte-identical) and `PlacementFloor` / `ClientRuntimeCapabilities` (core adds
// `readonly`; the authoring helpers + frozen `PLACEMENT_FLOOR` value only ever read them, so the
// widening is safe). @ever-zero/core is a dependency of @ever-zero/plugin (never the reverse) — no import cycle.
// The authoring helpers (definePlacementOptIn/definePlacementPolicy) and the runtime mirror consts
// below do NOT change; only the source of these types does.
//
// They are IMPORTED (so the local `PlacementOptIn` / `PlacementPolicy` and the runtime mirrors below
// can reference them in-module under `verbatimModuleSyntax`) AND re-exported just under the import.
// ---------------------------------------------------------------------------
import type {
  ExecutionPlacement,
  ClientBoundary,
  ClientExecution,
  ExecutionProfileName,
  ServerSandboxJob,
  PlacementFloor,
  ClientRuntimeCapabilities,
} from '@ever-zero/core';

export type {
  ExecutionPlacement,
  ClientBoundary,
  ClientExecution,
  ExecutionProfileName,
  ServerSandboxJob,
  PlacementFloor,
  ClientRuntimeCapabilities,
};

// ---- profile extension (§58) ------------------------------

/**
 * The placement delta added to feature 016's `SafetyProfile`. An EXTENSION, not a redefinition: the
 * banned-pattern / allowlist / budget / SRI fields of `SafetyProfile` are reused as-is (CON-001).
 * Default/built-in profiles MUST set `clientExecution: 'deny'` (FR-010). The full `PlacementProfile`
 * (= `SafetyProfile` ∧ this delta) lives in @ever-zero/core; this is the placement-only slice a plugin
 * sets without pulling in the whole gate contract.
 *
 * (M0) STAYS LOCAL, no @ever-zero/core equivalent: core models the placement delta as
 * `SafetyProfilePlacementDelta` and the full profile as `PlacementProfile extends SafetyProfile` —
 * there is NO standalone `PlacementPolicy` to re-export. This is the deliberately profile-free slice a
 * plugin sets without pulling in the whole 016 gate contract; it is built on core's re-exported
 * `ClientExecution` / `ExecutionProfileName` / `PlacementFloor`, so the field types stay in lockstep.
 */
export interface PlacementPolicy {
  /** Whether and how far the client tier may be used (§58, default `'deny'`). */
  clientExecution: ClientExecution;
  /** Permitted execution profiles; an output whose required profile is absent is refused (FR-011). */
  allowedExecutionProfiles: ExecutionProfileName[];
  /** The floor no profile may drop below (NFR-001/002/004, FR-015/017). */
  placementFloor: PlacementFloor;
}

// ---- the declarative opt-in surface (ever.yml `execution`) ------------------

/**
 * The DECLARATIVE per-route / output-mode opt-in (the `execution` block of `ever.yml`,
 * `contracts/placement-policy.schema.json`). Declarative, non-executable, Agent-editable
 * (Constitution Principle 1). Absent ⇒ server/edge default, client execution denied (FR-004, FR-010).
 *
 * `placement` is REQUIRED; `profile` is required when `placement === 'client'` (FR-010/011);
 * `clientExecution` / `allowedExecutionProfiles` may RAISE the profile's setting for the opted-in
 * route, never below the profile's own checks (FR-010, FR-012).
 *
 * (M0) STAYS LOCAL, shape diverges from `@ever-zero/core`: core's `PlacementOptIn` is
 * `{ readonly placement: ExecutionPlacement | 'auto'; readonly profile: string }` — `profile` is
 * REQUIRED and there are NO `clientExecution` / `allowedExecutionProfiles` fields. This authoring
 * surface makes `profile` OPTIONAL (a route may opt in to a place without naming a profile) and adds
 * the two per-route RAISE fields the `ever.yml` `execution` block carries. Re-exporting core's would
 * (a) force a `profile` on every opt-in and (b) drop the two raise fields — breaking
 * `definePlacementOptIn` and its tests. Built on core's re-exported `ExecutionPlacement` /
 * `ClientExecution` / `ExecutionProfileName` so the shared field types stay aligned.
 */
export interface PlacementOptIn {
  /** Which of the three places to target. `'auto'` lets the decision pick the highest allowed. */
  placement: ExecutionPlacement | 'auto';
  /** The named `SafetyProfile` (feature 016) to apply — carries clientExecution + allowlist. */
  profile?: 'strict' | 'balanced' | 'trusted' | (string & {});
  /** Optional raise of the client-execution setting for this route (never below the profile). */
  clientExecution?: ClientExecution;
  /** Optional per-route allowlist of execution profiles (no iframe profile is representable). */
  allowedExecutionProfiles?: ExecutionProfileName[];
}

/**
 * Why a placement / boundary was chosen or downgraded (drives a `PlacementEvent`, FR-016).
 *
 * (M0) STAYS LOCAL, shape diverges from `@ever-zero/core` (it is a strict SUBSET): core's
 * `PlacementReason` adds a ninth variant — `'tt-unenforceable-server-sanitized'` (the re-audit #9
 * Trusted-Types-unenforceable server-sanitize fallback, a runtime-DECISION outcome). Re-exporting
 * core's would WIDEN this authoring union and break any consumer that switches exhaustively over the
 * eight authoring reasons. The extra reason is a decision the runtime/`@ever-zero/core` emits, not one a
 * plugin author sets, so the eight-variant authoring union legitimately stays here.
 */
export type PlacementReason =
  | 'default-server' // FR-004, acceptance #1
  | 'heavy-server-run' // FR-005, acceptance #2
  | 'client-eligible' // FR-006, acceptance #3
  | 'denied-by-profile' // FR-010/012, acceptance #6
  | 'profile-not-allowlisted' // FR-011, acceptance #7
  | 'no-runtime-detected' // FR-006, acceptance #4
  | 'capability-unavailable' // FR-015, edge case
  | 'trusted-types-unenforceable'; // FR-013, acceptance #8

// ---- runtime mirrors of the policy unions (for validation + tooling) -------

/** The three places, as a runtime list (mirrors {@link ExecutionPlacement}). Ordered as the ladder. */
export const EXECUTION_PLACEMENTS: readonly ExecutionPlacement[] = Object.freeze([
  'server-edge',
  'server-sandbox',
  'client',
] as const);

/** The legal opt-in `placement` values: the three places plus `'auto'` (mirrors the opt-in union). */
export const PLACEMENT_OPT_IN_TARGETS: readonly (ExecutionPlacement | 'auto')[] = Object.freeze([
  ...EXECUTION_PLACEMENTS,
  'auto',
] as const);

/** The three client boundaries, as a runtime list (mirrors {@link ClientBoundary}). NO iframe. */
export const CLIENT_BOUNDARIES: readonly ClientBoundary[] = Object.freeze([
  'worker',
  'worker-quickjs',
  'worker-ses',
] as const);

/** The three client-execution settings, as a runtime list (mirrors {@link ClientExecution}). */
export const CLIENT_EXECUTIONS: readonly ClientExecution[] = Object.freeze([
  'deny',
  'allow-worker',
  'allow-worker-quickjs',
] as const);

/**
 * The permitted execution profiles, as a runtime list (mirrors {@link ExecutionProfileName}).
 * `'sandbox-iframe'` is intentionally ABSENT — the no-iframe rule forbids it as a boundary (FR-017).
 */
export const EXECUTION_PROFILE_NAMES: readonly ExecutionProfileName[] = Object.freeze([
  'standard',
  'sandbox-worker',
  'sandbox-shadowrealm',
  'isolated-vm',
] as const);

// ---- definePlugin-friendly authoring helpers -------------------------------

/**
 * Author a declarative placement opt-in with full type inference and shape validation. Typed
 * identity: returns its argument unchanged (like `definePlugin`, it does NO work — the placement
 * DECISION runs in @ever-zero/runtime over a gate-cleared value). Use it so a plugin that sets a route's
 * `execution` block is checked against the §58 contract and the no-iframe rule by construction.
 *
 * The added runtime guards reject an opt-in that the decision could never honor — an unknown
 * `placement`, an unknown `clientExecution`, or an `allowedExecutionProfiles` entry that is not a
 * representable profile (which an iframe profile, deliberately, is not). They surface a typo at the
 * authoring site rather than as a silent server-fallback later; a well-formed opt-in is returned by
 * reference, unchanged (no defaults injected — the declarative block stays exactly as authored).
 *
 * @throws TypeError if the opt-in names an unknown placement / clientExecution / execution profile.
 *
 * @example
 *   const optIn = definePlacementOptIn({
 *     placement: 'client',
 *     profile: 'strict',
 *     clientExecution: 'allow-worker-quickjs',
 *     allowedExecutionProfiles: ['standard', 'sandbox-worker'],
 *   });
 */
export function definePlacementOptIn(optIn: PlacementOptIn): PlacementOptIn {
  if (optIn === null || typeof optIn !== 'object') {
    throw new TypeError(
      `@ever-zero/plugin: definePlacementOptIn(optIn) requires an opt-in object (got ${
        optIn === null ? 'null' : typeof optIn
      }).`,
    );
  }
  if (!PLACEMENT_OPT_IN_TARGETS.includes(optIn.placement)) {
    throw new TypeError(
      `@ever-zero/plugin: placement "${String(
        optIn.placement,
      )}" is not one of ${PLACEMENT_OPT_IN_TARGETS.join(' | ')}.`,
    );
  }
  if (optIn.clientExecution !== undefined && !CLIENT_EXECUTIONS.includes(optIn.clientExecution)) {
    throw new TypeError(
      `@ever-zero/plugin: clientExecution "${String(
        optIn.clientExecution,
      )}" is not one of ${CLIENT_EXECUTIONS.join(' | ')}.`,
    );
  }
  assertAllowedProfiles(optIn.allowedExecutionProfiles);
  return optIn;
}

/**
 * Author a placement policy (the profile placement delta) with inference + shape validation. Typed
 * identity: returns its argument unchanged. A plugin that ships a built-in profile MUST set
 * `clientExecution: 'deny'` (FR-010); the helper does not inject a default so the choice stays
 * explicit and reviewable.
 *
 * The added runtime guards reject a policy with an unknown `clientExecution`, an
 * `allowedExecutionProfiles` that is not an array of representable profiles, or a missing
 * `placementFloor` — surfacing a malformed profile at the authoring site. The floor is NOT replaced
 * or relaxed; an explicit, conforming policy is returned by reference, unchanged.
 *
 * @throws TypeError if the policy is malformed (bad clientExecution / profiles / floor).
 *
 * @example
 *   const denied = definePlacementPolicy({
 *     clientExecution: 'deny',
 *     allowedExecutionProfiles: ['standard'],
 *     placementFloor: PLACEMENT_FLOOR,
 *   });
 */
export function definePlacementPolicy(policy: PlacementPolicy): PlacementPolicy {
  if (policy === null || typeof policy !== 'object') {
    throw new TypeError(
      `@ever-zero/plugin: definePlacementPolicy(policy) requires a policy object (got ${
        policy === null ? 'null' : typeof policy
      }).`,
    );
  }
  if (!CLIENT_EXECUTIONS.includes(policy.clientExecution)) {
    throw new TypeError(
      `@ever-zero/plugin: clientExecution "${String(
        policy.clientExecution,
      )}" is not one of ${CLIENT_EXECUTIONS.join(' | ')}.`,
    );
  }
  if (!Array.isArray(policy.allowedExecutionProfiles)) {
    throw new TypeError('@ever-zero/plugin: a placement policy needs an `allowedExecutionProfiles` array.');
  }
  assertAllowedProfiles(policy.allowedExecutionProfiles);
  if (policy.placementFloor === null || typeof policy.placementFloor !== 'object') {
    throw new TypeError('@ever-zero/plugin: a placement policy needs a `placementFloor` (use PLACEMENT_FLOOR).');
  }
  return policy;
}

/**
 * Validate an optional allowlist of execution profiles: every entry must be a representable
 * {@link ExecutionProfileName} (an iframe profile is, by construction, not representable — FR-017).
 *
 * @internal shared by {@link definePlacementOptIn} and {@link definePlacementPolicy}.
 */
function assertAllowedProfiles(
  profiles: readonly ExecutionProfileName[] | undefined,
): void {
  if (profiles === undefined) return;
  if (!Array.isArray(profiles)) {
    throw new TypeError('@ever-zero/plugin: allowedExecutionProfiles must be an array of profile names.');
  }
  for (const profile of profiles) {
    if (!EXECUTION_PROFILE_NAMES.includes(profile)) {
      throw new TypeError(
        `@ever-zero/plugin: "${String(
          profile,
        )}" is not a representable execution profile (one of ${EXECUTION_PROFILE_NAMES.join(
          ' | ',
        )}; an iframe profile is forbidden, FR-017).`,
      );
    }
  }
}

/**
 * The canonical, always-true `PlacementFloor` — the same floor across every profile, including
 * `trusted` (`trusted` relaxes CHECKS, never the floor — edge case "over-trust", FR-015/017,
 * NFR-004). Exported as a frozen constant so a plugin authoring a profile reuses it rather than
 * fabricating a weaker one.
 */
export const PLACEMENT_FLOOR: PlacementFloor = Object.freeze({
  noIframeEver: true,
  gateBeforeExecution: true,
  noClientExecOfUnclearedOutput: true,
  ladderNeverDowngradesIsolation: true,
});

/**
 * The default placement of a route with no opt-in: `server-edge`, the trusted default that is never
 * gated away (FR-004). Re-exported as a value for plugins/tests that need the literal default.
 */
export const DEFAULT_EXECUTION_PLACEMENT: ExecutionPlacement = 'server-edge';
