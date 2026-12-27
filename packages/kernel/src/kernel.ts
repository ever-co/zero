/**
 * The kernel orchestrator (FR-001, FR-008, FR-010, NFR-007; §73.1, §75.3).
 *
 * `createKernel(opts)` returns a `Kernel` that runs the typed lifecycle ONCE at
 * boot:
 *
 *   discover → load → config(waterfall) → select → resolve(first/bail)
 *            → register(accumulate) → render:setup / server:setup
 *
 * After boot, `runSequential('build'|'deploy')` and `fireParallel('observe')`
 * drive the post-boot phases. Resolution is decided once; the request path never
 * re-resolves (§75.3).
 *
 * The kernel carries NO vendor dependency: it imports only `hookable`, a
 * Standard-Schema validator surface, and interface TYPES (CON-001).
 */

import type {
  EverPlugin,
  Config,
  Env,
  Mode,
  PluginContext,
  BootContext,
  ProviderRegistration,
  Registrar,
  Accumulator,
  ExtensionPoint,
  RepoBinding,
  ModelBinding,
  ResolveCtx,
  SetupCtx,
  TeardownCtx,
  Server,
} from './types.js';
import { Registry } from './registry/registry.js';
import { ROOT_SCOPE } from './registry/scope.js';
import { LifecycleBus } from './lifecycle/bus.js';
import {
  runSequential as runSequentialKind,
  runParallel,
  runFirstBail,
  type Tap,
} from './lifecycle/kinds.js';
import { selectApplicablePlugins } from './safety/ordering.js';
import { Isolator } from './safety/isolate.js';
import { runConfigWaterfall, type ConfigTapFn } from './config/waterfall.js';
import { Selection, isSelected, type DeclarativeSelection } from './config/select.js';
import { discoverPlugins, discoveredFromPlugins, type DiscoveredPlugin } from './discovery/discover.js';
import { validateManifest, type EverManifest } from './discovery/manifest.js';
import { loadConfigSchema, validateOptions } from './discovery/schema.js';
import { buildGrants, GrantEnforcer, type ResourceGrant } from './grants/needs.js';
import { EnvSecretsProvider, type SecretsProvider } from './grants/secrets.js';
import { providerUnresolved } from './errors.js';
import { AgentRuntimeRef, type ProjectLayout, type LayoutResolution } from '@ever-zero/core';
import { MaterializationProviderRef } from '@ever-zero/plugin';
import { resolveRuntime, RUNTIME_SELECTION_LAYER } from './lifecycle/resolve-runtime.js';
import { computeLayoutResolution, emitLayoutDecisions } from './lifecycle/layout-resolve.js';
import type { RuntimeRegistry } from './registry/runtime-registry.js';
import {
  resolveMaterialize,
  MATERIALIZE_SELECTION_LAYER,
  type MaterializeRegistry,
} from './lifecycle/resolve-materialize.js';
import {
  resolveExportAdapters,
  EXPORT_ADAPTER_REF_ID,
  type ExportAdapterResolution,
} from './lifecycle/resolve-export-adapters.js';
import {
  resolveGovernance,
  type GovernanceResolution,
  type FrameworkContribution,
} from './lifecycle/governance-resolve.js';
import { resolveSecrets, type SecretsResolution } from './lifecycle/resolve-secrets.js';
import {
  resolveSandbox,
  type ClearedArtifactJs,
  type SandboxResolution,
} from './lifecycle/resolve-sandbox.js';
import { resolveDurable } from './lifecycle/resolve-durable.js';
import { DurableRegistry } from './registry/durable-registry.js';
import { GovernanceProviderRef } from '@ever-zero/core';
import type { GovernanceProvider, GovernancePosture, SandboxProvider, DurableExecutionProvider, AuditSink } from '@ever-zero/core';

/** Options to construct a kernel (contracts/kernel-api.ts §100-106). */
export interface KernelOptions {
  /** Project root containing ever.yml + node_modules with plugin packages. */
  root: string;
  env: Env;
  /** Selection surface read from ever.yml. */
  selection: DeclarativeSelection;
  /** Run mode for `apply` filtering. Default: 'dev'. */
  mode?: Mode;
  /** Injected secrets backend (host integration). Default: env-backed. */
  secretsProvider?: SecretsProvider;
  /**
   * Injected ACTIVE server-sandbox provider (054, the host/placement-injected chain rung —
   * today's implicit placement-default selection made explicit). Consulted ONLY when no plugin
   * wins `SandboxProviderRef`; absent BOTH, the LOCKED OSS `node:vm` floor
   * (`createDefaultSandboxProvider`) resolves — byte-for-byte today's default (FR-001, NFR-003).
   */
  sandboxProvider?: SandboxProvider;
  /**
   * The heal loop's GatePass→compiled-JS accessor (054 contract I12): threaded ONCE at boot into
   * whichever sandbox provider wins (`createDefaultSandboxProvider(clearedJs)` for the floor; the
   * optional structural `withClearedJs` seam for a plugin/option winner) so a server-sandbox run
   * executes the CLEARED artifact — never the `() => ''` empty-program default. Absent ⇒ the floor
   * runs a no-op liveness probe (prior behavior, additive).
   */
  sandboxClearedJs?: ClearedArtifactJs;
  /**
   * Injected creds-free `process` durable runner (055 host integration — e.g. the CLI passes
   * @ever-zero/runtime's child-process-backed runner so `0 ui` console jobs spawn REAL processes).
   * Default: the in-memory in-process floor (`createInProcessDurableProvider`), so the durable
   * seam ALWAYS resolves with zero credentials (FR-006). A plugin bound to
   * `DurableExecutionProviderRef` (an `ever.yml` `runner:` selection) wins over this option.
   */
  durableProvider?: DurableExecutionProvider;
  /**
   * The host-supplied boot substrate `{ fs, http, dir }` threaded onto every
   * plugin's {@link PluginContext} as `ctx.boot` (FR-002, Appendix L.5). A
   * provider reads it to build its default backend at load — e.g.
   * `@ever-zero/git-generic` wires its isomorphic-git data-plane against this explicit
   * fs + http so the same code runs on Node and Deno/edge. Absent ⇒ `ctx.boot` is
   * `undefined` and a provider degrades to its own unconfigured fallback (the
   * field is additive; a creds-free boot needs no host integration).
   */
  boot?: BootContext;
  /**
   * Per-plugin options keyed by plugin name (the host reads these from ever.yml).
   * When a plugin declares a `configSchema` in its manifest, the kernel validates
   * THIS plugin's options against that Standard Schema in the load phase (§73.2),
   * before the plugin module is imported — a plugin whose options fail its own
   * schema is contained + degraded rather than loaded. Absent ⇒ each plugin's
   * options default to `{}` (which still exercises required-field checks).
   */
  pluginOptions?: Record<string, unknown>;
  /**
   * Host-supplied 047-style governance framework contributions, forwarded VERBATIM into the always-on
   * governance resolver's `frameworks` handshake (039 FR-018 + tighten-only floor-guard, FR-014). Each
   * is the GENERIC kernel placeholder `{ name, minTier?, tighten? }` — the kernel stays SEC-type-free
   * (NFR-006): the HOST (the CLI) recognizes an opt-in framework selection (e.g. `compliance.frameworks:
   * [sec]`), loads that framework package, and projects its contribution onto this generic shape via the
   * package's own adapter BEFORE handing it here. A selected framework whose `minTier` exceeds the active
   * risk tier is a CONFIG ERROR at boot (fail-loud); a met framework TIGHTENS the posture. ABSENT ⇒ the
   * bare 039 posture (strictly additive — a project with no framework selection boots byte-identically).
   */
  governanceFrameworks?: readonly FrameworkContribution[];
  /**
   * Host-supplied `AuditSink` for the always-on governance resolver's fail-closed audit-mandate check
   * (039 Acceptance #9 / NFR-002). A mandated-audit tier (high/critical — or a framework that tightens
   * into one) with NO resolvable sink REFUSES to boot. The generic `@ever-zero/core` `AuditSink` type keeps
   * the kernel SEC-type-free (NFR-006); the HOST wires the concrete destination (e.g. an opt-in
   * framework's conforming sink). ABSENT ⇒ today's behaviour: a mandated-audit tier with no sink fails
   * closed (strictly additive — low/standard tiers never consult it).
   */
  governanceAuditSink?: AuditSink;
}

