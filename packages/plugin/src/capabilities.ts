/**
 * @ever-zero/plugin — capability interfaces & ambient lifecycle context types (re-exported from @ever-zero/core).
 *
 * These are the shapes the typed tokens (`tokens.ts`) and lifecycle hooks (`types.ts`) point at. Per
 * the design contract (contracts/plugin-surface.ts §31, §32) these interfaces are OWNED by @ever-zero/core;
 * @ever-zero/plugin only owns the typed REFS that select them. With D8 approved, the whole capability +
 * provider + contribution + ambient lifecycle-context surface now lives canonically in
 * `@ever-zero/core/lifecycle` and is RE-EXPORTED here — so every name a plugin author imports from
 * `@ever-zero/plugin` (`GitProvider`, `Config`, `DeployCtx`, …) is byte-identical and unchanged; only the
 * SOURCE moved. This mirrors the already-landed agentic (027 → ./agentic), placement (026 →
 * ./placement), and `DeployTarget` (010, re-exported below) migrations.
 *
 * D8 (RESOLVED — was TODO(M0 — DEFERRED)): unlike the mechanical "027/026 landed → re-export" moves,
 * relocating these kernel-/lifecycle-shaped context types was the open "kernel ↔ core import
 * direction" decision (plan.md D8), deferred for the cycle risk. D8 lands them in @ever-zero/core as pure
 * structural shapes (no kernel type, no vendor SDK), so @ever-zero/core still imports NOTHING from
 * @ever-zero/kernel — `@ever-zero/core` is a dependency of `@ever-zero/plugin` (never the reverse), no import cycle.
 * The token shapes (`ProviderRef<T>`/`ExtensionPoint<T>` in ./tokens, ./points) and `definePlugin` do
 * NOT change — only the source of these interfaces did. The richer kernel-side copies
 * (`@ever-zero/kernel`'s `PluginContext`/`SetupCtx`/`Server`/`BuildCtx`, which add required fields) stay
 * LOCAL in the kernel and structurally relate to these loose canonical bases.
 *
 * @ever-zero/plugin carries NO vendor dependency (CON-001, NFR-001, Constitution Principle 8): every type
 * re-exported below is a pure structural interface, never an import of a Git host / model SDK /
 * render engine / deploy target. The loose ones stay loose — the fuller host contracts (e.g. the git
 * adapters' `GitProviderContract`) legitimately diverge and live in their adapters.
 */

// `AgentProvider` already exists in @ever-zero/core — import it as a type so the AgentProviderRef
// points at the real contract, not a fork. (Constitution Principle 12: one spec, not forked.)
import type { AgentProvider } from '@ever-zero/core';

export type { AgentProvider };

// `RuntimeProvider` (the PRIMARY runtime attachment seam, 035-runtime-provider) also lives in
// @ever-zero/core — import it as a type so the COSMETIC `ever.runtime` mirror token points at the real
// contract, not a fork (Principle 12). This re-export mirrors `AgentProvider` above purely for
// surface-consistency; actual provide/resolve uses the @ever-zero/core `AgentRuntimeRef` token. The
// runtime's request-path facet IS `AgentProvider` (FR-002).
import type { RuntimeProvider } from '@ever-zero/core';

export type { RuntimeProvider };

// `MaterializationProvider` (the KEYSTONE generation seam, 037-generation-layer) also lives in
// @ever-zero/core — import it as a TYPE so `MaterializationProviderRef` points at the real contract, not a
// fork (Principle 12). Type-only, erased, no runtime cycle (the same direction as `AgentProvider` /
// `RuntimeProvider` above): @ever-zero/core is a dependency of @ever-zero/plugin, never the reverse. The seam
// is entered ONLY for a code-shaped guest selected in ever.yml; native short-circuits above it.
import type { MaterializationProvider } from '@ever-zero/core';

export type { MaterializationProvider };

// `ChannelProvider` (the single-winner inbound-channel seam, 038-channels) also lives in @ever-zero/core
// — import it as a TYPE so the COSMETIC `ever.channel` mirror token points at the real contract, not
// a fork (Principle 12). This mirrors `AgentProvider` / `RuntimeProvider` / `MaterializationProvider`
// above purely for surface-consistency; actual provide/resolve uses the @ever-zero/core `ChannelProviderRef`
// token. `ChannelKind` is the item type the `ChannelKindPoint` accumulates (see ./points). NATIVE-
// GENERIC: no messaging-product / guest-runtime name appears here (CON-001, band 035-042).
import type { ChannelProvider, ChannelKind } from '@ever-zero/core';

export type { ChannelProvider, ChannelKind };

