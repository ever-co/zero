# Feature Specification: Plugin kernel & typed capability registry

**Feature Key**: `001-plugin-kernel` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §30 (small core, everything else a plugin), §31 (the plugin kernel), §32 (providers vs contributions), §33 (keeping third-party plugins safe), §43/§65.3 (monorepo layout — `packages/kernel`, `packages/plugin`), §44 / M0 milestone (spec & kernel), §73 / §73.1 (the `@ever-zero/plugin` authoring SDK + lifecycle end-to-end), §73.2 (the manifest the model reads before install), §75.x (the kernel resolves providers once), Appendix L.1 (decided MVP foundation: kernel = hookable + typed registry). Constitution: Principle 8 (everything swappable except the fixed substrate), Principle 9 (plugins install at runtime, never build-wired).

## Summary

The plugin kernel is the small, fixed core that loads every Ever Zero extension and hands out capabilities through a single typed registry. It must let an extension do exactly three things — supply one implementation of a swappable capability (a *provider*, one of which wins per environment), add to an accumulating extension point (a *contribution*, all of which run), and tap a typed lifecycle pipeline — while keeping untrusted third-party code namespaced, least-privileged, and unable to crash the runtime. Selection of which provider wins and which contributions are switched on is driven by declarative configuration (and, indirectly, by the Agent), never by wiring code into the build. This feature covers the kernel and the plugin-authoring base surface that every plugin builds on (`packages/kernel` + `packages/plugin`).

## User Scenarios & Testing

### Primary user story

As an Ever Zero framework or plugin author, I want a small kernel that discovers installed plugin packages, runs them through a predictable typed lifecycle, resolves exactly one provider per swappable capability, accumulates all contributions to each extension point, and grants each plugin only the resources it declared — so that the framework's vendor choices (Git host, model, render engine, deploy target, protocols, etc.) can be added, swapped, and reasoned about at runtime through configuration, without ever editing or rebuilding the core, and without an untrusted plugin being able to clobber another plugin or take down the runtime.

### Acceptance Scenarios

1. **Given** a plugin that declares it provides a capability token via `provides`, **When** the kernel loads it and that token is selected in configuration, **Then** that plugin's implementation is bound as the single resolved provider for that token and is the one the runtime holds.

2. **Given** two plugins that each declare they provide the *same* capability token, and configuration that selects one of them, **When** the kernel resolves that token, **Then** the first/bail resolution stops at the selected (first matching) provider so exactly one implementation wins, and the other does not bind.

3. **Given** a plugin that contributes to an accumulating extension point via `register(reg)`, **When** the kernel loads it alongside other plugins contributing to the same point, **Then** every registered contribution is kept and active (none overrides another).

4. **Given** multiple plugins that each tap the `config` lifecycle hook, **When** the kernel runs the config phase, **Then** each plugin's partial config refines the accumulated config as a waterfall (deep-merged), and declarative configuration then selects which token wins per provider layer.

5. **Given** plugins that tap `build` and `deploy` hooks, **When** those phases run, **Then** the hooks execute in order and are awaited (sequential); **and given** plugins that tap `observe`, **When** that phase runs, **Then** those hooks fire unordered as side-effects (parallel, fire-and-forget).

6. **Given** a plugin package named `@ever-zero/plugin-NAME` or `ever-plugin-NAME` carrying an `ever` manifest that declares its provided tokens, contributed points, and needed resources, **When** discovery runs, **Then** the kernel recognizes it as an Ever Zero plugin and reads the manifest to learn what it provides, contributes, and needs.

7. **Given** a plugin whose manifest declares the network hosts, secrets, and filesystem access it needs (least privilege), **When** the kernel loads it, **Then** the kernel grants only those declared resources and nothing more; **and** a secret is referenced by name and resolved through a secrets provider, never read from the declarative config file.

8. **Given** two plugins that both attempt to register the same capability token in the same scope, **When** the kernel loads them, **Then** the redeclaration is reported as an error rather than silently clobbering the existing registration.

9. **Given** a plugin that throws during any lifecycle phase, **When** the kernel runs that phase, **Then** the failure is attributed to that plugin and contained so that one bad extension degrades only its own capability and does not crash the renderer or the rest of the runtime.