/** The result of a completed boot resolution: typed tokens only (§75.3). */
export interface ResolvedRuntime {
  registry: Registry;
  config: Config;
  grants: ReadonlyMap<string, ResourceGrant>;
  /** Plugins whose capability degraded due to a contained failure (FR-017). */
  degraded: readonly string[];
  /**
   * The repo binding resolved by the first-bail `repo:resolve` hook chain, plus
   * the plugin that answered — or `undefined` if no plugin tapped/answered. The
   * resolve phase is decided ONCE here at boot; the request path never
   * re-resolves (FR-010, §75.3).
   */
  repo?: { plugin: string; binding: RepoBinding };
  /** The model binding resolved by the first-bail `model:resolve` hook chain. */
  model?: { plugin: string; binding: ModelBinding };
  /**
   * The single active runtime (035) — the `AgentRuntimeRef` winner resolved ONCE at boot. Native
   * by default (zero config); a guest runtime when `ever.yml` `runtime:` selects one. Carries the
   * booted handle, the source plugin name (`'native'` for the default), the request-path facet
   * accessor (`requestFacet()`), and the least-privilege by-name `secret` boundary. The request
   * pipeline reads `runtime.requestFacet()` so it never re-resolves an `AgentProvider` itself
   * (FR-003/FR-004/FR-009/FR-010, NFR-001, §75.3). Always present after a successful boot.
   */
  runtime?: RuntimeRegistry;
  /**
   * The single active generation/materialization seam (037) — the `MaterializationProviderRef`
   * winner resolved ONCE at boot. `undefined` when the seam is DORMANT (the native, code-free
   * default — no `materialize:` token AND no code-shaped `runtime:` guest selected; FR-023). Present,
   * carrying the bound provider + the source plugin name, when a `materialize:` token is selected OR a
   * code-shaped guest arms the seam via `runtime:` (035 + 037 compose). The build path reads the
   * bound provider so it never re-resolves the seam (Principle 8, §75.3). Additive: with no provider
   * present / native default, this stays `undefined` and boot behavior is unchanged.
   */
  materialize?: MaterializeRegistry;
  /**
   * The accumulating `ever.export` export-adapter registry (046) — the MERGED, composite
   * `ExportAdapterRegistry` resolved ONCE at boot from EVERY installed `@ever-zero/export-*` plugin's
   * `ever.export` contribution. `undefined` when NO export plugin is installed (the ref stays DORMANT —
   * the native, code-free default; boot unchanged). UNLIKE the single-winner `materialize` seam, this
   * is an accumulating multi-winner set (Principle 8/9): `registry.list()` concatenates every adapter,
   * `registry.get(id)` returns the first match. `0 export <named-target>` reads the bound merged
   * registry to resolve a named adapter so it never re-resolves (resolve once, §75.3). Additive: with no
   * export plugins this stays `undefined` and existing boot behavior is unchanged (CON-001).
   */
  exportAdapters?: ExportAdapterResolution;
  /**
   * The frozen, always-on `ProjectLayout` (036) — the per-concept recognition view of
   * `KernelOptions.root`, resolved ONCE EARLY in boot (before provider/runtime selection) and frozen
   * for the process lifetime. There is no plugin behind it and no `layout:`-as-selection entry that
   * picks it: the single always-on resolver runs once, producing this view. Downstream consumers
   * (skills loader, memory store, sub-agent registry, instruction assembly, workflow/hook surfaces)
   * read *locations* from it; this seam re-implements none of them. ADDITIVE: a boot with no layout
   * signals still succeeds; existing single-path `root` behavior is unchanged (CON-001). Present
   * after every successful boot.
   */
  resolvedLayout?: ProjectLayout;
  /**
   * The coordinated, frozen `GovernancePosture` (039) — the always-on native risk-tier governance
   * engine's output, resolved ONCE at boot from the declared `compliance.risk_tier` (default
   * `standard`, FR-002) through the fixed `TIER_POSTURE` mapping (or a registry-bound
   * `GovernanceProvider` seam). Like the 036 layout resolver, the engine is ALWAYS-ON: no
   * `providers:`/`compliance:`-as-selection entry picks it, and a fixed default binds with no plugin.
   * The EXISTING policy gate + five-mode permission model + sub-agent tool scope CONSUME this posture;
  /**
   * the per-request gate path never re-decides (NFR-007). A mandated-audit tier (high/critical) with
   * no resolvable `AuditSink` REFUSES to boot (fail-closed, Acceptance #9). Present after every
   * successful boot. ADDITIVE: a boot with no `compliance:` block resolves the safe `standard` default
   * and existing behavior is unchanged (CON-001).
   */
  posture?: GovernancePosture;
  /**
   * The single active SECRETS BACKEND (051-secrets-providers) — the `SecretsProviderRef` seam
   * resolved ONCE at boot with the strict chain: plugin winner > `KernelOptions.secretsProvider` >
   * `EnvSecretsProvider` (FR-001/FR-002, NFR-007). Carries the provider + its provenance so hosts
   * (the CLI `0 env`/`0 secret` paths, the dashboard's provider bindings) reach the SAME backend
   * the kernel bound — the request path never re-resolves. Present after every successful boot;
  /**
   * with no plugin and no option this is byte-for-byte today's env default (FR-001, additive).
   */
  secrets?: SecretsResolution;
  /**
   * The single active SERVER-SANDBOX provider (054-server-sandbox-providers) — the
   * `SandboxProviderRef` seam resolved ONCE at boot with the strict chain: plugin winner >
   * `KernelOptions.sandboxProvider` > `createDefaultSandboxProvider()` (the LOCKED OSS `node:vm`
   * floor; FR-001/FR-002, NFR-003/NFR-008). Carries the provider + its provenance so hosts (the
   * placement/policy path that runs the server-sandbox tier, the dashboard's provider bindings)
   * reach the SAME provider the kernel bound — the request path never re-resolves. The existing
   * per-backend tokens (`ever.sandbox.vercel`, `ever.sandbox.agentos`) KEEP resolving alongside
   * (FR-004). Present after every successful boot; with no plugin and no option this is
   * byte-for-byte today's `node:vm` default (additive).
   */
  sandbox?: SandboxResolution;
  /**
   * The single active DURABLE-EXECUTION backend (055-durable-execution-providers) — the
   * `DurableExecutionProviderRef` seam resolved ONCE at boot with the strict chain: plugin winner >
   * `KernelOptions.durableProvider` > the creds-free in-memory `process` floor (FR-001/FR-005/
   * FR-006, NFR-008). Carries the booted winner + its provenance behind the `DurableRegistry`
   * facade (start/status/attach/end + kind honesty) so hosts (`0 ui`, the console surface, a
   * hosted wrapper) drive durable jobs through the ONE winner — the request path never re-resolves
   * (the durable job is the EXCEPTION path, never the hot path, P4). Present after every
   * successful boot; with no plugin and no option, durable jobs run in-process with ZERO
   * credentials (FR-006, additive — nothing existing changes).
   */
  durable?: DurableRegistry;
}

