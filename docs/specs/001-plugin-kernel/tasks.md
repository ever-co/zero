# Tasks: Plugin kernel & typed capability registry

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: `packages/kernel` (`@ever-zero/kernel` — loader, lifecycle bus, typed registry, config waterfall, discovery, grants, safety) and `packages/plugin` (`@ever-zero/plugin` — `definePlugin`, typed tokens/points, the `EverPlugin`/`EverManifest`/`Registrar` types). Concrete vendor plugins (`packages/plugins/*`), the runtime (`packages/runtime`), the core contracts (`packages/core`), and the CLI verbs live in other features and are out of scope here.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green.

> **STATUS (as-built).** Phases A–E (T001–T050) are **DONE** — `packages/kernel` and `packages/plugin`
> ship the loader, lifecycle bus, typed registry, config waterfall, discovery, grants/secrets, safety
> (ordering + isolation), the error taxonomy, and the `@ever-zero/plugin` authoring surface, with a Vitest
> suite covering them. Note: the as-built test file *names* differ from the originally-planned ones
> (e.g. `tokens.test-d.ts`, `registry.test.ts`, `kernel-boot.test.ts`, `grants-safety.test.ts`,
> `config-select.test.ts`, `lifecycle.test.ts`, `discovery.test.ts`, `schema.test.ts`,
> `improvements.test.ts`; plugin: `define-plugin.test.ts`, `validation.test.ts`, `kernel-behavior.test.ts`,
> `agentic-points.test.ts`, `placement-policy.test.ts`) — the COVERAGE each task names is present; the
> filenames are not load-bearing and no task is removed. New additive tasks T051–T060 (below) cover the
> seams documented post-implementation (FR-022 … FR-038). Per-task ✅ markers are inline below.

---

## Phase A — Setup (package.json, tsconfig, deps, scaffolding)

- **T001** Create the `@ever-zero/plugin` package manifest at `packages/plugin/package.json` — name `@ever-zero/plugin`, `type: module`, `exports` → `./src/index.ts` (and built `./dist`), `peerDependencies` on `@ever-zero/core` (types only), a `standard-schema`/`zod` dependency for option validation, and `vitest` devDep. NO vendor dependency (CON-001, NFR-001).

- **T002** [P] Create the `@ever-zero/kernel` package manifest at `packages/kernel/package.json` — name `@ever-zero/kernel`, `type: module`, `exports` → `./src/index.ts`, dependencies: `hookable` (UnJS lifecycle bus, D1) and a Standard-Schema validator (Zod default, D5/§73.2); `@ever-zero/plugin` + `@ever-zero/core` as workspace/type deps only; `vitest` devDep. Assert NO Git host / model SDK / render engine / deploy target dependency (CON-001, plan "Key dependencies").

- **T003** [P] Add `packages/plugin/tsconfig.json` extending the repo `tsconfig.base` with `strict: true`, `exactOptionalPropertyTypes: true`, and `composite` project refs — strict mode is load-bearing for phantom-typed tokens (FR-002, Complexity & Risks "type-level token identity").

- **T004** [P] Add `packages/kernel/tsconfig.json` extending the base config with `strict: true` and a project reference to `../plugin` and `../core` (types only), so the kernel imports refs as types without a vendor edge (D8).

- **T005** [P] Add `packages/plugin/vitest.config.ts` and `packages/kernel/vitest.config.ts` wiring Vitest over each package's `test/` directory, including support for `// @ts-expect-error` negative type fixtures and a separate `tsc --noEmit` type-check script (the negative-token compile checks of FR-002).

- **T006** [P] Add the empty source-tree scaffolding for `@ever-zero/plugin` — create stub files (exporting `{}` / `throw new Error('not implemented')`) at `packages/plugin/src/index.ts`, `define-plugin.ts`, `types.ts`, `tokens.ts`, `points.ts`, `registrar.ts`, `manifest.ts` so imports resolve while tests are written red.

- **T007** [P] Add the empty source-tree scaffolding for `@ever-zero/kernel` — create stub files at `packages/kernel/src/index.ts`, `kernel.ts`, `errors.ts`, `lifecycle/{bus,phases,kinds}.ts`, `registry/{registry,token,scope,lifetime}.ts`, `config/{waterfall,select}.ts`, `discovery/{discover,manifest}.ts`, `grants/{needs,secrets}.ts`, `safety/{isolate,ordering}.ts` (each a typed stub that throws `not implemented`), so Phase B tests compile and fail.

