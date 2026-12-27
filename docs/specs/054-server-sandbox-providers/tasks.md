# Tasks: Pluggable Server-Sandbox Providers (ever.yml-selectable + UI/SaaS-exposable; +AgentOS backend)

**Plan**: ./plan.md

> Scope = the `'agentos'` union member + the OSS-only-defaults flag (`@ever-zero/core`), the
> `SandboxProviderRef` token (`@ever-zero/plugin`), the boot resolution + the missing-plugin/degrade behavior
> (`@ever-zero/kernel`), the `@ever-zero/plugin-sandbox-agentos` backend (the in-process AgentOS kernel host, following
> the `sandbox-vercel` shape), and the "Sandbox" dashboard page CONTRIBUTED through 048's `UiSurfacePoint`
> (routed + nav-shown by `0 ui`, listed by `GET /_ever/api/v1/pages`), data via 048's `PageContext.resolve` /
> `PageDataResolver` (active backend `node:vm` by default, or the `table.emptyText` honest empty state). All
> paths are real, from the plan's **Project Structure**. OUT of scope (do not create here): the platform
> per-project column / managed provisioning (the hosted platform), the client sandbox (026), the §58 gate internals,
> and durable-execution orchestration.
>
> **`[NEEDS CLARIFICATION]` items** (missing-plugin selection; degrade-vs-honest-error; default AgentOS mode;
> per-environment selectability; the empty-state copy; partial limit-honor advertising) are routed to
> Governance; tasks implement the contract/structure regardless and mark where a decided provisional default
> is encoded `(clarification: …)`.

(Conventions: tasks numbered T001, T002, …; append `[P]` when a task can run in parallel with its siblings —
different files, no shared state; every task names the concrete file path it touches.)

---

## Phase A — Setup  (union member, token, package scaffolding, fixtures)

- **T001** `[x]` Mirror the two authoritative contracts into the impl (contracts MUST NOT be imported from `docs/specs/`, per the repo "spec contracts are vendored, not imported" rule) — but only the NEW symbols are vendored; the EXISTING `@ever-zero/core` seam shapes (`ServerSandbox`/`SandboxProvider`/`ServerSandboxBackend`/`SandboxLimits`/`DEFAULT_…`/`COMMERCIAL_…`/`isCommercialOptInBackend`) the contracts RE-STATE are IMPORTED from `@ever-zero/core`, never re-declared (they are authoritative there): in `packages/plugin/src/tokens.ts` import the `SandboxProvider` TYPE (type-only) from `@ever-zero/core` and add ONLY the new `SandboxProviderRef` token; vendor the new selection/resolve/degrade shapes (`SandboxSelection`, `SandboxProviderResolver`, `SandboxSelectionError`, `SandboxDegradePolicy`) into the kernel `resolve-sandbox.ts`; vendor the new AgentOS shapes from `contracts/sandbox-agentos.ts` into `packages/plugins/sandbox-agentos/src/` (importing `ServerSandbox`/`SandboxProvider`/`SandboxLimits`/`GatePass`/`Host` from `@ever-zero/core`, not re-declaring them). (FR-002, FR-008)
- **T002** `[x]` [P] Scaffold `packages/plugins/sandbox-agentos/package.json` — name `@ever-zero/plugin-sandbox-agentos`, ESM, Node ≥ 24, `ever: { provides:['ever.sandbox'], category:'sandbox', kind:'provider', selectionKey:'sandbox', needs:{} }` (self-hosted DEFAULT — no net/secrets); `optionalDependencies: { "@rivet-dev/agentos-core": "*" }` (loaded lazily). (FR-008, FR-017, NFR-003)
- **T003** `[x]` [P] Add `tsconfig.json` + `vitest.config.ts` to `packages/plugins/sandbox-agentos`, extending the repo base; node env, globals. (build/test config)
- **T004** `[x]` [P] Build a creds-free fixture `ever.yml` for tests/quickstart: `packages/plugins/sandbox-agentos/fixtures/ever.yml` (`sandbox: agentos`, no token, self-hosted) + a managed-opt-in variant (`provider/config/tokenName` — token BY NAME). (FR-008, FR-017, NFR-002)

## Phase B — Tests first  (TDD — written to FAIL before impl)

