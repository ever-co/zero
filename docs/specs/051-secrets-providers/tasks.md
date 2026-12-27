# Tasks: Pluggable Ever Zero Secrets (swappable secrets backend)

**Plan**: ./plan.md

> Scope = the `SecretsProviderRef` token (`@ever-zero/plugin`), the additively-widened `SecretsProvider`
> + boot resolution (`@ever-zero/kernel`), the `<source>:<NAME>` handle parsing + `0 env` threading +
> `0 secret` verb (`apps/cli`), the three reference backend plugins
> (`provider-secrets-ever`/`-github`/`-doppler` — the `ever` default CREDS-FREE, auto-generating its own
> sealing key), and the "Ever Zero Secrets" dashboard page CONTRIBUTED through 048's `UiSurfacePoint` (routed +
> nav-shown by `0 ui`, listed by `GET /_ever/api/v1/pages`), data via 048's `PageContext.resolve` /
> `PageDataResolver` (real masked `SecretMeta[]` or the `table.emptyText` honest empty state). All paths
> are real, from the plan's **Project Structure**. OUT of scope (do not create here): the platform
> per-project column, the full feature-053 dashboard, and the `EverAuthAdapter` channel.
>
> **`[NEEDS CLARIFICATION]` items** (missing-plugin selection; bootstrap chaining; default scope;
> sealed-in-Git; `write-only` in the kernel union; `0 secret get` wording; the creds-free auto-generated
> sealing key location; the empty-state copy) are routed to Governance;
> tasks implement the contract/structure regardless and mark where a decided provisional default is
> encoded `(clarification: …)`.

(Conventions: tasks numbered T001, T002, …; append `[P]` when a task can run in parallel with its
siblings — different files, no shared state; every task names the concrete file path it touches.)

---

## Phase A — Setup  (token, package scaffolding, fixtures)

- **T001** `[x]` Mirror the two authoritative contracts into a vendorable spot the impl builds against (verbatim copies, contracts MUST NOT be imported from `docs/specs/`): vendor `contracts/secrets-provider.ts` shapes into `packages/kernel/src/grants/secrets.ts` (widening) + `apps/cli/src/ops/contracts.ts` (the `SecretsOps` shape), per the repo "spec contracts are vendored, not imported" rule. (FR-002, FR-007)
- **T002** `[x]` [P] Scaffold `packages/plugins/provider-secrets-ever/package.json` — name `@ever-zero/provider-secrets-ever`, ESM, Node ≥ 24, `ever: { provides:['ever.secrets'], needs:{ secrets:['EVER_SECRETS_KEY'], fs:['.ever/secrets'] } }`; dep `node:crypto` only (OSS, no network). (FR-010, NFR-006)
- **T003** `[x]` [P] Scaffold `packages/plugins/provider-secrets-github/package.json` — `@ever-zero/provider-secrets-github`, `ever: { provides:['ever.secrets'], needs:{ secrets:['GITHUB_TOKEN'], net:['api.github.com'] } }`; deps `libsodium-wrappers` + a REST client. (FR-016)
- **T004** `[x]` [P] Scaffold `packages/plugins/provider-secrets-doppler/package.json` — `@ever-zero/provider-secrets-doppler`, `ever: { provides:['ever.secrets'], needs:{ secrets:['DOPPLER_TOKEN'], net:['api.doppler.com'] } }`; dep `@dopplerhq/node-sdk`. (FR-017)
- **T005** `[x]` [P] Add `tsconfig.json` + `vitest.config.ts` to each of the three new packages, extending the repo base; node env, globals. (build/test config)
- **T006** `[x]` [P] Build a creds-free fixture `ever.yml` with a `secrets:` block for tests/quickstart: `packages/plugins/provider-secrets-ever/fixtures/ever.yml` (selection `secrets.provider: ever`, a couple of by-name refs `@db-url`, `secret:AI_GATEWAY_API_KEY`, `env:GITHUB_TOKEN`) — no values, registry-not-vault. (FR-006, NFR-002)

## Phase B — Tests first  (TDD — written to FAIL before impl)

