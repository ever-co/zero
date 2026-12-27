/**
 * @ever-zero/plugin — phantom-typed PROVIDER tokens (Backstage-style service refs, §31).
 *
 * A `ProviderRef<T>` identifies ONE swappable capability. Exactly one provider wins per ref,
 * selected by `ever.yml` (or the Agent) via first/bail resolution (§32 Table 15, FR-003).
 *
 * The type parameter `T` is carried in a phantom field keyed by a module-private `unique symbol`.
 * It is NEVER present at runtime (the helper returns only `{ id }`); it exists purely so that
 * `provides: [{ ref, impl }]` and `registry.resolve(ref)` are type-checked. A mistyped or
 * non-existent token is therefore a COMPILE error, not a silent runtime miss (FR-002, FR-020).
 *
 * The capability interfaces a ref points at are owned by @ever-zero/core (see ./capabilities).
 */

import type {
  AgentProvider,
  AuthProvider,
  CacheProvider,
  ChannelProvider,
  DataSource,
  DeploymentsProvider,
  DeployTarget,
  DomainsProvider,
  DurableExecutionProvider,
  GitProvider,
  LogsProvider,
  MaterializationProvider,
  RenderEngine,
  RuntimeProvider,
  SecretsProvider,
  Transformer,
} from './capabilities.js';
// `ProjectLayout` (the always-on native layout-recognition seam, 036-agent-layout-recognition)
// lives in @ever-zero/core — import it as a TYPE so the COSMETIC `ever.layout` mirror token points at the
// real contract, not a fork (Principle 12). Actual binding uses the @ever-zero/core `ProjectLayoutRef`
// token; there is exactly one always-on resolver (no plugin behind it), so this mirror exists purely
// for surface-consistency with the other seam tokens.
import type { ProjectLayout } from '@ever-zero/core/onramp';
// `GovernanceProvider` (the always-on native risk-tier governance seam, 039-risk-tiers) lives in
// @ever-zero/core — import it as a TYPE so the COSMETIC `ever.governance` mirror token points at the real
// contract, not a fork (Principle 12). Actual binding uses the @ever-zero/core `GovernanceProviderRef`
// token; the engine is core + always-on (the kernel binds a default — no plugin wins it), so this
// mirror exists purely for surface-consistency with the other seam tokens.
import type { GovernanceProvider } from '@ever-zero/core/governance';
// `SandboxProvider` (the server-sandbox FACTORY seam, 026/054-server-sandbox-providers) lives in
// @ever-zero/core (`policy/sandbox.ts`) — import it as a TYPE so `SandboxProviderRef` points at the real
// contract, not a fork (Principle 12). Minted like `MaterializationProviderRef`: the kernel's
// `resolve-sandbox.ts` ACTUALLY resolves this ref (it is not a cosmetic mirror).
import type { SandboxProvider } from '@ever-zero/core';

/**
 * Module-private phantom key. Because it is a `unique symbol` not exported from this module,
 * no other code can fabricate a structurally-compatible `ProviderRef` by accident — the brand
 * is nominal. This is the load-bearing encoding behind compile-time token identity.
 */
declare const __provider: unique symbol;

/** A token identifying ONE swappable capability. Exactly one provider wins per ref (§32). */
export interface ProviderRef<T> {
  /** Stable string id (e.g. "ever.datasource"). Used by the kernel for selection + diagnostics. */
  readonly id: string;
  /**
   * Phantom — never present at runtime; gives compile-time type inference for the provided `T`.
   * Typed `() => T` (not `T`) so the brand never forces a `T` value to exist, while still making
   * two refs with different `T` mutually incompatible.
   */
  readonly [__provider]: () => T;
}

/**
 * The recommended shape for a token id: a dotted, lowercase namespace path such as `ever.datasource`
 * or `acme.payments`. Validation is ADVISORY — {@link defineToken} only rejects an id that is not a
 * non-empty string (an unusable token); a non-conforming-but-non-empty id is accepted unchanged so
 * existing/custom ids keep working. Exposed so tooling can lint ids against the convention.
 */
export const TOKEN_ID_PATTERN = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;

/**
 * Does `id` follow the recommended dotted-namespace convention ({@link TOKEN_ID_PATTERN})?
 * Purely advisory — {@link defineToken}/{@link definePoint} do NOT enforce it, so a custom id that
 * does not match is still a valid token. Lets a kernel/CLI surface a hint without forking the helper.
 */