/** Options for an unload pass (`0 remove <name>` / dispose). */
export interface UnloadOptions {
  /**
   * Restrict teardown to a single plugin by name (`0 remove <name>`). When
   * omitted, every loaded plugin is torn down (a full kernel dispose). A name
   * that no loaded plugin matches is a no-op (nothing to tear down).
   */
  plugin?: string;
  /** Why the plugin(s) are being torn down — threaded onto `TeardownCtx.reason`. */
  reason?: string;
}

/** The public kernel surface (contracts/kernel-api.ts §122-140). */
export interface Kernel {
  discover(): Promise<DiscoveredPlugin[]>;
  boot(plugins: DiscoveredPlugin[]): Promise<ResolvedRuntime>;
  runSequential(phase: 'build' | 'deploy', ctx: unknown): Promise<void>;
  fireParallel(phase: 'observe', event: unknown): void;
  /**
   * Run the `teardown` phase — the inverse of `load` (`0 remove <name>` /
   * dispose). Each torn-down plugin's `teardown` hook runs SEQUENTIALLY and
   * awaited, in REVERSE load order, so a plugin disposes before the ones it
   * depended on. Returns the names of the plugins that were torn down (those
   * that actually tapped `teardown`). Throws if called before `boot()`.
   */
  unload(opts?: UnloadOptions): Promise<string[]>;
}

/** A loaded plugin paired with its manifest + grant (the boot working set). */
interface LoadedPlugin {
  plugin: EverPlugin;
  manifest: EverManifest;
  grant: ResourceGrant;
}

class KernelImpl implements Kernel {
  private readonly mode: Mode;
  private readonly selection: Selection;
  private readonly secretsProvider: SecretsProvider;
  /**
   * The 051 boot-resolved ACTIVE secrets backend (plugin winner > opts > env). Starts as the
   * bootstrap provider (opts ?? env) so the load-phase plugin contexts — including a backend
   * plugin reading its OWN access token — resolve through env only (FR-011, no self-chaining);
  /**
   * swapped to the resolved winner right after the provider resolve so every later phase
   * (runtime/materialize/export/governance) consults the active backend (FR-002, FR-013).
   */
  private activeSecretsProvider: SecretsProvider;
  /** The host-supplied boot substrate threaded onto every plugin context (FR-002). */
  private readonly bootContext: BootContext | undefined;
  /** Post-boot taps, captured during boot so build/deploy/observe can run later. */
  private bootBus: LifecycleBus | undefined;
  private bootIsolator: Isolator | undefined;
  /**
   * The plugin names in LOAD order, captured at boot. `unload()` walks these in
   * REVERSE so a plugin tears down before the ones it loaded after / depended on
   * (the inverse of the forward load order — see `teardown` in phases.ts).
   */
  private loadOrder: readonly string[] | undefined;
  /**
   * The resolved setup surface captured at boot. `unload()` reuses it to build
   * each plugin's `TeardownCtx` so a plugin disposes against the SAME registry /
   * config / bindings it set up against (mirrors the load/setup handoff).
   */
  private setupCtx: SetupCtx | undefined;

  constructor(private readonly opts: KernelOptions) {
    this.mode = opts.mode ?? 'dev';
    this.selection = new Selection(opts.selection);
    this.secretsProvider = opts.secretsProvider ?? new EnvSecretsProvider();
    this.activeSecretsProvider = this.secretsProvider;
    this.bootContext = opts.boot;
  }

  /** Discover plugins on disk (FR-011, FR-012). Lazy `load()`; no execution. */
  discover(): Promise<DiscoveredPlugin[]> {
    return discoverPlugins({ root: this.opts.root });
  }

