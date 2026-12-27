/**
 * Resolve-once-at-boot of the ACTIVE SERVER-SANDBOX seam (054-server-sandbox-providers,
 * FR-001/FR-002/FR-003/FR-005/FR-006, NFR-003/NFR-008/NFR-009).
 *
 * Runs at the kernel `resolve` phase, AFTER providers resolve (the generic first/bail pass has
 * already bound the `sandbox:`-layer winner into the registry — or thrown PROVIDER_UNRESOLVED for
 * a selected-but-missing backend). Decides the SINGLE active `SandboxProviderRef`
 * (`'ever.sandbox'`) provider for this environment with the strict fallback chain (mirrors
 * ./resolve-secrets.ts / ./resolve-runtime.ts):
 *
 *   1. the plugin bound to `SandboxProviderRef` in the registry   (a `sandbox:` selection, or the
 *      sole installed backend — one winner per ref, FR-005), else
 *   2. `KernelOptions.sandboxProvider`                             (the host/placement-injected
 *      default — today's implicit placement-chain selection), else
 *   3. `createDefaultSandboxProvider(clearedJs)`                   (the LOCKED OSS `node:vm` floor,
 *      OSS-only-defaults — byte-for-byte today's default, FR-001).
 *
 * THE CLEARED-ARTIFACT ACCESSOR IS THREADED HERE, ONCE (contract I12 — the P2 fix): the resolver
 * takes the heal loop's GatePass→compiled-JS accessor (`clearedJs`) and hands it to the WINNING
 * provider — `createDefaultSandboxProvider(clearedJs)` for the floor, and the OPTIONAL structural
 * `withClearedJs(clearedJs)` seam for a plugin/option winner (the AgentOS provider implements it
 * over its `codeFor` option) — so a provisioned run executes the CLEARED artifact's compiled JS,
 * never the `() => ''` empty-program default. Threaded once at boot; the request path never
 * re-resolves (NFR-008).
 *
 * DEGRADE, NEVER FAKE (FR-003, NFR-009; clarification — shipped provisional default, routed to
 * Governance): when the SELECTED provider's `run` throws the run-time
 * `SandboxNotProvisionedError`, {@link createSandboxDegradePolicy}'s `runWithDegrade` falls back
 * to the OSS `node:vm` floor AND marks the result `degradedTo: 'node:vm'` so the caller sees
 * WHICH backend actually executed — the seam never fakes an `{ ok: true }` for a run that did not
 * happen (Principle 6).
 *
 * MISSING-PLUGIN BOOT ERROR (FR-006; clarification — hard-fail, routed to Governance): a
 * `sandbox: <id>` selection that no bound plugin answers throws the typed
 * {@link SandboxSelectionError} naming the missing plugin (`@ever-zero/plugin-sandbox-<id>`) — DISTINCT
 * from the run-time `SandboxNotProvisionedError`. At REAL boot the generic provider pass throws
 * PROVIDER_UNRESOLVED first (the 051 FR-018 twin); this check is the defensive twin for direct
 * callers.
 *
 * @ever-zero/kernel · packages/kernel/src/lifecycle/resolve-sandbox.ts
 */

import { SandboxProviderRef } from '@ever-zero/plugin';
import { createDefaultSandboxProvider } from '@ever-zero/core';
import type {
  GatePass,
  Host,
  SandboxLimits,
  SandboxProvider,
  ServerSandbox,
  ServerSandboxBackend,
  ServerSandboxResult,
} from '@ever-zero/core';
import type { ProviderRef } from '../registry/token.js';
import type { Registry } from '../registry/registry.js';
import type { Selection } from '../config/select.js';

/** The `ever.yml` selection LAYER key for the active server-sandbox backend (`sandbox: <id>`). */
export const SANDBOX_SELECTION_LAYER = 'sandbox';

/** The stable token id of the active-provider seam (mirrors `SandboxProviderRef.id`). */
export const SANDBOX_PROVIDER_TOKEN_ID = 'ever.sandbox';

/**
 * The GatePass → compiled-JS accessor the resolver threads into whichever provider wins (contract
 * `ClearedArtifactJs`): the GatePass carries the pinned SRI manifest, NOT the source, so the host
 * needs this function to obtain the cleared artifact's post-transpile JS (the heal loop holds it).
 * Omitting it leaves the floor running `() => ''` (a no-op liveness/teardown probe).
 */
