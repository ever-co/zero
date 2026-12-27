/**
 * Execute a `server-sandbox` PlacementDecision through the boot-resolved provider (054, FR-002/FR-003;
 * Acceptance Scenario 3). The PRODUCTION call site the audit flagged as missing: `decide(...)` can
 * return `{ placement: 'server-sandbox', ... }` (heavy/untrusted server run, FR-005), but nothing in
 * the request pipeline took that decision, obtained the ONE boot-resolved `SandboxProvider`
 * (`runtime.sandbox.provider`), and actually ran the cleared GatePass inside it — the seam
 * (boot-resolve + degrade policy + AgentOS host) was only proven in isolation.
 *
 * {@link executeServerSandboxDecision} closes that: given a `server-sandbox` decision, the executable
 * gate-cleared artifact (the `@ever-zero/core` `GatePass` the heal loop holds), the boot-resolved provider,
 * and the run options, it runs `runWithDegrade(provider, cleared, opts)` — the SAME degrade policy the
 * kernel exposes — so a provisioned backend executes the CLEARED artifact and
 * a selected-but-unprovisioned backend degrades to the OSS `node:vm` floor with an honest
 * `degradedTo: 'node:vm'` marker (never a faked `{ ok: true }`; FR-003, Principle 6, NFR-009).
 *
 * Placement changes WHERE cleared output runs, never WHAT it produces (FR-019, P3). This module is
 * ADDITIVE: it consumes an existing `PlacementDecision` + the existing kernel degrade policy; it adds
 * no new token/seam and edits nothing existing.
 *
 * @ever-zero/runtime · packages/runtime/src/placement/execute-server-sandbox.ts
 */

import { createSandboxDegradePolicy } from '@ever-zero/kernel';
import type {
  SandboxDegradePolicy,
  SandboxRunOptions,
  DegradableSandboxResult,
  ClearedArtifactJs,
} from '@ever-zero/kernel';
// The provider + the executable cleared artifact are the `@ever-zero/core` policy seam shapes (the degrade
// policy runs over `@ever-zero/core`'s `GatePass`, distinct from placement's local decision `GatePass`).
import type { SandboxProvider, GatePass as CoreGatePass } from '@ever-zero/core';
import type { PlacementDecision } from './contracts.js';

/** The inputs the request pipeline hands the server-sandbox executor. */
export interface ExecuteServerSandboxInit {
  /** The placement decision — MUST be a `server-sandbox` placement (asserted; FR-005). */
  readonly decision: PlacementDecision;
  /**
   * The gate-cleared artifact to RUN — the `@ever-zero/core` `GatePass` the heal loop holds (its pinned SRI
   * manifest proves the §58 gate cleared). This is the executable input the degrade policy runs; it is
   * distinct from `decision.cleared`, the placement module's local decision-provenance shape.
   */
  readonly cleared: CoreGatePass;
  /** The ONE boot-resolved active provider (`runtime.sandbox.provider`) — never re-resolved (NFR-008). */
  readonly provider: SandboxProvider;
  /** Egress allow-list + hard timeout + optional resource limits for the run (the @ever-zero/core seam). */
  readonly runOptions: SandboxRunOptions;
  /**
   * The degrade policy to run through. DEFAULT: a fresh {@link createSandboxDegradePolicy} (optionally
   * threaded with the same cleared-artifact accessor the resolver used, so a degrade to `node:vm` ALSO
   * executes the cleared artifact). A caller MAY inject a shared policy instance.
   */
  readonly policy?: SandboxDegradePolicy;
  /** The heal-loop GatePass→compiled-JS accessor to thread into the degrade floor (I12; optional). */
  readonly clearedJs?: ClearedArtifactJs;
}

/** Raised when {@link executeServerSandboxDecision} is handed a non-server-sandbox placement. */
export class NotAServerSandboxPlacementError extends Error {
  readonly placement: PlacementDecision['placement'];
  constructor(placement: PlacementDecision['placement']) {
    super(
      `executeServerSandboxDecision expects a 'server-sandbox' placement, got '${placement}'. ` +
        `Only a heavy/untrusted server run (decide(...).placement === 'server-sandbox') executes here.`,
    );
    this.name = 'NotAServerSandboxPlacementError';
    this.placement = placement;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Run the cleared GatePass carried by a `server-sandbox` PlacementDecision inside the boot-resolved
 * provider, via the degrade policy (FR-002/FR-003; Acceptance Scenario 3). Returns the
 * {@link DegradableSandboxResult}: `degradedTo` is present iff the selected backend was unprovisioned
 * and the run fell back to the OSS `node:vm` floor — the caller is always honest about WHICH backend
 * executed (never a fabricated success; NFR-009).
 */
export async function executeServerSandboxDecision(
  init: ExecuteServerSandboxInit,
): Promise<DegradableSandboxResult> {
  if (init.decision.placement !== 'server-sandbox') {
    throw new NotAServerSandboxPlacementError(init.decision.placement);
  }
  const policy =
    init.policy ??
    createSandboxDegradePolicy(init.clearedJs !== undefined ? { clearedJs: init.clearedJs } : {});
  return policy.runWithDegrade(init.provider, init.cleared, init.runOptions);
}
