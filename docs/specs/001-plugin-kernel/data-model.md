# Data Model — Plugin kernel & typed capability registry

**Feature**: `001-plugin-kernel` · **Plan**: ./plan.md · **Spec**: ./spec.md

The entities below are the kernel/SDK domain objects from §31 (Listing 14), §32 (Table 15),
§73.1 (the lifecycle), and §73.2 (the manifest). Types are illustrative TypeScript — the
authoritative contracts live in `./contracts/`. Every field traces to a design-doc section or a
spec requirement; nothing is invented.

> **As-built alignment.** This model is kept consistent with the shipped `packages/kernel` +
> `packages/plugin`. Where the illustrative type below differs from code, an *AS-BUILT* note records
> the shipped shape (all additive — FR-022 … FR-038): the phantom field is `() => T` not `T`; tokens
> are minted by `defineToken`/`definePoint` (`@ever-zero/plugin`) or `providerRef`/`extensionPoint`
> (`@ever-zero/kernel`); known refs use the `…Ref` suffix with ids `ever.git`/`ever.agent`/… ; the
> lifecycle table includes a kernel-internal `select` phase; `ResolvedRuntime` adds `degraded`; and
> the kernel threads a least-privilege `PluginContext` grant view at the call site.

---

## Entity overview & relationships

```
Plugin (1) ──provides──> (0..n) Provider ──bound-to──> (1) ProviderRef<T>   [exactly one wins per ref]
   │       ──register──> (0..n) Contribution ──added-to──> (1) ExtensionPoint<T>  [all accumulate]
   │       ──hooks─────> (0..n) LifecycleHook ──tap──> (1) LifecyclePhase (kind)
   │
   └──carries (1)──> PluginManifest ──declares──> ResourceGrant (needs)   [least privilege]
                                    └──declares──> configSchema (Standard Schema)

CapabilityRegistry  resolves ProviderRef<T> -> 1 Provider   (first/bail)
                    accumulates ExtensionPoint<T> -> Contribution[]  (all)
                    scoped/namespaced -> redeclaration in scope = error

DeclarativeSelection (ever.yml)  selects which ProviderRef token wins + which contributions are on
PluginManifest (package.json "ever")  is READ-ONLY, readable without execution
```

Cardinality summary (§32 Table 15):

| Shape | Answers | Cardinality | Resolved by | Hook kind |
|---|---|---|---|---|
| **Provider** | "which one?" | exactly one wins | `ever.yml` / model selects a token | first/bail |
| **Contribution** | "what else?" | many coexist, all active | all registered are active | parallel / sequential |

---

## Plugin

An installed package that adds capability via the kernel. Nothing beyond a `name` is required
(FR-021). Mirrors the `EverPlugin` shape (Listing 14, §31).

```ts
interface EverPlugin {
  /** Namespaced package name, e.g. "@ever-zero/git-github" or "ever-plugin-acme-shop". REQUIRED. */
  name: string;

  /** Order vs core (Vite-style). §31 / §73. */
  enforce?: 'pre' | 'post';

  /** Applicability filter; mode or predicate over (config, env). §31. */
  apply?: Mode | ((cfg: Config, env: Env) => boolean);

  /** (1) Provide swappable providers — the registry picks ONE per ref by config. §32. */
  provides?: ProviderRegistration[];

  /** (2) Contribute to accumulating extension points — all kept. §32. */
  register?(reg: Registrar): void;

  /** (3) Tap typed lifecycle hooks. §73.1. */
  hooks?: Partial<LifecycleHooks>;
}

type Mode = 'dev' | 'build' | 'deploy';
```

**Validation.**
- `name` MUST be non-empty and namespaced; discovery requires `@ever-zero/plugin-NAME` or
  `ever-plugin-NAME` (FR-011).
- A plugin MAY combine any of the three shapes (FR-021).
- `definePlugin` validates the shape and gives type inference but performs no work (FR-020).

---

## Provider & ProviderRef