  /**
   * Run the typed lifecycle ONCE. Returns the resolved runtime. A throwing
   * plugin is contained and attributed (FR-017); a selected-but-unprovided token
   * surfaces PROVIDER_UNRESOLVED (FR-008); a same-scope redeclaration surfaces
   * TOKEN_REDECLARED (FR-016) — both are re-thrown (structural boot failures).
   */
  async boot(plugins: DiscoveredPlugin[]): Promise<ResolvedRuntime> {
    const isolator = new Isolator({ rethrowStructural: true });

    // --- Phase: load (validate manifests, derive grants, import plugin code) ---
    // The manifest is pure DATA we can reason about BEFORE importing the plugin
    // module (§73.2): validate its structural invariants (FR-011/14/15) and — when
    // it declares a `configSchema` — its options against that Standard Schema. A
    // plugin that fails either check is contained + degraded and NEVER loaded, so
    // a malformed/misconfigured plugin can't run code in this boot.
    const grants = buildGrants(plugins.map((d) => d.manifest));
    const loaded: LoadedPlugin[] = [];
    for (const d of plugins) {
      if (!(await this.validateForLoad(isolator, d))) continue; // contained + degraded
      const plugin = await isolatorLoad(isolator, d);
      if (plugin === undefined) continue; // a plugin that failed to load is contained
      loaded.push({
        plugin,
        manifest: d.manifest,
        grant: grants.get(d.name) ?? { plugin: d.name, net: [], secrets: [], fs: [] },
      });
    }

    // --- Order + applicability (enforce pre|post, apply mode/predicate) ---
    // A plugin's `apply` PREDICATE is plugin code: if it throws, contain and
    // attribute it (FR-017) and treat the plugin as NOT applicable, rather than
    // letting one bad predicate abort the whole boot.
    //
    // The predicate runs BEFORE the config waterfall, so seed the config it sees
    // from the operator's `ever.yml` SELECTION (the `runtime:`/`materialize:`/
    // `extensions:`/`secrets:` surface; `Selection.toApplyConfig`). Without this,
    // an opt-in runtime/materialize/extension plugin whose `apply` predicate
    // decides from the selection (one that reads `runtime:`, `materialize:`, or
    // `extensions:`) would see an EMPTY config and gate itself OUT despite being
    // selected — and `resolveRuntime`/`resolveMaterialize` would then throw
    // PROVIDER_UNRESOLVED for the very seam the operator picked. Strictly additive
    // (FR-019): a plugin with no `apply`, a mode-gated `apply`, or a predicate
    // reading keys not in the selection is unaffected. The config WATERFALL still
    // seeds from `{}` (below), so the merged `Config` handed to providers/hooks is
    // unchanged — this surfaces the selection to applicability ONLY.
    const applyConfig: Config = this.selection.toApplyConfig();
    const seedConfig: Config = {};
    const ordered = selectApplicablePlugins(
      loaded.map((l) => l.plugin),
      this.mode,
      applyConfig,
      this.opts.env,
      (plugin, error) => {
        isolator.guard(plugin.name, 'select', () => {
          throw error;
        });
        return false;
      },
    );
    const byName = new Map(loaded.map((l) => [l.plugin.name, l] as const));
    const orderedLoaded = ordered.map((p) => byName.get(p.name)).filter((x): x is LoadedPlugin => !!x);

    // --- Phase: resolve the always-on layout ONCE, EARLY (036) ---
    // The contract resolves the layout "once at boot, before provider/runtime selection" and freezes
    // it for the process lifetime. So compute it HERE — after load/order, before select/resolve — so
    // the frozen per-concept recognition view exists before any phase that consumes locations. This
    // is distinct from the 035 runtime resolve, which runs AFTER providers. The decision is made now;
    // the per-concept observability events are emitted AFTER register (below) so they reach the obs
    // sinks the register phase accumulates. ADDITIVE: a boot with no layout signals still succeeds
    // and existing single-path `root` behavior is unchanged (CON-001).
    const layoutResolution: LayoutResolution = await computeLayoutResolution({
      root: this.opts.root,
      selection: this.selection,
    });

    // --- Build per-plugin least-privilege contexts (T041) ---
    const bus = new LifecycleBus();
    const contexts = new Map<string, PluginContext>();
    const config0 = seedConfig;
    for (const l of orderedLoaded) {
      contexts.set(
        l.plugin.name,
        makeContext(l, config0, this.opts.env, this.secretsProvider, this.bootContext),
      );
    }

    // Register every plugin's hooks onto the bus, in order.
    for (const l of orderedLoaded) {
      registerHooks(bus, l.plugin);
    }

    // --- Phase: config (waterfall, deep-merged) ---
    // `LifecycleHooks['config']` is exactly `ConfigTapFn`; the taps are already
    // typed, the alias just names the runner's parameter shape.
    const configTaps: ReadonlyArray<Tap<ConfigTapFn>> = bus.tapsFor('config');
    const config = runConfigWaterfall(configTaps, config0, this.opts.env, isolator.guard);

    // Refresh contexts with the merged config (providers see the final config).
    for (const l of orderedLoaded) {
      contexts.set(
        l.plugin.name,
        makeContext(l, config, this.opts.env, this.secretsProvider, this.bootContext),
      );
    }

    // --- Phase: select + resolve (first/bail; the selected winner binds) ---
    // Each provider binding carries its own least-privilege context (see
    // bindProvider), so the registry-level context is unused for providers.
    const registry = new Registry();
    this.resolveProviders(orderedLoaded, registry, contexts);

    // Resolve the repo + model bindings via the first-bail hook chains
    // (`repo:resolve` / `model:resolve`). These are the FIRST-BAIL hooks the
    // phase table declares for the `resolve` phase: each registered tap is tried
    // in plugin order and the FIRST to answer (non-null) wins; the rest bail.
    // Decided ONCE here at boot — the request path never re-resolves (§75.3).
    const repo = this.resolveFirstBail<RepoBinding>(bus, 'repo:resolve', config, isolator);
    const model = this.resolveFirstBail<ModelBinding>(bus, 'model:resolve', config, isolator);

    // --- Phase: register (accumulate all contributions) ---
    this.runRegister(orderedLoaded, registry, isolator);

    // Emit the always-on layout's per-concept decision on the EXISTING observability point (036).
    // Done AFTER register so the obs sinks the register phase accumulated receive the events; the
    // layout itself was already DECIDED early (above). No new telemetry channel; the projection is
    // pure @ever-zero/core data emitted at the kernel layer (IO-free core cannot runtime-import the point).
    emitLayoutDecisions(registry, layoutResolution);

    // --- Phase: resolve the ACTIVE SECRETS BACKEND ONCE (051) ---
    // AFTER providers resolve (the generic first/bail pass bound the `secrets:`-layer winner — or
    // threw the FR-018 typed selection error for a selected-but-missing backend) and register
    // accumulates. Chain: plugin winner > opts.secretsProvider > EnvSecretsProvider (FR-002); with
    // no plugin and no option this is byte-for-byte today's env default (FR-001). Every later
    // phase (runtime/materialize/export/governance) consults the ACTIVE backend so granted by-name
    // secrets resolve through the winner under the same GrantEnforcer least privilege (FR-013);
    // the load-phase plugin contexts above were built on the BOOTSTRAP provider, so a backend's
    // OWN access token resolves via env only — never through the backend being bootstrapped
    // (FR-011). Resolution is once-at-boot; value resolution stays lazy by name (NFR-007).
    const secretsResolution: SecretsResolution = resolveSecrets({
      registry,
      selection: this.selection,
      ...(this.opts.secretsProvider !== undefined
        ? { optionsProvider: this.opts.secretsProvider }
        : {}),
    });
    this.activeSecretsProvider = secretsResolution.provider;

    // --- Phase: resolve the ACTIVE SERVER-SANDBOX PROVIDER ONCE (054) ---
    // AFTER providers resolve (the generic first/bail pass bound the `sandbox:`-layer winner — or
    // threw PROVIDER_UNRESOLVED for a selected-but-missing backend, the FR-006 boot error's boot-
    // path twin). Chain: plugin winner > opts.sandboxProvider > createDefaultSandboxProvider()
    // (FR-002); with no plugin and no option this is byte-for-byte today's LOCKED OSS `node:vm`
    // floor (FR-001, NFR-003 — OSS-only-defaults). The heal loop's cleared-artifact accessor
    // (`opts.sandboxClearedJs`) is threaded HERE, ONCE, into whichever provider wins (contract
    // I12) so a server-sandbox run executes the CLEARED artifact — never an empty program. The
    // per-backend tokens (`ever.sandbox.vercel`, `ever.sandbox.agentos`) keep resolving alongside
    // (FR-004); the request path reads the bound provider and never re-resolves (NFR-008).
    const sandboxResolution: SandboxResolution = resolveSandbox({
      registry,
      selection: this.selection,
      ...(this.opts.sandboxProvider !== undefined
        ? { optionsProvider: this.opts.sandboxProvider }
        : {}),
      ...(this.opts.sandboxClearedJs !== undefined
        ? { clearedJs: this.opts.sandboxClearedJs }
        : {}),
    });

    // --- Phase: resolve the ACTIVE DURABLE-EXECUTION BACKEND ONCE (055) ---
    // AFTER providers resolve (the generic first/bail pass bound the `runner:`-layer winner — or
    // threw the FR-014 typed selection error for a selected-but-missing backend) and register
    // accumulates. Chain: plugin winner > opts.durableProvider > the creds-free in-memory
    // `process` floor (FR-001/FR-005/FR-006); with no plugin and no option, durable jobs run
    // IN-PROCESS with ZERO credentials (OSS-only-defaults, NFR-005). Resolved once; the request
    // path never re-resolves (NFR-008) — the durable job is the EXCEPTION path (re-bake/console),
    // never the request hot path (P4).
    const durableResolution = resolveDurable({
      registry,
      selection: this.selection,
      ...(this.opts.durableProvider !== undefined
        ? { optionsProvider: this.opts.durableProvider }
        : {}),
    });

    // --- Phase: resolve the active runtime ONCE (035) ---
    // AFTER providers resolve (so the default `AgentProvider` is bound) and register accumulates.
    // Native by default (zero config); a guest when `ever.yml` `runtime:` selects one. Exactly one
    // winner; a selected-but-missing runtime fails loud (PROVIDER_UNRESOLVED), two matches conflict
    // (TOKEN_REDECLARED) — both structural, propagated like the other resolve-phase failures. The
    // winner is booted once here; the request path reads `runtime.requestFacet()` and never
    // re-resolves (FR-003/FR-004/FR-009/FR-010, §75.3). Additive: with no runtime plugin present
    // the native default kicks in, so existing boot behavior is unchanged.
    const runtimeRegistry = await resolveRuntime({
      plugins: orderedLoaded.map((l) => l.plugin),
      registry,
      selection: this.selection,
      grants,
      secretsProvider: this.activeSecretsProvider,
      ...(this.opts.pluginOptions !== undefined ? { pluginOptions: this.opts.pluginOptions } : {}),
    });

    // --- Phase: resolve the materialization seam ONCE (037) ---
    // AFTER providers + the runtime resolve. Native by default (FR-023): the seam stays DORMANT
    // unless a `materialize:` token is selected OR a code-shaped guest is selected via `runtime:`
    // (035 + 037 compose). Exactly ONE winner; a selected-but-missing materialize provider fails
    // loud (PROVIDER_UNRESOLVED), two matches conflict (TOKEN_REDECLARED) — both structural,
    // propagated like the other resolve-phase failures. The winner binds once here; the build path
    // reads the bound provider and never re-resolves the seam (Principle 8, §75.3). Additive: with no
    // materialize provider / native default the seam stays dormant, so boot behavior is unchanged.
    const materializeRegistry = resolveMaterialize({
      plugins: orderedLoaded.map((l) => l.plugin),
      registry,
      selection: this.selection,
      grants,
      secretsProvider: this.activeSecretsProvider,
      ...(this.opts.pluginOptions !== undefined ? { pluginOptions: this.opts.pluginOptions } : {}),
    });

    // --- Phase: resolve the accumulating ever.export export-adapter registry ONCE (046) ---
    // AFTER the materialize resolve. UNLIKE the single-winner `materialize` seam, the `ever.export` ref
    // is ACCUMULATING: EVERY installed `@ever-zero/export-*` plugin's `ever.export` contribution is merged
    // into one composite `ExportAdapterRegistry` and bound once (DEFAULT = auto-accumulate-all, zero
    // config — no `export:`-as-selection narrows them). The generic provider pass above SKIPS
    // `EXPORT_ADAPTER_REF_ID`, so this resolver OWNS the ref and several providers never trip
    // TOKEN_REDECLARED (the expected accumulating case). `0 export <named-target>` reads the bound merged
    // registry to resolve a named adapter, so it never re-resolves (§75.3). Additive: a repo with NO
    // export plugins ⇒ the ref stays DORMANT (undefined) and boot is unchanged (CON-001).
    const exportAdapters = resolveExportAdapters({
      plugins: orderedLoaded.map((l) => l.plugin),
      registry,
      grants,
      secretsProvider: this.activeSecretsProvider,
      ...(this.opts.pluginOptions !== undefined ? { pluginOptions: this.opts.pluginOptions } : {}),
    });

    // --- Phase: resolve the always-on governance posture ONCE (039) ---
    // AFTER providers + the runtime + materialize resolve, modelled on the 036 always-on layout
    // resolver: the engine is ALWAYS-ON — no `compliance:`-as-selection picks it. A registry-bound
    // `GovernanceProvider` (e.g. a future 047 framework behind the seam) is used if present; otherwise
    // the fixed default `TIER_POSTURE` mapping binds with no plugin. The declared `compliance.risk_tier`
    // (default `standard`, FR-002; an invalid value was already rejected at `Selection` construction,
    // FR-016) resolves ONCE into a coordinated, frozen `GovernancePosture`. A mandated-audit tier with
    // no resolvable `AuditSink` refuses to boot (fail-closed, Acceptance #9). Transport secrets (audit /
    // kill-switch) resolve BY NAME through the existing secrets boundary (FR-020, P9), never inlined.
    // The per-request gate path never re-decides (NFR-007). Additive: with no `compliance:` block the
    // safe `standard` default resolves and existing boot behavior is unchanged.
    const governance = await this.resolveGovernancePosture(registry);

    // --- Phase: render:setup / server:setup (sequential; seam for the runtime) ---
    // T042: hand the resolved providers + accumulated contributions to the
    // setup-phase plugins as REAL objects (not the empty `{}` this used to pass).
    // `render:setup` receives a SetupCtx carrying the bound `registry` (resolve
    // once + every contribution), the merged config/env/mode, and the resolved
    // repo/model bindings; `server:setup` receives a Server that extends it with a
    // `mounts` sink it can register handlers against. Both are owned by the
    // out-of-scope runtime, which narrows the `unknown`-typed registry to its
    // CapabilityRegistry view — the kernel stays vendor-free.
    const setupCtx: SetupCtx = {
      registry,
      config,
      env: this.opts.env,
      mode: this.mode,
    };
    if (repo !== undefined) setupCtx.repo = repo;
    if (model !== undefined) setupCtx.model = model;
    await runSequentialKind('render:setup', bus.tapsFor('render:setup'), setupCtx, isolator.guard);

    const server: Server = { ...setupCtx, mounts: [] };
    await runSequentialKind('server:setup', bus.tapsFor('server:setup'), server, isolator.guard);

    // Retain post-boot state so build/deploy/observe can run against the same bus.
    this.bootBus = bus;
    this.bootIsolator = isolator;
    // Retain the load order + resolved setup surface so `unload()` can tear down
    // plugins in reverse against the same registry/config/bindings (the inverse
    // of load — see `teardown` in phases.ts).
    this.loadOrder = orderedLoaded.map((l) => l.plugin.name);
    this.setupCtx = setupCtx;

    const runtime: ResolvedRuntime = {
      registry,
      config,
      grants,
      degraded: isolator.failedPlugins(),
      // The frozen always-on layout (036), decided early above. Attached to every successful boot.
      resolvedLayout: layoutResolution.layout,
    };
    if (repo !== undefined) runtime.repo = repo;
    if (model !== undefined) runtime.model = model;
    if (runtimeRegistry !== undefined) runtime.runtime = runtimeRegistry;
    if (materializeRegistry !== undefined) runtime.materialize = materializeRegistry;
    if (exportAdapters !== undefined) runtime.exportAdapters = exportAdapters;
    runtime.posture = governance.posture;
    // 051: expose the boot-resolved secrets seam (provider + provenance) so hosts (the CLI
    // `0 env`/`0 secret` paths, the dashboard's provider bindings) reach the SAME backend the
    // kernel bound — never re-resolving (FR-002, NFR-007).
    runtime.secrets = secretsResolution;
    // 054: expose the boot-resolved server-sandbox seam (provider + provenance) so hosts (the
    // placement/policy server-sandbox call site, the dashboard's provider bindings) reach the
    // SAME provider the kernel bound — never re-resolving (FR-002, NFR-008).
    runtime.sandbox = sandboxResolution;
    // 055: expose the boot-resolved durable seam (winner + provenance behind the DurableRegistry
    // facade) so hosts drive durable jobs through the ONE booted winner — never re-resolving
    // (FR-001/FR-005, NFR-008).
    runtime.durable = new DurableRegistry(
      durableResolution.provider,
      durableResolution.source,
      durableResolution.selected,
    );
    return runtime;
  }

