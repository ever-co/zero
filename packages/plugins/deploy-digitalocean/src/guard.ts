/**
 * @ever-zero/deploy-digitalocean — deploy-time incompatibility guards (NFR-008).
 *
 * These MUST fail loudly, never silently: an unknown/ambiguous target token surfaces a clear error
 * naming this target, and a disallowed preset is rejected. DigitalOcean runs the standalone Nitro
 * `node-server` bundle inside a container, so any preset that produces that bundle is allowed; the
 * only rejected preset is one that cannot be containerised as a long-running Node server.
 */

import type { DeployGuards, DeployPreset } from "@ever-zero/core";

/** This package's target token + the cloud targets we name in an "unknown target" error. */
export const DIGITALOCEAN_TARGET = "digitalocean";
export const CLOUD_TARGETS = ["aws", "azure", "digitalocean"] as const;

/** A clear, attributable deploy guard failure (no silent failure). */
export class DeployGuardError extends Error {
  override readonly name = "DeployGuardError";
  constructor(message: string) {
    super(message);
  }
}

/**
 * The container image runs a long-running Node server, so the `deno-deploy` (edge, non-container)
 * preset cannot be containerised here — reject it loudly. `node-server`/`bun`/`deno-server` all
 * produce a runnable long-running server bundle and are allowed.
 */
export function assertPresetAllowed(target: string, preset: DeployPreset): void {
  if (target === DIGITALOCEAN_TARGET && preset === "deno-deploy") {
    throw new DeployGuardError(
      `The Nitro 'deno-deploy' preset cannot be used with the 'digitalocean' container target — it ` +
        `targets Deno Deploy's edge, not a long-running container. Use 'node-server'/'bun'/'deno-server'. (NFR-008)`,
    );
  }
}

/** DigitalOcean runs full Node in a container — no Workers/edge WASM-fallback constraint. */
export function assertNativeBinaryServable(target: string, _dep: string): void {
  if (target !== DIGITALOCEAN_TARGET) {
    throw new DeployGuardError(
      `assertNativeBinaryServable: '${target}' is not the digitalocean target; this guard only ` +
        `governs the digitalocean deploy path.`,
    );
  }
}

/** Assert the resolved token is the one this plugin serves; name the alternatives on mismatch. */
export function assertKnownTarget(target: string): void {
  if (target !== DIGITALOCEAN_TARGET) {
    throw new DeployGuardError(
      `Unknown or ambiguous deploy target '${target}'. @ever-zero/deploy-digitalocean serves ` +
        `'${DIGITALOCEAN_TARGET}'. Available cloud targets: ${CLOUD_TARGETS.join(", ")}.`,
    );
  }
}

/** The full `DeployGuards` surface, for callers that want the object form (contract parity). */
export const digitalOceanGuards: DeployGuards = {
  assertPresetAllowed,
  assertNativeBinaryServable,
};