10. **Given** a capability referenced by a typed token rather than a string, **When** an author taps a hook or contributes against a token, **Then** referencing a non-existent or mistyped token is a compile-time error, not a silent runtime miss.

11. **Given** a fresh plugin can be installed at runtime by name (the `0 add <name>` flow), **When** it is installed, **Then** the kernel loads and resolves it through the lifecycle and registry without any rebuild of the core, and the provider/contribution selection is appended to the declarative config as a reviewable change.

12. **Given** the kernel has resolved providers once at boot, **When** subsequent requests are served, **Then** the runtime holds the already-resolved typed tokens and never re-decides which provider wins per request.

### Edge Cases

- A capability token is selected in configuration but **no installed plugin provides it** — the kernel must surface that the required provider is unresolved rather than booting in a half-wired state. [NEEDS CLARIFICATION: exact failure behavior — hard boot failure vs. degraded capability — is not specified in the design doc.] *Shipped behavior (FR-008, FR-031):* the kernel throws `PROVIDER_UNRESOLVED` and (because it is a structural code) the isolator re-throws it by default, so boot fails fast.
- A plugin's manifest declares a needed secret or network host that is **absent or unavailable** in the environment — the model/kernel must be able to detect this *before* the capability is relied upon (the manifest is readable before install so needs can be validated against the environment).
- A plugin declares a `needs` resource (host/secret/fs) but at runtime attempts to access a resource it did **not** declare — least-privilege grant means the undeclared access is not available to it.
- Two plugins contribute to the same extension point with **conflicting or overlapping** contributions (e.g. the same route path) — contributions accumulate and all run; [NEEDS CLARIFICATION: whether the kernel detects/rejects duplicate contribution keys within a single point, or leaves conflict resolution to the point owner]. *Shipped behavior:* all contributions accumulate in registration order with no keyed-collision detection; conflict resolution is the point owner's responsibility (TODO at `registry.ts`).
- Two plugins each provide the **same provider ref that is NOT named in any selection** — this is ambiguous; the kernel binds the first and the second triggers `TOKEN_REDECLARED`, prompting the operator to add an `ever.yml` selection to pick the winner (FR-032).
- Ordering relative to the core: a plugin marks itself `enforce: pre|post` and/or `apply: dev|build|deploy` — the kernel must honor ordering-vs-core and applicability filtering when running phases.
- A plugin causes content to be **rendered or code to be run**: it must pass the same validation/sandbox guarantees as model output — a plugin widens what the site can *do*, never what it is allowed to *bypass*.

## Requirements

### Functional Requirements

- **FR-001**: The kernel MUST load installed plugins and run each through a typed lifecycle, resolve configuration, and hand out capabilities through a single registry — and MUST do no more than that (the kernel is deliberately small).

- **FR-002**: Capabilities MUST be referenced by typed tokens, never by string identifiers, such that a missing or mistyped token reference is a compile-time error rather than a silent runtime miss.

- **FR-003**: The kernel MUST support a plugin supplying exactly one implementation of a capability token (a *provider*) such that, when that token is selected, exactly one implementation wins and binds per environment.

- **FR-004**: The kernel MUST support a plugin adding to an accumulating extension point (a *contribution*) such that all registered contributions to a point are kept and active simultaneously.

- **FR-005**: The kernel MUST maintain the provider-vs-contribution distinction as two distinct shapes: a *provider* answers "which one?" (cardinality: exactly one wins, resolved by configuration/the model), a *contribution* answers "what else?" (cardinality: many coexist, all active).

- **FR-006**: The kernel MUST run a typed lifecycle pipeline composed of named phases, where each phase declares a resolution kind: a **waterfall** phase where each plugin refines the previous result (used to merge configuration); a **first/bail** phase that stops at the first plugin that answers (used to resolve a single provider); **sequential** phases that run in order and are awaited (used for build/deploy); and **parallel** phases that run unordered as side-effects (used for telemetry/observation).

- **FR-007**: The kernel MUST run the config phase as a waterfall in which each plugin contributes partial configuration that is deep-merged into the accumulated configuration before provider selection occurs.

