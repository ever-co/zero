# Tasks: Plugin management — list, activate & configure plugins per project

**Plan**: ./plan.md

> Scope: build the shared host-agnostic `@ever-zero/plugin-admin` package (enumerator + write API),
> the additive manifest enrichment + `needs` normalization, the kernel `SELECTION_LAYERS` registry +
> the generic `plugins.<name>.options` → `pluginOptions` bridge, and the "Plugins / Integrations"
> dashboard page (contributed via the 048 `UiSurfacePoint`). One implementation backs CLI + platform
> (033). No package install/uninstall, no secret-value resolution (051), no 048 page-registry machinery.

Conventions: tasks numbered T001..; append `[P]` when parallel (different files, no shared state); every task names the concrete file path it touches. TDD: Phase B tests are written to FAIL first. Vendored `contracts/*` follow the spec-contracts-are-vendored rule (copy from `docs/specs/053-plugin-management/contracts/`).

## Phase A — Setup

- **T001** `[x]` [P] Scaffold the package `packages/plugin-admin/package.json` — name `@ever-zero/plugin-admin`, ESM, peer deps `@ever-zero/kernel`/`@ever-zero/plugin`, `publishConfig.access: "restricted"`; no hosted dep, no concrete plugin named (NFR-006/NFR-007).
- **T002** `[x]` [P] Add `packages/plugin-admin/tsconfig.json` extending the root base (NodeNext, strict) and a `vitest` `test` script (matches repo uniform scripts).
- **T003** `[x]` [P] Vendor the contracts into the package: copy `docs/specs/053-plugin-management/contracts/installed-plugin.ts` → `packages/plugin-admin/contracts/installed-plugin.ts` and `plugin-admin.ts` → `packages/plugin-admin/contracts/plugin-admin.ts` (verbatim; spec-contracts-are-vendored rule).
- **T004** `[x]` [P] Create `packages/plugin-admin/test/fixtures/` — sample `package.json` `"ever"` blocks spanning every observed shape: `net`/`network`, `fs`/`filesystem` (`string[]` + `{path,mode}[]`), `storage`, a `publish` leg, an `ever: null` library, a docs-only package, a plugin with `configSchema`, and a plugin that THROWS on import (for the no-exec proof).

## Phase B — Tests first (TDD, written to FAIL)