- **T007** `[x]` [P] Contract test `packages/kernel/test/secrets-widening.test.ts` — assert the WIDENED `SecretsProvider` is satisfied by `EnvSecretsProvider`, `ScopedSecrets`, and a `get`/`has`-only stub UNCHANGED (additive-only); a no-scope `get(name)` resolves exactly as pre-051. (FR-012, FR-013)
- **T008** `[x]` [P] Contract test `packages/kernel/test/secrets-resolve-boot.test.ts` — boot resolution returns the `SecretsProviderRef` winner when a plugin binds it; falls back to `opts.secretsProvider`; falls back to `EnvSecretsProvider` when neither present (winner > opts > Env), resolved once. (FR-002, FR-005, NFR-007)
- **T009** `[x]` [P] Contract test `packages/kernel/test/secrets-write-only.test.ts` — a backend with `get` omitted surfaces a `write-only` `SecretResolution` / `WriteOnlyBackendError` via `ScopedSecrets.resolveStatus`, distinct from `not-provisioned`. (FR-003, NFR-001)
- **T010** `[x]` [P] Unit test `apps/cli/test/secret-handle.test.ts` — `parseSecretHandle('secret:X')` → winner; `env:X` → Env provider; `@x` → shorthand; a literal → `null`; `SecretHandleResolver` routes each source correctly. (FR-006)
- **T011** `[x]` [P] Selection-error test `packages/kernel/test/secrets-missing-plugin.test.ts` — `secrets.provider: doppler` with the plugin absent produces a clear, typed selection error naming the plugin (clarification FR-018: encode hard-fail; revisit on Governance ruling). (FR-018)
- **T012** `[x]` [P] Backend test `packages/plugins/provider-secrets-github/test/github.test.ts` — against a stubbed REST: `set` seals via the public-key + PUT; `list`/`delete` work; `get` is unsupported and yields `write-only` (FR-016, FR-003). NO live token.
- **T013** `[x]` [P] Backend test `packages/plugins/provider-secrets-doppler/test/doppler.test.ts` — against a stubbed `/v3`: full `get`/`list`/`set`/`delete` with project+config scope; `DOPPLER_TOKEN` read by name (FR-017). NO live token.
- **T014** `[x]` [P] Backend test `packages/plugins/provider-secrets-ever/test/ever-store.test.ts` — full CRUD over the sealed local store (`node:crypto`), values sealed at rest, `list` returns names+metadata only (no values); store is gitignored by default (clarification FR-010). ALSO assert CREDS-FREE: with `EVER_SECRETS_KEY` absent, the backend GENERATES + PERSISTS a sealing key on first use (gitignored `.ever/secrets.key`) and `set`/`list`/`get` work with zero env — no throw, no refusal to `list` (FR-021, NFR-006). (FR-010, FR-021, NFR-002, NFR-006)
- **T015** `[x]` [P] CLI test `apps/cli/test/secret-verb.test.ts` — `0 secret ls/set/rm/get` delegate to `SecretsOps` over the resolved backend; `get` on a write-only backend reports the limitation, never a fake value. (FR-007)
- **T016** `[x]` [P] CLI test `apps/cli/test/env-threads-provider.test.ts` — `0 env run`/`0 env pull --resolve` use the resolved `SecretsProviderRef` winner (not the hardcoded `LocalDevSecretsProvider`) when a backend is selected; fall back to local when none. (FR-014)
- **T017** `[x]` [P] Dashboard test `packages/plugins/ui/test/secrets-page.test.ts` — the "Ever Zero Secrets" page renders a provider switcher + a masked key-value list from `SecretMeta`/`SecretDescriptor`; asserts NO secret value appears in the rendered IR (a masked `key-value` row); the page uses ONLY 048-added (`nav`/`table`/`key-value`) + base node kinds (no invented kind). (FR-015, NFR-002)
- **T017a** `[x]` [P] Contribution test `packages/plugins/ui/test/secrets-page-contributed.test.ts` — the "Ever Zero Secrets" page is CONTRIBUTED through 048's `UiSurfacePoint` (`reg.add(UiSurfacePoint, { plugin, pages:[secretsPage] })`) AFTER the built-ins with `nav { group:'Project', label:'Ever Zero Secrets' }`: assert that under `0 ui`/`serve()` the registry ROUTES the page at its declared route, composes its nav chrome (048 FR-033), and `GET /_ever/api/v1/pages` lists it with its `plugin` attribution (048 FR-024). (FR-019)
- **T017b** `[x]` [P] Creds-free render test `packages/plugins/ui/test/secrets-page-empty-state.test.ts` — drive the page's `project(ctx)` through 048's `PageContext.resolve(SecretsProviderRef)` / `PageDataResolver`: (a) a `list`-capable creds-free `ever` backend → real masked `SecretMeta[]`, a NON-BLANK render; (b) a `get`/`has`-only backend (no `list`) OR `ctx.resolve` → `undefined` (unbound/ungranted) → the HONEST EMPTY STATE `table.emptyText` ("no secrets backend configured — select a provider") plus the value-free `SecretDescriptor[]` — assert it is NON-BLANK and is NOT a hard "not provisioned" error (048 FR-032). (FR-020, FR-021)