- **FR-008**: After configuration is merged, the kernel MUST select which provider wins per swappable capability layer based on the declarative configuration (and selection MUST be expressible by the Agent as a configuration edit), and MUST resolve each selected provider via a first/bail phase so the first matching plugin binds the single implementation.

- **FR-009**: The kernel MUST allow plugins to tap the typed lifecycle hooks for at least: configuration refinement, single-provider resolution (e.g. repo and model resolution), render setup, server setup, build, deploy, and observation — each with its declared resolution kind.

- **FR-010**: The kernel MUST resolve each provider once at boot (running the config waterfall, deep-merging contributions, firing the first/bail resolve phases) and MUST NOT re-decide which provider wins on a per-request basis; the runtime holds the resolved typed tokens thereafter.

- **FR-011**: The kernel MUST discover extensions as packages following the established naming convention (`@ever-zero/plugin-NAME` or `ever-plugin-NAME`) that carry a manifest field declaring the tokens they provide, the points they contribute to, and the resources they need.

- **FR-012**: The kernel MUST be able to read a plugin's manifest (declared provides, contributes, and needs, plus its options schema) without executing the plugin, so that a capability can be reasoned about — including validating its needed resources against the environment — before it is installed.

- **FR-013**: The kernel MUST support installing a plugin at runtime by name and loading/resolving it through the lifecycle and registry without rebuilding the core, and plugins MUST NOT be hard-wired into the build graph.

- **FR-014**: The kernel MUST grant each plugin only the resources (network hosts, secrets, filesystem access) that the plugin's manifest declares it needs (least privilege), and MUST NOT grant undeclared resources.

- **FR-015**: Secrets MUST be referenced by name and resolved through a secrets provider, and MUST NOT be stored in or read from the declarative configuration file.

- **FR-016**: The kernel MUST namespace capabilities and register them in scoped contexts so that two plugins cannot silently clobber each other; redeclaring a token in the same scope MUST be reported as an error.

- **FR-017**: The kernel MUST isolate plugin failures: a plugin that throws during any lifecycle phase MUST have the failure attributed to it and contained, so that one bad extension degrades only its own capability and does not crash the renderer or the rest of the runtime.

- **FR-018**: Anything a plugin causes to be rendered or run MUST be subject to the same validation and sandbox guarantees that apply to model-generated output — a plugin MUST be able to widen what the site can do, but MUST NOT be able to bypass those guarantees.

- **FR-019**: The kernel MUST honor ordering relative to the core (a plugin declaring it runs before or after the core) and applicability filtering (a plugin declaring which modes — e.g. dev, build, deploy — it applies to) when running phases.

