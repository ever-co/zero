/**
 * Resolve-once-at-boot of the ACCUMULATING `ever.export` export-adapter registry (spec 046-export-adapters).
 *
 * Runs at the kernel `resolve` phase, AFTER providers + the 035 runtime resolve + the 037 materialize
 * resolve. UNLIKE `resolve-materialize.ts` (which decides the SINGLE `MaterializationProviderRef`
 * winner — exactly one impl binds), the export-adapter registry is an ACCUMULATING set of opt-in
 * targets: many `@ever-zero/export-*` plugins may be installed at once, each contributing a single-adapter
 * `ExportAdapterRegistry` against the SAME companion ref (`ever.export`, minted in `@ever-zero/export-core`,
 * NOT a core seam — NFR-005). This resolver scans EVERY loaded plugin's `provides[]` for that ref id,
 * resolves each registration under its own least-privilege grant (reusing the same factory-context
 * machinery the materialize seam uses), and MERGES them into ONE composite `ExportAdapterRegistry`
 * (`list()` = concat, `get(id)` = first match) bound once behind the ref (FR-001, Principle 8/9).
 *
 *   - DEFAULT (locked, zero-config): every installed `@ever-zero/export-*` adapter auto-accumulates — there
 *     is no `export:`-as-selection that picks WHICH adapters bind (matching the export-core docs). The
 *     bare-`0 export` default TARGET is the only thing `ever.yml export.default` sets, and that lives in
 *     the CLI verb, not here. A repo with NO export plugins ⇒ the ref stays DORMANT (unbound) and boot
 *     is unchanged (strictly additive, CON-001).
 *   - NO `TOKEN_REDECLARED`: because this resolver OWNS the ref (the generic provider pass in
 *     `kernel.ts` skips `ExportAdapterRef.id`), several plugins providing it is the EXPECTED accumulating
 *     case, never a conflict. Each adapter answers `get(id)` only for its own id (honestly `undefined`
 *     else), so a well-behaved family never collides on an id; if two adapters DID claim the same id the
 *     composite `get` returns the FIRST (deterministic plugin order) and `list()` reports both honestly.
 *
 * The token id this resolver owns (`'ever.export'`) is a STRING constant here — the kernel imports no
 * `@ever-zero/export-*` package (it would be an opt-in plugin dependency the vendor-free kernel must not
 * carry, CON-001). The ref's TYPE is structural (`{ list(); get(id) }`); the kernel binds the merged
 * value against the registration's own `reg.ref`, so the bound token identity is the real
 * `ExportAdapterRef` the family minted — the kernel just refuses to NAME the package.
 *
 * Vendor-free: imports only the kernel's own registry/scope/grants/selection layers + the structural
 * provider-registration TYPE. No `@ever-zero/export-*`, no runtime, no model SDK (CON-001/NFR-005).
 *
 * @ever-zero/kernel · packages/kernel/src/lifecycle/resolve-export-adapters.ts
 */

import type { EverPlugin, ProviderRegistration } from '../types.js';
import type { Registry } from '../registry/registry.js';
import { ROOT_SCOPE } from '../registry/scope.js';
import { GrantEnforcer, type ResourceGrant } from '../grants/needs.js';
import { type SecretsProvider } from '../grants/secrets.js';

/**
 * The token id of the accumulating export-adapter registry ref (`defineToken('ever.export')`, minted
 * in `@ever-zero/export-core`). Named here as a STRING so the vendor-free kernel never imports the opt-in
 * family (CON-001). The generic provider pass in `kernel.ts` skips this id so this resolver owns it.
 */
export const EXPORT_ADAPTER_REF_ID = 'ever.export';

/**
 * The structural shape of ONE `@ever-zero/export-*` plugin's contributed registry value (the `ever.export`
 * impl). The kernel knows it only as `list()`/`get(id)` — never the concrete `ExportAdapter`/
 * `ExportAdapterInfo` types (those live in `@ever-zero/export-core`, an opt-in package). `unknown` element
 * types keep the kernel vendor-free while the merge stays structural.
 */
export interface ExportAdapterRegistryLike {
  /** Every installed adapter's static info (opaque to the kernel — the family's `ExportAdapterInfo[]`). */
  list(): readonly unknown[];
  /** Resolve one adapter by id, or `undefined` when no installed adapter answers for it. */
  get(target: string): unknown;
}

/** An export-adapter plugin matched as a candidate: its name + the `ever.export` registration. */
interface ExportAdapterCandidate {
  readonly plugin: EverPlugin;
  readonly reg: ProviderRegistration;
}

/** Inputs the kernel hands {@link resolveExportAdapters} once at boot. */
export interface ResolveExportAdaptersInit {
  /** The ordered, loaded plugins (each with its name + `provides[]`). */
  readonly plugins: readonly EverPlugin[];
  /** The registry the resolve phase already populated (the merged registry binds into it). */
  readonly registry: Registry;
  /** Per-plugin grants derived from manifests (least privilege, FR-012). */
  readonly grants: ReadonlyMap<string, ResourceGrant>;
  /** The injected secrets backend (by-name resolution; FR-012). */
  readonly secretsProvider: SecretsProvider;
  /**
   * Per-plugin options keyed by plugin name (the options block threaded at boot). Threaded onto each
   * adapter's factory context, mirroring `resolveMaterialize`. Additive: an eager (non-factory)
   * registry value impl — the common case for an `@ever-zero/export-*` plugin — never sees the ctx.
   */
  readonly pluginOptions?: Record<string, unknown>;
}