## Phase C — Core implementation  (the real modules)

- **T018** `[x]` Add `SecretsProviderRef = defineToken<SecretsProvider>('ever.secrets')` to `packages/plugin/src/tokens.ts` beside `AuthProviderRef` (L183), minted identically; export it. (makes T008 reachable) (FR-002)
- **T019** `[x]` Widen `packages/kernel/src/grants/secrets.ts`: make `get?` optional; add `scope?` to `get`/`has`; add optional `list`/`set`/`delete`; add `SecretScope`, `SecretMeta`, the `write-only` `SecretResolution` state + `WriteOnlyBackendError`. `EnvSecretsProvider`/`ScopedSecrets` behavior UNCHANGED. (makes T007/T009 pass) (FR-003, FR-004, FR-009, FR-012)
- **T020** `[x]` Implement `packages/kernel/src/lifecycle/resolve-secrets.ts` — resolve the `SecretsProviderRef` winner > `opts.secretsProvider` > `EnvSecretsProvider`, mirroring `resolve-runtime.ts`; produce the typed missing-plugin selection error. (makes T008/T011 pass) Depends on T018, T019. (FR-002, FR-005, FR-018)
- **T021** `[x]` Wire `packages/kernel/src/kernel.ts` L225 to consult `resolve-secrets.ts` instead of `opts.secretsProvider ?? new EnvSecretsProvider()`; keep `makeContext` building `GrantEnforcer` over the resolved provider (L833-836 unchanged). Depends on T020. (FR-001, FR-013)
- **T022** `[x]` Implement `parseSecretHandle` + `SecretHandleResolver` in `apps/cli/src/ops/secrets-provider.ts` (additive over `secretNameOf`): `secret:`→winner, `env:`→`EnvSecretsProvider`, `@`→shorthand, literal→`null`. (makes T010 pass) (FR-006)
- **T023** `[x]` Implement `apps/cli/src/ops/secrets.ts` — the `SecretsOps` impl (ls/set/rm/get) over the resolved backend; `get` on a write-only backend returns the `write-only` resolution. (makes T015 reachable) Depends on T019, T020. (FR-007)
- **T024** `[x]` Implement `packages/plugins/provider-secrets-ever/src/{index,store,manifest}.ts` — the OSS default: `definePlugin({ provides:[{ ref: SecretsProviderRef, impl }] })`; full-CRUD sealed store via `node:crypto`; gitignored by default. CREDS-FREE: when `EVER_SECRETS_KEY` is absent, GENERATE a sealing key and PERSIST it to the gitignored local store (`.ever/secrets.key`) on first use, so the backend `set`s/`list`s/`get`s with zero env (the only `list`-capable default, so the local page shows real masked data creds-free). (makes T014 pass) Depends on T019. (FR-010, FR-021, NFR-006)
- **T025** `[x]` Implement `packages/plugins/provider-secrets-github/src/{index,seal,rest,manifest}.ts` — GitHub Actions Secrets: `set` (public-key GET → libsodium seal → PUT), `list`, `delete`; NO `get` (write-only); repo/org/environment scope. (makes T012 pass) Depends on T019. (FR-016, FR-003)
- **T026** `[x]` Implement `packages/plugins/provider-secrets-doppler/src/{index,rest,manifest}.ts` — Doppler `/v3` full CRUD (`@dopplerhq/node-sdk`), project+config scope, `DOPPLER_TOKEN` by name. (makes T013 pass) Depends on T019. (FR-017)
- **T027** `[x]` Implement `packages/plugins/ui/src/render/secrets-page.ts` — build the "Ever Zero Secrets" `DashboardPage` ({ id, route, title, tier:'cached', nav:{ group:'Project', label:'Ever Zero Secrets' }, project(ctx) }): provider switcher + masked key-value list (a masked `key-value` row) + a `table` of `SecretMeta`/`SecretDescriptor`; uses ONLY the 048-added (`nav`/`table`/`key-value`) + base node kinds, inventing none; NEVER prints a value. `project(ctx)` reads `ctx.resolve(SecretsProviderRef)` (048 `PageDataResolver`): a `list`-capable winner → real masked `SecretMeta[]`; else the `table.emptyText` honest empty state. (makes T017/T017b pass) Depends on T019. (FR-015, FR-020, NFR-002)
- **T027a** `[x]` Wire the contribution in `packages/plugins/ui/src/index.ts` — in `register(reg)`, call `reg.add(UiSurfacePoint, { plugin: '@ever-zero/plugin-ui', pages: [secretsPage] })` so the page registers into 048's `DashboardPageRegistry` AFTER the built-ins; declare `ever.ui-surface` in the manifest `contributes`. (makes T017a pass) Depends on T027. (FR-019)

