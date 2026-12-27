# `@ever-zero/kernel`

> **The small fixed core: loads plugins, runs the typed lifecycle bus, resolves config by
> deep-merge waterfall, and hands out capabilities via a single typed registry** (spec
> `001-plugin-kernel`, §31 / §73.1 / §75.x). One of exactly **three** fixed substrate pieces
> (with Vite and Nitro v3/h3) — everything else is a swappable plugin (Constitution Principle 8).
> Provider resolution happens **once at boot** — the request path never re-resolves (FR-010,
> NFR-007). License: Apache-2.0. Private/`restricted` publish.

The kernel does exactly what FR-001 allows and **no more**: discover installed plugins, walk them
through the lifecycle, merge configuration, resolve one provider per swappable layer, accumulate
every contribution, and grant each plugin only the resources it declared. It carries **no vendor
dependency** (CON-001/CON-002): its only runtime deps are `hookable` (the lifecycle bus),
`@standard-schema/spec` (the vendor-neutral options-validation surface), and the workspace types
in `@ever-zero/core` + `@ever-zero/plugin`. Plugins are *authored* against `@ever-zero/plugin`; the kernel
*loads* them.

## What ships here (IMPLEMENTED)

### 1. Boot — `createKernel` / `bootFromPlugins`

`createKernel(opts)` returns a `Kernel` (`discover` / `boot` / `runSequential` / `fireParallel` /
`unload`); `bootFromPlugins(opts, plugins)` (FR-025) wraps already-resolved `EverPlugin` objects
via `discoveredFromPlugins` and runs them through the **same** boot path — for tests and embedded
hosts. `KernelOptions` takes `root`, `env`, `selection` (the `ever.yml` surface), plus optional
`mode: 'dev' | 'build' | 'deploy'` (default `'dev'`, drives `apply` filtering, FR-019) and
`secretsProvider` (default env-backed, FR-026). Boot returns a `ResolvedRuntime`:
`{ registry, config, grants, degraded }` — `degraded` names every plugin whose failure was
contained rather than fatal (FR-017, FR-027).

### 2. The lifecycle bus — phases with declared kinds (FR-006, FR-009)

`PHASES` is the ordered contract, verbatim from §73.1:

```
load → config → select → resolve → register → render:setup → server:setup
     → build → deploy → observe          (+ teardown — unload only, never in boot)
```

Each phase declares its resolution kind: **waterfall** (`config` — each plugin refines the merged
result), **first-bail** (`resolve` — the first matching provider binds, taps `repo:resolve` /
`model:resolve`), **sequential** (`render:setup`, `server:setup`, `build`, `deploy` — in order,
awaited), **parallel** (`observe` — unordered fire-and-forget), or **internal** (`load`, `select`,
`register` — kernel-driven, no plugin hook). `BOOT_PHASES` end at `server:setup`;
`POST_BOOT_PHASES` (`build` / `deploy` / `observe`) run on demand via `kernel.runSequential` /
`kernel.fireParallel`; `UNLOAD_PHASES` (`teardown`) run only on `kernel.unload()`, in **reverse
load order**. The kind runners ship as `runWaterfall`, `runWaterfallWith`, `runFirstBail`,
`runSequential`, `runParallel` (+ `LifecycleBus`, `phase`, `comparePhaseOrder`, `isPhaseName`).

### 3. The config waterfall + declarative selection (FR-007, FR-008)

`runConfigWaterfall` / `deepMerge` deep-merge each plugin's partial config **before** provider
selection; the merge is prototype-pollution-safe and exposes `arrayMerge: 'replace' | 'concat'`
(default `'replace'`, FR-030). `Selection` / `isSelected` / `discriminatorsFor` /
`pluginNameDiscriminators` resolve an `ever.yml` value the natural way (`git: github` — never the
full token id, FR-032): a sole unselected provider binds directly; two unselected providers on one
ref are ambiguous → `TOKEN_REDECLARED`, fix with a selection.

### 4. The typed registry (FR-002 … FR-005)

