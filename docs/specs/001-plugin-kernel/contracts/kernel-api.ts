/**
 * Contract: @ever-zero/kernel — the small fixed core's public surface.
 *
 * Feature 001-plugin-kernel. The kernel loads plugins, runs a typed lifecycle, resolves config,
 * and hands out capabilities through a single registry — and does no more than that (FR-001,
 * §31). Provider resolution happens ONCE at boot; the request path never re-resolves (FR-010,
 * NFR-007, §75.3).
 *
 * Implementation lives in packages/kernel/src. The kernel carries NO vendor dependency
 * (CON-001, §43 Listing 15): it imports only interface types and @ever-zero/plugin token refs.
 */

import type {
  EverPlugin,
  ProviderRef,
  ExtensionPoint,
  Config,
  Env,
} from './plugin-surface';

// ---------------------------------------------------------------------------
// Manifest read without execution (FR-012, §73.2)
// ---------------------------------------------------------------------------

export interface ResourceNeeds {
  net?: string[]; // allowed hosts
  secrets?: string[]; // secret NAMES only — never values (FR-015)
  fs?: string[]; // filesystem scopes
}

/** The `ever` field of a plugin's package.json. Parsed WITHOUT loading the plugin (§73.2). */
export interface EverManifest {
  name: string;
  provides?: string[];
  contributes?: string[];
  needs?: ResourceNeeds;
  /** path to a Standard-Schema of the plugin's options (§73.2). */
  configSchema?: string;
}

/** A plugin discovered on disk: its manifest, before any code runs. */
export interface DiscoveredPlugin {
  name: string;
  manifest: EverManifest;
  /** lazy loader — executes the plugin module only when the kernel decides to load it. */
  load(): Promise<EverPlugin>;
}

// ---------------------------------------------------------------------------
// The capability registry (FR-003, FR-004, FR-016)
// ---------------------------------------------------------------------------

export interface CapabilityRegistry {
  /** Bind the single resolved provider for a ref. Throws KernelError on same-scope redeclare. */
  bind<T>(ref: ProviderRef<T>, impl: T, lifetime?: 'singleton' | 'scoped'): void;
  /** Resolve the one bound provider. Decided once at boot; never re-decided per request. */
  resolve<T>(ref: ProviderRef<T>): T;
  /** Accumulate a contribution against a point. */
  contribute<T>(point: ExtensionPoint<T>, item: T): void;
  /** All accumulated contributions for a point (FR-004). */
  contributions<T>(point: ExtensionPoint<T>): readonly T[];
}

/**
 * AS-BUILT (FR-029): the concrete `Registry` additionally exposes non-throwing / introspective
 * reads alongside the core four. All honor the binding lifetime exactly like `resolve` and never
 * re-decide a winner. (The kernel also has scoped variants `bindScoped`/`resolveScoped` for
 * namespaced registration.)
 */
export interface CapabilityRegistryExtras extends CapabilityRegistry {
  /** Like `resolve` but returns `undefined` when unbound (optional capability probe). */
  tryResolve<T>(ref: ProviderRef<T>): T | undefined;
  /** Whether a provider is bound for `ref`. */
  isBound<T>(ref: ProviderRef<T>): boolean;
  /** Whether a point has at least one contribution (cheaper than reading them). */
  hasContributions<T>(point: ExtensionPoint<T>): boolean;
  /** Token ids of every provider bound in the root scope (diagnostics). */
  boundIds(): readonly string[];
  /** Ids of every extension point that has accumulated contributions (diagnostics). */
  pointIds(): readonly string[];
}

/**
 * AS-BUILT (FR-022): the kernel exposes work-free token factories structurally identical to
 * `@ever-zero/plugin`'s `defineToken`/`definePoint`, so the kernel and its tests can mint refs with the
 * correct phantom type. Both reject an empty id.
 */
export declare function providerRef<T>(id: string): ProviderRef<T>;
export declare function extensionPoint<T>(id: string): ExtensionPoint<T>;

// ---------------------------------------------------------------------------
// Resource grants (least privilege, FR-014)
// ---------------------------------------------------------------------------

export interface SecretRef {
  name: string;
} // resolved lazily via the secrets provider, never from ever.yml (FR-015)

export interface ResourceGrant {
  plugin: string;
  net: string[];
  secrets: SecretRef[];
  fs: string[];
}

// ---------------------------------------------------------------------------
// Errors (FR-016, FR-017)
// ---------------------------------------------------------------------------

export type KernelErrorCode =
  | 'TOKEN_REDECLARED' // two plugins bind same ref in same scope (FR-016)
  | 'PROVIDER_UNRESOLVED' // selected token has no providing plugin — [NEEDS CLARIFICATION]
  | 'UNDECLARED_RESOURCE' // plugin accessed a resource not in its `needs` (FR-014)
  | 'PLUGIN_PHASE_THROW'; // a plugin threw during a lifecycle phase (FR-017)