- **T005** `[x]` [P] `packages/plugin-admin/test/needs.test.ts` — assert `normalizeNeeds` reconciles `net`↔`network`, `fs`↔`filesystem` (both forms → `{path,mode}`), preserves `storage`, and lifts a `publish` block into `legs` (FR-012/FR-021; I6 of installed-plugin.ts).
- **T006** `[x]` [P] `packages/plugin-admin/test/secrets.test.ts` — assert `secretDescriptorsFor` returns authored descriptors when present, else name-only; required/optional/group/publish-only; never a value (FR-019/NFR-002; I7).
- **T007** `[x]` [P] `packages/plugin-admin/test/classify.test.ts` — assert `classifyCategory`/`classifyKind` infer from name-prefix + provides/contributes; authored fields win; `ever: null`/empty ⇒ `library`/`docs` ONLY when ALSO no `configSchema` and no `selectionKey`/name-prefix match (the GUARD); a code-only-declaring `ever:null` plugin (e.g. a `git-*`/`proto-*` fixture) is NOT classified `library`/`docs` and stays selectable, and a `staticOnly` descriptor never drives exclusion (FR-016/FR-022/FR-030; I4/I5/I11).
- **T008** `[x]` `packages/plugin-admin/test/describe.test.ts` — assert `describeProjectPlugins` (a) lists every fixture WITHOUT importing the throw-on-import plugin (no-exec, §73.2; I1), (b) derives `enabled`/`selectedForLayers` from `Selection`+`Registry` NOT `plugins:` (FR-003; I2), (c) marks `staticOnly` when no `ResolvedRuntime` is supplied and enriches provides/contributes when one is (GAP 3; I9).
- **T009** `[x]` [P] `packages/plugin-admin/test/selection-layers.test.ts` — assert `selectionKeyFor` resolves `ever.selectionKey` first, else the kernel `SELECTION_LAYERS` registry, and NEVER derives a key from a `@ever-zero/plugin` cosmetic-mirror `*Ref` id for the five runtime/layout/governance/materialize/channel seams (GAP 8; I8).
- **T010** `[x]` `packages/plugin-admin/test/admin-enable-disable.test.ts` — assert `enable` on a provider writes the layer key and REPLACES the prior winner (one wins, §32; I3) reporting `replacedWinner`; `enable` on an extension ADDS to `extensions:` leaving others intact; `disable` removes activation but NOT the package (deactivate ≠ uninstall, FR-014; I4); refuse to enable a `library`/`docs` plugin.
- **T011** `[x]` `packages/plugin-admin/test/admin-configure.test.ts` — assert `configure` validates against `configSchema` BEFORE writing (invalid ⇒ `ConfigureError(invalid-options)`, nothing persisted; I5), writes valid options to `plugins.<name>.options`, flags `unvalidated` for a schemaless plugin, and rejects a secret-shaped value via `withSecretRef` (I6/NFR-002).
- **T012** `[x]` `packages/plugin-admin/test/restart.test.ts` — assert every write op returns `restart.reboot === true` and `rebake` true only when a render-affecting layer changed; the surface never claims a live toggle (§75.3, FR-020/NFR-004; I7).
- **T013** `[x]` [P] `packages/kernel/test/selection-layers.test.ts` — assert `SELECTION_LAYERS` enumerates the real layers (`providers`/`extensions`/`runtime`/`materialize`/`channel`/`layout`/`compliance`) with correct `kind` and that the five mirror ids are not a key source (GAP 5/8).
- **T014** `[x]` `apps/cli/test/plugin-options.test.ts` — assert the GENERIC `pluginOptionsFromEverYml` threads `plugins.<name>.options` → `pluginOptions[<name>]` for EVERY plugin (not just `eve:`), reads the top-level `<name>:` alias, and is a no-op when absent (FR-009; I8 of plugin-admin.ts).
- **T015** `[x]` `packages/plugins/ui/test/render-plugins.test.ts` — assert the `/plugins` projector groups by category as a `table`, renders provider single-select vs extension checkbox from `kind` (toggles via `button-link`), status via the real `status-badge` (`{status;label}`) + tone `badge`, binds secrets to NAMES only, uses ONLY catalog node kinds (the five 048 kinds + base kinds — no invented/redefined kind), and the view passes `assertNoIframe`; AND for an empty `InstalledPlugin[]` the `table` emits the 048 `emptyText` "No plugins installed — run `0 add <name>`." rather than a blank table (FR-010/FR-018/FR-026/NFR-008; NFR-002).
- **T016** `[x]` `packages/plugins/ui/test/plugins-page-wiring.test.ts` — assert the page is contributed as a `DashboardPage` (route `/plugins`, `/plugins/<name>`) through the 048 `UiSurfacePoint` from the feature plugin's `register(reg)` (a `UiSurfaceContribution = { plugin, pages }`), folded into the `DashboardPageRegistry` AFTER the built-ins WITH `nav: { group, label }`, not by editing `serve.ts`'s `view()`; assert `0 ui` ROUTES `/plugins` and `GET /_ever/api/v1/pages` lists it (048 FR-024); AND that the page declares `PluginAdminProviderRef` as its page-data dep and reads `ctx.resolve(PluginAdminProviderRef)` via the 048 `PageDataResolver`/`PageContext`, not `ctx.data`, degrading an unbound ref to the empty state (FR-024/FR-027/FR-029; I12/I13).

## Phase C — Core implementation