`Registry` resolves **exactly one** provider per `ProviderRef` (first/bail, selected by config)
and accumulates **all** contributions per `ExtensionPoint` in registration order. Tokens are typed
and minted by `providerRef<T>(id)` / `extensionPoint<T>(id)` (frozen, non-empty id; `isToken`
guard) — a mistyped token is a **compile error, never a silent runtime miss**. Beyond
`bind`/`resolve`/`contribute`/`contributions` it offers the non-throwing reads `tryResolve`,
`isBound`, `hasContributions`, `boundIds`, `pointIds` (FR-029), honoring `Lifetime`
(`DEFAULT_LIFETIME`, singleton factories run **at most once**) and `ScopedBindings`/`ROOT_SCOPE`
namespacing so two plugins can never silently clobber each other (FR-016).

### 5. Discovery + manifest — read before execute (FR-011 … FR-013)

`discoverPlugins` recognizes `@ever-zero/plugin-NAME`, `ever-plugin-NAME`, and first-party
`@ever-zero/<NAME>` packages (FR-033); `readManifest` / `parseManifest` / `validateManifest` read a
plugin's `ever` manifest (provides / contributes / needs / options schema) **without executing
it**, so a capability can be reasoned about pre-install. `validateOptions` / `isStandardSchema` /
`loadConfigSchema` / `jsonSchemaToStandard` check plugin options through Standard Schema — the
kernel depends on **no** specific validator (FR-036).

### 6. Grants, secrets, safety (FR-014 … FR-017, FR-031, FR-034)

`buildGrants` / `grantFromManifest` / `grantFromNeeds` / `GrantEnforcer` derive a least-privilege
grant strictly from the manifest `needs`; every factory and hook receives a `PluginContext` whose
grant view enforces it at the call site (`assert*` throws `UNDECLARED_RESOURCE`). Secrets resolve
**by name** through a `SecretsProvider` (`EnvSecretsProvider` default, `ScopedSecrets` per plugin,
`secretRef` / `isProvisioned`) — never from `ever.yml` (FR-015, Principle 9). **051 widened the
seam ADDITIVELY**: `get` is now optional (a WRITE-ONLY sealed backend surfaces the distinct
`write-only` `SecretResolution` / the typed `WriteOnlyBackendError` — never a fabricated value),
optional `list`/`set`/`delete` + `SecretScope`/`SecretMeta`/`SecretDescriptor` make a managed
backend expressible, and `resolveSecrets` (lifecycle) binds the ONE active backend at boot —
`SecretsProviderRef` plugin winner > `KernelOptions.secretsProvider` > `EnvSecretsProvider`
(byte-compatible default) — exposed as `ResolvedRuntime.secrets` with its provenance; a
`secrets.provider:` selection with no installed backend fails loud (`PROVIDER_UNRESOLVED`). **054
added the ACTIVE SERVER-SANDBOX seam the same way**: `resolveSandbox` (lifecycle) binds the ONE
active `SandboxProvider` at boot — `SandboxProviderRef` (`ever.sandbox`) plugin winner >
`KernelOptions.sandboxProvider` > the LOCKED OSS `node:vm` floor
(`createDefaultSandboxProvider(clearedJs)`, byte-compatible default) — selected by the `ever.yml`
`sandbox: <id>` layer, exposed as `ResolvedRuntime.sandbox` with provenance, threading the heal
loop's cleared-artifact accessor (`KernelOptions.sandboxClearedJs`) into the winner (the optional
structural `withClearedJs` seam) so the sandbox executes the CLEARED artifact, never an empty
program; a `sandbox:` selection with no installed backend fails loud (the typed
`SandboxSelectionError` / `PROVIDER_UNRESOLVED` at boot), and
`createSandboxDegradePolicy().runWithDegrade` degrades a selected-but-unprovisioned backend to
`node:vm` with a `degradedTo` marker — never a faked run. The per-backend tokens
(`ever.sandbox.vercel`, `ever.sandbox.agentos`) keep resolving alongside. `orderPlugins` /
`applies` / `selectApplicablePlugins` honor `enforce: pre|post` + `apply` modes (FR-019).
`Isolator` / `contain` attribute and contain a plugin throw (one bad extension degrades only
itself), while **structural** errors (`DEFAULT_STRUCTURAL_CODES`: `TOKEN_REDECLARED`,
`PROVIDER_UNRESOLVED`) re-throw by default as boot-stopping misconfiguration (FR-031). All errors
are one structured `KernelError` (codes incl. `UNDECLARED_RESOURCE`, `PLUGIN_PHASE_THROW`;
`isKernelError` guard; constructors `tokenRedeclared`, `providerUnresolved`, `undeclaredResource`,
`pluginPhaseThrow`) (FR-028).