- **FR-020**: The plugin-authoring base surface MUST provide a single typed entry point for declaring a plugin (a typed identity helper that validates the plugin's shape and provides type inference, and performs no work itself), and MUST expose the capability tokens and extension points that plugins import (never reference by string).

- **FR-021**: A single plugin MUST be able to combine any of the three shapes (provide one or more providers, register one or more contributions, and tap one or more lifecycle hooks), and nothing beyond a name MUST be required of a plugin.

> **Additive requirements (FR-022 … FR-038).** The following were added to keep the spec aligned with the shipped, hardened kernel/plugin surface (`packages/kernel`, `packages/plugin`). Each documents a real seam already in code; none removes or renumbers an earlier requirement. They are additive (new optional surface, configurable defaults, capability guards, decided behaviors for the former clarifications).

- **FR-022**: The plugin-authoring surface MUST expose two work-free typed token *factories* — one for provider refs and one for extension points — so an author (or a downstream package) can mint a new phantom-typed token with a stable id. In `@ever-zero/plugin` these are `defineToken<T>(id)` (→ `ProviderRef<T>`) and `definePoint<T>(id)` (→ `ExtensionPoint<T>`); the kernel ships the structurally-identical `providerRef<T>(id)` / `extensionPoint<T>(id)`. Both factories MUST reject an empty/blank id (a token that could never be addressed) and MUST freeze the returned token so its id is immutable, while accepting any non-empty id unchanged. A `TOKEN_ID_PATTERN` plus `isConventionalTokenId(id)` MUST be exposed as an *advisory* (non-enforced) convention check so tooling can lint ids without changing which ids are accepted. (Extends FR-002, FR-020.)

- **FR-023**: The known capability tokens MUST be exported from `@ever-zero/plugin` with the `…Ref` suffix for provider refs — `GitProviderRef`, `AgentProviderRef`, `TransformerRef`, `RenderEngineRef`, `CacheProviderRef`, `AuthProviderRef`, `DeployTargetRef`, `DataSourceRef` — and as `…Point` for extension points — `ProtocolPoint`, `RenderKitPoint`, `MiddlewarePoint`, `ObservabilityPoint`, `CommandPoint`. Each provider ref MUST carry a stable dotted id (`ever.git`, `ever.agent`, `ever.transformer`, `ever.render`, `ever.cache`, `ever.auth`, `ever.deploy`, `ever.datasource`); each point an `ever.<name>` id. (Refines FR-020; the `AgentProviderRef` ref reuses the `@ever-zero/core` `AgentProvider` interface so the contract is not forked — Principle 12.)

- **FR-024**: `definePlugin` MUST remain a typed identity helper that returns its argument by reference and injects no defaults/mutations, but MAY perform one cheap, additive runtime guard: reject a non-object plugin or one whose `name` is not a non-empty string (the single required field, FR-021), turning a malformed plugin into an immediate attributed error at the definition site. This guard MUST NOT perform discovery, loading, config, resolution, or any lifecycle work. (Refines FR-020.)

- **FR-025**: The kernel MUST expose a second programmatic boot entry, `bootFromPlugins(opts, plugins)`, that wraps already-resolved `EverPlugin` objects (via a synthetic-manifest `discoveredFromPlugins`) and runs them through the same boot lifecycle as disk-discovered plugins — for tests and embedded/programmatic hosts. This is in addition to `createKernel(opts)` (FR-001) and MUST NOT change the disk-discovery path. (Extends FR-001, FR-013.)

- **FR-026**: `KernelOptions` MUST accept, in addition to `root`, `env`, and `selection`: an optional `mode: 'dev' | 'build' | 'deploy'` (default `'dev'`) used for `apply` filtering (FR-019), and an optional `secretsProvider` (default an environment-backed provider) that satisfies the secrets boundary (FR-015). Both MUST be optional with the stated defaults so existing callers are unaffected. (Extends FR-008, FR-014, FR-019.)

- **FR-027**: The completed boot result (`ResolvedRuntime`) MUST expose, alongside the typed `registry`, the merged `config`, and the per-plugin `grants` map, a `degraded` list naming every plugin whose capability was contained due to a failure during boot (FR-017) — so a host can report partial degradation without re-deriving it. (Extends FR-017.)

- **FR-028**: The kernel MUST surface a single structured error type (`KernelError`) carrying a stable `code` (`TOKEN_REDECLARED`, `PROVIDER_UNRESOLVED`, `UNDECLARED_RESOURCE`, `PLUGIN_PHASE_THROW`), optional `plugin`/`phase`/`token` attribution, an optional native-chained `cause`, a JSON-serializable `toJSON()` view, and an `isKernelError(value)` type guard, plus convenience constructors for each code. (Refines FR-016, FR-017.)

- **FR-029**: The kernel registry MUST additionally offer non-throwing/introspective reads alongside `bind`/`resolve`/`contribute`/`contributions`: a `tryResolve(ref)` that returns `undefined` instead of throwing when a ref is unbound (for optional capabilities a caller probes), an `isBound(ref)` predicate, a `hasContributions(point)` predicate, and id-enumeration helpers (`boundIds`, `pointIds`) for diagnostics. These MUST honor the binding lifetime exactly like `resolve` and MUST NOT re-decide a winner. (Extends FR-003, FR-004, FR-010.)

- **FR-030**: The config waterfall's deep-merge MUST be prototype-pollution-safe (never copy `__proto__`/`constructor`/`prototype` from a plugin's partial config), MUST merge nested plain objects recursively while replacing scalars/class-instances, and MUST expose an optional `arrayMerge: 'replace' | 'concat'` setting (default `'replace'`, i.e. last-writer-wins) so a host can opt arrays into concatenation without changing the historical default. (Refines FR-007.)