## Phase D — Integration  (wire into kernel/CLI/host)

- **T028** `[x]` Wire `apps/cli/src/commands/env.ts` L67 to pass the resolved `SecretsProviderRef` winner into `new EverYmlEnvOps(ctx.cwd, undefined, winner)` so `0 env run`/`0 env pull --resolve` use the selected backend; keep `LocalDevSecretsProvider` as the no-selection fallback. (makes T016 pass) Depends on T020, T021. (FR-014)
- **T029** `[x]` Add the `0 secret` oclif verb `apps/cli/src/commands/secret.ts` (ls/set/rm/get) delegating to `SecretsOps` (T023); register it alongside `0 env`. Depends on T023. (FR-007)
- **T030** `[x]` Thread the resolved provider into the grant chain check: confirm `GrantEnforcer.secret(name)` (kernel.ts L844) consults the resolved backend for granted `needs.secrets` names only, and that the git plugins' injected resolvers (`git-github`/`git-gitlab` auth) transparently use the winner (no edit needed beyond the threaded provider). Depends on T021. (FR-013, NFR-008)
- **T031** `[x]` Verify the runtime install/select lifecycle: `0 add provider-secrets-doppler` + `secrets.provider: doppler` resolves the winner; switching the `secrets.provider:` line + plugin switches the backend with no core edit (NFR-005). Add `apps/cli/test/secrets-lifecycle.test.ts`. Depends on T024, T025, T026, T028, T029.

## Phase E — Polish  (docs, edge cases, descriptors)

