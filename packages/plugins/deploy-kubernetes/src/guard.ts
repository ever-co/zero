/**
 * @ever-zero/deploy-kubernetes — deploy-time incompatibility guards (NFR-008).
 *
 * These MUST fail loudly, never silently: an unknown/ambiguous target token surfaces a clear error
 * naming this target, and a disallowed preset is rejected. Kubernetes runs the standalone Nitro
 * `node-server` bundle inside a CONTAINER (a Deployment behind an Ingress), so any preset that
 * produces that long-running server bundle is allowed; the only rejected preset is one that cannot be
 * containerised as a long-running Node server (`deno-deploy`, an edge target).
 *
 * BYO-k8s NOTE: this is a BRING-YOUR-OWN cluster target — the customer supplies their cluster via the
 * `KUBECONFIG` secret (by NAME). The platform never adds the compute markup on BYO infra; it adds
 * only the thin control-plane fee (Platform-side, pricing Phase 6). The framework plugin itself is
 * pure deploy mechanics + the honesty rule — no billing.
 */

import type { DeployGuards, DeployPreset } from "@ever-zero/core";

/** This package's target token. BYO-k8s is its own target (not a public-cloud token). */
export const KUBERNETES_TARGET = "kubernetes";
/** The cloud/k8s targets we name in an "unknown target" error (the cloud family + BYO-k8s). */
export const CLOUD_TARGETS = ["aws", "azure", "digitalocean", "kubernetes"] as const;

/** A clear, attributable deploy guard failure (no silent failure). */
export class DeployGuardError extends Error {
  override readonly name = "DeployGuardError";
  constructor(message: string) {
    super(message);
  }
}

/**
 * The container image runs a long-running Node server in a Deployment, so the `deno-deploy` (edge,
 * non-container) preset cannot be containerised here — reject it loudly. `node-server`/`bun`/
 * `deno-server` all produce a runnable long-running server bundle and are allowed.
 */
export function assertPresetAllowed(target: string, preset: DeployPreset): void {
  if (target === KUBERNETES_TARGET && preset === "deno-deploy") {
    throw new DeployGuardError(
      `The Nitro 'deno-deploy' preset cannot be used with the 'kubernetes' container target — it ` +
        `targets Deno Deploy's edge, not a long-running container in a Deployment. Use ` +
        `'node-server'/'bun'/'deno-server'. (NFR-008)`,
    );
  }
}

/** Kubernetes runs full Node in a container — no Workers/edge WASM-fallback constraint. */
export function assertNativeBinaryServable(target: string, _dep: string): void {
  if (target !== KUBERNETES_TARGET) {
    throw new DeployGuardError(
      `assertNativeBinaryServable: '${target}' is not the kubernetes target; this guard only ` +
        `governs the kubernetes deploy path.`,
    );
  }
}

/** Assert the resolved token is the one this plugin serves; name the alternatives on mismatch. */
export function assertKnownTarget(target: string): void {
  if (target !== KUBERNETES_TARGET) {
    throw new DeployGuardError(
      `Unknown or ambiguous deploy target '${target}'. @ever-zero/deploy-kubernetes serves ` +
        `'${KUBERNETES_TARGET}'. Available cloud/k8s targets: ${CLOUD_TARGETS.join(", ")}.`,
    );
  }
}

/** The full `DeployGuards` surface, for callers that want the object form (contract parity). */
export const kubernetesGuards: DeployGuards = {
  assertPresetAllowed,
  assertNativeBinaryServable,
};
