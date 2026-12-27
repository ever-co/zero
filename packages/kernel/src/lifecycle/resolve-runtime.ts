/**
 * Resolve-once-at-boot of the runtime seam + the native default (035, T023/T024/T025).
 *
 * Runs at the kernel `resolve` phase, AFTER providers resolve. Decides the SINGLE active
 * `AgentRuntimeRef` for this environment and binds it once — the request path never re-decides
 * (FR-004/FR-009/FR-010, §75.3):
 *
 *   - NO `runtime:` selection ⇒ the NATIVE runtime is the default (zero config): wrap the resolved
 *     default `AgentProvider` (007) with `createNativeRuntime(agent)`, bind it to `AgentRuntimeRef`,
 *     and boot it (FR-010, acceptance #1). Its request-path facet is the EXACT agent (NFR-001).
 *   - A `runtime:` token selected ⇒ the runtime plugin whose `provides[]` registers `AgentRuntimeRef`
 *     AND matches the selection wins; native steps aside (FR-004, acceptance #3).
 *   - Exactly ONE winner: if TWO distinct plugins match the `runtime:` token ⇒ `tokenRedeclared`
 *     (a clear conflict — disambiguate in ever.yml, §32/§33). If the selected runtime is MISSING
 *     ⇒ `providerUnresolved(AgentRuntimeRef.id, selected)` — fail loud, NEVER a silent native
 *     fallback (FR-009, edge case).
 *
 * TODO(035 CL-3): missing-runtime fail-vs-fallback — the WORKING decision (research.md CL-3) is to
 *   FAIL LOUD when a `runtime:` is selected but unprovided (no silent native fallback), so a
 *   misconfigured runtime selection surfaces at boot rather than silently degrading to native.
 *   A warn-and-fallback posture is the alternative.
 *
 * Least privilege (FR-011/NFR-002, T025): the winning runtime plugin's manifest `needs { net,
 * secrets, fs }` are granted EXACTLY via the existing `GrantEnforcer` — never reimplemented here.
 * The secret is resolved BY NAME through that boundary; a blank/whitespace value is surfaced as
 * ABSENT (not-provisioned), never an empty token.
 *
 * Vendor-free: imports only the structural runtime-seam surface + the native default from
 * `@ever-zero/core`, the kernel's own registry/grants/errors, and structural plugin TYPES (CON-001).
 *
 * @ever-zero/kernel · packages/kernel/src/lifecycle/resolve-runtime.ts
 */

import {
  AgentRuntimeRef,
  AgentProviderRef,
  createNativeRuntime,
  type RuntimeProvider,
  type RuntimeHandle,
  type RuntimeCtx,
  type AgentProvider,
} from '@ever-zero/core';
import type { EverPlugin, ProviderRegistration } from '../types.js';
import type { Registry } from '../registry/registry.js';
import { ROOT_SCOPE } from '../registry/scope.js';
import { Selection, isSelected } from '../config/select.js';
import { GrantEnforcer, type ResourceGrant } from '../grants/needs.js';
import {
  type SecretsProvider,
  type SecretHandle,
  type SecretResolution,
} from '../grants/secrets.js';
import { providerUnresolved, tokenRedeclared } from '../errors.js';
import { RuntimeRegistry } from '../registry/runtime-registry.js';

/** The `ever.yml` selection LAYER key for the active runtime (independent of the token id). */
export const RUNTIME_SELECTION_LAYER = 'runtime';

/** A runtime plugin matched as a candidate: its name + the `AgentRuntimeRef` registration. */
interface RuntimeCandidate {
  readonly plugin: EverPlugin;
  readonly reg: ProviderRegistration;
}