A **Provider** is a single implementation bound to a capability token; exactly one wins per
environment, selected by config via first/bail resolution (FR-003, §32).

```ts
interface ProviderRegistration<T = unknown> {
  ref: ProviderRef<T>;          // typed token; imported, never a string (FR-002)
  impl: (ctx: PluginContext) => T | T;   // the implementation (or a factory)
  lifetime?: 'singleton' | 'scoped';     // awilix-style (§31). default: singleton
}

/** A phantom-typed token identifying ONE swappable capability. Compile-time identity. */
declare const __provider: unique symbol;
interface ProviderRef<T> { readonly id: string; readonly [__provider]: T }
// AS-BUILT (FR-022): the phantom field is `() => T` (a thunk); the ref is FROZEN; minted by
//   defineToken<T>(id)  // @ever-zero/plugin   →  ProviderRef<T>
//   providerRef<T>(id)  // @ever-zero/kernel   →  ProviderRef<T>  (structurally identical)
// Both reject an empty/blank id. TOKEN_ID_PATTERN / isConventionalTokenId are ADVISORY only.
```

Known provider refs (§32 Table 15 / §75.3 — defined in `@ever-zero/plugin`, interfaces in `@ever-zero/core`).
**AS-BUILT (FR-023)** the exported names and ids are:
`GitProviderRef` (`ever.git`), `AgentProviderRef` (`ever.agent`, reuses the `@ever-zero/core` `AgentProvider`),
`TransformerRef` (`ever.transformer`), `RenderEngineRef` (`ever.render`), `CacheProviderRef` (`ever.cache`),
`AuthProviderRef` (`ever.auth`), `DeployTargetRef` (`ever.deploy`), `DataSourceRef` (`ever.datasource`).

