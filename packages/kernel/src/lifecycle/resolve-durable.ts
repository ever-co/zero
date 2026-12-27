/**
 * Resolve-once-at-boot of the DURABLE-EXECUTION seam (055-durable-execution-providers,
 * FR-001/FR-005/FR-006/FR-014; NFR-005/NFR-008).
 *
 * Runs at the kernel `resolve` phase, AFTER providers resolve (the generic first/bail pass has
 * already bound the `runner:`-layer winner into the registry — or thrown PROVIDER_UNRESOLVED for
 * a selected-but-missing backend, the FR-014 typed selection error). Decides the SINGLE active
 * `DurableExecutionProviderRef` (`'ever.durable-execution'`) provider for this environment with
 * the strict fallback chain (mirrors ./resolve-secrets.ts):
 *
 *   1. the plugin bound to `DurableExecutionProviderRef` in the registry (a `runner:` selection,
 *      or the sole installed backend — one winner per ref, FR-005), else
 *   2. `KernelOptions.durableProvider`  (the host-injected `process` runner — e.g. the CLI's
 *      child-process-backed @ever-zero/runtime runner), else
 *   3. `createInProcessDurableProvider()`  (the creds-free in-memory `process` floor, @ever-zero/core).
 *
 * With no plugin bound and no option passed, durable jobs run IN-PROCESS with ZERO credentials —
 * the OSS-only creds-free default (FR-006, NFR-005). The winner is resolved ONCE here; the request
 * path never re-resolves (NFR-008, Principle 4/9 — the durable job is the EXCEPTION path, never
 * the request hot path). A `runner:` selection that no bound plugin answers fails LOUD with the
 * typed PROVIDER_UNRESOLVED selection error naming the missing selection (FR-014 / CL-1 shipped
 * default: hard fail, NEVER a silent `process` fallback — the decision is encoded HERE, behind
 * this seam, so a Governance ruling changes it without changing callers).
 *
 * TODO(055 CL-1): hard-fail vs fall-back-with-a-warning for a selected-but-missing runner is an
 *   open clarification routed to Governance; the shipped default is the hard, typed error below.
 *
 * @ever-zero/kernel · packages/kernel/src/lifecycle/resolve-durable.ts
 */

import { DurableExecutionProviderRef } from '@ever-zero/plugin';
import {
  createInProcessDurableProvider,
  DURABLE_EXECUTION_TOKEN_ID,
  type DurableExecutionProvider,
} from '@ever-zero/core';
import type { ProviderRef } from '../registry/token.js';
import type { Registry } from '../registry/registry.js';
import type { Selection } from '../config/select.js';
import { providerUnresolved } from '../errors.js';

/** The `ever.yml` selection LAYER key for the durable backend (`runner: <id>`). */
export const RUNNER_SELECTION_LAYER = 'runner';

// Re-export the stable token id so hosts import ONE surface (mirrors SECRETS_PROVIDER_TOKEN_ID).
export { DURABLE_EXECUTION_TOKEN_ID };

/** Where the active durable backend came from (diagnostics + the CLI's honest reporting). */
export type DurableProviderSource = 'plugin' | 'options' | 'process-default';

/** The boot-resolved durable seam: the ONE active provider + its provenance (055 FR-001/FR-005). */
export interface DurableResolution {
  /** The single active durable backend every start/status/attach/end routes through post-boot. */
  readonly provider: DurableExecutionProvider;
  /** Which rung of the chain won: a plugin, the host option, or the creds-free in-process floor. */
  readonly source: DurableProviderSource;
  /** The `runner:` selection value, when one was declared in ever.yml. */
  readonly selected?: string;
}

/** Inputs the kernel hands {@link resolveDurable} once at boot. */
export interface ResolveDurableInit {
  /** The registry the resolve phase already populated (the selected winner is bound in it). */
  readonly registry: Registry;
  /** The normalized ever.yml selection surface (reads the `runner:` layer only here). */
  readonly selection: Selection;
  /** The host-injected `process` runner (`KernelOptions.durableProvider`), if any. */
  readonly optionsProvider?: DurableExecutionProvider;
}

/**
 * Resolve the single active durable backend ONCE (055 FR-001): registry winner > host option >
 * the creds-free in-process `process` floor. A `runner:` selection that no bound plugin answers
 * produces the clear, typed PROVIDER_UNRESOLVED selection error naming the missing selection
 * (FR-014 — hard fail, never a silent `process` fallback; the generic provider pass normally
 * throws this first, so this check is the defensive twin for direct callers).
 */
export function resolveDurable(init: ResolveDurableInit): DurableResolution {
  const selected = init.selection.selectedFor(RUNNER_SELECTION_LAYER);
  // The plugin token brand and the kernel registry brand are structurally the same `{ id }`
  // carrier (the same bridge resolve-secrets.ts uses for SecretsProviderRef).
  const ref = DurableExecutionProviderRef as unknown as ProviderRef<DurableExecutionProvider>;
  const winner = init.registry.tryResolve<DurableExecutionProvider>(ref);
  if (winner !== undefined) {
    return {
      provider: winner,
      source: 'plugin',
      ...(selected !== undefined ? { selected } : {}),
    };
  }
  if (selected !== undefined) {
    // Selected but unbound — fail loud with the typed selection error (FR-014, CL-1); NEVER
    // silently fall back to `process` when the operator explicitly picked a backend.
    throw providerUnresolved(DURABLE_EXECUTION_TOKEN_ID, selected);
  }
  if (init.optionsProvider !== undefined) {
    return { provider: init.optionsProvider, source: 'options' };
  }
  // FR-006 — the creds-free in-process floor: durable jobs run with ZERO credentials, zero config.
  return { provider: createInProcessDurableProvider(), source: 'process-default' };
}