/** Inputs the kernel hands {@link resolveRuntime} once at boot. */
export interface ResolveRuntimeInit {
  /** The ordered, loaded plugins (each with its name + `provides[]`). */
  readonly plugins: readonly EverPlugin[];
  /** The registry the resolve phase already populated (the active runtime binds into it). */
  readonly registry: Registry;
  /** The normalized ever.yml selection surface (reads the `runtime:` layer only here). */
  readonly selection: Selection;
  /** Per-plugin grants derived from manifests (least privilege, FR-011). */
  readonly grants: ReadonlyMap<string, ResourceGrant>;
  /** The injected secrets backend (by-name resolution; NFR-002). */
  readonly secretsProvider: SecretsProvider;
  /** Per-plugin options keyed by plugin name (the `runtime:` options block threads at boot). */
  readonly pluginOptions?: Record<string, unknown>;
}

/**
 * Resolve the single active runtime ONCE and bind it to `AgentRuntimeRef`. Returns the
 * {@link RuntimeRegistry} holding the booted runtime + its request-path facet + handle + secret
 * boundary — or `undefined` when no `runtime:` is selected AND no default `AgentProvider` is bound
 * (a creds-free / agent-less boot: there is nothing for the native runtime to wrap, so boot stays
 * unchanged — strictly additive, FR-015). Throws `providerUnresolved` (selected-but-missing) or
 * `tokenRedeclared` (two matches) — both structural boot failures, propagated like the other
 * resolve-phase failures.
 */
export async function resolveRuntime(
  init: ResolveRuntimeInit,
): Promise<RuntimeRegistry | undefined> {
  const selected = init.selection.selectedFor(RUNTIME_SELECTION_LAYER);
  if (selected === undefined) {
    return bindNativeDefault(init);
  }
  return bindSelectedGuest(init, selected);
}

/**
 * No `runtime:` selected ⇒ the native runtime is the default (zero config) WHEN a default
 * `AgentProvider` (007) is present to wrap. Its request-path facet IS that exact agent (NFR-001);
 * the native default carries no plugin grant, so its secret boundary is deny-all. When NO agent is
 * bound (an agent-less boot, e.g. the kernel's own unit suites), there is nothing to wrap — return
 * `undefined` and leave boot behavior unchanged (additive, FR-015). The native default does NOT
 * fail a boot that never wired an agent; a `runtime:` SELECTION is what makes a missing runtime
 * fatal (see {@link bindSelectedGuest}).
 */
async function bindNativeDefault(
  init: ResolveRuntimeInit,
): Promise<RuntimeRegistry | undefined> {
  const agent = init.registry.tryResolve<AgentProvider>(AgentProviderRef);
  if (agent === undefined) return undefined; // nothing to wrap — boot unchanged
  const runtime = createNativeRuntime(agent);
  init.registry.bindScoped(ROOT_SCOPE, 'native', AgentRuntimeRef, runtime);

  const grant = emptyGrant('native');
  return bootAndRegister(init, runtime, 'native', grant, {});
}

/**
 * A `runtime:` token is selected ⇒ find the runtime plugin(s) whose `provides[]` registers
 * `AgentRuntimeRef` AND match the selection. Exactly one must win.
 */