  /**
   * Resolve the always-on governance posture ONCE at boot (039). Uses a registry-bound
   * `GovernanceProvider` (the seam — a future 047 framework binds behind it) when present, else the
   * fixed default `TIER_POSTURE` mapping (no plugin required, the 036-style always-on pattern). The
   * declared `compliance:` block drives WHAT posture resolves; transport secrets (audit / kill-switch)
   * resolve BY NAME through the kernel's existing secrets boundary (FR-020, P9) — only the NAMES the
   * `compliance:` block declares are consulted, never an arbitrary read. A mandated-audit tier with no
   * resolvable `AuditSink` refuses to boot (fail-closed, Acceptance #9). No `AuditSink` is bound at the
   * kernel layer in v1 (the runtime's apply-posture/audit layer wires the concrete sink behind the
   * seam, additive-later); so a high/critical tier declared in `ever.yml` without a sink surfaces the
   * fail-closed boot refusal here, as the contract requires.
   */
  private async resolveGovernancePosture(registry: Registry): Promise<GovernanceResolution> {
    const provider = registry.tryResolve<GovernanceProvider>(GovernanceProviderRef);
    const policy = this.selection.compliance();
    // The named transport-secret resolver (FR-020, P9): consults ONLY the names the `compliance:`
    // block declares (audit + kill-switch transport), by name, through the injected secrets provider.
    // Never reads an arbitrary secret and never inlines a value into config.
    const declaredSecretNames = new Set<string>(
      [policy?.audit?.transportSecret, policy?.kill_switch?.transportSecret].filter(
        (n): n is string => typeof n === 'string' && n.length > 0,
      ),
    );
    const resolveSecret = async (name: string): Promise<string | undefined> => {
      if (!declaredSecretNames.has(name)) return undefined; // undeclared ⇒ denied (least privilege)
      const value = await this.activeSecretsProvider.get?.(name);
      return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
    };
    return resolveGovernance({
      selection: this.selection,
      ...(provider !== undefined ? { provider } : {}),
      resolveSecret,
      // Forward the host-projected 047-style framework contributions (039 FR-018 handshake + tighten-only
      // floor, FR-014). GENERIC placeholders only — no SEC type crosses the seam (NFR-006). ABSENT ⇒ the
      // bare 039 posture (additive). This is the wiring that makes a selected `compliance.frameworks`
      // entry take real runtime effect (previously the resolver accepted `frameworks` but the kernel
      // never passed them, so a selected framework was inert).
      ...(this.opts.governanceFrameworks !== undefined
        ? { frameworks: this.opts.governanceFrameworks }
        : {}),
      // Forward the host-wired AuditSink so a mandated-audit tier (or a framework that tightens into one)
      // has a resolvable sink — else the resolver fails closed (Acceptance #9). ABSENT ⇒ today's
      // fail-closed behaviour for a mandated tier (additive).
      ...(this.opts.governanceAuditSink !== undefined
        ? { auditSink: this.opts.governanceAuditSink }
        : {}),
    });
  }