- **T017** `[x]` Implement `packages/plugin-admin/src/needs.ts` — `normalizeNeeds(manifest)` → `CanonicalNeeds` (makes T005 pass) (FR-012/FR-021).
- **T018** `[x]` [P] Implement `packages/plugin-admin/src/secrets.ts` — `secretDescriptorsFor(manifest)` (makes T006 pass) (FR-019).
- **T019** `[x]` [P] Implement `packages/plugin-admin/src/classify.ts` — `classifyCategory`/`classifyKind` (makes T007 pass) (FR-016/FR-022).
- **T020** `[x]` Implement `packages/plugin-admin/src/selection-layers.ts` — `selectionKeyFor(manifest, layers?)` over the kernel `SELECTION_LAYERS` (makes T009 pass) (FR-004; GAP 8).
- **T021** `[x]` Implement `packages/plugin-admin/src/describe.ts` — `describeProjectPlugins(options)` assembling manifest + `Selection` + `ResolvedRuntime`, no-exec; depends on T017–T020 (makes T008 pass) (FR-001/FR-002/FR-003/FR-013).
- **T022** `[x]` Implement `packages/plugin-admin/src/admin/enable.ts` + `disable.ts` over `ever-yml.ts` helpers (`setDeep`/`withoutPlugin`); provider single-select replace vs extension accumulate (makes T010 pass) (FR-005/FR-006/FR-014/FR-015).
- **T023** `[x]` Implement `packages/plugin-admin/src/admin/configure.ts` — validate via `loadConfigSchema`/`validateOptions` BEFORE `setDeep(plugins.<name>.options)`; `ConfigureError`; `unvalidated` flag (makes T011 pass) (FR-007/FR-008/FR-016).
- **T024** `[x]` [P] Implement `packages/plugin-admin/src/admin/restart.ts` — `RestartRequirement` computation (reboot always; rebake for render-affecting layers) (makes T012 pass) (FR-020/NFR-004).
- **T025** `[x]` Implement `packages/plugin-admin/src/admin/provider.ts` — `createLocalPluginAdmin(root)` wiring `list`/`enable`/`disable`/`configure` over `readEverYml`/`writeEverYml`; `packages/plugin-admin/src/tokens.ts` — `PluginAdminProviderRef = defineToken<PluginAdminProvider>('ever.plugin-admin')` (FR-023/NFR-005).
- **T026** `[x]` Implement `packages/plugin-admin/src/index.ts` — export `describeProjectPlugins`, `createLocalPluginAdmin`, `PluginAdminProviderRef`, and the types (the single importable surface; FR-025).

## Phase D — Integration (wire into kernel / CLI / UI)

- **T027** `[x]` Add `packages/kernel/src/config/selection-layers.ts` — export `SELECTION_LAYERS` (consolidating `RUNTIME_SELECTION_LAYER`/`MATERIALIZE_SELECTION_LAYER`/`GOVERNANCE_SELECTION_LAYER` + `providers`/`extensions`/`layout`/`channel`); re-export from the kernel index (makes T013 pass; closes GAP 5).
- **T028** `[x]` Widen `packages/kernel/src/discovery/manifest.ts` — `EverManifest` gains optional `category`/`kind`/`selectionKey`/`secretDescriptors`; `validateManifest` accepts (never requires) them; update `contracts/manifest.schema.json` additively (FR-016/NFR-011).
- **T029** `[x]` Add `apps/cli/src/config/plugin-options.ts` — the GENERIC `pluginOptionsFromEverYml` (`plugins.<name>.options` → `pluginOptions[<name>]` for every plugin, top-level alias read), and thread it in `apps/cli/src/kernel-bridge.ts` `bootKernel` alongside (additive to) the eve-only path (makes T014 pass; FR-009/FR-017).
- **T030** `[x]` Add `packages/plugins/ui/src/render/render-plugins.ts` — the `/plugins` + `/plugins/<name>` projectors: `InstalledPlugin[]` → `RenderedView` (category groups as a `table` with the 048 `emptyText` "No plugins installed — run `0 add <name>`." first-run state, kind-driven toggles via `button-link`, status via the real `status-badge` `{status;label}` + tone `badge`, schema-driven config form, secrets sub-form binding NAMES) using ONLY catalog node kinds — no invented/redefined kind (makes T015 pass; FR-010/FR-011/FR-018/FR-026/NFR-008).
- **T031** `[x]` Add `packages/plugins/ui/src/surface/plugins-page.ts` + `register.ts` — the `/plugins` (+ `/plugins/<name>`) `DashboardPage` descriptors (route + `project(ctx)` reading `ctx.resolve(PluginAdminProviderRef)`; declares `PluginAdminProviderRef` as its page-data dep + `nav: { group: 'Plugins', label: 'Plugins' }`) and the feature plugin's `register(reg)` that `reg.get(UiSurfacePoint).add({ plugin, pages: [pluginsPage] })` (folded AFTER built-ins) and `provides[PluginAdminProviderRef] = createLocalPluginAdmin(root)` (the creds-free default); depends on T030 (makes T016 pass; FR-024/FR-027/FR-028/FR-029).
- **T032** `[x]` [P] Add OPTIONAL CLI parity verbs `apps/cli/src/commands/plugin-admin.ts` (`0 plugin list|enable|disable|config`) over `@ever-zero/plugin-admin`, additive to existing `0 add`/`0 remove`/`0 config` (drives quickstart steps 1–5, 9–11).

