/**
 * DurableRunnerStatus — the VALUE-FREE descriptor of the active durable backend (055, FR-013).
 * @ever-zero/core · packages/core/src/durable/durable-status.ts
 *
 * Feature 055-durable-execution-providers. FR-013 (a small read-only status surface MAY be
 * contributed via 048's `UiSurfacePoint`, resolving its provider through `PageContext.resolve`),
 * NFR-006 (secrets by name — NEVER a secret value, an endpoint credential, or a token in this
 * model, in logs, or on the page). Constitution P9.
 *
 * Carries the runner token + the supported kinds + a creds-free flag + an optional NON-SECRET
 * endpoint label. With no provider bound, a consuming page degrades to 048's honest empty state
 * (the shipped CL-6 default copy) — never a hard "not provisioned" error.
 */

import {
  DEFAULT_DURABLE_RUNNER,
  isOptInDurableRunner,
  type DurableExecutionProvider,
  type DurableJobKind,
  type DurableRunnerToken,
} from "./durable-execution.js";

/** A small, value-free descriptor of the ACTIVE durable backend (FR-013, NFR-006). */
export interface DurableRunnerStatus {
  /** The active runner token (e.g. `'process'`, or an opt-in provider's own token). */
  readonly runner: DurableRunnerToken;
  /** Whether the active runner is the creds-free default (`true` for `process`). */
  readonly credsFree: boolean;
  /** The job kinds the active runner hosts (FR-002). */
  readonly kinds: readonly DurableJobKind[];
  /** Non-secret, addressable endpoint label (e.g. `'in-process'` or a host) — NEVER a credential. */
  readonly endpointLabel?: string;
}

/** The default endpoint label of the creds-free local runner (no socket — an in-process pipe). */
export const IN_PROCESS_ENDPOINT_LABEL = "in-process";

/**
 * The shipped CL-6 provisional default for the 048 page's `table.emptyText` when NO provider is
 * bound (routed to Governance — a ruling changes this constant without changing callers).
 */
export const DURABLE_STATUS_EMPTY_TEXT =
  "no durable backend resolved — `process` default in use";

/**
 * Project a provider into its value-free status (FR-013). Reads ONLY the token + kinds — no
 * credential, no endpoint value, nothing resolvable to a secret crosses this boundary (NFR-006).
 * `endpointLabel` must already be a NON-SECRET label (the caller's non-secret config, e.g. a
 * `ever.yml` endpoint host); the creds-free default labels itself `'in-process'`.
 */
export function durableRunnerStatusOf(
  provider: Pick<DurableExecutionProvider, "runner" | "kinds">,
  endpointLabel?: string,
): DurableRunnerStatus {
  const label =
    endpointLabel ?? (provider.runner === DEFAULT_DURABLE_RUNNER ? IN_PROCESS_ENDPOINT_LABEL : undefined);
  return {
    runner: provider.runner,
    credsFree: !isOptInDurableRunner(provider.runner),
    kinds: [...provider.kinds],
    ...(label !== undefined ? { endpointLabel: label } : {}),
  };
}