  /**
   * Drive a FIRST-BAIL resolve hook chain (`repo:resolve` / `model:resolve`):
   * try each registered tap in plugin order and take the FIRST non-null answer
   * (the rest bail). A throwing tap is contained + attributed (FR-017) and
   * treated as "no answer", so one bad resolver never aborts the boot. Returns
   * the winner `{ plugin, binding }` or `undefined` when no tap answered.
   */
  private resolveFirstBail<B>(
    bus: LifecycleBus,
    phase: 'repo:resolve' | 'model:resolve',
    config: Config,
    isolator: Isolator,
  ): { plugin: string; binding: B } | undefined {
    const taps = bus.tapsFor(phase) as ReadonlyArray<Tap<(ctx: ResolveCtx) => B | null>>;
    // The resolve ctx is the kernel's typed handoff: the merged config plus the
    // boot env/mode, so a resolver can decide based on what the project selected.
    const ctx: ResolveCtx = { config, env: this.opts.env, mode: this.mode };
    const winner = runFirstBail<ResolveCtx, B>(phase, taps, ctx, isolator.guard);
    if (winner === undefined) return undefined;
    return { plugin: winner.plugin, binding: winner.value };
  }

  /**
   * Validate a discovered plugin in the LOAD phase BEFORE its module is imported
   * (§73.2). Two checks, both creds-free and run on pure manifest data:
   *
   *  1. STRUCTURAL — `validateManifest` (name shape, secret NAMES, net hosts).
   *  2. OPTIONS — when the manifest declares a `configSchema`, load that Standard
   *     Schema from disk (`loadConfigSchema`) and validate THIS plugin's options
   *     (`opts.pluginOptions[name]`, default `{}`) against it (`validateOptions`).
   *
   * Returns `true` when the plugin may load. On any violation it routes a
   * `KernelError`-free throw through the isolator so the plugin is contained +
   * degraded (attributed to phase `'load'`) and returns `false`.
   */
  private async validateForLoad(isolator: Isolator, d: DiscoveredPlugin): Promise<boolean> {
    const structural = validateManifest(d.manifest);
    if (structural.length > 0) {
      isolator.guard(d.name, 'load', () => {
        throw new Error(`invalid manifest: ${structural.join('; ')}`);
      });
      return false;
    }

    const schemaPath = d.manifest.configSchema;
    if (schemaPath === undefined) return true;

    // Load + validate options against the plugin's own configSchema. A genuine
    // I/O / parse error (missing or malformed schema file) is itself a contained
    // load failure — a misconfigured `configSchema` degrades the plugin loudly
    // rather than silently disabling validation.
    let ok = true;
    const captured = { issues: undefined as string | undefined };
    try {
      const schema = await loadConfigSchema(schemaPath, d.dir !== undefined ? { baseDir: d.dir } : {});
      if (schema !== undefined) {
        const options = this.opts.pluginOptions?.[d.name] ?? {};
        const result = await validateOptions(schema, options);
        if (!result.ok) {
          ok = false;
          captured.issues = result.issues
            .map((i) => (i.path && i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message))
            .join('; ');
        }
      }
    } catch (err) {
      ok = false;
      captured.issues = err instanceof Error ? err.message : String(err);
    }

    if (!ok) {
      isolator.guard(d.name, 'load', () => {
        throw new Error(`invalid options for configSchema "${schemaPath}": ${captured.issues}`);
      });
      return false;
    }
    return true;
  }

