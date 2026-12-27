/**
 * @ever-zero/kernel — the small fixed core (§31).
 *
 * Loads plugins, runs the typed lifecycle bus
 * (load → config → select → resolve → register → render:setup/server:setup
 *  → build → deploy → observe), resolves config by deep-merge waterfall, and
 * hands out capabilities through a single typed registry. Provider resolution
 * happens ONCE at boot; the request path never re-resolves (FR-010, §75.3).
 *
 * The kernel carries NO vendor dependency: it imports only `hookable`, a
 * Standard-Schema validator surface, and interface TYPES (CON-001, §43).
 *
 * Plugins are authored against `@ever-zero/plugin`; the kernel LOADS them.
 */

// --- Public entry (FR-001) ---
export {
  createKernel,
  bootFromPlugins,
  type Kernel,
  type KernelOptions,
  type ResolvedRuntime,
  type UnloadOptions,
} from './kernel.js';

// --- The typed registry (FR-003, FR-004) ---
export {
  Registry,
  type CapabilityRegistry,
  type RegistryOptions,
  type KeyedCollisionPolicy,
  type KeyedContributionOptions,
  type KeyedCollision,
} from './registry/registry.js';
export {
  providerRef,
  extensionPoint,
  isToken,
  type ProviderRef,
  type ExtensionPoint,
  type TokenType,
} from './registry/token.js';
export {
  DEFAULT_LIFETIME,
  type Lifetime,
  type Binding,
} from './registry/lifetime.js';
export { ScopedBindings, ROOT_SCOPE } from './registry/scope.js';

// --- Lifecycle (FR-006, FR-009) ---
export { LifecycleBus } from './lifecycle/bus.js';
export {
  PHASES,
  BOOT_PHASES,
  POST_BOOT_PHASES,
  UNLOAD_PHASES,
  phase,
  comparePhaseOrder,
  isPhaseName,
  type PhaseName,
  type PhaseSpec,
  type HookPhaseName,
} from './lifecycle/phases.js';
export {
  runWaterfall,
  runWaterfallWith,
  runFirstBail,
  runSequential,
  runParallel,
  passthroughGuard,
  type HookKind,
  type Tap,
  type Guard,
} from './lifecycle/kinds.js';

// --- Runtime seam: resolve-once-at-boot of the active runtime + native default (035) ---
// `resolveRuntime` decides the single `AgentRuntimeRef` winner once at boot (native default / a
// selected guest); `RuntimeRegistry` holds the booted runtime + its request-path facet/handle +
// the least-privilege secret boundary. The runtime pipeline (downstream Wiring) reads
// `ResolvedRuntime.runtime.requestFacet()` so it never re-resolves an `AgentProvider`
// (FR-003/FR-004/FR-009/FR-010, NFR-001, §75.3).
export {
  resolveRuntime,
  RUNTIME_SELECTION_LAYER,
  type ResolveRuntimeInit,
} from './lifecycle/resolve-runtime.js';
export {
  RuntimeRegistry,
  type RuntimeRegistryInit,
} from './registry/runtime-registry.js';

// --- Materialization seam: resolve-once-at-boot of the 037 generation/materialization seam ---
// `resolveMaterialize` decides the single `MaterializationProviderRef` winner once at boot (native
// default / a selected provider, composing with the 035 runtime selection); `MaterializeRegistry`
// holds the bound provider + the source plugin name. Entered ONLY for a code-shaped guest (FR-023);
// the build path reads `ResolvedRuntime.materialize.provider` so it never re-resolves the seam
// (Principle 8, §75.3).
export {
  resolveMaterialize,
  MATERIALIZE_SELECTION_LAYER,
  type ResolveMaterializeInit,
  type MaterializeRegistry,
} from './lifecycle/resolve-materialize.js';

// --- Export-adapter seam: resolve-once-at-boot of the ACCUMULATING ever.export registry (046) ---
// `resolveExportAdapters` scans EVERY loaded plugin's `provides[]` for the `ever.export` companion ref
// (`EXPORT_ADAPTER_REF_ID`, minted in `@ever-zero/export-core`), resolves each under its own least-privilege
// grant, and MERGES them into ONE composite `ExportAdapterRegistry` bound once (DEFAULT = auto-
// accumulate-all). UNLIKE the single-winner materialize seam this never trips TOKEN_REDECLARED (the
// generic provider pass skips the ref). `0 export <named-target>` reads the bound merged registry so it
// never re-resolves (§75.3). `mergeExportRegistries` is the pure merge the kernel + 046 tests compose
// identically. Dormant (undefined) with no export plugins installed (additive, CON-001).
export {
  resolveExportAdapters,
  mergeExportRegistries,
  EXPORT_ADAPTER_REF_ID,
  type ResolveExportAdaptersInit,
  type ExportAdapterResolution,
  type ExportAdapterRegistryLike,
} from './lifecycle/resolve-export-adapters.js';