**Validation.**
- Exactly one provider binds per `ref` per environment (FR-003). First/bail stops at the
  selected (first matching) provider; others do not bind (acceptance #2).
- Registering two providers for the **same ref in the same scope** is a reported error, not a
  silent clobber (FR-016, §33).
- A `ref` selected in config with **no** providing plugin → unresolved.
  ~~[NEEDS CLARIFICATION: hard boot failure vs degraded capability — §31 does not specify.]~~
  **DECIDED (as-built):** the kernel throws `PROVIDER_UNRESOLVED`, a STRUCTURAL code the isolator
  re-throws by default (FR-008, FR-031), so boot fails fast rather than booting half-wired.
- **AS-BUILT (FR-032) — selection matching:** an `ever.yml` selection value matches a provider via
  *discriminators* of the ref id and plugin name (ref id, ref id trailing segment, plugin base name,
  plugin `-`-trailing segment, name with a leading `ever-plugin-`/`plugin-` stripped). An UNSELECTED
  ref with one provider binds directly; with two providers it is ambiguous and the second triggers
  `TOKEN_REDECLARED` (add a selection to disambiguate).

---

## Contribution & ExtensionPoint

A **Contribution** is an item registered against an extension point; all contributions
accumulate and stay active (FR-004, §32).

```ts
/** A phantom-typed token identifying an ACCUMULATING capability. */
declare const __point: unique symbol;
interface ExtensionPoint<T> { readonly id: string; readonly [__point]: T }
// AS-BUILT (FR-022): phantom is `() => T`; FROZEN; minted by definePoint<T>(id) (@ever-zero/plugin)
// or extensionPoint<T>(id) (@ever-zero/kernel). The kernel-side Registrar accumulator type is named
// `Accumulator<T>`; @ever-zero/plugin names it `ContributionAccumulator<T>` — structurally identical.

interface Registrar {
  /** Returns the accumulator for a point; `.add(item)` contributes one item. */
  get<T>(point: ExtensionPoint<T>): { add(item: T): void };
}
```

Known extension points (§32 Table 15): `ProtocolPoint` (`ever.protocol`, REST/GraphQL/MCP routes),
`RenderKitPoint` (`ever.renderkit`), `MiddlewarePoint` (`ever.middleware`),
`ObservabilityPoint` (`ever.observability`, telemetry exporters), `CommandPoint` (`ever.command`, CLI commands).
**AS-BUILT (FR-037)** the agentic-primitive points also accumulate here: `SkillPoint` (`ever.skill`)
and `ToolPoint` (`ever.tool`) — render-time Skills + Tools (027, §16b), contributions not providers.

**Validation.**
- All registered contributions to a point are kept and active simultaneously, in registration
  order; none overrides another (FR-004, acceptance #3).
- ~~[NEEDS CLARIFICATION: whether the kernel detects/rejects duplicate contribution **keys**
  within a single point — e.g. two contributions with `path: '/graphql'` — or leaves conflict
  resolution to the point owner. §32 states accumulation but is silent on keyed collisions.]~~
  **DECIDED (as-built):** the registry accumulates ALL contributions and performs NO keyed-collision
  detection; keyed-conflict resolution is the point owner's responsibility (TODO at
  `packages/kernel/src/registry/registry.ts`). Still routed to Governance — see research.md.

---

## LifecyclePhase & HookKind

The kernel drives a typed, ordered sequence of named phases; each phase declares a resolution
kind (FR-006, §31, §73.1).

```ts
type HookKind = 'waterfall' | 'first-bail' | 'sequential' | 'parallel';

interface LifecycleHooks {
  config:         (cfg: Config, env: Env) => Partial<Config> | void;  // waterfall, deep-merged
  'repo:resolve': (ctx: ResolveCtx) => RepoBinding  | null;           // first/bail
  'model:resolve':(ctx: ResolveCtx) => ModelBinding | null;           // first/bail
  'render:setup': (ctx: SetupCtx)   => void;
  'server:setup': (server: Server)  => void;
  build:          (ctx: BuildCtx)   => void | Promise<void>;          // sequential, awaited
  deploy:         (ctx: DeployCtx)  => void | Promise<void>;          // sequential, awaited
  observe:        (event: Event)    => void;                          // parallel, fire-and-forget
}
```

Named phase order (§73.1). **AS-BUILT:** the shipped `PHASES` table (`packages/kernel/src/lifecycle/phases.ts`)
inserts a kernel-internal `select` phase between `config` and `resolve`, and tags `register` with kind
`parallel` (the runner accumulates each contribution; "parallel" here means no inter-contribution
ordering dependency, not concurrency). `load` and `select` are kernel-internal (no plugin hook taps them):

| Phase | Kind (as-built) | Behavior (§73.1) |
|---|---|---|
| `load` | internal | read `package.json` `ever` manifest; grant only declared net/secrets/fs; lazy-load plugin modules under containment |
| `config` | waterfall | every plugin's `config()` runs, deep-merged (prototype-pollution-safe; optional `arrayMerge`) |
| `select` | internal | read the `ever.yml` selection surface (`providers`/`extensions`/`secrets`) to choose winning tokens |
| `resolve` | first-bail | `repo:resolve` / `model:resolve` — the one winner binds (selection-driven, FR-032) |
| `register` | parallel (accumulate) | contributions add to their points (all kept, registration order) |
| `render:setup` / `server:setup` | sequential | the runtime wires resolved providers + points (seam handed typed tokens, FR-009) |
| `build` | sequential | transform (Oxc) → bake → emit `ever.output/` |
| `deploy` | sequential | the resolved `DeployTarget` ships the artifact |
| `observe` | parallel | telemetry sinks fire, unordered, side-effects only |

Helpers exported alongside the table (as-built): `PHASES`, `BOOT_PHASES`, `POST_BOOT_PHASES`,
`phase(name)`, `comparePhaseOrder(a,b)`, `isPhaseName(name)`.

**Validation.**
- A plugin throwing in any phase is attributed to it and contained (FR-017, §33, §73.1). A throwing
  `apply` predicate is likewise contained and the plugin treated as not-applicable (as-built).
- Ordering honors `enforce: pre|post` vs core and `apply` mode/predicate filtering (FR-019, §31).
- [NEEDS CLARIFICATION: whether a teardown/unload phase exists for `0 remove <name>`; not in
  the grounded read.] *Still omitted from the MVP (as-built).*

---

## PluginManifest (read-only, no execution)

Metadata carried in the plugin package's `package.json` under an `ever` field; readable WITHOUT
executing the plugin so the model can reason about a capability before install (FR-012, §73.2).

```ts
interface EverManifest {
  provides?:    string[];        // provider token ids, e.g. ["ever.datasource"]
  contributes?: string[];        // extension-point ids, e.g. ["ever.protocol"]
  needs?:       ResourceNeeds;   // least-privilege declaration (§33)
  configSchema?: string;         // path to a Standard-Schema of its options, e.g. "./ever.schema.json"
}

interface ResourceNeeds {
  net?:     string[];   // allowed hosts, e.g. ["api.acme-shop.com"]
  secrets?: string[];   // secret NAMES, e.g. ["ACME_SHOP_KEY"] — never values
  fs?:      string[];   // filesystem paths/scopes the plugin may touch
}
```

Source shape (§73.2, verbatim excerpt):

```jsonc
{ "name": "ever-plugin-acme-shop",
  "ever": {
    "provides":     ["ever.datasource"],
    "contributes":  ["ever.protocol"],
    "needs":  { "net": ["api.acme-shop.com"], "secrets": ["ACME_SHOP_KEY"] },
    "configSchema": "./ever.schema.json"
  } }
```

**Validation.**
- The manifest MUST be parseable from `package.json` without loading the plugin module
  (FR-012).
- `needs.secrets` are **names only**; values are resolved later via a secrets provider, never
  read from `ever.yml` (FR-015, §33, §73.2).
- The model validates `needs` against the environment *before* install (acceptance edge case;
  §73.2: "checks that secret is present, and only then runs `0 add`").
- **AS-BUILT (FR-033) — discovery recognizes three package-name shapes:** `@ever-zero/plugin-NAME`,
  `ever-plugin-NAME`, and first-party `@ever-zero/<NAME>` (regex
  `^(@ever-zero\/plugin-[a-z0-9-]+|@ever-zero\/[a-z0-9-]+|ever-plugin-[a-z0-9-]+)$`). Discovery skips
  dot-dirs and non-`@ever-zero` scopes, skips candidates without an `ever` field, treats a missing
  `node_modules` as empty, and resolves the package entry via `exports`/`module`/`main` (recursing
  conditional maps) before the lazy `load()`. A host/test may inject an `importPackage` override.
- **AS-BUILT — structural manifest checks (`validateManifest`):** rejects an unrecognized package
  name, a secret entry that looks like a value (contains `:`/`=`) or is empty, and an empty net host.

---

## ResourceGrant (needs)

The set of resources the kernel actually grants a plugin, derived strictly from its declared
`needs` under least privilege (FR-014, §33, §73.2).

```ts
interface ResourceGrant {
  plugin: string;          // owning plugin name
  net:     string[];       // exactly the declared hosts
  secrets: SecretRef[];    // by-name handles resolved through the secrets provider
  fs:      string[];       // exactly the declared fs scopes
}

interface SecretRef { name: string; /* resolved lazily via the secrets provider */ }
```

**Validation.**
- The grant equals the manifest `needs` — no more (FR-014). "Least-privilege grants flow
  straight from `needs`" (§73.2).
- A plugin attempting to access an **undeclared** resource at runtime is denied — the grant
  never widens (spec edge case; FR-014).

**AS-BUILT (FR-034, FR-035) — enforcement at the call site, not just declaration.** The kernel
threads a least-privilege `PluginContext` into every provider factory `impl(ctx)` and every hook:
`{ plugin, config, env, grant }` where `grant` is a *grant view* — `net`/`fs` allow-lists plus a
by-name `secret(name)` handle. A `GrantEnforcer` (derived strictly from the manifest `needs`) backs
it with `allowsNet`/`assertNet`, `allowsFs`/`assertFs`, `allowsSecret`; the `assert*` helpers throw
`UNDECLARED_RESOURCE`. An undeclared secret name resolves to `undefined` and the secrets provider is
never consulted for it. The default provider is `EnvSecretsProvider` (over `process.env`); a per-plugin
`ScopedSecrets` resolves only granted names lazily, never from the selection surface (FR-015).

**AS-BUILT (FR-036) — options validation.** A manifest's `configSchema` is validated through the
vendor-neutral Standard Schema interface (`@standard-schema/spec`): `validateOptions(schema, input)`
returns `{ ok: true, value } | { ok: false, issues }`; `isStandardSchema(v)` guards a candidate; and
`loadConfigSchema(path)` is the host seam that adapts an on-disk schema file into a Standard Schema.

---

## CapabilityRegistry

The typed store that resolves exactly one provider per ref and accumulates all contributions per
point, using scoped/namespaced registration to prevent clobbering (FR-016, §31, §33).

```ts
interface CapabilityRegistry {
  /** Bind one resolved provider for a ref (first/bail winner). Throws on same-scope redeclare. */
  bind<T>(ref: ProviderRef<T>, impl: T, lifetime?: 'singleton' | 'scoped'): void;
  /** Resolve the single bound provider. Resolved ONCE at boot; never re-decided per request. */
  resolve<T>(ref: ProviderRef<T>): T;
  /** Accumulate a contribution for a point. */
  contribute<T>(point: ExtensionPoint<T>, item: T): void;
  /** All accumulated contributions for a point. */
  contributions<T>(point: ExtensionPoint<T>): readonly T[];

  // AS-BUILT (FR-029) — additive introspective/non-throwing reads on the concrete Registry:
  tryResolve<T>(ref: ProviderRef<T>): T | undefined;   // undefined when unbound
  isBound<T>(ref: ProviderRef<T>): boolean;
  hasContributions<T>(point: ExtensionPoint<T>): boolean;
  boundIds(): readonly string[];                        // diagnostics
  pointIds(): readonly string[];                        // diagnostics
  // plus scoped variants bindScoped(scope, plugin, ref, impl, lifetime) / resolveScoped(scope, ref).
}
```

Lifetimes (`packages/kernel/src/registry/lifetime.ts`, as-built): a `singleton` is computed once and
memoized (a throwing factory leaves the binding unresolved so the next call retries — a half-built
singleton is never cached); a `scoped` binding is re-created per resolution. `DEFAULT_LIFETIME` is
`'singleton'`. Scoping (`packages/kernel/src/registry/scope.ts`) uses a nested
`Map<scope, Map<tokenId, Binding>>` (collision-free for any keys), `ROOT_SCOPE = 'root'`.

**Validation.**
- Resolution happens once at boot; the request path never re-resolves (FR-010, NFR-007,
  §75.3: "The kernel resolves providers once; the runtime never re-decides").
- Namespaced + scoped registration; redeclaring a token in the same scope is an error
  (FR-016, §33).

---

## DeclarativeSelection (ever.yml)

The writable declarative configuration that names which provider token wins per swappable layer
and which contributions are switched on; edited as a reviewable diff (including by the Agent),
and distinct from the read-only manifest (NFR-006, §73.2 "Config is data the model edits").

```yaml
# ever.yml (excerpt — selection surface only; full schema owned elsewhere, out of scope)
providers:
  git: github            # selects the GitProviderRef winner by token
  model: ai-sdk          # selects the AgentProvider winner
extensions:
  - graphql              # switches on a contribution
secrets:
  github: env:GITHUB_TOKEN   # by NAME; value resolved via the secrets provider, never inline
```

**Validation.**
- MUST be declarative, non-executable YAML — never `ever.config.ts` (NFR-006, Principle 1,
  Appendix L.1 "rejected: executable").
- Selection MUST be expressible as a config edit by the Agent (FR-008, §73.2).
- Secrets appear **by name** only; no secret value is stored here (FR-015).