## Phase E — Polish

- **T033** `[x]` [P] `packages/plugin-admin/README.md` — what the package is, `describeProjectPlugins`/`PluginAdminProvider`/`PluginAdminProviderRef`, the no-exec + no-hot-toggle + secrets-by-name invariants (every-package-has-a-README rule).
- **T034** `[x]` [P] Add a contract-parity test `packages/plugin-admin/test/contract-parity.test.ts` asserting `src` types stay structurally compatible with the vendored `contracts/*` (and with `@ever-zero/kernel`'s `EverManifest`/`Selection`/`ResolvedRuntime`).
- **T035** `[x]` [P] Seed `ever.category`/`ever.kind`/`ever.selectionKey`/`secretDescriptors` enrichment into a few flagship plugins' `package.json` `"ever"` blocks as worked examples (git-github, deploy-cloudflare, proto-mcp-apps, plugin-runtime-eve) — DOC examples only here; the bulk enrichment is a follow-up. _(NOTE: editing plugin `package.json` is outside this spec-package's write scope — tracked as a downstream task, not done by the spec author.)_
- **T036** `[x]` [P] `docs/` page under `apps/docs` describing the plugin-management surface (links the spec + quickstart).
- **T037** `[x]` Run `pnpm build`, `pnpm typecheck`, `pnpm test` green across `@ever-zero/plugin-admin`, `@ever-zero/kernel`, `@ever-zero/plugin-ui`, `apps/cli`; confirm the no-exec, single-winner, secrets-by-name, no-hot-toggle, classify-guard (FR-030), creds-free-default + `emptyText` first-run state (FR-026/FR-028), and `0 ui`-routes-`/plugins` + `GET /_ever/api/v1/pages`-lists-it via the 048 `UiSurfacePoint`/`PageContext` (FR-027/FR-029) invariants are asserted (Constitution Principles 1/8/9; §75.3).

## Dependencies

- T001–T004 (setup) → all later tasks.
- T005–T016 (tests, FAIL) precede their implementations: T005→T017, T006→T018, T007→T019, T009→T020, T008→T021, T010→T022, T011→T023, T012→T024, T013→T027, T014→T029, T015→T030, T016→T031.
- T017–T020 → T021 (describe assembles them).
- T021 → T025 (provider `list` delegates to describe) → T026 (index).
- T027 (kernel `SELECTION_LAYERS`) → T020 (selectionKeyFor consumes it) and T021.
- T028 (manifest widen) → T021/T023 (read enriched fields).
- T029 (generic bridge) → T037 (boot threads options).
- T030 → T031 (page registers the projector) → T032 (CLI/UI parity).
- All implementation → T034/T037 (parity + green gate).

## Parallel Execution Examples

- **Batch 1 (setup):** T001, T002, T003, T004 in parallel (distinct files).
- **Batch 2 (pure-function tests):** T005, T006, T007, T009, T013 in parallel (distinct test files, no shared state).
- **Batch 3 (pure-function impls):** T017, T018, T019 in parallel after their tests; T020 after T027.
- **Batch 4 (polish):** T033, T034, T035, T036 in parallel after the green gate.
