/**
 * The three ordered safety profiles: strict ⊇ balanced ⊇ trusted (FR-003, Acceptance #7).
 *
 * Feature 016-policy-gate. Invariants this file guarantees:
 *   - `floor` (AbsoluteFloor) is IDENTICAL across all three (NFR-001/002): no-iframe-ever,
 *     inert-HTML default, SRI-pinning required — non-negotiable in every profile.
 *   - The §58 banned MINIMUM is present in every profile and never removable; profiles only ADD
 *     rules via `extra`.
 *   - Strictness is MONOTONE: as the profile loosens (strict → balanced → trusted) the module/
 *     network allowlists widen and the budgets grow — never the reverse (Acceptance #7).
 *
 * Same code under a stricter profile MUST NOT pass where a looser one would — enforced by the
 * superset/subset relationship between profiles encoded below + verified by {@link assertMonotone}.
 */

import type {
  AbsoluteFloor,
  BannedPatternSet,
  Budget,
  Host,
  SafetyProfile,
} from "./types.js";
import { asHost } from "./types.js";
import type {
  ClientExecution,
  ExecutionProfileName,
  PlacementProfile,
} from "./placement.js";
import { PLACEMENT_FLOOR } from "./placement.js";

/** The invariant floor shared verbatim by every profile (NFR-001/002). */
export const ABSOLUTE_FLOOR: AbsoluteFloor = Object.freeze({
  noIframeEver: true,
  inertHtmlDefault: true,
  sriPinningRequired: true,
});

/** The §58 banned minimum — present in every profile, never removable. */
const BANNED_MINIMUM: BannedPatternSet = Object.freeze({
  eval: true,
  newFunction: true,
  rawFetch: true,
  cookieAccess: true,
  storageAccess: true,
  processAccess: true,
});

/** Hosts no host-side network is ever needed for on the inert default path. */
const NO_HOSTS: readonly Host[] = Object.freeze([]);

function budget(
  maxImports: number,
  maxExecutionMs: number,
  maxNodeCount: number,
  perClientTier3: number,
  perRouteTier3: number,
): Budget {
  return {
    maxImports,
    maxExecutionMs,
    maxNodeCount,
    perClientCap: { window: "hour", maxTier3: perClientTier3 },
    perRouteCap: { window: "hour", maxTier3: perRouteTier3 },
  };
}

/**
 * strict — the tightest profile (default for untrusted/Tier-3): zero modules, zero network,
 * smallest budgets. The banned set is exactly the minimum plus the most rules.
 */
export const STRICT: SafetyProfile = Object.freeze({
  name: "strict",
  banned: Object.freeze({
    ...BANNED_MINIMUM,
    extra: Object.freeze([
      { id: "no-dynamic-import", description: "dynamic import() is forbidden" },
      { id: "no-worker-ctor", description: "constructing a Worker/SharedWorker is forbidden" },
      { id: "no-websocket", description: "raw WebSocket is forbidden" },
    ]),
  }),
  modules: { allow: Object.freeze([]) },
  network: { allow: NO_HOSTS },
  budget: budget(0, 25, 2_000, 5, 20),
  floor: ABSOLUTE_FLOOR,
});

/**
 * balanced — the default for first-party kit effects: a curated module allowlist (the signal/UI
 * primitives), no arbitrary network, mid budgets. Banned set = minimum + a smaller extra set.
 */
export const BALANCED: SafetyProfile = Object.freeze({
  name: "balanced",
  banned: Object.freeze({
    ...BANNED_MINIMUM,
    extra: Object.freeze([
      { id: "no-dynamic-import", description: "dynamic import() is forbidden" },
    ]),
  }),
  modules: { allow: Object.freeze(["solid-js", "solid-js/web", "solid-js/store"]) },
  network: { allow: NO_HOSTS },
  budget: budget(8, 100, 10_000, 25, 100),
  floor: ABSOLUTE_FLOOR,
});

/**
 * trusted — the loosest profile (reviewed first-party code only): the widest module allowlist and
 * the largest budgets. STILL bound by the floor + the banned minimum — `trusted` is not `unsafe`.
 */