// --- Governance seam: resolve-once-at-boot of the always-on native risk-tier engine (039) ---
// `resolveGovernance` maps the declared `compliance.risk_tier` (default `standard`, FR-002) into a
// coordinated, frozen `GovernancePosture` ONCE at boot (FR-015) via the fixed `TIER_POSTURE` mapping
// (or a registry-bound `GovernanceProvider` seam — a future 047 framework binds behind it), runs the
// framework minimum-tier handshake (FR-018), and fails closed on a mandated-audit tier with no
// resolvable `AuditSink` (Acceptance #9). `floorGuard` enforces the tighten-only floor — a
// contribution (incl. a 047 control or a self-improvement change) may only TIGHTEN, never loosen
// (FR-014). The EXISTING gate + five-mode model + tool scope CONSUME the posture; the per-request
// path never re-decides (NFR-007). Always-on like the 036 layout resolver (no `compliance:`-as-
// selection picks it). `ResolvedRuntime.posture` carries the resolved value after every boot.
export {
  resolveGovernance,
  GOVERNANCE_SELECTION_LAYER,
  type ResolveGovernanceInit,
  type GovernanceResolution,
  type FrameworkContribution,
} from './lifecycle/governance-resolve.js';
export {
  floorGuard,
  type PostureContribution,
} from './lifecycle/floor-guard.js';

// --- Layout seam: the IO-bound read-only recognizer (036) ---
// `recognizeLayout` is the read-only fs walk that maps the three generic conventions on disk
// (`ever` / `repo-root` / plugin-gated `filesystem`) and folds the per-concept candidates through
// the pure @ever-zero/core assembler into a frozen `ProjectLayout`; `createNodeLayoutResolver` wraps it
// as the always-on native `LayoutResolver`. Read-only is load-bearing (never moves/renames/converts
// a file; P9 — read `<root>/**` only). The IO lives here, NOT in IO-free @ever-zero/core (Principle 8).
export {
  recognizeLayout,
  createNodeLayoutResolver,
} from './lifecycle/layout-recognize.js';
// `resolveProjectLayout` resolves the always-on layout ONCE at boot (compute + emit) and returns the
// frozen `LayoutResolution`; `computeLayoutResolution` is the emit-free compute the kernel runs EARLY
// (before providers); `emitLayoutDecisions` fires the per-concept `ever.layout.binding` events on the
// existing observability point (no new channel). `ROOT_CONFIG_NAME` is the `ever.yml` marker the
// resolution reports when the host supplied a `layout:` override map.
export {
  resolveProjectLayout,
  computeLayoutResolution,
  emitLayoutDecisions,
  ROOT_CONFIG_NAME,
  type ResolveLayoutInit,
} from './lifecycle/layout-resolve.js';

// --- Config waterfall + selection (FR-007, FR-008) ---
export {
  deepMerge,
  runConfigWaterfall,
  type ConfigTapFn,
  type DeepMergeOptions,
  type ConfigWaterfallOptions,
} from './config/waterfall.js';
export {
  Selection,
  isSelected,
  discriminatorsFor,
  pluginNameDiscriminators,
  type DeclarativeSelection,
} from './config/select.js';
// --- 053-plugin-management: the exported selection-layer registry (closes census GAP 5/GAP 8) ---
// `SELECTION_LAYERS` names which `ever.yml` keys are selection layers (+ their provider-vs-
// extension kind and the REAL resolved ref id); the five cosmetic-mirror `@ever-zero/plugin` ids are
// NEVER a key source (`COSMETIC_MIRROR_TOKEN_IDS` / `isCosmeticMirrorTokenId`).
export {
  SELECTION_LAYERS,
  COSMETIC_MIRROR_TOKEN_IDS,
  isCosmeticMirrorTokenId,
  selectionLayerByKey,
  selectionLayerByRefId,
  type SelectionLayer,
} from './config/selection-layers.js';

// --- Discovery + manifest (FR-011, FR-012, FR-013) ---
export {
  discoverPlugins,
  discoverPluginsSync,
  discoveredFromPlugins,
  type DiscoveredPlugin,
  type DiscoverOptions,
} from './discovery/discover.js';
export {
  parseManifest,
  readManifest,
  validateManifest,
  isPluginPackageName,
  isValidPluginName,
  MANIFEST_PLUGIN_KINDS,
  type EverManifest,
  type ResourceNeeds,
  type FsScope,
  type ManifestPluginKind,
} from './discovery/manifest.js';
export {
  validateOptions,
  isStandardSchema,
  loadConfigSchema,
  jsonSchemaToStandard,
  type StandardSchemaV1,
  type ValidationResult,
  type LoadConfigSchemaOptions,
} from './discovery/schema.js';