export function isConventionalTokenId(id: string): boolean {
  return TOKEN_ID_PATTERN.test(id);
}

/**
 * Reject an id that could never address a token (empty / non-string). This is the ONLY hard check —
 * it turns a silent "token with an unusable id" into an immediate, clearly-attributed error at the
 * definition site, which is strictly safer than the prior unguarded cast. Every existing call passes
 * a non-empty literal, so behavior is unchanged for current callers.
 *
 * @internal shared by {@link defineToken} and {@link definePoint}.
 */
export function assertUsableTokenId(id: string, kind: 'token' | 'point'): void {
  if (typeof id !== 'string' || id.length === 0) {
    throw new TypeError(
      `@ever-zero/plugin: a ${kind} id must be a non-empty string (got ${describeId(id)}).`,
    );
  }
}

/** Render an offending id for an error message without throwing on exotic values. */
function describeId(id: unknown): string {
  if (typeof id === 'string') return JSON.stringify(id);
  return id === null ? 'null' : typeof id;
}

/**
 * Mint a typed provider token. The caller supplies the capability type as `<T>` and a stable id;
 * the returned object is just `{ id }` at runtime — the phantom field is type-only. The returned ref
 * is FROZEN so a token's id can never be mutated after definition (the kernel keys selection on it).
 *
 * @typeParam T - the capability interface this ref selects (inferred at the provide/resolve sites).
 * @param id - a stable, unique id; conventionally a dotted namespace (see {@link TOKEN_ID_PATTERN}).
 * @throws TypeError if `id` is not a non-empty string.
 *
 * @example
 *   export const DataSourceRef = defineToken<DataSource>('ever.datasource');
 */
export function defineToken<T>(id: string): ProviderRef<T> {
  assertUsableTokenId(id, 'token');
  // The phantom field is erased at runtime; the cast narrows the plain object to the branded ref.
  // Frozen so the id (the kernel's selection key) is immutable after definition.
  return Object.freeze({ id }) as ProviderRef<T>;
}

// ---------------------------------------------------------------------------
// Known provider refs (§32 Table 15 / §75.3). Interfaces owned by @ever-zero/core.
// Names match contracts/plugin-surface.ts exactly so sibling packages line up.
// ---------------------------------------------------------------------------

/** The Git host provider (clone, ref resolution). One wins per environment. */
export const GitProviderRef: ProviderRef<GitProvider> = defineToken<GitProvider>('ever.git');

/** The Agent / model provider — a swappable field, not the handler (Principle 2). */
export const AgentProviderRef: ProviderRef<AgentProvider> =
  defineToken<AgentProvider>('ever.agent');

/**
 * The PRIMARY runtime attachment point — the runtime behind the Agent (lifecycle + sessions +
 * channels + schedules; 035-runtime-provider, FR-001). One wins per environment; native is the
 * default. The request-path facet IS `AgentProvider` (FR-002).
 *
 * TODO(035 CL-5): this is the COSMETIC `ever.runtime` selection mirror, minted exactly like the
 *   vestigial `ever.agent` `AgentProviderRef` dual — surface-consistency only. The token plugins
 *   actually provide / the kernel resolves is `@ever-zero/core`'s `AgentRuntimeRef`
 *   (`@ever-zero/core:agent-runtime`). The `ever.yml` selection LAYER key is `runtime:` (FR-016),
 *   independent of this token id (research.md CL-5).
 */
export const AgentRuntimeRef: ProviderRef<RuntimeProvider> =
  defineToken<RuntimeProvider>('ever.runtime');

/**
 * The COSMETIC `ever.layout` mirror of the always-on native layout-recognition seam
 * (036-agent-layout-recognition), minted exactly like the `ever.runtime` dual above —
 * surface-consistency only. UNLIKE the swappable provider refs, this is NOT a winner-take-all
 * socket: there is EXACTLY ONE always-on resolver and no plugin behind it. The token the kernel
 * actually binds is `@ever-zero/core`'s `ProjectLayoutRef` (`@ever-zero/core:project-layout`); the kernel
 * resolves the `ProjectLayout` ONCE EARLY at boot, before provider/runtime selection. The
 * `ever.yml` LAYER key is `layout:` (the per-concept override map), independent of this token id.
 */
export const ProjectLayoutRef: ProviderRef<ProjectLayout> =
  defineToken<ProjectLayout>('ever.layout');

