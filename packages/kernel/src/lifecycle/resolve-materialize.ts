/**
 * Resolve-once-at-boot of the 037 materialization seam + the native-default short-circuit (T037).
 *
 * Runs at the kernel `resolve` phase, AFTER providers + the 035 runtime resolve. Decides the SINGLE
 * active `MaterializationProviderRef` for this environment and binds it ONCE — the request/build path
 * never re-decides (FR-001/FR-008, Principle 8). Composes with 035 runtime resolution rather than
 * conflicting with it:
 *
 *   - NATIVE DEFAULT (FR-023): when NEITHER a `materialize:` token NOR a code-shaped `runtime:` guest
 *     is selected, the generation/materialization seam stays DORMANT — no provider binds, the engine
 *     is never entered, the repo stays code-free. `resolveMaterialize` returns `undefined` and boot is
 *     unchanged (strictly additive).
 *   - SELECTED (Principle 8): when a `materialize:` token is selected, OR a code-shaped guest is
 *     selected via `runtime:` (035 + 037 compose — selecting a code-shaped runtime ALSO arms the
 *     materialize seam), the matching plugin whose `provides[]` registers `MaterializationProviderRef`
 *     wins and binds once. Exactly ONE winner.
 *   - FAIL LOUD: a `materialize:` token selected but matched by no provider ⇒
 *     `providerUnresolved(MaterializationProviderRef.id, selected)` — never a silent no-op (FR-009,
 *     mirroring the runtime seam's missing-runtime posture). TWO distinct plugins matching the
 *     `materialize:` token ⇒ `tokenRedeclared` (disambiguate in ever.yml).
 *
 * The TARGET impls a materialization provider dispatches to (each guest/export plugin registers its
 * own) are OUT OF SCOPE here — this is the seam-binding boundary only. Least privilege is granted via
 * the existing `bindProvider` factory context (the kernel never reimplements grants here).
 *
 * Vendor-free: imports only the structural materialize-seam TYPE + the `AgentProviderRef` token from
 * `@ever-zero/core` (the resolved default agent threaded into the provider factory ctx — exactly as
 * `resolve-runtime` threads it; the 037 AI path IS that same `AgentProvider.generate`), the seam TOKEN
 * from `@ever-zero/plugin` (where every ref is minted), the kernel's own registry/errors, and the 035
 * runtime selection layer (to compose). No guest-runtime / model SDK / vendor (CON-001).
 *
 * @ever-zero/kernel · packages/kernel/src/lifecycle/resolve-materialize.ts
 */

import { AgentProviderRef } from '@ever-zero/core';
import type { MaterializationProvider, AgentProvider } from '@ever-zero/core';
import { MaterializationProviderRef } from '@ever-zero/plugin';
import type { EverPlugin, ProviderRegistration } from '../types.js';
import type { Registry } from '../registry/registry.js';
import { ROOT_SCOPE } from '../registry/scope.js';
import { Selection, isSelected } from '../config/select.js';
import { GrantEnforcer, type ResourceGrant } from '../grants/needs.js';
import { type SecretsProvider } from '../grants/secrets.js';
import { providerUnresolved, tokenRedeclared } from '../errors.js';
import { RUNTIME_SELECTION_LAYER } from './resolve-runtime.js';

/** The `ever.yml` selection LAYER key for the active materialization seam (independent of the token id). */
export const MATERIALIZE_SELECTION_LAYER = 'materialize';

/** A materialize plugin matched as a candidate: its name + the `MaterializationProviderRef` registration. */
interface MaterializeCandidate {
  readonly plugin: EverPlugin;
  readonly reg: ProviderRegistration;
}

/** Inputs the kernel hands {@link resolveMaterialize} once at boot. */
export interface ResolveMaterializeInit {
  /** The ordered, loaded plugins (each with its name + `provides[]`). */
  readonly plugins: readonly EverPlugin[];
  /** The registry the resolve phase already populated (the active provider binds into it). */
  readonly registry: Registry;
  /** The normalized ever.yml selection surface (reads the `materialize:`/`runtime:` layers here). */
  readonly selection: Selection;
  /** Per-plugin grants derived from manifests (least privilege, FR-011). */
  readonly grants: ReadonlyMap<string, ResourceGrant>;
  /** The injected secrets backend (by-name resolution; NFR-002). */
  readonly secretsProvider: SecretsProvider;
  /**
   * Per-plugin options keyed by plugin name (the `runtime:`/`materialize:` options block threaded at
   * boot). Threaded onto the winning provider's factory context so a materialize provider that reads
   * host-injected deps (e.g. a `flue build` runner / seed) from `ctx.options` sees them — exactly as
   * `resolveRuntime` threads the `runtime:` options block. Additive: a provider that ignores it (or an
   * eager non-factory value impl) is unaffected.
   */
  readonly pluginOptions?: Record<string, unknown>;
}