async function bindSelectedGuest(
  init: ResolveRuntimeInit,
  selected: string,
): Promise<RuntimeRegistry> {
  const matches = matchingRuntimePlugins(init);
  if (matches.length === 0) {
    // Selected but unprovided — fail loud, naming the runtime token; NO silent native fallback.
    throw providerUnresolved(AgentRuntimeRef.id, selected);
  }
  if (matches.length > 1) {
    // Two distinct plugins both answer the selection — ambiguous; the operator must disambiguate.
    const offender = matches[1]!.plugin.name;
    throw tokenRedeclared(AgentRuntimeRef.id, offender, RUNTIME_SELECTION_LAYER);
  }

  const winner = matches[0]!;
  const grant = init.grants.get(winner.plugin.name) ?? emptyGrant(winner.plugin.name);
  // The runtime-scoped `runtime:` options block, resolved ONCE here. It is threaded onto BOTH the
  // factory context (so a runtime that resolves its run mode/config in its FACTORY/constructor — e.g.
  // `@ever-zero/plugin-runtime-eve`, which parses `runtime.eve` in its constructor — sees it) AND the
  // `RuntimeCtx` passed to `boot` (the canonical place a runtime reads options). Resolving + passing
  // it to the factory is additive: a runtime that reads options only in `boot` is unaffected.
  const options = optionsFor(init, winner.plugin.name);
  // Thread the resolved default AgentProvider (007) into the factory context so a runtime whose job
  // is to HOST that default — e.g. the native runtime NAMED outright via `runtime: native` — can
  // wrap it without a `ctx.resolve` surface. `undefined` when no agent is bound (the factory then
  // fails loud rather than fabricating one). Additive: a guest runtime that ignores it is unaffected.
  const defaultAgent = init.registry.tryResolve<AgentProvider>(AgentProviderRef);
  const runtime = resolveRegistration<RuntimeProvider>(
    winner.reg,
    grant,
    init.secretsProvider,
    winner.plugin.name,
    defaultAgent,
    options,
  );
  // Bind the selected runtime as the AgentRuntimeRef winner (native steps aside).
  init.registry.bindScoped(ROOT_SCOPE, winner.plugin.name, AgentRuntimeRef, runtime);

  return bootAndRegister(init, runtime, winner.plugin.name, grant, options);
}

/** Plugins whose `provides[]` registers `AgentRuntimeRef` AND match the `runtime:` selection. */
function matchingRuntimePlugins(init: ResolveRuntimeInit): RuntimeCandidate[] {
  const out: RuntimeCandidate[] = [];
  for (const plugin of init.plugins) {
    for (const reg of plugin.provides ?? []) {
      if (reg.ref.id !== AgentRuntimeRef.id) continue;
      if (!isSelected(init.selection, RUNTIME_SELECTION_LAYER, reg.ref, plugin.name)) continue;
      out.push({ plugin, reg });
      break; // one registration per plugin is enough to make it a candidate
    }
  }
  return out;
}

/**
 * Boot + attach the winning runtime ONCE and assemble the active-runtime registry (§75.3). The
 * winning plugin's grant builds BOTH the sync `RuntimeCtx.secret` (passed to `boot`) and the
 * async-capable secret boundary the {@link RuntimeRegistry} exposes — both least-privilege, both
 * blank-is-absent (NFR-002).
 */
async function bootAndRegister(
  init: ResolveRuntimeInit,
  runtime: RuntimeProvider,
  source: string,
  grant: ResourceGrant,
  options: Record<string, unknown>,
): Promise<RuntimeRegistry> {
  const enforcer = new GrantEnforcer(grant, init.secretsProvider);
  const secret = makeRuntimeSecret(enforcer);

  const ctx: RuntimeCtx = {
    options,
    // The runtime resolves a credential BY NAME through its least-privilege boundary; the value is
    // never read from ever.yml (FR-011, NFR-002). Blank ⇒ absent (handled below).
    secret: makeSyncSecret(grant, init.secretsProvider),
  };

  // Resolve ONCE at boot: boot then wire optional facets. The handle + facet are captured by the
  // RuntimeRegistry so the request path never re-boots or re-resolves (FR-009, NFR-001).
  const handle: RuntimeHandle = await runtime.boot(ctx);
  await runtime.attach(handle);

  return new RuntimeRegistry({ runtime, handle, source, secret });
}

/**
 * The least-privilege async-capable by-name secret accessor for a runtime plugin (T025, NFR-002).
 * Delegates to the existing {@link GrantEnforcer} (undeclared ⇒ denied; declared-but-unset ⇒
 * not-provisioned), then ADDS the blank-is-absent rule: a granted name whose value is whitespace-
 * only is surfaced as `not-provisioned` (and `resolve()` ⇒ `undefined`), never an empty token.
 */