/**
 * The COSMETIC `ever.governance` mirror of the always-on native risk-tier governance seam
 * (039-risk-tiers), minted exactly like the `ever.layout` / `ever.runtime` duals above —
 * surface-consistency only. UNLIKE the swappable provider refs, this is NOT a winner-take-all
 * socket: the governance ENGINE is core + ALWAYS-ON and no plugin behind it WINS the token — the
 * kernel binds a DEFAULT provider (the fixed `TIER_POSTURE` mapping; default tier `standard`) and a
 * 047-compliance-frameworks package only contributes tier-conditional controls BEHIND the seam
 * (tighten-only floor). The token the kernel actually binds is @ever-zero/core's `GovernanceProviderRef`
 * (`@ever-zero/core:governance`); the posture is resolved ONCE at boot. The `ever.yml` LAYER key is
 * `compliance:` (the declarative governance block), independent of this token id.
 */
export const GovernanceProviderRef: ProviderRef<GovernanceProvider> =
  defineToken<GovernanceProvider>('ever.governance');

/** The source transformer (Oxc/SWC/esbuild behind the socket). */
export const TransformerRef: ProviderRef<Transformer> =
  defineToken<Transformer>('ever.transformer');

/** The render engine projecting the typed kit (Solid/React/Lit). */
export const RenderEngineRef: ProviderRef<RenderEngine> =
  defineToken<RenderEngine>('ever.render');

/**
 * The SWAPPABLE render engine that lowers `@ever-zero/plugin-ui`'s `DashboardNode` catalog for `0 ui`
 * (019 FR-017/FR-018) — DISTINCT from {@link RenderEngineRef} (`ever.render`), which lowers the app's
 * `UIPlan`/json-render catalog. The two catalogs are different component sets, so ONE token could not
 * serve both: auto-resolving `ever.render` for the dashboard would feed the DashboardNode IR into
 * kit-html's engine and fail its catalog validation. This dedicated `ever.dashboard-render` socket
 * lets a host/plugin `provides` a bespoke DashboardNode projector to swap the dashboard's request-time
 * render WITHOUT touching or conflicting with `ever.render`. With no plugin behind it, the dashboard
 * falls back to the package's native `createDashboardEngine` DashboardNode projector (whose lowering
 * reuses the audited `projectDashboardHtml`, so the DEFAULT is byte-identical to before — the gain is
 * provider-resolvability + swappability). The capability type is the same `RenderEngine` (from
 * @ever-zero/core) `RenderEngineRef` uses — one seam contract, two sockets (Principle 12).
 */
export const DashboardRenderEngineRef: ProviderRef<RenderEngine> =
  defineToken<RenderEngine>('ever.dashboard-render');

/** The cache-first store consulted before inference (Principle 4). */
export const CacheProviderRef: ProviderRef<CacheProvider> =
  defineToken<CacheProvider>('ever.cache');

/** The auth/identity provider. */
export const AuthProviderRef: ProviderRef<AuthProvider> = defineToken<AuthProvider>('ever.auth');

/**
 * The SECRETS BACKEND seam (051-secrets-providers, FR-002/FR-005): the pluggable `SecretsProvider`
 * that resolves every by-name secret reference AND (additively) manages secrets (`list`/`set`/
 * `delete`). EXACTLY ONE provider wins per environment, selected by `ever.yml`
 * `secrets.provider: <id>` exactly like `git: <provider>`, and resolved ONCE at boot with the
 * strict chain winner > `KernelOptions.secretsProvider` > `EnvSecretsProvider` (mirrors
 * `lifecycle/resolve-runtime.ts`; NFR-007 — the request path never re-resolves). With no plugin and
 * no option, behavior is byte-for-byte today's `process.env` default (FR-001). The write-only
 * asymmetry is first-class: `get` is optional, so a sealed one-way backend and a full-CRUD vault
 * are BOTH valid providers behind this one token (FR-003, NFR-001). A backend's OWN bootstrap
 * token resolves BY NAME through the env provider only — never through the backend being
 * bootstrapped (FR-011). Minted identically to `AuthProviderRef` above (Principle 8).
 */
export const SecretsProviderRef: ProviderRef<SecretsProvider> =
  defineToken<SecretsProvider>('ever.secrets');