### 7. Layout recognition — the IO-bound read-only recognizer (036)

`recognizeLayout(root, opts?)` / `createNodeLayoutResolver()` are the kernel's read-only filesystem
walk for the always-on native `ProjectLayoutRef` seam. They recognize the three generic conventions
**as-is** — `ever` (a `.ever/` tree, the default, never plugin-gated), `repo-root` (the
`agent.yaml` + `SOUL.md` pair, never plugin-gated), and `filesystem` (an `agent/` subtree with an
entry module, recognized **only** when `opts.runtimePluginEnabled` is set — OSS-only default) — then
fold the per-concept candidate locations through the **pure** `@ever-zero/core` assembler
(`assembleProjectLayout`) into a frozen `ProjectLayout`. Recognition is strictly **read-only**: it
never moves, renames, converts, or executes a recognized file (Principle 9 — read `<root>/**` only).
The fs IO lives here, **not** in IO-free `@ever-zero/core` (Principle 8), mirroring `src/discovery/`.

### 8. Layout boot-wiring — resolve-once + selection intake + observability emit (036)

`resolveProjectLayout(init)` (and its two-step form `computeLayoutResolution` + `emitLayoutDecisions`)
is the kernel layer that resolves the **always-on** layout **once at boot, before provider/runtime
selection**, and freezes it for the process lifetime. `boot()` calls `computeLayoutResolution` **early**
(right after load/order, before `resolveProviders`), attaches the frozen `ProjectLayout` to
`ResolvedRuntime.resolvedLayout`, and emits the per-concept decision **after** the register phase so
the observability sinks accumulated on the **existing** `ever.observability` point receive one
`ever.layout.binding` event per bound concept (no new telemetry channel; the projection is pure
`@ever-zero/core` data). The `ProjectLayoutRef` / `ever.layout` token is the **single always-on resolver**
— there is no `layout:`-as-selection entry that picks it, and it is **not** bound through the generic
provider passes.

The host-parsed `ever.yml` `layout:` overrides flow in through the declarative selection surface:
`DeclarativeSelection.layout?: LayoutOverrides` + the `Selection.layout()` accessor (the kernel never
opens `ever.yml` itself — FR-012). `runtimePluginEnabled` is derived at boot from whether a `runtime:`
selection is present, gating the `filesystem` (`agent/`) fingerprint. All strictly **additive**: a
boot with no `layout:` key and no layout signals on disk succeeds exactly as before.

### 9. Governance boot-wiring — the always-on risk-tier engine resolve + the tighten-only floor (039)

`resolveGovernance(init)` is the kernel layer that resolves the **always-on** native risk-tier
governance engine **once at boot**, modelled on the 036 layout resolver: there is **no**
`providers:`/`compliance:`-as-selection entry that picks it. A registry-bound `GovernanceProvider`
(the swappable seam — a future `047`-style framework binds *behind* it) is used when present, else a
fixed default maps the declared tier straight through `@ever-zero/core`'s `TIER_POSTURE`. `boot()` runs it
**after** the runtime + materialize resolve and attaches the frozen `GovernancePosture` to
`ResolvedRuntime.posture`. The existing policy gate, five-mode permission model, and sub-agent tool
scope **consume** this posture; the per-request gate path never re-decides (NFR-007).