/** The resolved export-adapter binding — the merged registry + the source plugin names. */
export interface ExportAdapterResolution {
  /** The single composite `ExportAdapterRegistry` bound to the `ever.export` ref. */
  readonly registry: ExportAdapterRegistryLike;
  /** The plugin names that contributed adapters, in plugin (load) order (for `0 why`/diagnostics). */
  readonly sources: readonly string[];
}

/**
 * Resolve EVERY installed `@ever-zero/export-*` adapter ONCE, merge them into one composite
 * `ExportAdapterRegistry`, and bind it to the `ever.export` ref. Returns the {@link
 * ExportAdapterResolution}, or `undefined` when NO plugin provides the ref (the ref stays DORMANT —
 * boot unchanged, additive). Never throws `TOKEN_REDECLARED`: multiple providers is the accumulating
 * case this resolver exists to support (Principle 8/9). The build/CLI path reads the bound merged
 * registry so it never re-resolves (resolve once, §75.3).
 */
export function resolveExportAdapters(
  init: ResolveExportAdaptersInit,
): ExportAdapterResolution | undefined {
  const candidates = matchingExportPlugins(init.plugins);
  if (candidates.length === 0) {
    return undefined; // no export plugins installed — the ref stays dormant (additive)
  }

  const resolvedRegistries: ExportAdapterRegistryLike[] = [];
  const sources: string[] = [];
  for (const candidate of candidates) {
    const grant = init.grants.get(candidate.plugin.name) ?? emptyGrant(candidate.plugin.name);
    const options = optionsFor(init, candidate.plugin.name);
    const value = resolveRegistration<ExportAdapterRegistryLike>(
      candidate.reg,
      grant,
      init.secretsProvider,
      candidate.plugin.name,
      options,
    );
    resolvedRegistries.push(value);
    sources.push(candidate.plugin.name);
  }

  const merged = mergeExportRegistries(resolvedRegistries);
  // Bind the merged registry against the registration's OWN ref so the bound token identity is the
  // real `ExportAdapterRef` the family minted (the kernel never names the package; CON-001). The first
  // candidate's ref carries that identity — every `ever.export` registration shares the same ref.
  init.registry.bindScoped(ROOT_SCOPE, 'ever.export', candidates[0]!.reg.ref, merged);
  return { registry: merged, sources };
}

/**
 * MERGE many single-adapter `ExportAdapterRegistry` values into one composite (the pure helper the
 * kernel + tests compose identically). `list()` concatenates every source's entries IN ORDER; `get(id)`
 * returns the FIRST source that answers (deterministic plugin order, honest about the accumulating set,
 * Principle 5). Exported so a 046 test asserts the same merge the kernel binds.
 */
export function mergeExportRegistries(
  registries: readonly ExportAdapterRegistryLike[],
): ExportAdapterRegistryLike {
  return {
    list(): readonly unknown[] {
      const out: unknown[] = [];
      for (const reg of registries) {
        for (const info of reg.list()) out.push(info);
      }
      return out;
    },
    get(target: string): unknown {
      for (const reg of registries) {
        const found = reg.get(target);
        if (found !== undefined) return found;
      }
      return undefined;
    },
  };
}

/**
 * Plugins whose `provides[]` registers the `ever.export` ref id. EVERY match is a candidate (the
 * accumulating contract — no selection narrows them; the DEFAULT is auto-accumulate-all). One
 * registration per plugin is enough; the first wins as that plugin's contribution.
 */
function matchingExportPlugins(plugins: readonly EverPlugin[]): ExportAdapterCandidate[] {
  const out: ExportAdapterCandidate[] = [];
  for (const plugin of plugins) {
    for (const reg of plugin.provides ?? []) {
      if (reg.ref.id !== EXPORT_ADAPTER_REF_ID) continue;
      out.push({ plugin, reg });
      break; // one ever.export registration per plugin is its contribution
    }
  }
  return out;
}

/**
 * Resolve a provider registration's `impl` (eager value or `(ctx) => T` factory). Mirrors the
 * materialize seam's factory resolution: a factory adapter receives a minimal least-privilege context
 * (its grant) plus the runtime-scoped `options` block. An eager (non-factory) value impl — the common
 * case for an `@ever-zero/export-*` plugin that exports a const registry — is returned as-is.
 */
function resolveRegistration<T>(
  reg: ProviderRegistration,
  grant: ResourceGrant,
  provider: SecretsProvider,
  plugin: string,
  options: Record<string, unknown> = {},
): T {
  const impl = reg.impl;
  if (typeof impl !== 'function') return impl as T;
  const ctx = makeEnforcerCtx(grant, provider, plugin, options);
  return (impl as (c: unknown) => T)(ctx);
}

/**
 * Build the least-privilege factory context (the same shape `bindProvider`/`resolveMaterialize` hand a
 * provider): the grant accessors + the scoped `options` block. Export is LOCAL + creds-free by default
 * (FR-012); a factory adapter that reads nothing is unaffected.
 */
function makeEnforcerCtx(
  grant: ResourceGrant,
  provider: SecretsProvider,
  plugin: string,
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
  };
}

/** The export-scoped options block for a plugin (the options threaded at boot; mirrors resolveMaterialize). */
function optionsFor(init: ResolveExportAdaptersInit, plugin: string): Record<string, unknown> {
  const opts = init.pluginOptions?.[plugin];
  return opts !== undefined && typeof opts === 'object' && opts !== null
    ? (opts as Record<string, unknown>)
    : {};
}

/** An empty grant (deny-all) for a name without a manifest `needs` block. */
function emptyGrant(plugin: string): ResourceGrant {
  return { plugin, net: [], secrets: [], fs: [] };
}