export type ClearedArtifactJs = (cleared: GatePass) => string;

/**
 * The OPTIONAL structural threading seam a plugin-bound `SandboxProvider` MAY expose so the boot
 * resolver can hand it the cleared-artifact accessor (contract I12). The AgentOS provider
 * implements it over its `codeFor` construction option; a provider without it is used as-is
 * (additive — nothing existing changes shape).
 */
export interface ClearedJsThreadable {
  withClearedJs(clearedJs: ClearedArtifactJs): SandboxProvider;
}

/** Structural probe for the optional {@link ClearedJsThreadable} seam. */
function isClearedJsThreadable(p: SandboxProvider): p is SandboxProvider & ClearedJsThreadable {
  return typeof (p as Partial<ClearedJsThreadable>).withClearedJs === 'function';
}

/** Where the active server-sandbox provider came from (diagnostics + honest reporting). */
export type SandboxProviderSource = 'plugin' | 'options' | 'node-vm-default';

/** The boot-resolved sandbox seam: the ONE active provider + its provenance (054 FR-002). */
export interface SandboxResolution {
  /** The single active `SandboxProvider` every server-sandbox run routes through post-boot. */
  readonly provider: SandboxProvider;
  /** Which rung of the chain won: a plugin, the host option, or the OSS `node:vm` floor. */
  readonly source: SandboxProviderSource;
  /** The `sandbox:` selection value, when one was declared in ever.yml. */
  readonly selected?: string;
}

/**
 * Raised at BOOT when a `sandbox: <id>` selection names a backend whose plugin is NOT installed
 * (FR-006) — DISTINCT from the run-time `SandboxNotProvisionedError` (`code`
 * `'sandbox-not-provisioned'`). Names the missing plugin so the user can `0 add` it.
 */
