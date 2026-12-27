/**
 * DurableRegistry — the booted durable-execution seam handle (055-durable-execution-providers,
 * FR-003/FR-005; NFR-007/NFR-008).
 *
 * Holds the SINGLE winning `DurableExecutionProvider` the `resolve` phase decided (see
 * ../lifecycle/resolve-durable.ts) and exposes the four seam methods — `start`/`status`/`attach`/
 * `end` — so hosts (the CLI, `0 ui`, a hosted wrapper) drive durable jobs through the ONE booted
 * winner and the request path never re-decides (NFR-008, Principle 4/9; the durable job is the
 * EXCEPTION path — re-bake/console — never the request hot path).
 *
 * Kind honesty is enforced HERE in one place (FR-002): a `start` whose `kind` the winner does not
 * advertise throws the typed `UnsupportedDurableJobKindError` — reported, never silently no-oped.
 *
 * Request-boundary discipline (NFR-007, I6): this registry adds NO timeout, NO idle-teardown, and
 * NO request-scoped lifetime around the provider — a handle keeps reporting `running`/`starting`
 * across any request/HTTP boundary, and `ended` requires an explicit `end(id, reason)` or a real
 * terminal job state inside the provider. A job that ends only because a request timed out is a
 * defect of the PROVIDER, never a behavior this registry introduces.
 *
 * TODO(055 CL-3/CL-4): re-attach/fan-out + idle/teardown policy are the provider's (shipped
 *   defaults: shared in-process fan-out; no automatic teardown); routed to Governance.
 *
 * DEFERRED (055 in-repo consumer — honest scope note): this registry is BOOTED (constructed on
 *   `ResolvedRuntime.durable`; the CLI injects the creds-free `process` provider) and the `runner:`
 *   selection resolves a winner, but NO in-repo OSS caller yet drives `start`/`attach`/`end` — the
 *   `0 ui` console still drives its own PTY spawner directly, and the 031 re-bake path does not yet
 *   start a `kind:'rebake'` `DurableJobSpec`. The REAL first consumer is the hosted platform's wrap
 *   (the hosted console/rebake runner), which IS wired through this seam; rewiring the OSS `0 ui`
 *   console PTY through the durable registry is intentionally NOT done here to avoid regressing the
 *   stable console suite. Selecting `runner: rivet`/`runner: temporal` in ever.yml therefore
 *   resolves the winner correctly but changes nothing observable in the OSS CLI until that consumer
 *   lands. Tracked in docs/specs/055-durable-execution-providers/{spec,tasks}.md.
 *
 * @ever-zero/kernel · packages/kernel/src/registry/durable-registry.ts
 */

import {
  assertSupportedDurableKind,
  durableRunnerStatusOf,
  type DurableChannel,
  type DurableEndedReason,
  type DurableExecutionProvider,
  type DurableJobHandle,
  type DurableJobSpec,
  type DurableRunnerStatus,
} from '@ever-zero/core';
import type { DurableProviderSource } from '../lifecycle/resolve-durable.js';

/** The booted durable seam a host reads off `ResolvedRuntime.durable` (055 FR-001/FR-005). */
export class DurableRegistry {
  /** The single active provider (the boot winner). Exposed for hosts/pages that introspect. */
  readonly provider: DurableExecutionProvider;
  /** Which rung of the resolve chain won (diagnostics + honest reporting). */
  readonly source: DurableProviderSource;
  /** The `runner:` selection value, when one was declared in ever.yml. */
  readonly selected?: string;

  constructor(provider: DurableExecutionProvider, source: DurableProviderSource, selected?: string) {
    this.provider = provider;
    this.source = source;
    if (selected !== undefined) this.selected = selected;
  }

  /** Start a durable job on the booted winner. Kind honesty enforced (FR-002). */
  async start(spec: DurableJobSpec): Promise<DurableJobHandle> {
    // async so the typed unsupported-kind failure is a REJECTION (uniform with provider failures).
    assertSupportedDurableKind(this.provider, spec.kind);
    return this.provider.start(spec);
  }

  /** Content-free lifecycle bookkeeping (FR-004); survives request boundaries (NFR-007). */
  status(id: string): Promise<DurableJobHandle> {
    return this.provider.status(id);
  }

  /** Attach the bidirectional byte/event channel (FR-007) — a pipe, never a relay URL (NFR-001). */
  attach(id: string): Promise<DurableChannel> {
    return this.provider.attach(id);
  }

  /** End a job explicitly (FR-004). Idempotent at the provider. */
  end(id: string, reason: DurableEndedReason): Promise<void> {
    return this.provider.end(id, reason);
  }

  /**
   * The value-free status descriptor for the 048 "Durable runner" page / `0` verbs (FR-013,
   * NFR-006 — carries the runner token + kinds + creds-free flag; never a secret value).
   */
  runnerStatus(endpointLabel?: string): DurableRunnerStatus {
    return durableRunnerStatusOf(this.provider, endpointLabel);
  }
}