// `LogsProvider` (the read-first query/tail seam, 050-logs) also lives in @ever-zero/core — import it
// as a TYPE so `LogsProviderRef` (tokens.ts) points at the real contract, not a fork (Principle
// 12). Same direction as `AgentProvider`/`ChannelProvider` above: @ever-zero/core is a dependency of
// @ever-zero/plugin, never the reverse; type-only, erased, no runtime cycle. The companion `LogEntry`/
// `LogQuery` shapes ride along so a plugin authoring a logs store imports ONE surface. The
// concrete store/sink/page live in the optional `@ever-zero/plugin-logs` (additive — 050 FR-011/FR-020).
import type { LogsProvider, LogEntry, LogQuery, LogEvent } from '@ever-zero/core';

export type { LogsProvider, LogEntry, LogQuery, LogEvent };

// `DurableExecutionProvider` (the durable JOB/COMPUTE HOST seam, 055-durable-execution-providers)
// also lives in @ever-zero/core — import it as a TYPE so `DurableExecutionProviderRef` (tokens.ts)
// points at the real contract, not a fork (Principle 12). Same direction as `LogsProvider` above:
// @ever-zero/core is a dependency of @ever-zero/plugin, never the reverse; type-only, erased, no runtime
// cycle. The companion job/handle/channel shapes ride along so a plugin authoring a durable runner
// imports ONE surface. NATIVE-GENERIC: no runner-product name appears here (055 FR-008); the
// concrete creds-free `process` default lives with @ever-zero/runtime, the opt-in backends in their own
// `@ever-zero/plugin-runner-*` packages (additive — 055 FR-006/FR-012).
import type {
  DurableChannel,
  DurableEndedReason,
  DurableExecutionProvider,
  DurableJobHandle,
  DurableJobKind,
  DurableJobSpec,
  DurableJobState,
  DurableMessage,
  DurableRunnerToken,
} from '@ever-zero/core';

export type {
  DurableChannel,
  DurableEndedReason,
  DurableExecutionProvider,
  DurableJobHandle,
  DurableJobKind,
  DurableJobSpec,
  DurableJobState,
  DurableMessage,
  DurableRunnerToken,
};

// `DeployTarget` now lives in @ever-zero/core too (the RICH provider socket, §65.3 Listing 15). Import it
// as a type so `DeployTargetRef` points at the real contract, not the old loose placeholder, and
// re-export it (+ its supporting types) so deploy-* plugins author against the one shared shape.
// M0/M3: this replaces the prior structural `DeployTarget { deploy?(artifact, opts) }` placeholder;
// each deploy plugin now provides its rich target directly behind `DeployTargetRef`.
import type {
  BuildArtifact,
  CacheDriverChoice,
  DeployContext,
  DeployGuards,
  DeployPreset,
  DeployProvisioning,
  DeployResult,
  DeployTarget,
  HostResourceNeeds,
  NotProvisionedReason,
  PrebakedRoute,
  SecretsResolver,
  TierMapping,
  TrafficIngestAdapter,
  TrafficRow,
  TrafficSummary,
} from '@ever-zero/core';

export type {
  BuildArtifact,
  CacheDriverChoice,
  DeployContext,
  DeployGuards,
  DeployPreset,
  DeployProvisioning,
  DeployResult,
  DeployTarget,
  HostResourceNeeds,
  NotProvisionedReason,
  PrebakedRoute,
  SecretsResolver,
  TierMapping,
  TrafficIngestAdapter,
  TrafficRow,
  TrafficSummary,
};

// `DomainsProvider` lives in @ever-zero/core too (052-domains — the add-existing/verify/attach domain
// capability, ORTHOGONAL to `DeployTarget`: ownership ≠ host-packaging, 052 NFR-003). Imported as a
// type so `DomainsProviderRef` (./tokens, token id `ever.domains`) points at the real contract, and
// re-exported (+ its entity/seam types) so a domains provider plugin authors against the one shared
// shape. Add-existing-only by construction — the interface exposes NO register/purchase/transfer
// (052 FR-017).
import type {
  DnsResolver,
  Domain,
  DomainAddOptions,
  DomainAttachmentMirror,
  DomainVerificationChallenge,
  DomainVerificationMethod,
  DomainVerificationStatus,
  DomainsProvider,
  DomainsProviderOptions,
} from '@ever-zero/core';

export type {
  DnsResolver,
  Domain,
  DomainAddOptions,
  DomainAttachmentMirror,
  DomainVerificationChallenge,
  DomainVerificationMethod,
  DomainVerificationStatus,
  DomainsProvider,
  DomainsProviderOptions,
};