- **FR-031**: Failure isolation MUST distinguish *structural* boot errors from *plugin* throws: by default a thrown `KernelError` with a structural code (`TOKEN_REDECLARED`, `PROVIDER_UNRESOLVED`) is re-thrown as a boot-stopping misconfiguration the operator must fix, while a plugin's own throw is contained and attributed (FR-017). This MUST be configurable (`rethrowStructural`, default on; an overridable `structuralCodes` set) so a host can choose to contain structural errors too. (Refines FR-016, FR-017.)

- **FR-032**: Provider selection MUST resolve an `ever.yml` selection value against a provider via a set of *discriminators* derived from both the ref id and the owning plugin name — the ref id itself, the ref id's trailing dotted segment, the plugin's bare/base name, its trailing `-`-delimited segment, and the name with a leading `ever-plugin-`/`plugin-` prefix stripped — so an operator can name the winner the natural way (`git: github`) without restating the full token id. An unselected ref with exactly one provider MUST bind directly; an unselected ref with two providers is ambiguous and MUST surface `TOKEN_REDECLARED` (the operator adds a selection to disambiguate). (Refines FR-008.)

- **FR-033**: Discovery MUST additionally recognize first-party `@ever-zero/<NAME>` packages (not only `@ever-zero/plugin-NAME` and `ever-plugin-NAME`) as candidate plugins, MUST skip dot-directories and non-`@ever-zero` scopes, MUST skip any candidate lacking an `ever` manifest, MUST treat a missing `node_modules` as an empty result (a fresh project), and MUST resolve a discovered package's entry point through its `package.json` `exports`/`module`/`main` (recursing nested conditional-export maps) before the lazy `load()` imports it. A test/host MAY inject an `importPackage` loader override. (Refines FR-011, FR-012, FR-013.)

- **FR-034**: The kernel MUST hand each provider factory and each lifecycle hook a least-privilege `PluginContext` carrying the owning plugin name, the merged config, the env, and a *grant view* (`net`/`fs` lists plus a by-name `secret(name)` handle) enforced at the call site — not merely declared (FR-014). The grant view MUST expose explicit allow/assert helpers (`allowsNet`/`assertNet`, `allowsFs`/`assertFs`, `allowsSecret`) where `assert*` throws `UNDECLARED_RESOURCE` for an undeclared resource, and an undeclared secret name MUST resolve to `undefined` (never consulting the secrets provider). (Refines FR-014, FR-015.)

- **FR-035**: The kernel MUST provide a default environment-backed secrets provider (`EnvSecretsProvider`, reading `process.env`) and a per-plugin `ScopedSecrets` boundary so the kernel works out of the box while remaining swappable for a stronger host provider; the `SecretsProvider` interface MAY expose an optional `has(name)` for pre-install `needs` validation. Secret values MUST stay resolved lazily by name and MUST NOT be read from the selection surface. (Refines FR-015, NFR-003.)

- **FR-036**: The kernel MUST validate plugin options against a manifest's referenced `configSchema` through the vendor-neutral Standard Schema interface (`@standard-schema/spec`), returning a discriminated `{ ok, value | issues }` result, with an `isStandardSchema(value)` guard and a host-supplied `loadConfigSchema(path)` seam to adapt an on-disk schema file (Zod/JSON-Schema) into a Standard Schema. The kernel MUST NOT depend on a specific validator library. (Refines FR-012; §73.2 / Appendix L.1 Standard Schema baseline.)

- **FR-037**: `@ever-zero/plugin` MUST additionally expose the agentic-primitive contribution points `SkillPoint` (id `ever.skill`) and `ToolPoint` (id `ever.tool`) as *contributions* (many accumulate, all run — not providers), together with the work-free authoring helpers `defineSkill`/`defineTool`, `StopCondition` builders (`stepCountIs`, `hasToolCall`, `isLoopFinished`, `defaultStopCondition`), and the re-exported authoring types (Skills/Memory/Tools, the `AgenticGenOpts` four-field extension). These are the kernel-visible seam for render-time Skills + Tools (027-agentic-primitives, §16b); the loop *runner* and the policy gate live in other features. (Extends FR-004; bind-as-contribution per FR-005.)