/** The resolved materialization seam binding — the winning provider + the plugin it came from. */
export interface MaterializeRegistry {
  /** The single winning `MaterializationProvider` bound to `MaterializationProviderRef`. */
  readonly provider: MaterializationProvider;
  /** The plugin name the provider came from (for diagnostics + `0 why`). */
  readonly source: string;
}

/**
 * Resolve the single active materialization provider ONCE and bind it to `MaterializationProviderRef`.
 * Returns the {@link MaterializeRegistry}, or `undefined` when the seam stays DORMANT (no
 * `materialize:` token AND no code-shaped `runtime:` guest selected — the native, code-free default,
 * FR-023). Throws `providerUnresolved` (selected-but-missing) or `tokenRedeclared` (two matches) —
 * both structural boot failures, propagated like the other resolve-phase failures.
 */
export function resolveMaterialize(
  init: ResolveMaterializeInit,
): MaterializeRegistry | undefined {
  const selectedMaterialize = init.selection.selectedFor(MATERIALIZE_SELECTION_LAYER);
  const selectedRuntime = init.selection.selectedFor(RUNTIME_SELECTION_LAYER);

  // NATIVE-DEFAULT SHORT-CIRCUIT (FR-023): neither a materialize token nor a code-shaped guest is
  // selected ⇒ the seam stays dormant. A bare `runtime: native` is NOT a code-shaped guest, so it
  // does not arm the seam either.
  const isCodeShapedGuest = selectedRuntime !== undefined && selectedRuntime !== 'native';
  if (selectedMaterialize === undefined && !isCodeShapedGuest) {
    return undefined; // generation layer dormant — boot unchanged (additive)
  }

  const matches = matchingMaterializePlugins(init);
  if (matches.length === 0) {
    if (selectedMaterialize !== undefined) {
      // A `materialize:` token selected but unprovided — fail loud; NO silent no-op.
      throw providerUnresolved(MaterializationProviderRef.id, selectedMaterialize);
    }
    // A code-shaped guest is selected via `runtime:` but no materialize provider is present. The 035
    // runtime seam already armed the runtime; the materialize seam simply stays dormant (a runtime
    // plugin that does not ship its own materialize provider is valid — additive). Boot unchanged.
    return undefined;
  }
  if (matches.length > 1) {
    const offender = matches[1]!.plugin.name;
    throw tokenRedeclared(MaterializationProviderRef.id, offender, MATERIALIZE_SELECTION_LAYER);
  }

  const winner = matches[0]!;
  const grant = init.grants.get(winner.plugin.name) ?? emptyGrant(winner.plugin.name);
  // Thread the resolved default `AgentProvider` (007) into the factory context: the 037 AI path is the
  // SAME `AgentProvider.generate` the runtime uses on a render miss (core `materialize/provider.ts`
  // FR-007), so a materialize provider that AI-generates a tool body reads it here — exactly as
  // `resolveRuntime` threads it onto the runtime factory ctx. `undefined` when no agent is bound (a
  // deterministic/copy-only provider then needs none). Additive: a provider that ignores it (or an
  // eager non-factory impl) is unaffected.
  const defaultAgent = init.registry.tryResolve<AgentProvider>(AgentProviderRef);
  const options = optionsFor(init, winner.plugin.name);
  const provider = resolveRegistration<MaterializationProvider>(
    winner.reg,
    grant,
    init.secretsProvider,
    winner.plugin.name,
    defaultAgent,
    options,
  );
  // Bind the selected provider as the MaterializationProviderRef winner (resolve once, §75.3).
  init.registry.bindScoped(ROOT_SCOPE, winner.plugin.name, MaterializationProviderRef, provider);
  return { provider, source: winner.plugin.name };
}