// ---------------------------------------------------------------------------
// D8 (RESOLVED): the capability + contribution + ambient lifecycle-context surface now lives
// canonically in `@ever-zero/core/lifecycle` (relocated from this file's prior local placeholders). It is
// RE-EXPORTED here so @ever-zero/plugin's public authoring surface is unchanged — every name below is the
// SAME structural shape, sourced from core. @ever-zero/core is a dependency of @ever-zero/plugin (never the
// reverse), and these are pure structural interfaces (no kernel type, no vendor SDK), so there is no
// import cycle and no core → kernel edge. The typed tokens (./tokens, ./points) and `definePlugin`
// are unchanged. The fuller host contracts that genuinely diverge (the git adapters'
// `GitProviderContract`, the deploy plugins' rich `DeployContext`) intentionally stay in their
// adapters and structurally relate to these loose canonical bases.
//
// Swappable CAPABILITY interfaces — each is the target type of ONE ProviderRef ("exactly one wins per
//   ref", §32 Table 15): `GitProvider`/`Transformer`/`RenderEngine`/`CacheProvider`/`AuthProvider`/
//   `DataSource`. (`DeployTarget`, the RICH socket behind `DeployTargetRef`, is re-exported above.)
// Accumulating CONTRIBUTION item interfaces — each is the item type of ONE ExtensionPoint ("many
//   contributions coexist, all active", §32 Table 15): `ProtocolContribution`/`RenderKitContribution`/
//   `MiddlewareContribution`/`ObservabilityContribution`/`CommandContribution`.
// Ambient CONFIG + LIFECYCLE-CONTEXT types (§31 Listing 14): `Config`/`Env`/`BootContext`/
//   `PluginContext`/`ResolveCtx`/`RepoBinding`/`ModelBinding`/`SetupCtx`/`Server`/`BuildCtx`/
//   `DeployCtx`/`Event`.
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// UI surface contribution (048-ui-surface-contributions, FR-003/FR-005).
// The item type `UiSurfacePoint` accumulates: a plugin's `{ plugin, pages }` contribution of
// dashboard pages. SELF-CONTAINED structural shapes — @ever-zero/plugin MUST NOT import @ever-zero/plugin-ui
// (the dashboard is an optional plugin; the kernel only carries the seam). The dashboard package
// owns the concrete `DashboardPage`/`RenderedView` types; these loose shapes line up structurally
// (the same "loose canonical base" pattern as the lifecycle contexts above). A page's `project(ctx)`
// returns the dashboard's `RenderedView` — opaque (`unknown`) here by design.
// ---------------------------------------------------------------------------

/**
 * The render context a dashboard page receives (048 FR-005/FR-032). `data` is the resolved
 * workspace model (opaque here); `resolve(ref)` is the typed provider-resolution accessor the
 * registry's `PageDataResolver` populates immediately before `project(ctx)` — a contributed page
 * reaches ITS OWN provider data through it (an unbound/ungranted ref yields `undefined`, so the
 * page renders its honest empty state, never a hard error).
 */
export interface UiSurfacePageContext {
  /** The matched route as requested (e.g. `'/projects/acme-careers'`). */
  readonly route: string;
  /** The first capture group of a pattern route, percent-decoded (e.g. the project name). */
  readonly param?: string;
  /** The read-only workspace/project data the page renders FROM (never code — Principle 1). */
  readonly data: unknown;
  /** Build a token-gated loopback WebSocket URL for a named live mount (console / log-stream). */
  socketUrl(name: string): string;
  /**
   * Resolve the kernel-bound provider for a `*ProviderRef` (048 FR-032). Returns `undefined` for
   * an unbound/ungranted ref (the page degrades to its empty state — fail soft, never escalate).
   */
  resolve<T>(ref: { readonly id: string }): T | undefined;
}

/**
 * A dashboard page descriptor a plugin contributes (048 FR-005). `route` is an exact string or a
 * `{ pattern }` RegExp whose first capture group is the path parameter. `project(ctx)` returns the
 * dashboard package's `RenderedView` (opaque `unknown` here so @ever-zero/plugin stays vendor-free and
 * never imports the optional dashboard plugin). It MUST NOT emit an iframe (Principle 6) and MUST
 * render read-only from `ctx.data` / `ctx.resolve` (Principle 1).
 */