function makeRuntimeSecret(enforcer: GrantEnforcer): (name: string) => SecretHandle {
  return (name: string): SecretHandle => {
    const inner = enforcer.secret(name);
    return {
      name: inner.name,
      async resolveStatus(): Promise<SecretResolution> {
        const r = await inner.resolveStatus();
        if (r.status === 'provisioned' && r.value.trim().length === 0) {
          return { status: 'not-provisioned', name: r.name }; // blank ⇒ absent (NFR-002)
        }
        return r;
      },
      async resolve(): Promise<string | undefined> {
        const r = await this.resolveStatus();
        return r.status === 'provisioned' ? r.value : undefined;
      },
    };
  };
}

/**
 * A SYNCHRONOUS `RuntimeCtx.secret(name): string | undefined` for the runtime's `boot`. Only a
 * NAME in the plugin's grant is consulted (least privilege); a value the synchronous provider
 * returns is handed back, EXCEPT a blank/whitespace value which is ABSENT (NFR-002). An async-only
 * provider yields `undefined` synchronously — a runtime needing async secrets reads them through
 * its own boundary at attach time. Never fabricates or returns an empty token.
 */
function makeSyncSecret(
  grant: ResourceGrant,
  provider: SecretsProvider,
): (name: string) => string | undefined {
  const allowed = new Set(grant.secrets.map((s) => s.name));
  return (name: string): string | undefined => {
    if (!allowed.has(name)) return undefined; // undeclared ⇒ denied (FR-014)
    // 051: `get` is optional (a write-only backend omits it) — absent ⇒ absent here (FR-003).
    const raw = provider.get?.(name);
    if (typeof raw !== 'string') return undefined; // absent or async (Promise) ⇒ absent here
    return raw.trim().length === 0 ? undefined : raw; // blank ⇒ absent (NFR-002)
  };
}

/** Resolve a provider registration's `impl` (eager value or `(ctx) => T` factory). */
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
  // A runtime registration may be a factory over the plugin context; build a minimal least-privilege
  // context (the same shape providers receive) so a factory runtime can read its grant. The resolved
  // default AgentProvider (007) is threaded as `ctx.agent` / `ctx.boot.agent` so a runtime whose job
  // is to HOST the default agent — e.g. the native runtime named outright via `runtime: native` —
  // can wrap it without a `ctx.resolve` surface (035 acceptance #2). Omitted when no agent is bound,
  // so the factory's own honest-error path stays the guard. Additive: a runtime that ignores it is
  // unaffected.
  //
  // The runtime-scoped `options` block + a SYNCHRONOUS by-name `secret` accessor are ALSO threaded so
  // the factory ctx is a complete `RuntimeCtx` shape — a runtime that resolves its run mode/config in
  // its FACTORY/constructor (e.g. `@ever-zero/plugin-runtime-eve` parses `runtime.eve` in its constructor)
  // reads them here rather than only in `boot`. The same `options`/secret reach `boot` via the
  // RuntimeCtx built in `bootAndRegister`; this is additive — a runtime reading them only in `boot`
  // is unaffected (NFR-002: the secret accessor is least-privilege, blank-is-absent).
  const enforcer = new GrantEnforcer(grant, provider);
  const ctx = {
    plugin,
    config: {},
    env: {},
    options,
    secret: makeSyncSecret(grant, provider),
    grant: {
      net: enforcer.net,
      fs: enforcer.fs,
      secret: (name: string) => enforcer.secret(name),
    },
    ...(defaultAgent !== undefined ? { agent: defaultAgent, boot: { agent: defaultAgent } } : {}),
  };
  return (impl as (c: unknown) => T)(ctx);
}

/** The runtime-scoped options block for a plugin (the `runtime:` options threaded at boot). */
function optionsFor(init: ResolveRuntimeInit, plugin: string): Record<string, unknown> {
  const opts = init.pluginOptions?.[plugin];
  return opts !== undefined && typeof opts === 'object' && opts !== null
    ? (opts as Record<string, unknown>)
    : {};
}

/** An empty grant (deny-all) for a name without a manifest `needs` block. */
function emptyGrant(plugin: string): ResourceGrant {
  return { plugin, net: [], secrets: [], fs: [] };
}