- **FR-038**: `@ever-zero/plugin` MUST additionally expose the declarative execution-placement policy surface a plugin/route can SET (026-client-execution-tier, §58): the `ExecutionPlacement`/`ClientBoundary`/`ClientExecution`/`ExecutionProfileName` unions and their frozen runtime mirrors, the `PlacementPolicy`/`PlacementOptIn`/`PlacementFloor` shapes, the `PLACEMENT_FLOOR` and `DEFAULT_EXECUTION_PLACEMENT` constants, and the work-free `definePlacementOptIn`/`definePlacementPolicy` helpers (which validate placement/clientExecution/profile names and reject any unrepresentable profile). An iframe MUST NOT be representable as a boundary (the no-iframe rule), keeping a plugin unable to widen what may bypass the gate (consistent with FR-018, NFR-004). (Extends FR-018.)

### Non-Functional Requirements & Constraints

- **NFR-001 (Constitution Principle 8 — fixed substrate):** The plugin kernel is one of exactly three fixed parts of the substrate (alongside the build/dev tool and the server substrate). Every other capability MUST sit behind a typed interface resolved through the kernel and be swappable without touching the core. This feature MUST NOT bake any vendor choice into the kernel; the core owns interfaces, plugins own choices.

- **NFR-002 (Constitution Principle 9 — runtime, never build-wired):** Plugins MUST be loaded and resolved by the kernel through a typed lifecycle, a capability registry, and a config-by-deep-merge waterfall, selected by token in the declarative config (or by the model). They MUST NOT be hard-wired into the build graph.

- **NFR-003 (least privilege & secrets):** Each plugin MUST declare the resources it needs under least privilege and the kernel grants only those; secrets MUST be referenced by name and resolved through a secrets provider, never stored in the declarative config. (Constitution Principle 9.)

- **NFR-004 (trust boundary):** Third-party plugins MUST be treated as useful but not trusted by default — namespaced/encapsulated, capability-declared/least-privileged, failure-isolated, and held to the same render/execution guarantees as generated code. A plugin widening capability MUST NOT widen what is allowed to bypass safety. (Constitution Principle 6; §33.)

- **NFR-005 (TypeScript-first, single spec):** The kernel and plugin surface MUST be delivered as part of the single complete TypeScript runtime; the typed token/lifecycle contract is authoritative and MUST NOT be forked by later language runtimes. (Constitution Principle 12.)

- **NFR-006 (declarative config):** Provider selection and enabled contributions MUST be expressed in declarative configuration that is non-executable, diff-friendly, and Agent-editable — never as configuration code. (Constitution Principle 1.)

- **NFR-007 (boot determinism):** Provider resolution MUST happen once at boot; the request path MUST NOT re-resolve providers. (§75.x.)

- **CON-001 (packaging):** This feature is realized as two packages: `packages/kernel` (the plugin loader, lifecycle hooks, typed registry, and config resolver) and `packages/plugin` (the base classes/interfaces and the single typed declaration entry point that every plugin builds on, which the kernel loads). The core MUST carry no vendor dependency.

- **CON-002 (allowed runtime dependencies — additive):** The shipped no-vendor boundary admits exactly these direct runtime dependencies and no Git host / model SDK / render engine / deploy target: `@ever-zero/kernel` depends on `hookable` (the UnJS lifecycle bus, D1), `@standard-schema/spec` (the vendor-neutral options-validation surface, FR-036), and `@ever-zero/plugin` + `@ever-zero/core` as workspace/type dependencies; `@ever-zero/plugin` depends on `@standard-schema/spec` and `@ever-zero/core` (the latter supplies the `AgentProvider` and `StandardSchema` types so the contracts are not forked — Principle 12). This documents the as-built dependency set; it does not relax NFR-001/CON-001.

- **CON-003 (additive `@ever-zero/plugin` surface):** Beyond the base authoring surface, `@ever-zero/plugin` re-exports two cross-cutting, vendor-free seams used by sibling features so plugins can author against them with full inference: the agentic-primitive contribution points + helpers (027-agentic-primitives, §16b — FR-037) and the declarative execution-placement policy shapes + helpers (026-client-execution-tier, §58 — FR-038). These are TYPES + work-free identity/validation helpers + frozen runtime mirrors only; their authoritative item/decision types migrate to `@ever-zero/core`/`@ever-zero/runtime` as those land (TODO markers in source), without changing the points or helpers.

### Key Entities