export interface KernelError extends Error {
  code: KernelErrorCode;
  /** The plugin the failure is attributed to (FR-017, §33 Backstage-style). */
  plugin?: string;
  phase?: string;
  /** AS-BUILT (FR-028): the token/ref/point id involved, when relevant. */
  token?: string;
  /** AS-BUILT (FR-028): the underlying error a contained plugin throw wraps (PLUGIN_PHASE_THROW). */
  cause?: unknown;
  /** AS-BUILT (FR-028): a JSON-serializable view for structured logging (omits a non-serializable cause). */
  toJSON(): {
    name: string;
    code: KernelErrorCode;
    message: string;
    plugin?: string;
    phase?: string;
    token?: string;
    cause?: string;
  };
}

/**
 * AS-BUILT (FR-028): `KernelError` is a concrete class (so `instanceof` + `err.code` switch work),
 * with a type guard and per-code convenience constructors consumed across the kernel.
 */
export declare function isKernelError(value: unknown): value is KernelError;
export declare function tokenRedeclared(tokenId: string, plugin: string, scope: string): KernelError;
export declare function providerUnresolved(tokenId: string, selectedAs?: string): KernelError;
export declare function undeclaredResource(
  plugin: string,
  kind: 'net' | 'secret' | 'fs',
  resource: string,
): KernelError;
export declare function pluginPhaseThrow(plugin: string, phase: string, cause: unknown): KernelError;

// ---------------------------------------------------------------------------
// The kernel itself (FR-001)
// ---------------------------------------------------------------------------

export interface KernelOptions {
  /** Project root containing ever.yml + node_modules with plugin packages. */
  root: string;
  env: Env;
  /** Selection surface read from ever.yml: which token wins per layer + enabled contributions. */
  selection: DeclarativeSelection;
  /** AS-BUILT (FR-026): run mode for `apply` filtering (FR-019). Default 'dev'. */
  mode?: 'dev' | 'build' | 'deploy';
  /** AS-BUILT (FR-026, FR-035): injected secrets backend. Default an env-backed provider. */
  secretsProvider?: SecretsProvider;
}

/**
 * AS-BUILT (FR-035): the swappable secrets backend. Default `EnvSecretsProvider` reads process.env.
 * The kernel resolves secret VALUES lazily by name through this; never from ever.yml (FR-015).
 */
export interface SecretsProvider {
  get(name: string): Promise<string | undefined> | string | undefined;
  /** Optional presence check for pre-install `needs` validation (§73.2). */
  has?(name: string): Promise<boolean> | boolean;
}

/** The selection surface of ever.yml (NFR-006, §73.2). Full schema owned elsewhere. */
export interface DeclarativeSelection {
  providers: Record<string, string>; // layer -> selected token id, e.g. { git: "github" }
  extensions: string[]; // switched-on contributions
  secrets?: Record<string, string>; // name -> env reference, e.g. { github: "env:GITHUB_TOKEN" }
}

/** The result of a completed boot resolution: typed tokens only, no vendor names (§75.3). */
export interface ResolvedRuntime {
  registry: CapabilityRegistry;
  config: Config;
  grants: ReadonlyMap<string, ResourceGrant>;
  /** AS-BUILT (FR-027): plugins whose capability degraded due to a contained failure (FR-017). */
  degraded: readonly string[];
}

export interface Kernel {
  /** Discover @ever-zero/plugin-NAME | ever-plugin-NAME packages + read manifests (no execution). */
  discover(): Promise<DiscoveredPlugin[]>;

  /**
   * Run the typed lifecycle ONCE at boot:
   *   load -> config(waterfall) -> select -> resolve(first/bail) -> register(accumulate)
   *        -> render:setup / server:setup
   * Returns the resolved runtime holding typed tokens. The request path never re-resolves
   * (FR-010, NFR-007, §75.3).
   */
  boot(plugins: DiscoveredPlugin[]): Promise<ResolvedRuntime>;

  /** Run a sequential phase (build/deploy), awaited, in enforce/apply order (FR-006, FR-019). */
  runSequential(phase: 'build' | 'deploy', ctx: unknown): Promise<void>;

  /** Fire a parallel phase (observe) — unordered, fire-and-forget side effects (FR-006). */
  fireParallel(phase: 'observe', event: unknown): void;
}

/** Construct a kernel. The primary public entry of @ever-zero/kernel (FR-001). */
export declare function createKernel(opts: KernelOptions): Kernel;

/**
 * AS-BUILT (FR-025): a second programmatic entry that wraps already-resolved plugins (via a
 * synthetic-manifest `discoveredFromPlugins`) and runs them through the same boot lifecycle as
 * disk-discovered plugins — for tests and embedded/programmatic hosts.
 */
export declare function bootFromPlugins(
  opts: KernelOptions,
  plugins: readonly EverPlugin[],
): Promise<ResolvedRuntime>;