export interface UiSurfacePage {
  /** Stable, unique page id (e.g. `'deployments'`). */
  readonly id: string;
  /** The route this page answers (exact string or a `{ pattern }` RegExp). */
  readonly route: string | { readonly pattern: RegExp };
  /** Human/agent-facing title for the view + nav label fallback. */
  readonly title: string;
  /** Optional navigation placement; present ⇒ the page appears in the dashboard chrome (FR-010). */
  readonly nav?: { readonly group: string; readonly label: string; readonly order?: number };
  /** The cache tier the page renders at ('cached' = deterministic derivation; 'live' = streamed). */
  readonly tier: 'cached' | 'live';
  /** Project the page's view from `ctx` (the dashboard's `RenderedView`, opaque here). */
  project(ctx: UiSurfacePageContext): unknown;
}

/**
 * A plugin's contribution of dashboard pages, accumulated on `UiSurfacePoint` (048 FR-003/FR-004).
 * All contributions accumulate; the dashboard folds them into its page registry AFTER the built-in
 * pages (so a contribution can never shadow an exact built-in route), under the contributing
 * plugin's least-privilege grant (Principle 9).
 */
export interface UiSurfaceContribution {
  /** The contributing plugin's name (e.g. `'@ever-zero/deploy-node'`), for diagnostics + nav grouping. */
  readonly plugin: string;
  /** The pages the plugin contributes. */
  readonly pages: readonly UiSurfacePage[];
}

// ---------------------------------------------------------------------------
// Deployments read seam (049-deployments, FR-001/FR-003).
// The READ-FIRST provider `DeploymentsProviderRef` selects: `list`/`get` are REQUIRED (the history
// surface the Deployments page + `0 deployments` consume); `current`/`promote`/`rollback` are
// OPTIONAL control operations a hosted target MAY supply. SELF-CONTAINED structural shapes — the
// canonical, fuller `Deployment` model lives with the CLI's ops surface (the vendored 049 contract);
// these loose shapes line up structurally (the same "loose canonical base" pattern as the
// UiSurface types above), so @ever-zero/plugin never imports the CLI. The record stores ADDRESSES +
// STATUS only, never rendered content (Principle 1); a provider MUST NEVER fabricate a `url` or a
// `status` (the honesty rule, 049 NFR-006).
// ---------------------------------------------------------------------------

/** The three built-in environments a deployment targets (§62; 049). */
export type DeploymentEnvironment = 'production' | 'preview' | 'development';

/**
 * The NEW build-lifecycle axis (049 FR-008) — SEPARATE from `DeployProvisioning` (URL knowledge).
 * Fire-and-forget targets report `queued`→(`ready`|`error`), never a fabricated `building`
 * (049 FR-019, the honesty rule); `unknown` records a genuinely-undeterminable lifecycle.
 */
export type DeploymentStatus = 'queued' | 'building' | 'ready' | 'error' | 'canceled' | 'unknown';

/**
 * A persisted deploy-event record (loose structural mirror of the canonical 049 `Deployment` union
 * — `ImmutableRender` + `DeployResult`/`DeployProvisioning` + the new lifecycle). `id` is the
 * deployment's OWN id, distinct from `render.id` (049 FR-002 — never assume equality).
 */
export interface DeploymentRecord {
  readonly id: string;
  readonly env: DeploymentEnvironment;
  /** The resolved deploy-target name (mirror of `DeployResult.target`). */
  readonly target: string;
  /** The immutable render artifact this deployment shipped (loose: id + commit at minimum). */
  readonly render: { readonly id: string; readonly commit: string };
  readonly status: DeploymentStatus;
  /** The EXISTING url-knowledge state (kept, never overloaded onto `status` — 049 FR-008). */
  readonly provisioning?: DeployProvisioning;
  /** Present ONLY when actually known (the honesty rule, 049 NFR-006). */
  readonly url?: string;
  readonly createdAt: string;
  readonly readyAt?: string;
  /** Which surface initiated it — `0 deploy` (cli) vs the console `/deploy` action. */
  readonly source: 'cli' | 'console';
  readonly aliasedAs?: readonly string[];
}

/** The per-environment "what is live now" pointer (049 FR-010/FR-018). */
export interface CurrentDeploymentPointer {
  readonly env: DeploymentEnvironment;
  /** The deployment currently serving this env (the alias target); `null` when nothing is live. */
  readonly current: DeploymentRecord | null;
  /** The newest `ready` deployment — equals `current` unless a rollback re-pointed the alias. */
  readonly latest: DeploymentRecord | null;
  /** True when production serves an OLDER deployment than the newest-ready one. */
  readonly rolledBack: boolean;
}

/** The filter a deployments list query accepts (all fields optional; unfiltered is valid). */
export interface DeploymentListFilter {
  readonly env?: DeploymentEnvironment;
  readonly project?: string;
  readonly limit?: number;
}