- **Plugin** — an installed package that adds capability via the kernel. It carries a namespaced name and may provide one or more providers, register one or more contributions, and/or tap lifecycle hooks. It also carries a manifest. Nothing beyond a name is required.

- **Capability token (provider reference)** — a typed identifier for a single swappable capability for which exactly one provider implementation wins per environment (e.g. the Git host, the model/Agent, the transformer, the render engine, the cache, the auth provider, the deploy target, a data source).

- **Extension point** — a typed identifier for an accumulating capability to which many contributions register and all run (e.g. API protocols, render kits/renderers, middleware, observability exporters, CLI commands).

- **Provider** — a single implementation bound to a capability token, selected by configuration via first/bail resolution; exactly one wins.

- **Contribution** — an item registered against an extension point; all contributions accumulate and stay active.

- **Lifecycle pipeline / typed lifecycle bus** — the ordered set of named phases the kernel drives (load, config, resolve, register, render/server setup, build, deploy, observe), each phase carrying a declared resolution kind (waterfall, first/bail, sequential, or parallel).

- **Capability registry** — the typed store that resolves exactly one provider per token and accumulates all contributions per extension point, using scoped/namespaced registration to prevent clobbering.

- **Plugin manifest** — read-only metadata carried by the plugin package declaring the tokens it provides, the points it contributes to, the resources it needs (network hosts, secrets, filesystem), and an options schema — readable (without execution) by the model to reason about the capability before install.

- **Resource grant (needs)** — the set of network hosts, secrets, and filesystem access a plugin is granted, derived strictly from its declared `needs` under least privilege.

- **Declarative selection (config)** — the writable declarative configuration that names which provider token wins for each swappable layer and which contributions are switched on; edited as a reviewable diff (including by the Agent) and distinct from the read-only manifest.

- **Token factory** *(additive, FR-022)* — a work-free helper that mints a phantom-typed token with a stable, frozen id: `defineToken<T>` / `definePoint<T>` in `@ever-zero/plugin` and `providerRef<T>` / `extensionPoint<T>` in `@ever-zero/kernel`. Rejects an empty id; accepts any non-empty id; pairs with the advisory `TOKEN_ID_PATTERN` / `isConventionalTokenId`.

- **Kernel error** *(additive, FR-028)* — the single `KernelError` type the kernel throws: stable `code`, optional `plugin`/`phase`/`token` attribution, chained `cause`, `toJSON()`, an `isKernelError` guard, and per-code convenience constructors.

- **Grant view / grant enforcer** *(additive, FR-034)* — the least-privilege handle threaded into every `PluginContext`: `net`/`fs` allow-lists plus a by-name `secret(name)` handle, with `assert*` helpers that throw `UNDECLARED_RESOURCE`. Backed by a `GrantEnforcer` derived strictly from the manifest `needs`.

- **Secrets provider boundary** *(additive, FR-035)* — the swappable `SecretsProvider` (default `EnvSecretsProvider` over `process.env`) and the per-plugin `ScopedSecrets` that resolves only granted names lazily, never from the selection surface.

- **Options-validation seam** *(additive, FR-036)* — the vendor-neutral Standard Schema (`@standard-schema/spec`) surface (`validateOptions`, `isStandardSchema`, `loadConfigSchema`) the kernel uses to check a plugin's `configSchema`.

- **Agentic contribution points** *(additive, FR-037)* — `SkillPoint` (`ever.skill`) and `ToolPoint` (`ever.tool`) extension points plus `defineSkill`/`defineTool` and the `StopCondition` builders, the kernel-visible seam for render-time Skills + Tools (027, §16b).

- **Execution-placement policy** *(additive, FR-038)* — the declarative placement shapes (`ExecutionPlacement`, `ClientBoundary`, `ClientExecution`, `PlacementPolicy`, `PlacementOptIn`, `PlacementFloor`) + `definePlacementOptIn`/`definePlacementPolicy` + the `PLACEMENT_FLOOR`/`DEFAULT_EXECUTION_PLACEMENT` constants a plugin/route can set (026, §58); an iframe is never representable as a boundary.

## Out of Scope