  /**
   * Resolve providers via first/bail + ever.yml selection (FR-003, §32).
   *
   *  - SELECTED layers: among the providers matching the layer's selection value,
   *    the FIRST in plugin order WINS and binds; the rest do NOT bind (first/bail,
   *    quickstart §5). A layer selected in ever.yml but matched by no provider
   *    throws PROVIDER_UNRESOLVED (FR-008).
   *  - UNSELECTED refs: bind the sole provider directly. Two plugins providing the
   *    same unselected ref is ambiguous and triggers TOKEN_REDECLARED at bind
   *    time (FR-016) — the operator must add a selection to disambiguate.
   */
  private resolveProviders(
    loaded: readonly LoadedPlugin[],
    registry: Registry,
    contexts: ReadonlyMap<string, PluginContext>,
  ): void {
    // Track which (plugin, refId) pairs were claimed by a selection so the
    // unselected pass skips them. A ref id that ANY selected layer resolves
    // against is owned by that layer: only its winner binds and EVERY other
    // provider of that ref id is a loser that must not bind (quickstart §5,
    // acceptance #2) — otherwise the loser would clobber the winner (FR-016).
    const claimed = new Set<string>();
    const selectedRefIds = new Set<string>();
    // Precompute, in one pass, which (plugin, refId) pairs are governed by ANY
    // selection. This replaces the per-ref `isUnderSelection` scan in the
    // unselected pass, turning an O(providers × layers) loop into O(1) lookups.
    const underSelection = new Set<string>();
    // The `runtime:` layer + the `AgentRuntimeRef` token are OWNED by `resolveRuntime` (035); the
    // `materialize:` layer + the `MaterializationProviderRef` token are OWNED by `resolveMaterialize`
    // (037). Each alone binds its seam (native default or selected winner), applies the one-winner /
    // fail-loud / conflict policy, and resolves it under least privilege. The generic provider pass
    // here must NOT touch them, or it would (a) bind a seam impl that the dedicated resolver then
    // redeclares, or (b) throw PROVIDER_UNRESOLVED with the wrong token for a missing seam.
    const selectedLayers = this.selection
      .selectedProviders()
      .filter(([layer]) => layer !== RUNTIME_SELECTION_LAYER && layer !== MATERIALIZE_SELECTION_LAYER);
    for (const [layer] of selectedLayers) {
      for (const l of loaded) {
        for (const reg of l.plugin.provides ?? []) {
          if (reg.ref.id === AgentRuntimeRef.id) continue; // owned by resolveRuntime (035)
          if (reg.ref.id === MaterializationProviderRef.id) continue; // owned by resolveMaterialize (037)
          if (reg.ref.id === EXPORT_ADAPTER_REF_ID) continue; // owned by resolveExportAdapters (046, accumulating)
          if (isSelected(this.selection, layer, reg.ref, l.plugin.name)) {
            underSelection.add(pairKey(l.plugin.name, reg.ref.id));
          }
        }
      }
    }

    for (const [layer, chosen] of selectedLayers) {
      let winner: { l: LoadedPlugin; reg: ProviderRegistration } | undefined;
      for (const l of loaded) {
        if (winner !== undefined) break; // first/bail — stop at the first match
        for (const reg of l.plugin.provides ?? []) {
          if (reg.ref.id === AgentRuntimeRef.id) continue; // owned by resolveRuntime (035)
          if (reg.ref.id === MaterializationProviderRef.id) continue; // owned by resolveMaterialize (037)
          if (reg.ref.id === EXPORT_ADAPTER_REF_ID) continue; // owned by resolveExportAdapters (046, accumulating)
          if (!isSelected(this.selection, layer, reg.ref, l.plugin.name)) continue;
          winner = { l, reg }; // first/bail — first match wins
          break;
        }
      }
      if (winner === undefined) {
        throw providerUnresolved(chosen, layer); // FR-008
      }
      // The winning ref id is now governed by this layer: claim the winner and
      // mark the ref id so every other provider of it is skipped as a loser.
      claimed.add(pairKey(winner.l.plugin.name, winner.reg.ref.id));
      selectedRefIds.add(winner.reg.ref.id);
      this.bindProvider(registry, winner.l, winner.reg, contexts);
    }

    // Bind the sole provider of every ref not governed by a selection. A second
    // provider of the same ref here triggers TOKEN_REDECLARED (FR-016).
    for (const l of loaded) {
      for (const reg of l.plugin.provides ?? []) {
        if (reg.ref.id === AgentRuntimeRef.id) continue; // owned by resolveRuntime (035)
        if (reg.ref.id === MaterializationProviderRef.id) continue; // owned by resolveMaterialize (037)
        if (reg.ref.id === EXPORT_ADAPTER_REF_ID) continue; // owned by resolveExportAdapters (046, accumulating)
        const key = pairKey(l.plugin.name, reg.ref.id);
        if (claimed.has(key)) continue;
        // A loser of a selected ref id (or any provider under a selection) does
        // not bind in the unselected pass.
        if (selectedRefIds.has(reg.ref.id)) continue;
        if (underSelection.has(key)) continue;
        this.bindProvider(registry, l, reg, contexts);
      }
    }
  }

  private bindProvider(
    registry: Registry,
    l: LoadedPlugin,
    reg: ProviderRegistration,
    contexts: ReadonlyMap<string, PluginContext>,
  ): void {
    const ctx = contexts.get(l.plugin.name);
    const impl = reg.impl;
    // `impl` is either an eager value or a `(ctx) => T` factory. Narrow via a
    // typeof check (no unchecked cast) and bind the least-privilege context.
    const factory: (c: unknown) => unknown = isProviderFactory(impl)
      ? () => impl(ctx as PluginContext)
      : () => impl;
    registry.bindScoped(ROOT_SCOPE, l.plugin.name, reg.ref, factory, reg.lifetime ?? 'singleton');
  }

  /**
   * Run the register phase: every contribution from an ENABLED extension
   * accumulates (FR-004, FR-008).
   *
   * The phase consults the `extensions:` selection surface
   * ({@link Selection.isExtensionEnabledForPlugin}) so `ever.yml`'s
   * `extensions: [...]` actually GATES which contributions register, rather than
   * accumulating every plugin's contributions unconditionally:
   *
   *  - `extensions:` absent/empty ⇒ DEFAULT = all enabled: every plugin's
   *    `register()` runs, exactly as before any selection existed (an ever.yml
   *    with no `extensions:` list stays a no-op gate, preserving prior behavior).
   *  - `extensions:` non-empty ⇒ only plugins whose discriminating name matches a
   *    listed extension register; a gated-out plugin's `register()` is SKIPPED
   *    entirely (its contributions never reach the registry). Provider binding is
   *    unaffected — selection of swappable providers is the `providers:` surface,
   *    resolved separately in {@link resolveProviders}.
   */
  private runRegister(loaded: readonly LoadedPlugin[], registry: Registry, isolator: Isolator): void {
    for (const l of loaded) {
      const register = l.plugin.register;
      if (typeof register !== 'function') continue;
      // Gate: skip contributions from an extension the operator switched off.
      if (!this.selection.isExtensionEnabledForPlugin(l.plugin.name)) continue;
      const registrar: Registrar = {
        get<T>(point: ExtensionPoint<T>): Accumulator<T> {
          return {
            add(item: T): void {
              registry.contribute(point, item);
            },
          };
        },
      };
      isolator.guard(l.plugin.name, 'register', () => register.call(l.plugin, registrar));
    }
  }

