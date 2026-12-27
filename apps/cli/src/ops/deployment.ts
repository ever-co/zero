/**
 * ops/deployment — the canonical persisted `Deployment` model helpers (049-deployments).
 *
 * The `Deployment` SHAPE (the additive union of `ImmutableRender` + `DeployResult`/
 * `DeployProvisioning` + the NEW lifecycle) lives in ./contracts.ts (the vendored 049 contract,
 * FR-001). This module owns the model INVARIANTS the store + chokepoint wrap enforce:
 *
 *   - TWO-AXES (FR-008): `status` (build lifecycle) and `provisioning`
 *     (url knowledge) are independent — `ready` + `pending`-url is a first-class valid row.
 *   - HONESTY (NFR-006, Principle 11): a `url` is present ONLY when `provisioning` says
 *     `provisioned` (or provisioning is untracked); a fabricated url is rejected at construction.
 *   - STICKY-TERMINAL (FR-020): once `status ∈ {ready, error, canceled}` a later update never
 *     regresses it to `queued`/`building`; `readyAt` present ⇒ the deployment reached `ready`.
 *   - ID-DISTINCT (FR-002): a deployment id is its OWN opaque id (1 render : N deployments);
 *     `mintDeploymentId` never mints `render.id`.
 *
 * Grounding: design §62 (immutable renders, promote/rollback), §32 Table 15, §70.1; spec 049
 * FR-001/FR-002/FR-008/FR-019/FR-020, NFR-006. Constitution Principles 1, 3, 11.
 */

import { randomUUID } from "node:crypto";
import type {
  Deployment,
  DeploymentStatus,
  DeploymentUpdate,
  TerminalDeploymentStatus,
} from "./contracts.js";
import { TERMINAL_DEPLOYMENT_STATUSES } from "./contracts.js";

export { TERMINAL_DEPLOYMENT_STATUSES };
export type {
  Deployment,
  DeploymentStatus,
  DeploymentUpdate,
  TerminalDeploymentStatus,
} from "./contracts.js";

/** Raised when a deployment id is unknown/pruned — `get` NEVER fabricates a record (NFR-006). */
export class DeploymentNotFoundError extends Error {
  readonly code = "deployment-not-found" as const;
  constructor(readonly deploymentId: string) {
    super(
      `Deployment "${deploymentId}" is not recorded (unknown or pruned). ` +
        `The store never fabricates a record (049 NFR-006).`,
    );
    this.name = "DeploymentNotFoundError";
  }
}

/** Raised when a row/update would violate the honesty rule (a fabricated url — NFR-006). */
export class DishonestDeploymentError extends Error {
  readonly code = "dishonest-deployment" as const;
  constructor(detail: string) {
    super(`Refusing a dishonest Deployment row: ${detail} (049 NFR-006, Principle 11).`);
    this.name = "DishonestDeploymentError";
  }
}

/** Is `status` one of the STICKY terminal lifecycle states (`ready`/`error`/`canceled`)? */
export function isTerminalDeploymentStatus(
  status: DeploymentStatus,
): status is TerminalDeploymentStatus {
  return (TERMINAL_DEPLOYMENT_STATUSES as readonly string[]).includes(status);
}

/**
 * Mint a deployment's OWN opaque id (FR-002): `dpl_<uuid>` — structurally distinct from a render id,
 * so a re-ship of the same render is a NEW deployment row (1 render : N deployments) and no caller
 * can accidentally treat `id === render.id` as a contract guarantee.
 */
export function mintDeploymentId(): string {
  return `dpl_${randomUUID()}`;
}

/**
 * Assert the HONESTY invariant on a row (NFR-006): when `provisioning` reports the url as NOT yet
 * known (`pending`), the row MUST NOT carry a `url` — an unknown URL is a typed pending state, never
 * a fabricated link. (A row with `provisioning` untracked MAY carry a url the target returned —
 * the target's own report is the source of truth.) Throws {@link DishonestDeploymentError}.
 */
export function assertHonestDeployment(d: Deployment): void {
  if (d.provisioning?.status === "pending" && d.url !== undefined) {
    throw new DishonestDeploymentError(
      `url "${d.url}" present while provisioning is pending (${d.provisioning.reason})`,
    );
  }
  if (d.readyAt !== undefined && d.status !== "ready" && !isTerminalDeploymentStatus(d.status)) {
    // `readyAt` may only exist once the deployment reached `ready` at least once (FR-020 / I7);
    // a later terminal transition (e.g. canceled after ready) keeps the timestamp.
    throw new DishonestDeploymentError(
      `readyAt "${d.readyAt}" present while status is non-terminal "${d.status}"`,
    );
  }
}

/**
 * Apply a partial lifecycle update to a row, enforcing STICKY-TERMINAL (FR-020) + HONESTY
 * (NFR-006). Pure: returns a NEW row, never mutates. A terminal `status` never regresses to
 * `queued`/`building` (the update's other fields still apply — e.g. a late-learned url); a
 * transition to `ready` stamps `readyAt` when the update carries one.
 */
export function applyDeploymentUpdate(row: Deployment, update: DeploymentUpdate): Deployment {
  // Sticky-terminal: once ready/error/canceled, a later `queued`/`building` MUST NOT regress it.
  const regresses =
    update.status !== undefined &&
    isTerminalDeploymentStatus(row.status) &&
    (update.status === "queued" || update.status === "building");
  const nextStatus = regresses || update.status === undefined ? row.status : update.status;

  const next: Deployment = {
    ...row,
    status: nextStatus,
    ...(update.url !== undefined ? { url: update.url } : {}),
    ...(update.provisioning !== undefined ? { provisioning: update.provisioning } : {}),
    ...(update.readyAt !== undefined ? { readyAt: update.readyAt } : {}),
    ...(update.aliasedAs !== undefined ? { aliasedAs: update.aliasedAs } : {}),
  };
  assertHonestDeployment(next);
  return next;
}