/**
 * The ACTIVE SERVER-SANDBOX provider seam (054-server-sandbox-providers, FR-002): the pluggable
 * `SandboxProvider` FACTORY (`@ever-zero/core` `policy/sandbox.ts`) that constructs the `ServerSandbox`
 * running gate-cleared server-tier code (§58.2). EXACTLY ONE provider wins per environment,
 * selected by `ever.yml` `sandbox: <id>` exactly like `git: <provider>` / `secrets.provider:`,
 * and resolved ONCE at boot by `@ever-zero/kernel`'s `lifecycle/resolve-sandbox.ts` with the strict
 * chain: plugin winner > `KernelOptions.sandboxProvider` > `createDefaultSandboxProvider()` (the
 * LOCKED OSS `node:vm` floor — OSS-only-defaults, NFR-003; the request path never re-resolves,
 * NFR-008). With no plugin and no option, behavior is byte-for-byte today's `node:vm` default
 * (FR-001). ADDITIVE (FR-004): the EXISTING per-backend tokens (`ever.sandbox.vercel`, the new
 * `ever.sandbox.agentos`) KEEP resolving — this ref selects the ACTIVE provider, it does not
 * replace them. Minted identically to `SecretsProviderRef` above (Principle 8).
 */
export const SandboxProviderRef: ProviderRef<SandboxProvider> =
  defineToken<SandboxProvider>('ever.sandbox');

/** The deploy target that ships the built artifact (Node/Bun/Deno/edge). */
export const DeployTargetRef: ProviderRef<DeployTarget> =
  defineToken<DeployTarget>('ever.deploy');

/**
 * The READ-FIRST deployments history seam (049-deployments, FR-003): the provider the Deployments
 * dashboard page + the `0 deployments` verb resolve for `list`/`get` (+ optional `current`/
 * `promote`/`rollback`). Exactly one wins per environment, resolved ONCE at boot (§37/§48,
 * NFR-010); the render/request path never re-resolves it. A first-party creds-free DEFAULT over the
 * local `ever.output/deployments.json` `DeployStore` keeps the surface useful with zero cloud
 * credentials (049 FR-024); a hosted target's durable provider replaces it behind this SAME token
 * without changing the page or verb (Principle 8).
 */
export const DeploymentsProviderRef: ProviderRef<DeploymentsProvider> =
  defineToken<DeploymentsProvider>('ever.deployments');

/**
 * The Domains capability (052-domains): add an EXISTING domain, prove ownership via a DNS
 * challenge, attach the verified name to projects — metadata only. EXACTLY ONE `DomainsProvider`
 * wins per resolution scope, resolved once at boot (052 FR-015); ORTHOGONAL to `DeployTargetRef`
 * (ownership ≠ host-packaging, NFR-003). The interface exposes NO register/purchase/transfer —
 * add-existing-only by construction (FR-017). A creds-free DEFAULT (the in-memory/local-file store
 * over `nodeDnsResolver()` from @ever-zero/core) is bound as `provides[DomainsProviderRef]` by
 * `@ever-zero/plugin-ui` (FR-018), so the `0 domains` verbs and the Domains dashboard page work with
 * ZERO cloud credentials; the typed not-provisioned path is reserved for an explicitly-selected-
 * but-missing LIVE provider. Token id mirrors @ever-zero/core's `DOMAINS_PROVIDER_TOKEN_ID`.
 */
export const DomainsProviderRef: ProviderRef<DomainsProvider> =
  defineToken<DomainsProvider>('ever.domains');

/** A grounded data source the Agent reads from. */
export const DataSourceRef: ProviderRef<DataSource> = defineToken<DataSource>('ever.datasource');

/**
 * The KEYSTONE generation/materialization seam (037-generation-layer; FR-001, Principle 8). EXACTLY
 * ONE materialization provider wins per environment; resolved once at boot by @ever-zero/kernel; selected
 * by token in `ever.yml` (the `runtime:`/`materialize:` selection). The engine compiles a code-free
 * data repo of declarative facts into a SELECTED code-shaped target's required artifacts ON DEMAND
 * (deterministic templating / constrained AI generation / verbatim skill-copy), output born
 * `Untrusted` until the policy gate clears it. The `MaterializationProvider` TYPE is imported (type-
 * only, erased) from @ever-zero/core; minted IDENTICALLY to every existing ref. Entered ONLY for a code-
 * shaped guest — the native default (no `runtime:` key) short-circuits ABOVE it (FR-023).
 */
