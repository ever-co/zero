/**
 * @ever-zero/deploy-vercel — deploy-time incompatibility guards (NFR-008, Appendix L.5).
 *
 * These MUST fail loudly, never silently:
 *  - the Nitro `bun` preset is rejected on the `vercel` target ("use Vercel's own path"); and
 *  - an unknown/ambiguous target token surfaces a clear error naming the first-party targets.
 *
 * Vercel is a non-edge Fluid-Compute (full-Node) target, so the WASM-fallback guard is a no-op
 * here (it only bites Workers/edge targets); it is implemented for contract completeness and to
 * keep the `DeployGuards` shape honoured. (contract `DeployGuards`, deploy-cli-surface.md "Guards".)
 */

import type { DeployGuards, DeployPreset } from "./contract.js";

/** The first-party targets we name in a "no/unknown target" error (data-model, acceptance #1). */
export const FIRST_PARTY_TARGETS = ["node", "vercel", "cloudflare"] as const;

/** This package's target token. */
export const VERCEL_TARGET = "vercel";

/** A clear, attributable deploy guard failure (no silent failure — spec edge case). */
export class DeployGuardError extends Error {
  override readonly name = "DeployGuardError";
  constructor(message: string) {
    super(message);
  }
}

/**
 * Reject `bun` on `vercel` (Appendix L.5). Any other preset is allowed on Vercel — the site is
 * built on Node and run on Fluid Compute regardless of the requested standalone preset.
 */
export function assertPresetAllowed(target: string, preset: DeployPreset): void {
  if (target === VERCEL_TARGET && preset === "bun") {
    throw new DeployGuardError(
      `The Nitro 'bun' preset cannot be used with the 'vercel' target — use Vercel's own path ` +
        `(Build Output API + Fluid Compute) instead. (Appendix L.5, NFR-008)`,
    );
  }
}

/**
 * Vercel runs full Node on Fluid Compute, so any NAPI dependency loads natively — there is no
 * Workers/edge constraint to satisfy. This guard never throws for Vercel; it exists so the
 * `DeployGuards` contract is fully implemented and so a mis-targeted call is still well-defined.
 */
export function assertNativeBinaryServable(target: string, _dep: string): void {
  // TODO(M3): if a future Vercel edge-function path is added, mirror the deploy-cloudflare
  // WASM-fallback check here. For the Fluid-Compute (full-Node) path this is intentionally a no-op.
  if (target !== VERCEL_TARGET) {
    throw new DeployGuardError(
      `assertNativeBinaryServable: '${target}' is not the vercel target; this guard only governs ` +
        `the vercel deploy path.`,
    );
  }
}

/** Assert the resolved token is the one this plugin serves; name the alternatives on mismatch. */
export function assertKnownTarget(target: string): void {
  if (target !== VERCEL_TARGET) {
    throw new DeployGuardError(
      `Unknown or ambiguous deploy target '${target}'. @ever-zero/deploy-vercel serves '${VERCEL_TARGET}'. ` +
        `Available first-party targets: ${FIRST_PARTY_TARGETS.join(", ")}. (spec edge case)`,
    );
  }
}

/** The full `DeployGuards` surface, for callers that want the object form (contract parity). */
export const vercelGuards: DeployGuards = {
  assertPresetAllowed,
  assertNativeBinaryServable,
};