/**
 * Plugins whose `provides[]` registers `MaterializationProviderRef` AND match the selection. A plugin
 * matches when it answers the explicit `materialize:` token, OR (when a code-shaped guest is selected
 * via `runtime:`) it answers the `runtime:` token — selecting a code-shaped runtime arms its
 * materialize seam too (035 + 037 compose). A plugin that provides the seam but matches NEITHER layer
 * is not a candidate (it must be selected, never auto-bound).
 */
function matchingMaterializePlugins(init: ResolveMaterializeInit): MaterializeCandidate[] {
  const out: MaterializeCandidate[] = [];
  for (const plugin of init.plugins) {
    for (const reg of plugin.provides ?? []) {
      if (reg.ref.id !== MaterializationProviderRef.id) continue;
      const matchesMaterialize = isSelected(
        init.selection,
        MATERIALIZE_SELECTION_LAYER,
        reg.ref,
        plugin.name,
      );
      const matchesRuntime = isSelected(
        init.selection,
        RUNTIME_SELECTION_LAYER,
        reg.ref,
        plugin.name,
      );
      if (!matchesMaterialize && !matchesRuntime) continue;
      out.push({ plugin, reg });
      break; // one registration per plugin is enough to make it a candidate
    }
  }
  return out;
}

/**
 * Resolve a provider registration's `impl` (eager value or `(ctx) => T` factory). Mirrors the
 * runtime seam's factory resolution: a factory materialize provider receives a minimal least-
 * privilege context (its grant) PLUS the resolved default `AgentProvider` (`ctx.agent`/`ctx.boot.agent`)
 * and the runtime-scoped `options` block, exactly as `resolveRuntime`'s `resolveRegistration` does — so
 * an AI-generating materialize provider (037 FR-007) reads them. An eager (non-factory) value impl —
 * e.g. a deterministic materialize provider — is returned as-is and never sees the ctx.
 */
function resolveRegistration<T>(
  reg: ProviderRegistration,
  grant: ResourceGrant,
  provider: SecretsProvider,
  plugin: string,
  defaultAgent?: AgentProvider,
  options: Record<string, unknown> = {},
): T {
  const impl = reg.impl;
  if (typeof impl !== 'function') return impl as T;
  const ctx = makeEnforcerCtx(grant, provider, plugin, defaultAgent, options);
  return (impl as (c: unknown) => T)(ctx);
}

/**
 * Build the least-privilege factory context (the same shape `bindProvider`/`resolveRuntime` hand a
 * provider): the grant accessors, the runtime-scoped `options` block, and — when a default
 * `AgentProvider` (007) is bound — the resolved agent as `ctx.agent` / `ctx.boot.agent`. The agent is
 * threaded because the 037 AI path is the SAME `AgentProvider.generate` the runtime uses (core
 * `materialize/provider.ts`); a provider factory cannot resolve it through the kernel's `PluginContext`,
 * so the kernel injects it here. Additive: a provider that ignores `agent`/`options` is unaffected.
 */
function makeEnforcerCtx(
  grant: ResourceGrant,
  provider: SecretsProvider,
  plugin: string,
  defaultAgent?: AgentProvider,
  options: Record<string, unknown> = {},
): unknown {
  const enforcer = new GrantEnforcer(grant, provider);
  return {
    plugin,
    config: {},
    env: {},
    options,
    grant: {
      net: enforcer.net,
      fs: enforcer.fs,
      secret: (name: string) => enforcer.secret(name),
    },
    ...(defaultAgent !== undefined ? { agent: defaultAgent, boot: { agent: defaultAgent } } : {}),
  };
}

/** The materialize-scoped options block for a plugin (the options threaded at boot; mirrors resolveRuntime). */
function optionsFor(init: ResolveMaterializeInit, plugin: string): Record<string, unknown> {
  const opts = init.pluginOptions?.[plugin];
  return opts !== undefined && typeof opts === 'object' && opts !== null
    ? (opts as Record<string, unknown>)
    : {};
}

/** An empty grant (deny-all) for a name without a manifest `needs` block. */
function emptyGrant(plugin: string): ResourceGrant {
  return { plugin, net: [], secrets: [], fs: [] };
}