  /** Run a post-boot sequential phase (build/deploy), awaited, in order (FR-006). */
  async runSequential(phase: 'build' | 'deploy', ctx: unknown): Promise<void> {
    const bus = this.bootBus;
    const isolator = this.bootIsolator;
    if (bus === undefined || isolator === undefined) {
      throw new Error(`Cannot run "${phase}" before boot(). Call boot() first.`);
    }
    // The public surface accepts `unknown` ctx (the build/deploy ctx shape is the
    // runtime's contract, not the kernel's) — loosen the typed taps to match.
    const taps = bus.tapsFor(phase) as ReadonlyArray<Tap<(arg: unknown) => void | Promise<void>>>;
    await runSequentialKind(phase, taps, ctx, isolator.guard);
  }

  /** Fire the observe phase — parallel, fire-and-forget side effects (FR-006). */
  fireParallel(phase: 'observe', event: unknown): void {
    const bus = this.bootBus;
    const isolator = this.bootIsolator;
    if (bus === undefined || isolator === undefined) {
      throw new Error(`Cannot fire "${phase}" before boot(). Call boot() first.`);
    }
    const taps = bus.tapsFor('observe') as ReadonlyArray<Tap<(arg: unknown) => void>>;
    runParallel(phase, taps, event, isolator.guard);
  }

  /**
   * Run the `teardown` phase — the INVERSE of `load` (`0 remove <name>` /
   * dispose). Mirrors the load phase: where boot brought each plugin's
   * contributions in (and ran its setup hooks forward), unload runs each
   * plugin's `teardown` hook so it can release them. Semantics:
   *
   *  - SEQUENTIAL + awaited (like build/deploy): a plugin's dispose completes
   *    before the next plugin tears down, so it never sees a dependency removed
   *    under it.
   *  - REVERSE load order: tear down last-loaded-first, the mirror of the order
   *    boot wired plugins up in.
   *  - SCOPED by `opts.plugin` for `0 remove <name>` (only that plugin tears
   *    down); a name no loaded plugin matches is a no-op. Omitted ⇒ a full
   *    dispose tears every plugin down.
   *  - CONTAINED: a throwing teardown is attributed via the isolator (FR-017),
   *    so one bad dispose never aborts the rest of the unload.
   *
   * Returns the names of the plugins that actually tapped `teardown` and were
   * torn down (in the order they ran — reverse load order).
   */
  async unload(opts: UnloadOptions = {}): Promise<string[]> {
    const bus = this.bootBus;
    const isolator = this.bootIsolator;
    if (bus === undefined || isolator === undefined || this.loadOrder === undefined) {
      throw new Error('Cannot run "teardown" before boot(). Call boot() first.');
    }

    // The teardown taps, recorded in LOAD order on the bus. Index them by plugin
    // so we can select the requested plugin(s) and emit them in reverse.
    const allTaps = bus.tapsFor('teardown') as ReadonlyArray<Tap<(ctx: TeardownCtx) => void | Promise<void>>>;
    const tapByPlugin = new Map<string, Tap<(ctx: TeardownCtx) => void | Promise<void>>>();
    for (const tap of allTaps) tapByPlugin.set(tap.plugin, tap);

    // Walk REVERSE load order; keep only the requested plugin (if scoped) and
    // only plugins that actually tapped `teardown` (nothing to do otherwise).
    const ordered: Array<Tap<(ctx: TeardownCtx) => void | Promise<void>>> = [];
    for (const name of [...this.loadOrder].reverse()) {
      if (opts.plugin !== undefined && name !== opts.plugin) continue;
      const tap = tapByPlugin.get(name);
      if (tap !== undefined) ordered.push(tap);
    }
    if (ordered.length === 0) return []; // nothing tapped teardown / no match

    // Build the teardown ctx from the resolved setup surface so a plugin disposes
    // against the SAME registry/config/bindings it set up against.
    const teardownCtx: TeardownCtx = { ...(this.setupCtx as SetupCtx) };
    if (opts.reason !== undefined) teardownCtx.reason = opts.reason;

    await runSequentialKind('teardown', ordered, teardownCtx, isolator.guard);
    return ordered.map((t) => t.plugin);
  }
}

/**
 * Separator for {@link pairKey}: the unit-separator control char (U+001F)
 * cannot appear in a package name or a token id, so the composite key stays
 * collision-free for any inputs (a printable delimiter could in theory collide).
 */
const PAIR_SEP = '\u001f';

/**
 * Stable composite key for a (plugin, refId) pair, used only for set membership
 * within a single resolve pass.
 */
function pairKey(plugin: string, refId: string): string {
  return plugin + PAIR_SEP + refId;
}

/**
 * Whether a provider `impl` is a factory `(ctx) => T` rather than an eager value.
 * Narrows without an unchecked cast so {@link KernelImpl.bindProvider} can branch
 * type-safely.
 */
function isProviderFactory(
  impl: unknown,
): impl is (ctx: PluginContext) => unknown {
  return typeof impl === 'function';
}

/** Load a discovered plugin under containment; undefined if it failed to load. */
async function isolatorLoad(
  isolator: Isolator,
  d: DiscoveredPlugin,
): Promise<EverPlugin | undefined> {
  try {
    return await d.load();
  } catch (err) {
    // Contain a load-time throw and attribute it, like any phase failure.
    isolator.guard(d.name, 'load', () => {
      throw err;
    });
    return undefined;
  }
}

/** Build a least-privilege `PluginContext` for one plugin (FR-014, FR-015). */
function makeContext(
  l: LoadedPlugin,
  config: Config,
  env: Env,
  secretsProvider: SecretsProvider,
  bootContext: BootContext | undefined,
): PluginContext {
  const enforcer = new GrantEnforcer(l.grant, secretsProvider);
  const ctx: PluginContext = {
    plugin: l.plugin.name,
    config,
    env,
    grant: {
      net: enforcer.net,
      fs: enforcer.fs,
      secret: (name: string) => enforcer.secret(name),
    },
  };
  // Thread the host's `{ fs, http, dir }` boot substrate when present so a
  // provider (e.g. @ever-zero/git-generic) can build its default backend at load
  // (FR-002). Only set the field when supplied so `ctx.boot` stays `undefined`
  // on a creds-free boot rather than carrying a half-formed object.
  if (bootContext !== undefined) ctx.boot = bootContext;
  return ctx;
}

/** Register every hook a plugin taps onto the bus, in order. */
function registerHooks(bus: LifecycleBus, plugin: EverPlugin): void {
  const hooks = plugin.hooks;
  if (hooks === undefined) return;
  for (const key of Object.keys(hooks) as Array<keyof typeof hooks>) {
    const fn = hooks[key];
    if (typeof fn === 'function') {
      // The bus key union matches LifecycleHooks; the cast aligns the indexed fn.
      bus.on(key, plugin.name, fn as never);
    }
  }
}

/** Construct a kernel — the single public entry of @ever-zero/kernel (FR-001). */
export function createKernel(opts: KernelOptions): Kernel {
  return new KernelImpl(opts);
}

/** Build a kernel from already-resolved plugins (tests / programmatic boot). */
export function bootFromPlugins(
  opts: KernelOptions,
  plugins: readonly EverPlugin[],
): Promise<ResolvedRuntime> {
  const kernel = createKernel(opts);
  return kernel.boot(discoveredFromPlugins(plugins));
}