- **T032** `[x]` [P] Edge-case hardening across `resolve-secrets.ts` / `secrets.ts` / each backend: missing plugin (typed selection error), scope a backend ignores, write-only `get`, bootstrap token absent, literal-value-where-handle-expected. Extend the matching `test/*.test.ts`. (Edge Cases)
- **T033** `[ ]` [P] Add the `SecretDescriptor` declaration path: let a plugin publish `SecretDescriptor[]` (in its `ever` manifest) and have `secrets-page.ts` render the form from it (label/required/group/help) without a value. (FR-008)
- **T034** `[x]` [P] Author READMEs for the three new packages + a `docs/` note: `secrets.provider:` selection, the `<source>:<NAME>` handle form, `0 secret` vs `0 env`, the write-only asymmetry, OSS default + opt-in vaults, the bootstrap-by-name. Link `./quickstart.md`.
- **T035** `[x]` [P] Bootstrap invariant test `apps/cli/test/secrets-bootstrap.test.ts` — a backend's own access token resolves through `EnvSecretsProvider` ONLY (no chaining into the backend being bootstrapped). (clarification FR-011) (FR-011)
- **T036** `[x]` Acceptance-trace test `apps/cli/test/secrets-acceptance.test.ts` — mechanically map each quickstart step → scenario → FR/NFR (the quickstart Acceptance-trace table), INCLUDING scenario 11 (page contributed via 048 `UiSurfacePoint`; `0 ui` routes+shows it; `/_ever/api/v1/pages` lists it — FR-019) and scenario 12 (creds-free real masked data vs the `table.emptyText` honest empty state — FR-020/FR-021); flag any clarification-gated assertion as pending until Governance rules. Depends on the full Phase C+D stack. · **As-built:** 12 assertions across 8 `describe`s (one per quickstart Step, naming Scenario+FR) drive the shipped CLI-layer seams — `secretsProviderSelectionFromConfig` (Step 0/1 default-vs-selected + no-value-leak), `EverSecretsOps` ls/get/set/rm over full-CRUD / write-only / get-only backends (Steps 3-5: value-free list, write-only honesty, typed capability-unsupported), `resolveSecretsBackend`/`selectedSecretsProviderFor` (Step 6: plugin-winner threading vs env-default not shadowing the creds-free `0 env` fallback), and the value-free `SecretDescriptor[]` fold incl. de-dup + the FR-020 empty state (Step 7) + the creds-free-default guarantee (Step 9). NOTE: scenario 11's page-registry routing (`0 ui` + `/_ever/api/v1/pages`) is asserted in the ui package's secrets-page suite (a CLI test cannot mount the page registry); this CLI trace covers the descriptor form-model source that feeds that page. Green.
- **T037** `[x]` Update `plan.md` Progress checkboxes + record the `[NEEDS CLARIFICATION]` resolutions (or that they remain routed to Governance) next to the tasks that encoded a provisional answer (T011/FR-018, T014/FR-010, T009/FR-003, T035/FR-011, T024/FR-021 creds-free key location, T027/FR-020 empty-state copy).

---

## Dependencies

- **Setup before everything:** T001 (vendored contracts) blocks T019, T022, T023. T002–T006 scaffold the packages/fixtures every later task imports.
- **TDD gate:** all Phase B tests (T007–T017) are written and failing BEFORE the Phase C impl that makes them pass.
- **Core chains:**
  - T018 (token) → T020 (resolve) → {T021 (kernel wire), T023 (ops), T028 (env thread)}
  - T019 (widen) → {T020, T023, T024, T025, T026, T027}
  - T020 → T021 → {T028, T030, T031}
  - T023 → T029
  - T027 (build page) → T027a (contribute via UiSurfacePoint); T027a makes T017a pass; T027 makes T017b pass
- **Integration chain:** {T024, T025, T026} (backends) + T028 + T029 → T031 (lifecycle). T030 ← T021.
- **Polish (T032–T037)** runs after the modules they harden exist; T036 needs the full Phase C+D stack; T037 last.

## Parallel Execution Examples

- **Batch 1 — Setup scaffolding (after T001):** run T002, T003, T004, T005, T006 in parallel — distinct package dirs, no shared state.
- **Batch 2 — Tests first (after T001/T006):** run T007–T017, T017a, T017b in parallel — each its own `test/*.test.ts`.
- **Batch 3 — Independent backends + page:** run T024 (`provider-secrets-ever`), T025 (`-github`), T026 (`-doppler`), and T027 (`secrets-page.ts`) in parallel — different subtrees, converge at T028–T031; then T027a wires the contribution after T027.
- **Batch 4 — Polish:** run T032, T033, T034, T035 in parallel (edge/descriptor/docs/bootstrap, separate files); then T036, then T037 alone.