export const TRUSTED: SafetyProfile = Object.freeze({
  name: "trusted",
  banned: Object.freeze({ ...BANNED_MINIMUM }),
  modules: {
    allow: Object.freeze([
      "solid-js",
      "solid-js/web",
      "solid-js/store",
      "zod",
      "@ever-zero/kit-html",
    ]),
  },
  network: { allow: NO_HOSTS },
  budget: budget(32, 500, 50_000, 200, 1_000),
  floor: ABSOLUTE_FLOOR,
});

/** Lookup by name (FR-003). */
export const PROFILES: Readonly<Record<SafetyProfile["name"], SafetyProfile>> = Object.freeze({
  strict: STRICT,
  balanced: BALANCED,
  trusted: TRUSTED,
});

/** Resolve a profile by name; defaults to the safest (`strict`) for an unknown name. */
export function resolveProfile(name: string): SafetyProfile {
  return PROFILES[name as SafetyProfile["name"]] ?? STRICT;
}

/**
 * Verify the monotone-strictness invariant (Acceptance #7) at startup / in tests:
 *   - the floor is identical across all three,
 *   - the banned minimum is intact in each,
 *   - module + network allowlists tighten as the profile tightens (trusted ⊇ balanced ⊇ strict),
 *   - code budgets shrink as the profile tightens.
 * Returns the list of violations (empty ⇒ invariant holds). Pure, no throw — caller decides.
 */
export function assertMonotone(): string[] {
  const violations: string[] = [];
  const order: SafetyProfile[] = [TRUSTED, BALANCED, STRICT]; // loosest → tightest

  for (const p of order) {
    if (p.floor !== ABSOLUTE_FLOOR) violations.push(`${p.name}: floor is not the shared floor`);
    for (const flag of [
      "eval",
      "newFunction",
      "rawFetch",
      "cookieAccess",
      "storageAccess",
      "processAccess",
    ] as const) {
      if (p.banned[flag] !== true) violations.push(`${p.name}: banned.${flag} must be true`);
    }
  }

  // Allowlists must tighten: strict ⊆ balanced ⊆ trusted. The violation-push arms below are an
  // internal CONSISTENCY self-check over the FROZEN built-in profiles (STRICT/BALANCED/TRUSTED),
  // which ARE consistent — the suite asserts assertProfileInvariants() returns []. No real input can
  // make these push (the inputs are module-level constants), so the push bodies are unreachable
  // guards-against-a-future-profile-edit, v8-ignored with that reason.
  /* v8 ignore start */
  if (!isSubset(STRICT.modules.allow, BALANCED.modules.allow)) {
    violations.push("strict.modules ⊄ balanced.modules");
  }
  if (!isSubset(BALANCED.modules.allow, TRUSTED.modules.allow)) {
    violations.push("balanced.modules ⊄ trusted.modules");
  }
  if (!isSubset(STRICT.network.allow, BALANCED.network.allow)) {
    violations.push("strict.network ⊄ balanced.network");
  }
  if (!isSubset(BALANCED.network.allow, TRUSTED.network.allow)) {
    violations.push("balanced.network ⊄ trusted.network");
  }

  // Code budgets must shrink as the profile tightens (trusted ≥ balanced ≥ strict).
  for (const key of ["maxImports", "maxExecutionMs", "maxNodeCount"] as const) {
    if (!(TRUSTED.budget[key] >= BALANCED.budget[key] && BALANCED.budget[key] >= STRICT.budget[key])) {
      violations.push(`budget.${key} is not monotone (trusted ≥ balanced ≥ strict)`);
    }
  }
  /* v8 ignore stop */

  return violations;
}

function isSubset<T>(sub: readonly T[], sup: readonly T[]): boolean {
  const set = new Set(sup);
  return sub.every((x) => set.has(x));
}

/** Re-export a host brander for callers building custom network allowlists. */
export { asHost };

// ---------------------------------------------------------------------------
// Placement extension (feature 026-client-execution-tier) — §58 adds a placement
// axis to the profile: `clientExecution` + `allowedExecutionProfiles` + the floor.
// An EXTENSION, not a fork (CON-001): the banned/allowlist/budget/SRI fields above
// are reused verbatim. Default/built-in profiles MUST set clientExecution: 'deny'
// (FR-010, §58 "default profiles deny client execution"). The route/output-mode
// opt-in (ever.yml) is what raises it, never the built-in default.
// ---------------------------------------------------------------------------