- **T005** `[x]` [P] Union/flag test `packages/core/test/sandbox-agentos-backend.test.ts` — `'agentos'` is assignable to `ServerSandboxBackend`; `isCommercialOptInBackend('agentos') === false`; `isCommercialOptInBackend('vercel-sandbox') === true`; `DEFAULT_SERVER_SANDBOX_BACKEND === 'node:vm'`. (FR-007, NFR-003)
- **T006** `[x]` [P] Additive-seam test `packages/core/test/sandbox-additive.test.ts` — `createDefaultServerSandbox()`/`createDefaultSandboxProvider()` still satisfy the (unchanged) `ServerSandbox`/`SandboxProvider`; a `@ever-zero/plugin-sandbox-vercel`-shaped host still satisfies them; no seam shape changed meaning. (FR-013, NFR-005)
- **T007** `[x]` [P] Boot-resolution test `packages/kernel/test/sandbox-resolve-boot.test.ts` — `resolve-sandbox` returns the `SandboxProviderRef` winner when a plugin binds it; falls back to the placement default; falls back to `createDefaultSandboxProvider()` (backend `'node:vm'`) when neither present (winner > placement > default), resolved once. (FR-001, FR-002, FR-005, NFR-008)
- **T008** `[x]` [P] Per-backend-coexistence test `packages/kernel/test/sandbox-tokens-coexist.test.ts` — the existing per-backend token `ever.sandbox.vercel` (and the new `ever.sandbox.agentos`) still resolve alongside the active-provider `ever.sandbox` ref; the new ref does not remove them. (FR-004)
- **T009** `[x]` [P] Selection-error test `packages/kernel/test/sandbox-missing-plugin.test.ts` — `sandbox: agentos` with the plugin absent produces a typed `SandboxSelectionError` naming the plugin at BOOT, distinct from the run-time `SandboxNotProvisionedError` (clarification FR-006: encode hard-fail; revisit on Governance ruling). (FR-006)
- **T010** `[x]` [P] Degrade test `packages/kernel/test/sandbox-degrade.test.ts` — a selected provider whose `run` throws `SandboxNotProvisionedError` degrades via `runWithDegrade` to `node:vm` with a `degradedTo: 'node:vm'` marker; asserts NO faked `{ ok: true }` (clarification FR-003). (FR-003, NFR-009)
- **T011** `[x]` [P] AgentOS host test `packages/plugins/sandbox-agentos/test/host.test.ts` — against an INJECTED fake `vm` (no real kernel/creds): `run(cleared, …)` calls `vm.createSession()` + `session.exec()` + `session.dispose()` (teardown in a `finally`); `backend === 'agentos'`; reports `{ ok, terminated }`. NO live AgentOS host. (FR-008, FR-010)
- **T012** `[x]` [P] Egress/limit-mapping test `packages/plugins/sandbox-agentos/test/mapping.test.ts` — `toAgentosAllowlist([])` is deny-all; only listed hosts pass; `toAgentosLimits(hardTimeoutMs, limits)` maps `limits.timeoutMs ?? hardTimeoutMs` onto the wall deadline + passes memory/cpu/output caps through; a breach → `terminated: true`. (FR-009, FR-010, NFR-009)
- **T013** `[x]` [P] Not-provisioned test `packages/plugins/sandbox-agentos/test/not-provisioned.test.ts` — with the SDK/host absent (self-hosted: no `@rivet-dev/agentos-core`; managed: no host/token), `run` throws `SandboxNotProvisionedError`; never a faked run. (FR-003)
- **T014** `[x]` [P] Manifest test `packages/plugins/sandbox-agentos/test/manifest.test.ts` — the static `AgentosSandboxDescriptor`/`ever` manifest declares `provides:['ever.sandbox']`, `category:'sandbox'`, `kind:'provider'`, `selectionKey:'sandbox'`, `commercial:false`, per-mode `needs` (self-hosted none; managed net + BY-NAME token), readable WITHOUT executing the plugin. (FR-017, NFR-002, NFR-007)
- **T015** `[x]` [P] Page test `packages/plugins/ui/test/sandbox-page.test.ts` — the "Sandbox" page renders the active backend + an available-backend `table` (with `isCommercialOptInBackend` flag + provisioned status); asserts NO secret value appears in the rendered IR (managed token masked); the page uses ONLY 048-added (`nav`/`table`/`key-value`) + base node kinds (no invented kind). (FR-015, FR-018, NFR-002)
- **T015a** `[x]` [P] Contribution test (shipped folded into `packages/plugins/ui/test/sandbox-page.test.ts`, not a standalone `sandbox-page-contributed.test.ts`) — the page is CONTRIBUTED through 048's `UiSurfacePoint` (`reg.add(UiSurfacePoint, { plugin, pages:[sandboxPage] })`) AFTER the built-ins with `nav { group:'Project', label:'Sandbox' }`: assert under `0 ui`/`serve()` the registry ROUTES the page at `/sandbox`, composes its nav chrome (048 FR-033), and `GET /_ever/api/v1/pages` lists it with its `plugin` attribution (048 FR-024). (FR-014)
- **T015b** `[x]` [P] Resolve/empty-state test (shipped folded into `packages/plugins/ui/test/sandbox-page.test.ts`, not a standalone `sandbox-page-resolve.test.ts`) — drive `project(ctx)` through 048's `PageContext.resolve(SandboxProviderRef)` / `PageDataResolver`: (a) a resolved provider (default `node:vm`) → active backend `node:vm`, a NON-BLANK render; (b) `ctx.resolve → undefined` (unbound/ungranted) → the HONEST EMPTY STATE `table.emptyText` ("no sandbox provider resolved — default node:vm") — assert NON-BLANK and NOT a hard "not provisioned" error (048 FR-032). (FR-015, FR-016)