The host-parsed `ever.yml` `compliance:` block flows in through the declarative selection surface:
`DeclarativeSelection.compliance?: CompliancePolicy` + the `Selection.compliance()` accessor (the
kernel never opens `ever.yml` itself — FR-012). An **invalid** `risk_tier` is rejected at `Selection`
construction (never defaulted — FR-016); an **absent** block resolves the safe default tier
`standard` (FR-002). A **mandated-audit** tier (`high`/`critical`) with no resolvable `AuditSink`
**refuses to boot** (fail-closed, Acceptance #9). Audit / kill-switch **transport secrets** resolve
**by name** through the existing secrets boundary (FR-020) — only the names the `compliance:` block
declares are consulted, never inlined.

`floorGuard(active, contribution)` enforces the load-bearing invariant: the declared tier is a
**FLOOR**, and any contribution — a `047` framework control, a per-route tightening, or a
self-improvement change — may only **TIGHTEN** the posture, never loosen it (FR-014). A `minTier` is a
*minimum* (raise-only; at/below the active tier is a no-op); a `tighten` patch that lowers **any**
axis throws. The framework **minimum-tier handshake** rejects a framework requiring a tier above the
active one as a config error (FR-018). All strictly **additive**: a boot with no `compliance:` block
behaves exactly as before, at the safe `standard` default.

**Durable-execution resolve (055-durable-execution-providers).** `resolveDurable` decides the ONE
active durable JOB/COMPUTE HOST at the `resolve` phase with the strict chain **plugin winner >
`KernelOptions.durableProvider` > the creds-free in-memory `process` floor**
(`createInProcessDurableProvider` from `@ever-zero/core`) — so `DurableExecutionProviderRef`
(`'ever.durable-execution'`) ALWAYS resolves with zero credentials (FR-006, OSS-only-defaults).
Selected by the `ever.yml` `runner: <id>` layer (`RUNNER_SELECTION_LAYER`, registered in
`SELECTION_LAYERS`); a selected-but-missing runner fails LOUD with the typed `PROVIDER_UNRESOLVED`
selection error — never a silent `process` fallback (FR-014). `ResolvedRuntime.durable` carries the
booted winner behind the **`DurableRegistry`** facade (`start`/`status`/`attach`/`end` + FR-002
kind honesty + the value-free `runnerStatus()` for the 048 page); the request path never
re-resolves (the durable job is the EXCEPTION path — re-bake/console — never the hot path). The
registry adds NO timeout/idle-teardown: a handle reports `running` across request boundaries and
`ended` requires an explicit `end` or a real terminal state (NFR-007).

## Usage (from `test/kernel-boot.test.ts`)

```ts
import { bootFromPlugins, providerRef, type EverPlugin } from '@ever-zero/kernel';

const GitRef = providerRef<GitProvider>('ever.git.provider');

const github: EverPlugin = {
  name: '@ever-zero/git-github',
  provides: [{ ref: GitRef, impl: () => ({ host: 'github.com', clone: () => 'gh' }) }],
};
const gitlab: EverPlugin = {
  name: '@ever-zero/git-gitlab',
  provides: [{ ref: GitRef, impl: () => ({ host: 'gitlab.com', clone: () => 'gl' }) }],
};

// ever.yml selects "github" for the git layer → first/bail binds it; gitlab never runs.
const runtime = await bootFromPlugins(
  { root: '/project', env: {}, selection: { providers: { git: 'github' }, extensions: [] } },
  [github, gitlab],
);
runtime.registry.resolve(GitRef).host; // 'github.com' — resolved ONCE, held thereafter
```

## Boundaries (by design, not gaps)

- The **request lifecycle** (route → ground → constrain → project, render tiers, the two-layer
  cache) is `@ever-zero/runtime` (003) — the kernel only resolves and hands it typed tokens.
- The **plugin authoring surface** (`definePlugin`, the known `…Ref` tokens / `…Point` points) is
  `@ever-zero/plugin` — the second package of this same spec (CON-001).
- The **seam contracts** (Agent / Grounding / Output) are `@ever-zero/core` (002).
- The **vendor plugins** that fill the seams live in `packages/plugins/*`; the `0 add <name>`
  verb UX is `apps/cli` (005). The kernel never names a vendor (NFR-001).

See `spec.md`, `data-model.md`, and `contracts/` in `docs/specs/001-plugin-kernel/`.

## Develop

```bash
pnpm build       # tsc -p tsconfig.json        → dist/
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run                  (test/*.test.ts)
```

## License

[Apache-2.0](../../LICENSE).