// --- Grants + secrets (FR-014, FR-015) ---
export {
  grantFromManifest,
  grantFromNeeds,
  buildGrants,
  GrantEnforcer,
  type ResourceGrant,
} from './grants/needs.js';
export {
  EnvSecretsProvider,
  ScopedSecrets,
  secretRef,
  isProvisioned,
  // 051-secrets-providers: the ADDITIVE widening — scope/meta/descriptor + the typed write-only
  // asymmetry (FR-003/FR-004/FR-008/FR-009). Every pre-051 export above is unchanged (FR-012).
  WriteOnlyBackendError,
  isWriteOnlyBackendError,
  type SecretRef,
  type SecretsProvider,
  type SecretHandle,
  type SecretResolution,
  type SecretScope,
  type SecretEnvironment,
  type SecretMeta,
  type SecretDescriptor,
} from './grants/secrets.js';

// --- 051-secrets-providers: the boot-resolved secrets seam (FR-001/FR-002/FR-018, NFR-007) ---
// `resolveSecrets` decides the ONE active backend once at boot (`SecretsProviderRef` winner >
// `KernelOptions.secretsProvider` > `EnvSecretsProvider`); `ResolvedRuntime.secrets` carries the
// active provider + provenance so hosts (the CLI `0 env`/`0 secret` paths, the dashboard's page
// bindings) reach the SAME backend the kernel bound without re-resolving.
export {
  resolveSecrets,
  SECRETS_SELECTION_LAYER,
  SECRETS_PROVIDER_TOKEN_ID,
  type SecretsResolution,
  type SecretsProviderSource,
  type ResolveSecretsInit,
} from './lifecycle/resolve-secrets.js';

// --- 054-server-sandbox-providers: resolve-once-at-boot of the ACTIVE SERVER-SANDBOX seam ---
// `resolveSandbox` decides the ONE active `SandboxProvider` once at boot (`SandboxProviderRef`
// winner > `KernelOptions.sandboxProvider` > the LOCKED OSS `node:vm` floor
// `createDefaultSandboxProvider(clearedJs)`), threading the heal loop's cleared-artifact accessor
// into the winner (contract I12). `ResolvedRuntime.sandbox` carries the active provider +
// provenance; `createSandboxDegradePolicy().runWithDegrade` degrades a selected-but-unprovisioned
// backend to `node:vm` with a `degradedTo` marker — never a faked run (FR-003, NFR-009).
export {
  resolveSandbox,
  createSandboxDegradePolicy,
  isSandboxNotProvisioned,
  SandboxSelectionError,
  SANDBOX_SELECTION_LAYER,
  SANDBOX_PROVIDER_TOKEN_ID,
  type SandboxResolution,
  type SandboxProviderSource,
  type ResolveSandboxInit,
  type SandboxDegradePolicy,
  type SandboxRunOptions,
  type DegradableSandboxResult,
  type ClearedArtifactJs,
  type ClearedJsThreadable,
} from './lifecycle/resolve-sandbox.js';

// --- 055-durable-execution-providers: the boot-resolved durable seam (FR-001/FR-005/FR-006/FR-014) ---
// `resolveDurable` decides the ONE active durable backend once at boot (`DurableExecutionProviderRef`
// winner > `KernelOptions.durableProvider` > the creds-free in-memory `process` floor);
// `ResolvedRuntime.durable` carries the booted winner + provenance behind the `DurableRegistry`
// facade (start/status/attach/end + FR-002 kind honesty + the value-free FR-013 runner status) so
// hosts drive durable jobs through the ONE winner without re-resolving (NFR-008). A selected-but-
// missing `runner:` fails loud with the typed PROVIDER_UNRESOLVED selection error (FR-014, CL-1).
export {
  resolveDurable,
  RUNNER_SELECTION_LAYER,
  DURABLE_EXECUTION_TOKEN_ID,
  type DurableResolution,
  type DurableProviderSource,
  type ResolveDurableInit,
} from './lifecycle/resolve-durable.js';
export { DurableRegistry } from './registry/durable-registry.js';

// --- Safety: ordering + isolation (FR-017, FR-019) ---
export {
  orderPlugins,
  applies,
  selectApplicablePlugins,
  type ApplyErrorHandler,
} from './safety/ordering.js';
export {
  Isolator,
  contain,
  DEFAULT_STRUCTURAL_CODES,
  type IsolationOptions,
} from './safety/isolate.js';

// --- Errors (FR-016, FR-017) ---
export {
  KernelError,
  isKernelError,
  tokenRedeclared,
  providerUnresolved,
  undeclaredResource,
  pluginPhaseThrow,
  type KernelErrorCode,
  type KernelErrorAttribution,
} from './errors.js';

// --- Shared types (mirror the contracts so siblings line up) ---
export type {
  EverPlugin,
  Config,
  Env,
  Mode,
  PluginContext,
  BootContext,
  ResourceGrantView,
  ProviderRegistration,
  Registrar,
  Accumulator,
  LifecycleHooks,
  ResolveCtx,
  RepoBinding,
  ModelBinding,
  SetupCtx,
  TeardownCtx,
  Server,
  BuildCtx,
  DeployCtx,
  Event,
} from './types.js';

/** Package version marker (kept for backward compat with the pre-alpha stub). */
export const VERSION = '0.0.0';