/** Compose a base profile with the placement delta (default-deny by construction, FR-010). */
function withPlacement(
  base: SafetyProfile,
  clientExecution: ClientExecution,
  allowedExecutionProfiles: readonly ExecutionProfileName[],
): PlacementProfile {
  return Object.freeze({
    ...base,
    clientExecution,
    allowedExecutionProfiles: Object.freeze([...allowedExecutionProfiles]),
    placementFloor: PLACEMENT_FLOOR,
  });
}

/**
 * strict — default for untrusted/Tier-3. DENIES client execution; the allowlist permits only the
 * Worker boundary should a route opt in (no in-realm SES/isolated-vm by default). Tightest.
 */
export const STRICT_PLACEMENT: PlacementProfile = withPlacement(STRICT, "deny", ["standard"]);

/**
 * balanced — the middle profile. DENIES client execution by default; if a route opts in, the
 * Worker boundary is in the allowlist. Mid trust.
 */
export const BALANCED_PLACEMENT: PlacementProfile = withPlacement(BALANCED, "deny", [
  "standard",
  "sandbox-worker",
]);

/**
 * trusted — loosest. STILL DENIES client execution by default (FR-010): even `trusted` does not
 * raise client execution on its own — only a route/output-mode opt-in does. The placement FLOOR
 * (no iframe, gate-before-exec, no client exec of un-cleared output, ladder-never-downgrades) holds
 * identically here; `trusted` relaxes CHECKS, never the floor (edge case "over-trust").
 */
export const TRUSTED_PLACEMENT: PlacementProfile = withPlacement(TRUSTED, "deny", [
  "standard",
  "sandbox-worker",
  "sandbox-shadowrealm",
]);

/** Placement-aware profile lookup (default-deny everywhere). */
export const PLACEMENT_PROFILES: Readonly<Record<SafetyProfile["name"], PlacementProfile>> =
  Object.freeze({
    strict: STRICT_PLACEMENT,
    balanced: BALANCED_PLACEMENT,
    trusted: TRUSTED_PLACEMENT,
  });

/** Resolve a placement profile by name; defaults to the safest (`strict`) for an unknown name. */
export function resolvePlacementProfile(name: string): PlacementProfile {
  return PLACEMENT_PROFILES[name as SafetyProfile["name"]] ?? STRICT_PLACEMENT;
}

/**
 * Verify the placement invariants (asserted in tests, FR-010/017, edge case "over-trust"):
 *  1. every built-in profile DENIES client execution (FR-010);
 *  2. no `allowedExecutionProfiles` names an iframe boundary (unrepresentable in the type, FR-017);
 *  3. `placementFloor` is the SAME shared frozen floor across strict/balanced/trusted (FR-015/017).
 * Returns the list of violations (empty ⇒ invariant holds). Pure, no throw.
 */
export function assertPlacementInvariants(): string[] {
  const violations: string[] = [];
  for (const p of [STRICT_PLACEMENT, BALANCED_PLACEMENT, TRUSTED_PLACEMENT]) {
    // Self-check over the FROZEN built-in placement profiles, which ARE consistent (the suite asserts
    // assertPlacementInvariants() returns []). The violation-push arms are unreachable with the
    // module-constant inputs — guards against a future profile edit; v8-ignored.
    /* v8 ignore start */
    if (p.clientExecution !== "deny") {
      violations.push(`${p.name}: built-in profile must default clientExecution: 'deny'`);
    }
    if (p.placementFloor !== PLACEMENT_FLOOR) {
      violations.push(`${p.name}: placementFloor is not the shared frozen floor`);
    }
    // `sandbox-iframe` is unrepresentable in ExecutionProfileName, so the type already bars it;
    // this guards against a future widening of the union.
    if ((p.allowedExecutionProfiles as readonly string[]).includes("sandbox-iframe")) {
      violations.push(`${p.name}: allowedExecutionProfiles must not name an iframe boundary`);
    }
    /* v8 ignore stop */
  }
  return violations;
}