- The concrete vendor plugins that fill the seams (Git host adapters, the AI-SDK Agent provider, the transformer, render engine, renderers, protocol contributions, cache provider, deploy targets, the optional dashboard) — these live in `packages/plugins/*` and are separate features; only the kernel and the base plugin surface are in scope here.
- The request/render runtime (request lifecycle, render tiers, two-layer cache, grounding, self-improvement) — that is `packages/runtime`, a separate feature; the kernel only resolves and hands it typed tokens.
- The core contracts themselves (the Agent and render-runtime interfaces, data-repo conventions) — that is `packages/core`, separate.
- The CLI / agentic console and the `0 add <name>` install command's user-facing flow — the kernel must support runtime install and reading manifests, but the CLI verbs and console are separate.
- The declarative config file format/schema (`ever.yml` keys and the config waterfall's full schema), the secrets-provider implementation, and the model's capability-search/registry-discovery behavior — referenced here as integration points but specified elsewhere.
- The HOW: choice of lifecycle-bus library, registry implementation, token-typing mechanism, package layout internals, and discovery mechanics — deferred entirely to the plan.

## Review & Acceptance Checklist

- [ ] Every functional requirement traces to a design-doc section or a constitution principle (no invented behavior).
- [ ] The provider-vs-contribution distinction is captured as the central design decision, with correct cardinality and resolution kind for each.
- [ ] The four lifecycle hook kinds (waterfall, first/bail, sequential, parallel) are each represented and mapped to their named phases.
- [ ] Plugin safety is fully covered: namespacing/encapsulation, least-privilege capability declaration, secrets-by-name, failure isolation, and the same-guarantees-as-generated-code boundary.
- [ ] Runtime install (no rebuild, not build-wired) and the read-before-install manifest are both required.
- [ ] Boot-once provider resolution (no per-request re-decision) is required.
- [ ] The scope is held to `packages/kernel` + `packages/plugin`; concrete vendor plugins and the runtime are out of scope.
- [ ] No HOW (libraries, code, schemas) appears in requirements; all implementation is deferred to the plan.
- [ ] Constitution Principles 8 and 9 are explicitly honored; no vendor is baked into the kernel.
- [ ] All `[NEEDS CLARIFICATION]` items are listed below and are genuine gaps, not avoidable omissions.

## Clarifications

> The three open items below were genuine design-doc gaps at spec time. The shipped kernel has since **decided** the first two pragmatically (recorded here so the spec matches code); the underlying design-doc silence is still flagged for Governance, and the third remains deferred. No item is removed — the original gap text is retained alongside the implemented decision.

- **Unresolved selected token — DECIDED (hard boot failure).** *Original gap:* when a capability token is selected in configuration but no installed plugin provides it, the design doc does not specify the exact kernel behavior — hard boot failure vs. degraded/disabled capability. *Shipped decision:* the kernel throws `PROVIDER_UNRESOLVED` (a structural error, re-thrown by the isolator by default) rather than booting half-wired — see FR-008, FR-031, and `packages/kernel/src/kernel.ts`. The hard-fail-vs-degrade choice is still routed to Governance for ratification.
- **Duplicate contribution keys within one point — DECIDED (accumulate all; owner resolves).** *Original gap:* whether the kernel detects and rejects duplicate/conflicting contributions within a single extension point (e.g. two protocols claiming the same route path), or whether conflict resolution is the responsibility of the extension-point owner. *Shipped decision:* the registry accumulates ALL contributions in registration order and performs no keyed-collision detection; keyed-conflict resolution is left to the point owner (a documented TODO at `packages/kernel/src/registry/registry.ts`). Still routed to Governance.
- [NEEDS CLARIFICATION: The precise list and exact names of the named lifecycle phases and their order is taken from §31/§73.1 (load → config → resolve → register → render:setup/server:setup → build → deploy → observe); whether additional kernel-internal phases exist (e.g. an explicit teardown/unload phase for `0 remove <name>`) is not specified in the grounding read.] *Implementation note:* the shipped phase table inserts a kernel-internal `select` phase between `config` and `resolve` (load → config → **select** → resolve → register → render:setup/server:setup → build → deploy → observe); a teardown/unload phase is still omitted from the MVP. See `packages/kernel/src/lifecycle/phases.ts` and FR-009 / data-model "LifecyclePhase".