/**
 * The read-first deployments provider (049 FR-003) behind `DeploymentsProviderRef`
 * (`'ever.deployments'`). `list` returns newest-first and `[]` (never throws) when empty (FR-004);
 * `get` rejects typed-not-found for an unknown/pruned id (NFR-006). `promote`/`rollback` re-point an
 * alias at an EXISTING deployment's render — there is NO rebuild entry point on that path (FR-009,
 * §62). A read-only history provider (list/get only) is a valid, complete provider.
 */
export interface DeploymentsProvider {
  list(filter: DeploymentListFilter): Promise<readonly DeploymentRecord[]>;
  get(id: string): Promise<DeploymentRecord>;
  current?(env: DeploymentEnvironment): Promise<CurrentDeploymentPointer>;
  promote?(id: string): Promise<void>;
  rollback?(id?: string): Promise<void>;
}

// ---------------------------------------------------------------------------
// Secrets backend seam (051-secrets-providers, FR-002/FR-003/FR-004/FR-008/FR-009).
// The one-winner capability `SecretsProviderRef` (`'ever.secrets'`) selects — the pluggable backend
// that turns a secret NAME into a value AND (additively) manages secrets. SELF-CONTAINED structural
// shapes: the kernel's canonical `SecretsProvider` (packages/kernel/src/grants/secrets.ts) lines up
// structurally (the same "loose canonical base" pattern as the UiSurface/Deployments types above),
// so @ever-zero/plugin never imports the kernel. CRITICAL asymmetry (NFR-001): `get` is OPTIONAL — a
// WRITE-ONLY backend (sealed one-way; values cannot be read back) omits it, while a full-CRUD
// backend implements everything. Secrets stay BY NAME: `SecretsMeta`/`SecretsDescriptor` carry NO
// value field by construction (Principle 9, NFR-002).
// ---------------------------------------------------------------------------

/** The built-in environments plus any custom named environment (051 FR-009 — kept wide). */
export type SecretsEnvironment = 'production' | 'preview' | 'development' | (string & {});

/**
 * Optional per-project / per-environment addressing (051 FR-009). Omitting `scope` entirely MUST
 * resolve exactly as the pre-051 by-name call; a backend ignores scope members it does not support.
 */
export interface SecretsScope {
  readonly project?: string;
  readonly environment?: SecretsEnvironment;
}

/**
 * Metadata about ONE secret as the backend knows it — the `list` element (051 FR-004/FR-008).
 * NAME + non-secret metadata ONLY; it MUST NOT carry the secret VALUE (Principle 9).
 */
export interface SecretsMeta {
  readonly name: string;
  readonly updatedAt?: string;
  readonly scope?: SecretsScope;
}

/**
 * A DECLARATIVE descriptor of a secret a plugin requires — rich enough for a UI/SaaS form (label,
 * required, group, help; 051 FR-008). Describes the secret's SHAPE, never its value.
 */
export interface SecretsDescriptor {
  readonly name: string;
  readonly label?: string;
  readonly required?: boolean;
  readonly group?: string;
  readonly help?: string;
  readonly optional?: boolean;
}

/**
 * The pluggable secrets backend behind `SecretsProviderRef` (051 FR-002/FR-003/FR-004). Every
 * member is OPTIONAL so the full capability matrix is expressible: a read-only env provider
 * (`get`/`has`), a WRITE-ONLY sealed backend (`list`/`set`/`delete`/`has`, NO `get`), and a
 * full-CRUD vault are all valid shapes. `list` returns names + metadata only — never values
 * (invariant I8); `set`'s value is transient and never logged/persisted beyond the backend write.
 */
export interface SecretsProvider {
  get?(name: string, scope?: SecretsScope): Promise<string | undefined> | string | undefined;
  has?(name: string, scope?: SecretsScope): Promise<boolean> | boolean;
  list?(scope?: SecretsScope): Promise<readonly SecretsMeta[]>;
  set?(name: string, value: string, scope?: SecretsScope): Promise<void>;
  delete?(name: string, scope?: SecretsScope): Promise<void>;
}

export type {
  // capability interfaces
  GitProvider,
  Transformer,
  RenderEngine,
  CacheProvider,
  AuthProvider,
  DataSource,
  // contribution item interfaces
  ProtocolContribution,
  RenderKitContribution,
  MiddlewareContribution,
  ObservabilityContribution,
  CommandContribution,
  // ambient config + lifecycle-context types
  Config,
  Env,
  BootContext,
  PluginContext,
  ResolveCtx,
  RepoBinding,
  ModelBinding,
  SetupCtx,
  Server,
  BuildCtx,
  DeployCtx,
  Event,
} from '@ever-zero/core';