export class SandboxSelectionError extends Error {
  readonly reason = 'sandbox-plugin-not-installed' as const;
  /** The `sandbox:` selection value that failed to resolve. */
  readonly selection: string;
  constructor(selection: string) {
    super(
      `ever.yml selects \`sandbox: ${selection}\` but no installed plugin provides it ` +
        `('${SANDBOX_PROVIDER_TOKEN_ID}'). Install the backend (e.g. \`0 add plugin-sandbox-${selection}\`) ` +
        `or remove the selection to use the OSS node:vm default.`,
    );
    this.name = 'SandboxSelectionError';
    this.selection = selection;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Inputs the kernel hands {@link resolveSandbox} once at boot. */
export interface ResolveSandboxInit {
  /** The registry the resolve phase already populated (the selected winner is bound in it). */
  readonly registry: Registry;
  /** The normalized ever.yml selection surface (reads the `sandbox:` layer only here). */
  readonly selection: Selection;
  /** The host-injected constructor option (`KernelOptions.sandboxProvider`), if any. */
  readonly optionsProvider?: SandboxProvider;
  /** The heal-loop GatePass→compiled-JS accessor, threaded into the winning provider (I12). */
  readonly clearedJs?: ClearedArtifactJs;
}

/**
 * Resolve the single active server-sandbox provider ONCE (054 FR-002): registry winner > host
 * option > `createDefaultSandboxProvider(clearedJs)`. Pure selection — no execution, no SDK load
 * (the chosen provider's `create()` constructs the host; a lazy SDK loads on the first provisioned
 * run, NFR-008). A `sandbox:` selection that no bound plugin answers throws the typed
 * {@link SandboxSelectionError} (FR-006 — hard fail, never a silent floor fallback when the
 * operator explicitly picked a backend; the generic provider pass normally throws
 * PROVIDER_UNRESOLVED first, so this is the defensive twin for direct callers).
 */
export function resolveSandbox(init: ResolveSandboxInit): SandboxResolution {
  const selected = init.selection.selectedFor(SANDBOX_SELECTION_LAYER);
  // The plugin token brand and the kernel registry brand are structurally the same `{ id }`
  // carrier (the same bridge kernel.ts uses for MaterializationProviderRef / SecretsProviderRef).
  const ref = SandboxProviderRef as unknown as ProviderRef<SandboxProvider>;
  const winner = init.registry.tryResolve<SandboxProvider>(ref);
  if (winner !== undefined) {
    return {
      provider: threadClearedJs(winner, init.clearedJs),
      source: 'plugin',
      ...(selected !== undefined ? { selected } : {}),
    };
  }
  if (selected !== undefined) {
    // Selected but unbound — fail loud with the typed boot-time selection error (FR-006); NEVER
    // silently fall back to node:vm when the operator explicitly picked a backend.
    throw new SandboxSelectionError(selected);
  }
  if (init.optionsProvider !== undefined) {
    return { provider: threadClearedJs(init.optionsProvider, init.clearedJs), source: 'options' };
  }
  // FR-001 — byte-for-byte today's OSS node:vm floor (with the cleared-artifact accessor threaded).
  return {
    provider: createDefaultSandboxProvider(init.clearedJs ?? (() => '')),
    source: 'node-vm-default',
  };
}

/** Thread the cleared-artifact accessor into a winner that exposes the optional seam (I12). */
function threadClearedJs(
  provider: SandboxProvider,
  clearedJs: ClearedArtifactJs | undefined,
): SandboxProvider {
  if (clearedJs === undefined) return provider;
  return isClearedJsThreadable(provider) ? provider.withClearedJs(clearedJs) : provider;
}

// ---------------------------------------------------------------------------
// The degrade policy — run on the resolved provider; fall back to node:vm on
// the typed not-provisioned error; NEVER fake a run (FR-003, NFR-009).
// ---------------------------------------------------------------------------

/** A `ServerSandboxResult` that also reports WHICH backend actually executed after a degrade. */
export type DegradableSandboxResult = ServerSandboxResult & {
  readonly degradedTo?: ServerSandboxBackend;
};

/** The run options every `ServerSandbox.run` takes (mirrors the @ever-zero/core seam verbatim). */
export interface SandboxRunOptions {
  readonly egressAllow: readonly Host[];
  readonly hardTimeoutMs: number;
  readonly limits?: SandboxLimits;
}

/**
 * The DEGRADE policy applied when the SELECTED provider's `run` throws the run-time
 * `SandboxNotProvisionedError` (FR-003; clarification — shipped provisional default: degrade to
 * `node:vm` AND surface the degradation, routed to Governance). The result of the FLOOR run is
 * returned with `degradedTo: 'node:vm'` so the caller is honest about which backend executed —
 * never a faked `{ ok: true }` for a run that did not happen (Principle 6, NFR-009).
 */
export interface SandboxDegradePolicy {
  runWithDegrade(
    provider: SandboxProvider,
    cleared: GatePass,
    opts: SandboxRunOptions,
  ): Promise<DegradableSandboxResult>;
}

/** Duck-typed probe for the typed run-time not-provisioned error (cross-package safe). */
export function isSandboxNotProvisioned(err: unknown): boolean {
  return (
    err !== null &&
    typeof err === 'object' &&
    (err as { code?: unknown }).code === 'sandbox-not-provisioned'
  );
}

/**
 * Build the {@link SandboxDegradePolicy} with the SAME cleared-artifact accessor the resolver
 * threads (so the `node:vm` floor a degrade lands on ALSO executes the cleared artifact — I12).
 * The floor host is constructed lazily once and reused; any error that is NOT the typed
 * not-provisioned error propagates unchanged (an honest failure, never a swallow).
 */
export function createSandboxDegradePolicy(options?: {
  readonly clearedJs?: ClearedArtifactJs;
}): SandboxDegradePolicy {
  let floor: ServerSandbox | undefined;
  const floorSandbox = (): ServerSandbox => {
    floor ??= createDefaultSandboxProvider(options?.clearedJs ?? (() => '')).create();
    return floor;
  };
  return {
    async runWithDegrade(provider, cleared, opts): Promise<DegradableSandboxResult> {
      try {
        return await provider.create().run(cleared, opts);
      } catch (err) {
        if (!isSandboxNotProvisioned(err)) throw err; // an honest failure — never swallowed
        // Selected-but-unprovisioned (FR-003): fall back to the OSS node:vm floor and MARK the
        // result so the caller sees the degrade — the floor RUN is real, never fabricated.
        const result = await floorSandbox().run(cleared, opts);
        return { ...result, degradedTo: 'node:vm' };
      }
    },
  };
}