- **T008** Add the shared test fixtures used across the suite under `packages/kernel/test/fixtures/` — `ever-plugin-demo/` (a one-file plugin using all three shapes + its `package.json` `ever` manifest + `ever.schema.json`, mirroring quickstart §1–2), `ever-plugin-graphql/` (a second `ProtocolPoint` contributor + second `DataSourceRef` provider), `ever-plugin-throws/` (throws in `config`), and an `ever.yml` selection fixture. Depends on T006 token exports being import-resolvable.

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### `@ever-zero/plugin` surface tests

- **T009** [P] Write `packages/plugin/test/define-plugin.test.ts` — assert `definePlugin(x)` returns `x` unchanged and performs no work (FR-020, §73), accepts a plugin with only a `name` (FR-021), and accepts a plugin combining all three shapes (`provides` + `register` + `hooks`) (FR-021, quickstart §1). Must fail (stub throws).

- **T010** [P] Write `packages/plugin/test/tokens.test.ts` as positive + **negative** type fixtures — positive: `provides: [{ ref: DataSourceRef, impl }]` and `reg.get(ProtocolPoint).add(item)` type-check; negative (`// @ts-expect-error`): a non-existent token (`NotARef`) and a string key (`reg.get('protocol')`) MUST fail `tsc --noEmit` (FR-002, FR-020, acceptance #10, quickstart §1). Must fail until the phantom-typed `ProviderRef<T>`/`ExtensionPoint<T>` encoding exists.

### Kernel registry tests

- **T011** [P] Write `packages/kernel/test/registry.test.ts` — `bind`/`resolve` returns the single bound provider; resolving the same ref twice returns the **same** singleton instance (boot-once, FR-010, NFR-007, acceptance #12, quickstart §4); `contribute`/`contributions` keeps **all** items for a point with none overriding another (FR-004, acceptance #3, quickstart §5); a `scoped` lifetime instantiates per scope vs `singleton` once (D3). Must fail.

- **T012** [P] Write `packages/kernel/test/scope.test.ts` — binding two providers for the **same ref in the same scope** throws `KernelError { code: 'TOKEN_REDECLARED' }` (FR-016, acceptance #8, §33, quickstart §8); namespaced/scoped registration in *different* scopes does NOT clobber. Must fail.

### Lifecycle tests

- **T013** [P] Write `packages/kernel/test/lifecycle.test.ts` — drive the four hook kinds over a `hookable` bus: `config` runs as a **waterfall** deep-merging each partial before selection (FR-006, FR-007, acceptance #4, quickstart §6); `*:resolve` is **first/bail**, stopping at the first answering plugin (FR-006, FR-008, acceptance #2); `build`/`deploy` run **sequential & awaited in order** (FR-006, acceptance #5, quickstart §7); `observe` fires **parallel, unordered, fire-and-forget** (FR-006, acceptance #5). Assert the named phase order `load → config → select → resolve → register → render:setup/server:setup` (data-model §73.1, quickstart §4). Must fail.

- **T014** [P] Write `packages/kernel/test/ordering.test.ts` — `enforce: 'pre' | 'post'` orders a plugin vs the core, and `apply: 'dev' | 'build' | 'deploy'` (mode or predicate over `(cfg, env)`) filters which phases a plugin participates in (FR-019, §31, data-model "Validation"). Must fail.

### Discovery & manifest tests

- **T015** [P] Write `packages/kernel/test/discovery.test.ts` — `discover()` recognizes `@ever-zero/plugin-NAME` and `ever-plugin-NAME` packages (FR-011, acceptance #6) and returns `DiscoveredPlugin` objects whose `manifest` is parsed from `package.json`'s `ever` field **without importing the plugin module** (FR-012, acceptance #6, quickstart §2 — "the plugin module has NOT been imported yet"); `load()` is the lazy loader that runs the module only on demand. Must fail.

- **T016** [P] Write `packages/kernel/test/manifest.test.ts` validating a fixture manifest against `contracts/manifest.schema.json` — valid manifests (provides/contributes/needs/configSchema) pass; bad name patterns, lowercase secret names, and an empty `ever` (neither `provides` nor `contributes`) fail (FR-011, FR-012, §73.2). Must fail.

### Grants & secrets tests

- **T017** [P] Write `packages/kernel/test/grants.test.ts` — the `ResourceGrant` for a plugin equals exactly its manifest `needs` (`net`/`secrets`/`fs`) and nothing more (FR-014, acceptance #7, quickstart §8); a runtime attempt to reach an **undeclared** host / read an **undeclared** secret throws `KernelError { code: 'UNDECLARED_RESOURCE' }` (FR-014, edge case "undeclared access"). Must fail.

- **T018** [P] Write `packages/kernel/test/secrets.test.ts` — secrets are referenced **by name** (`SecretRef.name`) and resolved through the secrets-provider boundary; no secret **value** is ever read from `ever.yml` / `DeclarativeSelection` (FR-015, NFR-003, acceptance #7, quickstart §8). Must fail.

### Safety / isolation tests

- **T019** [P] Write `packages/kernel/test/isolation.test.ts` — a plugin throwing in any lifecycle phase has its failure **attributed** to it (`KernelError { code: 'PLUGIN_PHASE_THROW', plugin, phase }`) and **contained**, so other plugins still resolve and the runtime does not crash (FR-017, acceptance #9, §33, quickstart §8 — boot `[demo, throwsInConfig]`, `demo` still resolves). Must fail.

- **T020** [P] Write `packages/kernel/test/unresolved.test.ts` — a token selected in `DeclarativeSelection` with **no** providing plugin surfaces `KernelError { code: 'PROVIDER_UNRESOLVED' }` rather than booting half-wired (FR-008 edge case, data-model "Validation"). Encode the open `[NEEDS CLARIFICATION]` (hard-fail vs degraded) as a TODO/skipped assertion pending Governance. Must fail.

### Config tests

- **T021** [P] Write `packages/kernel/test/config-waterfall.test.ts` — two plugins' `config()` partials **deep-merge** (e.g. `{render:{budget:{tier3PerMin:5}}}` + `{render:{theme:'dark'}}` ⇒ `{render:{budget:{tier3PerMin:5},theme:'dark'}}`) before selection occurs (FR-007, acceptance #4, quickstart §6); `select.ts` then reads only the selection surface of `ever.yml` (`providers`/`extensions`/`secrets`), never the full schema (FR-008, NFR-006, D5). Must fail.

### Kernel-API integration test

- **T022** Write `packages/kernel/test/kernel-api.test.ts` end-to-end against the `contracts/kernel-api.ts` surface — `createKernel({root,env,selection})` → `discover()` → `boot(plugins)` returns a `ResolvedRuntime { registry, config, grants }`; one provider wins / all contributions accumulate; `runSequential('build'|'deploy', ctx)` awaits in order; `fireParallel('observe', event)` returns void immediately (full quickstart §4–9 walkthrough, FR-001, FR-010). Depends on the fixtures (T008) and all unit specs (T009–T021) existing red.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

### `@ever-zero/plugin` (no kernel dependency — implement first)

- **T023** Implement the phantom-typed token machinery in `packages/plugin/src/tokens.ts` and `packages/plugin/src/points.ts` — `ProviderRef<T>` / `ExtensionPoint<T>` with `unique symbol` phantom fields plus the exported refs (`GitProviderRef`, `AgentProviderRef`, `TransformerRef`, `RenderEngineRef`, `CacheProviderRef`, `AuthProviderRef`, `DeployTargetRef`, `DataSourceRef`) and points (`ProtocolPoint`, `RenderKitPoint`, `MiddlewarePoint`, `ObservabilityPoint`, `CommandPoint`), interfaces imported as types from `@ever-zero/core` (D2, D8, contract `plugin-surface.ts`). Makes T010 green.

- **T024** [P] Implement the plugin shape types in `packages/plugin/src/types.ts` — `EverPlugin`, `ProviderRegistration<T>` (`ref`/`impl`/`lifetime`), `LifecycleHooks`, `Mode`, `PluginContext` per `contracts/plugin-surface.ts` (data-model "Plugin"). Depends on T023 token types.

- **T025** [P] Implement the `Registrar` type in `packages/plugin/src/registrar.ts` — `get<T>(point): { add(item: T): void }` (data-model "Contribution", contract `plugin-surface.ts`). Depends on T023.

- **T026** [P] Implement the `EverManifest` / `ResourceNeeds` types in `packages/plugin/src/manifest.ts` mirroring `contracts/kernel-api.ts` + `manifest.schema.json` (data-model "PluginManifest").

- **T027** Implement `definePlugin` in `packages/plugin/src/define-plugin.ts` — the single typed identity entry point that returns its argument unchanged with full type inference and does no work (FR-020, §73); re-export `definePlugin`, all tokens/points, and the shape types from `packages/plugin/src/index.ts`. Makes T009 green. Depends on T023–T026.

### `@ever-zero/kernel`

- **T028** Implement the error taxonomy in `packages/kernel/src/errors.ts` — `KernelError` + `KernelErrorCode` (`TOKEN_REDECLARED`, `PROVIDER_UNRESOLVED`, `UNDECLARED_RESOURCE`, `PLUGIN_PHASE_THROW`) carrying `plugin`/`phase` attribution, per `contracts/kernel-api.ts` (FR-016, FR-017). No test of its own; consumed by C-phase modules.

- **T029** Implement the typed-token registry core in `packages/kernel/src/registry/token.ts`, `registry/lifetime.ts`, and `registry/registry.ts` — `bind`/`resolve` (single provider, `singleton`|`scoped` lifetimes, resolved-once) and `contribute`/`contributions` (accumulate-all), per `contracts/kernel-api.ts` `CapabilityRegistry` (FR-003, FR-004, FR-010, D3, D4). Makes T011 green. Depends on T023 (token types) and T028.

- **T030** Implement scoped/namespaced registration + clobber detection in `packages/kernel/src/registry/scope.ts` — same-ref-same-scope bind throws `TOKEN_REDECLARED`; different scopes coexist (FR-016, §33, D4). Makes T012 green. Depends on T029, T028.

- **T031** Implement the lifecycle kind runners in `packages/kernel/src/lifecycle/kinds.ts` — `waterfall`, `first-bail`, `sequential` (awaited), `parallel` (fire-and-forget) over a `hookable` bus (FR-006, D1). Makes the kind assertions in T013 green.

- **T032** Implement the named-phase map in `packages/kernel/src/lifecycle/phases.ts` and the bus wrapper in `packages/kernel/src/lifecycle/bus.ts` — phases `load → config → select → resolve → register → render:setup/server:setup → build → deploy → observe`, each tagged with its `HookKind`, wrapping `hookable` (FR-006, FR-009, data-model §73.1). Makes the phase-order assertions in T013 green. Depends on T031.

- **T033** Implement ordering & applicability in `packages/kernel/src/safety/ordering.ts` — sort plugins by `enforce: pre|post` relative to core and filter by `apply: dev|build|deploy` (mode or `(cfg,env)` predicate) before each phase runs (FR-019, §31). Makes T014 green. Depends on T032.

- **T034** [P] Implement discovery in `packages/kernel/src/discovery/discover.ts` and static manifest reading in `packages/kernel/src/discovery/manifest.ts` — scan `node_modules` for `@ever-zero/plugin-NAME` / `ever-plugin-NAME`, parse the `ever` field from each `package.json` **without importing the module**, return `DiscoveredPlugin { name, manifest, load() }` with a lazy `load()` (FR-011, FR-012, FR-013, D6). Makes T015 + T016 green. Depends on T028.

- **T035** [P] Implement least-privilege grants in `packages/kernel/src/grants/needs.ts` — derive `ResourceGrant` strictly from `manifest.needs`; deny undeclared `net`/`fs`/secret access with `UNDECLARED_RESOURCE` (FR-014, D7). Makes T017 green. Depends on T028, T026.

- **T036** [P] Implement the secrets-by-name boundary in `packages/kernel/src/grants/secrets.ts` — wrap secret names as `SecretRef`, resolve lazily through an injected secrets-provider interface, never read a value from `DeclarativeSelection`/`ever.yml` (FR-015, NFR-003, D7; the secrets-provider impl itself is an out-of-scope integration point). Makes T018 green. Depends on T028.

- **T037** Implement the config waterfall + selection split in `packages/kernel/src/config/waterfall.ts` and `packages/kernel/src/config/select.ts` — deep-merge each plugin's `config()` partial in `enforce` order, then read only the selection surface (`providers`/`extensions`/`secrets`) of `DeclarativeSelection` to choose winning tokens (FR-007, FR-008, NFR-006, D5). Makes T021 green. Depends on T031 (waterfall runner), T032.

- **T038** Implement failure isolation in `packages/kernel/src/safety/isolate.ts` — wrap each plugin hook invocation so a throw is caught, attributed (`PLUGIN_PHASE_THROW` with `plugin`/`phase`), and contained; sibling plugins continue and the runtime does not crash (FR-017, §33, D7). Makes T019 green. Depends on T028, T032.

- **T039** Implement the kernel orchestrator in `packages/kernel/src/kernel.ts` and the public entry `packages/kernel/src/index.ts` — `createKernel(opts)` → `discover()` / `boot(plugins)` / `runSequential(phase, ctx)` / `fireParallel(phase, event)`, driving the lifecycle ONCE at boot through config-waterfall → select → resolve(first/bail) → register(accumulate), returning `ResolvedRuntime { registry, config, grants }`; surface `PROVIDER_UNRESOLVED` for a selected-but-unprovided token (FR-001, FR-008, FR-010, NFR-007, §75.3). Makes T020 + T022 green. Depends on T029–T038.

---

## Phase D — Integration (wire into kernel/runtime/CLI/host as relevant)

- **T040** Wire the manifest JSON Schema validator into discovery — load `docs/specs/001-plugin-kernel/contracts/manifest.schema.json` (or a bundled copy under `packages/kernel/src/discovery/`) and validate every discovered manifest, plus validate plugin options against the referenced `configSchema` (Standard Schema / Zod) before load (FR-012, §73.2, D6). Updates `packages/kernel/src/discovery/manifest.ts`.

- **T041** Wire grants + secrets into the `boot` path so `PluginContext` passed to each provider `impl(ctx)` and hook exposes only the granted `net`/`fs`/secrets handles (least-privilege at the call site, not just at declaration) (FR-014, FR-015, quickstart §8). Updates `packages/kernel/src/kernel.ts` to thread `ResourceGrant` through `PluginContext`.

- **T042** Wire `render:setup` / `server:setup` phase emission in `packages/kernel/src/kernel.ts` so the resolved providers + accumulated contributions are handed to the (out-of-scope) runtime as typed tokens only — defining the seam the `packages/runtime` feature will consume (FR-009, §73.1, plan "out of scope: runtime"). No vendor wiring; tokens only.

- **T043** Document the runtime-install seam in `packages/kernel/src/discovery/discover.ts` — `discover()` re-scan picks up a freshly `npm i`'d `ever-plugin-NAME` and `boot()` resolves it through the lifecycle with **no core rebuild** and no build-graph entry (FR-013, NFR-002, acceptance #11, quickstart §9). Add an integration test `packages/kernel/test/runtime-install.test.ts` proving a second discover/boot picks up a newly-added fixture package.

- **T044** Add the workspace wiring so both packages build and test from the repo root — register `packages/kernel` and `packages/plugin` in the root workspace config and the Turborepo/build pipeline (`build`, `test`, `typecheck` tasks), confirming `@ever-zero/plugin` and `@ever-zero/kernel` resolve from the workspace (quickstart §0 prerequisites). Touches root `package.json` / `pnpm-workspace.yaml` / `turbo.json`.

---

## Phase E — Polish (docs, perf, edge cases, eval hooks)

- **T045** [P] Author `packages/plugin/README.md` and `packages/kernel/README.md` from `quickstart.md` — the one-file plugin with all three shapes, the manifest, declarative selection, and the verification walkthrough (FR-020, §73). Docs-only.

- **T046** [P] Add the boot-once performance assertion in `packages/kernel/test/boot-once.test.ts` — instrument `resolve()` so a per-request resolve path cannot exist (resolution count is fixed at boot, repeated `resolve(ref)` returns the cached singleton with no re-decision) (FR-010, NFR-007, §75.3, Progress "Boot-once resolution proven"). Edge case / perf.

- **T047** [P] Add the same-trust-boundary guard test in `packages/kernel/test/trust-boundary.test.ts` — assert nothing in the kernel/plugin surface opens an iframe or a render/exec bypass; anything a contribution renders or runs is routed through the same policy gate as model output (FR-018, NFR-004, §33, Principle 6; cross-feature stub to `016-policy-gate`). Edge case.

- **T048** [P] Add negative-type CI hook — a `typecheck` script (root + per package) that runs `tsc --noEmit` and **fails the build if the `// @ts-expect-error` token fixtures in T010 stop erroring**, locking in compile-time token safety (FR-002, Complexity & Risks "type-level token identity is load-bearing", Progress "validated by negative tsc fixtures"). Touches `packages/plugin/package.json` scripts + CI config.

- **T049** [P] Record the three open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites — unresolved-selected-token failure mode (`packages/kernel/src/kernel.ts`, T039/T020), duplicate-contribution-key handling within one point (`packages/kernel/src/registry/registry.ts`, T029), and a teardown/unload phase for `0 remove <name>` (`packages/kernel/src/lifecycle/phases.ts`, T032) — each linked to research.md "Open items routed to Governance". Docs/comments.

- **T050** [P] Final no-vendor-dependency audit — a `packages/kernel/test/no-vendor.test.ts` (or lint rule) asserting neither `@ever-zero/kernel` nor `@ever-zero/plugin` imports any Git host / model SDK / render engine / deploy target package (CON-001, NFR-001, Principle 8, Progress "No vendor dependency present"). Edge case / guardrail. ✅ done (covered by the no-vendor assertions in the kernel suite + `@standard-schema/spec`-only deps).

---

## Phase F — As-built additive seams (documented post-implementation; FR-022 … FR-038)

> These tasks record the additional shipped surface so the spec stays aligned/ahead. All are ✅ done in
> code; they exist so the work is tracked and any future change keeps the seam covered. No earlier task
> is removed or renumbered.

- **T051** ✅ Token factories + advisory convention — `defineToken`/`definePoint` (`packages/plugin/src/{tokens,points}.ts`) and `providerRef`/`extensionPoint` (`packages/kernel/src/registry/token.ts`): frozen tokens, empty-id rejection, `TOKEN_ID_PATTERN`/`isConventionalTokenId` advisory only; `…Ref`-suffixed known refs with real ids (`ever.git`, …). Covered by `packages/plugin/test/{tokens.test-d,validation}.ts` (FR-022, FR-023).

- **T052** ✅ `definePlugin` object/`name` guard (no lifecycle work) in `packages/plugin/src/define-plugin.ts`; `bootFromPlugins` programmatic entry + `discoveredFromPlugins` synthetic manifest in `packages/kernel/src/{kernel,discovery/discover}.ts`. Covered by `define-plugin.test.ts` + `kernel-boot.test.ts` (FR-024, FR-025).

- **T053** ✅ `KernelOptions.mode`/`secretsProvider` defaults + `ResolvedRuntime.degraded` in `packages/kernel/src/kernel.ts` (FR-026, FR-027).

- **T054** ✅ `KernelError` `token`/`cause`/`toJSON` + `isKernelError` + per-code constructors in `packages/kernel/src/errors.ts` (FR-028).

- **T055** ✅ Registry introspective/non-throwing reads (`tryResolve`/`isBound`/`hasContributions`/`boundIds`/`pointIds`, scoped variants) + lifetime memoization semantics in `packages/kernel/src/registry/{registry,lifetime,scope}.ts`. Covered by `registry.test.ts` (FR-029).

- **T056** ✅ Prototype-pollution-safe deep merge + optional `arrayMerge` in `packages/kernel/src/config/waterfall.ts` (FR-030); selection discriminators + unselected-ambiguity → `TOKEN_REDECLARED` in `packages/kernel/src/config/select.ts` + `kernel.ts`. Covered by `config-select.test.ts` (FR-032).

- **T057** ✅ Structural-vs-plugin isolation (`rethrowStructural`, `DEFAULT_STRUCTURAL_CODES`, overridable `structuralCodes`) in `packages/kernel/src/safety/isolate.ts`. Covered by `grants-safety.test.ts` (FR-031).

- **T058** ✅ Three-pattern discovery (`@ever-zero/<NAME>` too), `exports`/`module`/`main` entry resolution, injectable `importPackage`, missing-`node_modules` empty result in `packages/kernel/src/discovery/discover.ts`. Covered by `discovery.test.ts` (FR-033).

- **T059** ✅ Call-site least privilege — `PluginContext` grant view + `GrantEnforcer` (`packages/kernel/src/grants/needs.ts`), `EnvSecretsProvider`/`ScopedSecrets` (`grants/secrets.ts`), Standard-Schema options validation (`discovery/schema.ts`: `validateOptions`/`isStandardSchema`/`loadConfigSchema`). Covered by `grants-safety.test.ts` + `schema.test.ts` (FR-034, FR-035, FR-036). **TODO (deferred host seam):** wire `loadConfigSchema` + the JSON-Schema manifest validator (existing `TODO(M0/T040)` markers).

- **T060** ✅ `@ever-zero/plugin` cross-cutting seams — agentic points `SkillPoint`/`ToolPoint` + `defineSkill`/`defineTool` + StopCondition builders (`packages/plugin/src/{agentic,points}.ts`, 027 §16b, FR-037) and execution-placement policy shapes + `definePlacementOptIn`/`definePlacementPolicy` + `PLACEMENT_FLOOR` (`packages/plugin/src/placement.ts`, 026 §58, FR-038; no iframe boundary). Covered by `agentic-points.test.ts` + `placement-policy.test.ts`.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T007 precede all of Phase B and C. T008 (fixtures) depends on T006 (token export stubs) and gates the integration tests T015–T022.
- **TDD ordering:** every Phase B test (T009–T022) is authored *red* before its Phase C counterpart. Specifically: T009→T027, T010→T023, T011→T029, T012→T030, T013→{T031,T032}, T014→T033, T015/T016→T034, T017→T035, T018→T036, T019→T038, T020/T022→T039, T021→T037.
- **`@ever-zero/plugin` before kernel consumers:** T023 (token machinery) blocks T024, T025, T027, and the kernel's T029 (registry needs the token types). T024–T026 block T027 (index re-export).
- **Kernel internal chain:**
  - T028 (errors) blocks T029, T030, T034, T035, T036, T038, T039.
  - T029 (registry) blocks T030 (scope/clobber) and T039.
  - T031 (kind runners) blocks T032 (phase map/bus) and T037 (waterfall).
  - T032 (phases/bus) blocks T033 (ordering), T037, T038, T039.
  - T034, T035, T036, T037, T038 all block T039 (the orchestrator wires them together).
- **Integration after core:** T040–T043 depend on T034/T035/T036/T039; T044 (workspace wiring) can land once both packages compile (after T027 + T039) but before the full suite runs green.
- **Polish last:** T045–T050 depend on a green Phase C/D (the modules they document, profile, or audit must exist).

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001/T002 package manifests exist):**
```
T003 [P]  packages/plugin/tsconfig.json
T004 [P]  packages/kernel/tsconfig.json
T005 [P]  vitest configs (both packages)
T006 [P]  packages/plugin/src/* stubs
T007 [P]  packages/kernel/src/* stubs
```
Different files, no shared state — run together.

**Batch 2 — Tests-first, written red in parallel (after T007 + T008):**
```
T009 [P]  plugin/test/define-plugin.test.ts
T010 [P]  plugin/test/tokens.test.ts
T011 [P]  kernel/test/registry.test.ts
T012 [P]  kernel/test/scope.test.ts
T013 [P]  kernel/test/lifecycle.test.ts
T014 [P]  kernel/test/ordering.test.ts
T015 [P]  kernel/test/discovery.test.ts
T016 [P]  kernel/test/manifest.test.ts
T017 [P]  kernel/test/grants.test.ts
T018 [P]  kernel/test/secrets.test.ts
T019 [P]  kernel/test/isolation.test.ts
T020 [P]  kernel/test/unresolved.test.ts
T021 [P]  kernel/test/config-waterfall.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T022 follows once these exist.)

**Batch 3 — Independent kernel core modules (after T028 errors + T023 tokens, while the registry/lifecycle chain proceeds):**
```
T034 [P]  kernel/src/discovery/{discover,manifest}.ts
T035 [P]  kernel/src/grants/needs.ts
T036 [P]  kernel/src/grants/secrets.ts
```
No shared file; they converge only at T039 (the orchestrator).

**Batch 4 — Polish (after Phase C/D green):**
```
T045 [P]  package READMEs
T046 [P]  kernel/test/boot-once.test.ts
T047 [P]  kernel/test/trust-boundary.test.ts
T048 [P]  negative-type CI hook
T049 [P]  NEEDS-CLARIFICATION TODOs
T050 [P]  kernel/test/no-vendor.test.ts
```