## Phase C — Core implementation  (the real modules)

- **T016** `[x]` Add `'agentos'` to the `ServerSandboxBackend` union in `packages/core/src/policy/sandbox.ts` (L74) as an OSS opt-in; do NOT add it to `COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS` (L101); leave `DEFAULT_SERVER_SANDBOX_BACKEND` (L92) at `'node:vm'`. (makes T005 pass) (FR-007, NFR-003)
- **T017** `[x]` Add `SandboxProviderRef = defineToken<SandboxProvider>('ever.sandbox')` to `packages/plugin/src/tokens.ts` beside `AuthProviderRef` (L183), minted identically (import the `SandboxProvider` TYPE type-only from `@ever-zero/core`); export it. (makes T007 reachable) (FR-002)
- **T018** `[x]` Implement `packages/kernel/src/lifecycle/resolve-sandbox.ts` — resolve the `SandboxProviderRef` winner > placement-resolved default > `createDefaultSandboxProvider()` (mirroring `resolve-runtime.ts` / 051 `resolve-secrets.ts`); produce the typed `SandboxSelectionError` for a missing plugin; expose the `runWithDegrade` policy. (makes T007/T008/T009/T010 pass) Depends on T016, T017. (FR-001, FR-002, FR-003, FR-005, FR-006)
- **T019** `[x]` Wire `packages/kernel/src/kernel.ts` to consult `resolve-sandbox.ts` at boot to bind the active `SandboxProvider`; the placement/policy resolver consumes the resolved provider (no removal; the per-backend tokens keep resolving). Depends on T018. (FR-002, FR-004)
- **T020** `[x]` Implement `packages/plugins/sandbox-agentos/src/{host,network-policy,limits}.ts` — `createAgentosServerSandbox()` / `createAgentosSandboxProvider()` (backend `'agentos'`): `run(cleared,{egressAllow,hardTimeoutMs,limits})` → `vm.createSession()` + `session.exec(codeFor(cleared), { limits: toAgentosLimits(...), allowOutbound: toAgentosAllowlist(...) })` + `session.dispose()` in a `finally`; throw `SandboxNotProvisionedError` when the SDK/host is absent; classify timeout/limit/egress as `terminated`; lazy SDK load; `setup()`/`teardown()` warm/dispose. (makes T011/T012/T013 pass) Depends on T016. (FR-008, FR-009, FR-010, NFR-008, NFR-009)
- **T021** `[x]` Implement `packages/plugins/sandbox-agentos/src/{index,manifest}.ts` — `definePlugin({ provides:[{ ref: SandboxProviderRef, impl: ctx => createAgentosServerSandbox() }] })` + the per-backend `ServerSandboxAgentosRef: ProviderRef<ServerSandbox> = defineToken<ServerSandbox>('ever.sandbox.agentos')` (mirroring `sandbox-vercel`'s `ServerSandboxVercelRef: ProviderRef<ServerSandbox>` EXACTLY — a `ProviderRef<ServerSandbox>`, distinct from the active-provider `SandboxProviderRef: ProviderRef<SandboxProvider>`); the static `AGENTOS_SANDBOX_DESCRIPTOR` + the `ever` manifest (self-hosted DEFAULT needs none; managed adds net + BY-NAME token). (makes T014 pass) Depends on T017, T020. (FR-008, FR-017, NFR-002, NFR-007)
- **T022** `[x]` Implement `packages/plugins/ui/src/render/sandbox-page.ts` — build the "Sandbox" `DashboardPage` ({ id:'sandbox', route:'/sandbox', title:'Sandbox', tier:'cached', nav:{ group:'Project', label:'Sandbox' }, project(ctx) }): the active backend (`provider.backend`) + an available-backend `table` (`isCommercialOptInBackend` flag + provisioned status; managed token masked); uses ONLY 048-added (`nav`/`table`/`key-value`) + base kinds, inventing none; NEVER prints a value. `project(ctx)` reads `ctx.resolve(SandboxProviderRef)` (048 `PageDataResolver`): resolved → active backend (`node:vm` default); `undefined` → the `table.emptyText` honest empty state. (makes T015/T015b pass) Depends on T017. (FR-015, FR-016, FR-018, NFR-002)
- **T022a** `[x]` Wire the contribution in `packages/plugins/ui/src/index.ts` — in `register(reg)`, call `reg.add(UiSurfacePoint, { plugin: '@ever-zero/plugin-ui', pages: [sandboxPage] })` so the page registers into 048's `DashboardPageRegistry` AFTER the built-ins; declare `ever.ui-surface` in the manifest `contributes`. (makes T015a pass) Depends on T022. (FR-014)

## Phase D — Integration  (wire into kernel/CLI/host)

- **T023** `[x]` Verify the runtime install/select lifecycle: `0 add plugin-sandbox-agentos` + `sandbox: agentos` resolves the winner; switching the `sandbox:` line + plugin switches the active backend with no core edit (NFR-004). (Coverage shipped in `packages/kernel/test/sandbox-resolve-boot.test.ts` — the winner>placement>default resolution + the `sandbox:`-line switch — not a standalone `sandbox-lifecycle.test.ts`.) Depends on T019, T020, T021.
- **T024** `[x]` Thread the resolved provider into the server-sandbox call site: the placement→execute call site is now a PRODUCTION module — `packages/runtime/src/placement/execute-server-sandbox.ts` (`executeServerSandboxDecision`) consumes a `decide(...) === 'server-sandbox'` decision + the boot-resolved `SandboxProvider` (`runtime.sandbox.provider`) and runs the cleared GatePass via `createSandboxDegradePolicy().runWithDegrade`, so a provisioned backend executes the cleared artifact and a selected-but-unprovisioned backend degrades to `node:vm` (no fake run). Proven end-to-end through the real placement path in `packages/runtime/test/execute-server-sandbox.test.ts` (Acceptance Scenario 3). Depends on T018, T019. (FR-002, FR-003)
- **T025** `[x]` The managed access token now resolves BY NAME **through the 051 `SecretsProvider`** (the structural `AgentosSecretsResolver` = 051 `SecretsProvider.get` subset), threaded via `AgentosSandboxOptions.secrets` in `packages/plugins/sandbox-agentos/src/host.ts` (`resolveManagedToken` prefers the provider, falls back to the env map). Covered by `packages/plugins/sandbox-agentos/test/managed-token.test.ts` — the token is fetched through `get(name)` by NAME (env not consulted), the provider wins over env, a blank value is ABSENT, and no value ever appears in the error/logs (NFR-002); the env-boundary + by-name manifest claims remain covered by `not-provisioned.test.ts` + `manifest.test.ts`. Depends on T021. (NFR-002, FR-017)

## Phase E — Polish  (docs, edge cases, descriptors)

- **T026** `[x]` [P] Edge-case hardening across `resolve-sandbox.ts` / the AgentOS host: missing plugin (typed boot error), selected-but-unprovisioned (degrade + typed error), commercial backend unprovisioned (degrade, never auto-default), a honored-limit breach (`terminated`), an empty `egressAllow` (deny-all), a literal-where-selection-expected (invalid config, not code). Extend the matching `test/*.test.ts`. (Edge Cases)
- **T027** `[x]` [P] Add the `honoredLimits` descriptor path: advertise which `SandboxLimits` caps the AgentOS kernel actually enforces on `AgentosSandboxDescriptor` + surface it on the "Sandbox" page (so a host sees which caps are honored). (clarification FR-009) (FR-009)
- **T028** `[x]` [P] Author READMEs for the new package + a `docs/` note: the `sandbox:` selection, the OSS `node:vm` default vs the AgentOS opt-in (self-hosted vs managed), the egress/limit mapping, the not-provisioned/degrade behavior, the per-backend-token coexistence, and the "Sandbox" page. Link `./quickstart.md`.
- **T029** `[x]` [P] Boundary test `packages/plugins/sandbox-agentos/test/boundary.test.ts` — the CORE seam stays vendor-neutral (no backend named in `sandbox-provider-seam` vendored copy) and AgentOS is named ONLY in the AgentOS package/contract; `node:vm` stays the locked default and AgentOS never becomes a default. (FR-011, NFR-003)
- **T030** `[ ]` **DEFERRED (no standalone acceptance-trace test shipped).** No `packages/plugins/sandbox-agentos/test/acceptance.test.ts`; the quickstart→scenario→FR/NFR coverage is distributed across the per-module suites — scenario 7 (page contributed/routed/listed, FR-014) in `packages/plugins/ui/test/sandbox-page.test.ts`, scenario 8 (active-backend vs empty-state, FR-015/FR-016) in the same file, and the resolve/degrade/missing-plugin scenarios in `packages/kernel/test/sandbox-{resolve-boot,degrade,missing-plugin,tokens-coexist}.test.ts`. Add the acceptance-trace test `packages/plugins/sandbox-agentos/test/acceptance.test.ts` mapping each quickstart step → scenario → FR/NFR, flagging clarification-gated assertions as pending until Governance rules. Depends on the full Phase C+D stack.
- **T031** `[x]` Update `plan.md` Progress checkboxes + record the `[NEEDS CLARIFICATION]` resolutions (or that they remain routed to Governance) next to the tasks that encoded a provisional answer (T009/FR-006, T010/FR-003, T020/FR-008 default mode, T018/FR-005 per-env, T022/FR-016 empty-state copy, T027/FR-009 partial limit-honor).

---

## Dependencies

- **Setup before everything:** T001 (vendored contracts) blocks T018, T020, T021. T002–T004 scaffold the package/fixtures every later task imports.
- **TDD gate:** all Phase B tests (T005–T015b) are written and failing BEFORE the Phase C impl that makes them pass.
- **Core chains:**
  - T016 (union) → {T020 (host), T018 (resolve)}
  - T017 (token) → T018 (resolve) → {T019 (kernel wire), T024 (call-site thread)}
  - T018 → T019 → {T023, T024}
  - T020 (host) → T021 (plugin/manifest); T021 → {T023, T025}
  - T022 (build page) → T022a (contribute via UiSurfacePoint); T022a makes T015a pass; T022 makes T015/T015b pass
- **Integration chain:** {T020, T021} + T019 → T023 (lifecycle); T024 ← T018/T019; T025 ← T021.
- **Polish (T026–T031)** runs after the modules they harden exist; T030 needs the full Phase C+D stack; T031 last.

## Parallel Execution Examples

- **Batch 1 — Setup scaffolding (after T001):** run T002, T003, T004 in parallel — distinct files, no shared state.
- **Batch 2 — Tests first (after T001/T004):** run T005–T015, T015a, T015b in parallel — each its own `test/*.test.ts`.
- **Batch 3 — Independent core (after the tests + T016/T017):** run T020 (host) and T022 (sandbox-page) in parallel — different subtrees; converge at T021 (plugin/manifest, after T020) and T022a (contribution, after T022); T018/T019 thread the kernel.
- **Batch 4 — Polish:** run T026, T027, T028, T029 in parallel (edge/descriptor/docs/boundary, separate files); then T030, then T031 alone.