export const MaterializationProviderRef: ProviderRef<MaterializationProvider> =
  defineToken<MaterializationProvider>('ever.materialize');

/**
 * The native inbound-channel seam (038-channels; FR-002, P8/P9). ONE `ChannelProvider` wins per
 * environment: it MOUNTS the enabled channel kinds, runs the ordered FAIL-CLOSED auth walk, verifies
 * transport signatures BEFORE normalize, brands every delivery `Untrusted<InboundMessage>` and clears
 * the policy gate BEFORE the bridge hands it to the Agent, then projects the reply as the SAME
 * structured `Output`. With no `channel:` selection nothing mounts and the project behaves exactly as
 * today (strictly additive).
 *
 * TODO(038 CL-3): this is the COSMETIC `ever.channel` selection mirror, minted exactly like the
 *   `ever.runtime` (`AgentRuntimeRef`) / `ever.materialize` duals — surface-consistency only. The
 *   token plugins actually provide / the kernel resolves is `@ever-zero/core`'s `ChannelProviderRef`
 *   (`@ever-zero/core:channel-provider`). The `ever.yml` selection LAYER key is `channel:` (or
 *   `providers.channel`), independent of this token id. NATIVE-GENERIC: no messaging-product /
 *   guest-runtime name (CON-001, band 035-042).
 */
export const ChannelProviderRef: ProviderRef<ChannelProvider> =
  defineToken<ChannelProvider>('ever.channel');

/**
 * The read-first LOGS provider (050-logs; FR-011/FR-020, §15.2/§76.2). EXACTLY ONE `LogsProvider`
 * (`query`/`tail` over the project's persisted log store) wins per environment, resolved ONCE at
 * boot — the request/render path never re-resolves it (Principle 9). The Logs dashboard page
 * reaches it through the 048 `ctx.resolve(LogsProviderRef)` seam (048 FR-032) and `0 logs` through
 * the booted registry; when NO provider is bound both degrade to a clear "logs not configured"
 * state (050 FR-013, NFR-005 — absence never breaks render). The `LogsProvider` TYPE is imported
 * (type-only, erased) from @ever-zero/core; the shipped default provider (the dependency-free local
 * `ever.output/logs.jsonl` store) lives in the optional `@ever-zero/plugin-logs` (OSS-only defaults).
 */
export const LogsProviderRef: ProviderRef<LogsProvider> = defineToken<LogsProvider>('ever.logs');

/**
 * The DURABLE-EXECUTION seam (055-durable-execution-providers, FR-001/FR-005): the pluggable
 * durable JOB/COMPUTE HOST that runs long-lived background jobs — the hosted agent console
 * (021's de-facto console-runner seam, generalized), the 031 re-bake jobs, and future durable
 * tasks (`DurableJobSpec.kind: 'console' | 'rebake' | 'task' | …`, FR-002). EXACTLY ONE provider
 * wins per environment, selected by `ever.yml` `runner: <id>` exactly like `git: <provider>`, and
 * resolved ONCE at boot with the strict chain winner > `KernelOptions.durableProvider` > the
 * creds-free in-process `process` floor (mirrors `lifecycle/resolve-secrets.ts`; NFR-008 — the
 * request path never re-resolves; the durable job is the EXCEPTION path, never the hot path, P4).
 * The DEFAULT is the creds-free local `process` runner (FR-006, OSS-only-defaults): `0 ui` runs
 * durable jobs IN-PROCESS with zero credentials; every other runner token is OPT-IN (NFR-005),
 * selected + installed explicitly, never auto-selected. ORTHOGONAL to `AgentRuntimeRef` (035 —
 * HOW the agent runs vs WHICH backend hosts long-lived jobs; a hosted 035 session/schedule rides
 * this seam only as a `kind:'task'` job, FR-009) and a SIBLING of the server-sandbox seam (026 —
 * a sandbox bounds ONE cleared run; a durable provider hosts a LONG-LIVED job; NFR-002). Secrets
 * BY NAME in the provider's manifest `needs`; a blank credential is ABSENT (NFR-006). Minted
 * identically to `DeploymentsProviderRef` above (Principle 8); token id mirrors @ever-zero/core's
 * `DURABLE_EXECUTION_TOKEN_ID`.
 */
export const DurableExecutionProviderRef: ProviderRef<DurableExecutionProvider> =
  defineToken<DurableExecutionProvider>('ever.durable-execution');
