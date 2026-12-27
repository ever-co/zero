# Tasks: Deployments control surface (a persisted Deployment entity + history page)

**Plan**: ./plan.md

> Scope = a persisted `Deployment` entity (the union of `ImmutableRender` + `DeployResult`/
> `DeployProvisioning` + a NEW lifecycle), a swappable `DeployStore` recording a row at the
> `DeployOps.deploy()` chokepoint (additive wrap — no `DeployTarget` socket change), a read-first
> `DeploymentsProvider` (`DeploymentsProviderRef = defineToken('ever.deployments')`), an additive
> widening of `DeployTargetOps` with OPTIONAL `list`/`get`, the `0 deployments` / `0 list` verb
> (closing the spec-034 open-q), and a Deployments dashboard page + detail view contributed through
> the spec-048 `UiSurfacePoint` (with `nav` metadata, resolving its creds-free default provider via the
> 048 `PageContext` seam `ctx.resolve(DeploymentsProviderRef)`) over the 048-added `table`/`metric`/
> `log-stream` IR node kinds PLUS the pre-existing tone-coded `badge` kind (NO new kind, NO redefined
> `status-badge`). OUT of scope (do not create here): the host-side ship mechanics of any `DeployTarget`
> (spec 010 + `deploy-*` plugins), a concrete per-host `DeployTargetOps`/provider impl (hosted/
> self-host target), the platform Prisma model + cross-project page + relay ingestion (platform spec
> 029), and the 048 UI surface spine itself (consumed, not created).
>
> Five `[NEEDS CLARIFICATION]` items (FR-002 id-vs-renderId; FR-006 store ownership; FR-019
> fire-and-forget lifecycle; FR-010/FR-018 current-pointer-under-rollback; the retention/rollback-
> depth window) are routed to Governance. Tasks below implement the contract/structure regardless;
> where a task encodes a decided answer it is marked `(clarification: …)`. Each has a shipped
> provisional default behind a seam (see spec.md Clarifications), revisable without changing callers.

(Conventions: tasks numbered T001, T002, …; append `[P]` when a task can run in parallel with its
siblings — different files, no shared state; every task names the concrete file path it touches.)

---

## Phase A — Setup (contracts vendored, scaffolding, fixtures)

- **T001** `[ ]` Vendor the three authored contracts into the consuming packages so `src/**` imports
  them rather than reaching into `docs/specs/` (CLAUDE.md "vendored, not imported"): widen
  `apps/cli/src/ops/contracts.ts` to mirror `contracts/deployments-provider.ts` (the `Deployment`/
  `DeploymentStatus`/`DeployStore` shapes + the `DefaultLocalDeploymentsProvider` clause + the OPTIONAL
  `list`/`get` on `DeployTargetOps`), and add `packages/plugins/ui/contracts/deployment.ts` +
  `…/contracts/deployments-page.ts` re-exporting `contracts/deployment.ts` / `contracts/
  deployments-page.ts` (the latter now carries the `ctx.resolve` `PageContext` seam + the pre-existing
  `badge`/`status-badge` mirrors, NOT a redefined `status-badge`). Keep the spec-dir files the reference
  (FR-001, FR-012, FR-014, FR-024).
- **T002** `[ ]` [P] Add the provider token `DeploymentsProviderRef = defineToken<DeploymentsProvider>('ever.deployments')`
  to `packages/plugin/src/tokens.ts` (next to `DeployTargetRef` at :187) (FR-003).
- **T003** `[ ]` [P] Create the source skeleton with typed stub signatures (no logic) so imports
  resolve for the test phase: `apps/cli/src/ops/deployment.ts`, `apps/cli/src/ops/deploy-store.ts`,
  `apps/cli/src/ops/default-deployments-provider.ts`, `apps/cli/src/commands/deployments.ts`,
  `packages/plugins/ui/src/render/render-deployments.ts`,
  `packages/plugins/ui/src/render/deployment-badges.ts`,
  `packages/plugins/ui/src/surface/deployments-page.ts`. Each export `throw new Error('not implemented')`.
- **T004** `[ ]` [P] Build the golden Deployment fixtures used by every test + the quickstart:
  `packages/plugins/ui/fixtures/deployments/` with rows covering `ready`+`provisioned`,
  `ready`+`pending`-url (the two-axes case), `error`, `canceled`, and a rolled-back pair
  (current ≠ latest) — all content-free, `render.output: 'ever.output/'` (FR-021, FR-022).

## Phase B — Tests first (contract/unit/integration, written to FAIL — TDD)

- **T005** `[ ]` [P] Contract test `apps/cli/test/deployment-model.test.ts` — assert the `Deployment`
  union carries every `ImmutableRender` field (via `render`) + every `DeployResult` field
  (`target`/`url?`/`provisioning?`) + the NEW `status`/`createdAt`/`readyAt?`/`source`/`aliasedAs?`;
  assert the two-axes case (`status: 'ready'` + `provisioning: pending`) is valid and `url` is absent;
  assert `id !== render.id` is allowed; assert `readyAt` ⇒ reached `ready` (FR-001, FR-002, FR-008,
  FR-020, NFR-006).
- **T006** `[ ]` [P] Store test `apps/cli/test/deploy-store.test.ts` — against `deploy-store.ts`:
  `record` appends a row; `update` applies a transition; `list` is newest-first and returns `[]` when
  empty; `get` rejects typed-not-found on an unknown id; a terminal status does NOT regress on a later
  `update` (sticky-terminal) (FR-004, FR-020, edge: pruned-id not-found).
- **T007** `[ ]` [P] Chokepoint test `apps/cli/test/deploy-ops-record.test.ts` — wrapping a
  `FakeDeployTarget` deploy records `queued`→`ready` on resolve and `queued`→`error` on reject;
  assert the `DeployTarget.deploy()` socket signature is unchanged and `FakeDeployTarget` still
  satisfies it; assert a store-write failure does NOT fail the deploy (best-effort) (FR-005, NFR-006,
  NFR-009).
- **T008** `[ ]` [P] Verb test `apps/cli/test/deployments-verb.test.ts` — `0 deployments` lists
  newest-first; `--env`/`--limit` filter; `--json` is machine-readable; empty ⇒ exit 0 + "none yet";
  no provider ⇒ "not configured" (clean, no crash); `0 list` is a thin alias with no `OpsVerbName`
  collision (FR-011, FR-013, FR-023, NFR-005).
- **T009** `[ ]` [P] Provider test `apps/cli/test/deployments-provider.test.ts` — a read-only provider
  (`list`/`get` only) is valid; `current(env)` returns the alias target as `current` + newest-ready as
  `latest` + `rolledBack`; `promote`/`rollback` (when present) re-point at an EXISTING render with no
  rebuild (clarification FR-010/FR-018: encode alias-target-as-current) (FR-003, FR-009, FR-018).
- **T010** `[ ]` [P] Render test `packages/plugins/ui/test/render-deployments.test.ts` —
  `projectDeploymentsList` projects the fixtures into a `table` + `metric` tiles + tone-coded `badge`s
  (the PRE-EXISTING catalog kind `BadgeNode { tone; text }` — assert it emits NO new kind and does NOT
  emit a redefined `status-badge` with a `tone`/`text` shape; the only kinds are 048-added
  `table`/`metric`/`log-stream` + pre-existing `badge`; assert `assertNoIframe`); the two axes render as
  SEPARATE `badge`s; an empty model renders `table.emptyText`; the list view is `tier: 'cached'`
  (FR-014, FR-016, FR-021, NFR-003, NFR-007).
- **T011** `[ ]` [P] Detail-render test (same file or `render-deployment-detail.test.ts`) —
  `projectDeploymentDetail` emits a `detail-list` + a tone-coded `badge` (pre-existing kind, not a
  redefined `status-badge`) + a `log-stream` mount over a token-gated socket; an unknown url renders
  "pending (<reason>)", never a link; the detail view is `tier: 'live'`; no iframe (FR-015, NFR-006,
  NFR-007).
- **T012** `[ ]` [P] Page-contribution test `packages/plugins/ui/test/deployments-page.test.ts` — the
  Deployments + detail pages register via a `UiSurfaceContribution` through the 048 `UiSurfacePoint`
  from the plugin's `register(reg)`, folded into the `DashboardPageRegistry` AFTER the built-ins;
  routes `/deployments` + `/deployments/<id>` match (id percent-decoded); `nav: { group: 'Project',
  label: 'Deployments' }` metadata present so the page ROUTES under `0 ui` and `GET /_ever/api/v1/pages`
  LISTS it (048 FR-024); assert `serve.ts`'s `view(route)` router is NOT edited for this feature
  (FR-014, FR-017, NFR-004).
- **T012b** `[ ]` [P] Provider-resolution test `packages/plugins/ui/test/deployments-page-resolve.test.ts`
  — `DeploymentsPage.project(ctx)` resolves its data via the 048 seam `ctx.resolve(DeploymentsProviderRef)`
  (NOT from `ctx.data`): with the creds-free default provider bound, a `ctx` whose store has rows yields
  a populated `table`; with `ctx.resolve` returning `undefined` (unbound/ungranted), the page renders
  the `table.emptyText` honest empty state, never a hard "not provisioned" error (FR-024, FR-007;
  048 FR-032). Depends on T002.

## Phase C — Core implementation (the real modules per data-model/contracts)

- **T013** `[ ]` Implement `apps/cli/src/ops/deployment.ts` — the `Deployment` model + constructors/
  guards: the union shape, `TERMINAL_DEPLOYMENT_STATUSES`, the sticky-terminal transition helper, and
  the honesty guard (reject a `url` when `provisioning` is `pending`). (makes T005 pass)
- **T014** `[ ]` Implement `apps/cli/src/ops/deploy-store.ts` — the dependency-free local `DeployStore`
  reading/writing `ever.output/deployments.json` (the additive sibling of the `manifest.json` reader,
  artifact.ts:50): `record`/`update`/`list`/`get`, newest-first, typed not-found, sticky-terminal.
  (clarification FR-006: local default behind the swap seam) (makes T006 pass) Depends on T013.
- **T015** `[ ]` Edit `apps/cli/src/ops/deploy-ops.ts` — add the additive `RecordedDeployWrap` around
  `DeployOps.deploy()` (deploy-ops.ts:140): record `queued`, run the existing deploy, `update` to
  `ready`/`error` with the learned url/provisioning; best-effort persist (failure logged, deploy still
  succeeds). Do NOT touch `DeployTarget.deploy()` or the `deploy` lifecycle hook. (makes T007 pass)
  Depends on T013, T014.
- **T016** `[ ]` Edit `apps/cli/src/ops/artifact.ts` — promote `listRenders`/`latestRender`/
  `resolveRender` (artifact.ts:95-105) to the `DeployStore`'s read-path fallback, KEEPING the existing
  `manifest.json` reader (additive, not replaced — the TODO(M5) deferral, artifact.ts:12). Depends on
  T014.
- **T017** `[ ]` Implement `apps/cli/src/commands/deployments.ts` — the `0 deployments` (alias
  `0 list`) verb mirroring `commands/inspect.ts`: resolve the `DeploymentsProvider` (or
  `DeployTargetOps.list`), print newest-first, `--env`/`--project`/`--limit`/`--json`, empty + not-
  configured states, deterministic exit codes. (makes T008 pass) Depends on T014.
- **T018** `[ ]` Implement `packages/plugins/ui/src/render/deployment-badges.ts` — the single
  `DeploymentBadges` tone mapping returning the PRE-EXISTING catalog `badge` kind (`BadgeNode { tone;
  text }`, catalog.ts:60) for BOTH axes (lifecycle → tone: ready=ok, building/queued=neutral,
  error=error, canceled/unknown=neutral; url → tone: provisioned=ok, pending=warn). MUST NOT emit or
  redefine `status-badge` (`{ status; label }`, closed enum) — use `badge` so list + detail agree
  (FR-014, FR-021).
- **T019** `[ ]` Implement `packages/plugins/ui/src/render/render-deployments.ts` —
  `projectDeploymentsList` (table + metric tiles + tone-coded `badge`; empty-state; cached tier;
  two-axes) and `projectDeploymentDetail` (detail-list + tone-coded `badge` + log-stream; honest url;
  live tier), pure data → existing IR kinds (048-added `table`/`metric`/`log-stream` + pre-existing
  `badge`), no new kind, no redefined `status-badge`, no iframe. (makes T010 + T011 pass) Depends on T018.

## Phase D — Integration (wire into kernel/CLI/dashboard surface)

- **T020** `[ ]` Implement `packages/plugins/ui/src/surface/deployments-page.ts` — the
  `DeploymentsPage` (`/deployments`, `cached`, `nav: { group: 'Project', label: 'Deployments' }`) +
  `DeploymentDetailPage` (`/deployments/<id>`, `live`) descriptors satisfying the 048 `DashboardPage`.
  Each `project(ctx)` resolves the deployments provider via the 048 seam
  `ctx.resolve(DeploymentsProviderRef)` (NOT from `ctx.data`) into the `DeploymentsReadModel` /
  `DeploymentDetailReadModel`, then delegates to the T019 projectors (passing `ctx.socketUrl` for the
  detail log mount); an `undefined` resolve (unbound provider) yields the `table.emptyText` empty state.
  Bundle both pages in a `UiSurfaceContribution`. (makes T012 + T012b pass) Depends on T019, T002.
- **T020b** `[ ]` Provide the **creds-free default `DeploymentsProvider`**: implement
  `apps/cli/src/ops/default-deployments-provider.ts` (a `DeploymentsProvider` over the local
  `DeployStore` — `list`/`get` over `ever.output/deployments.json`, no cloud credentials) and bind it
  `provides[DeploymentsProviderRef]` in `ever-zero-cli`'s plugin, re-bound by `@ever-zero/plugin-ui` for the
  dashboard. The page's `ctx.resolve(DeploymentsProviderRef)` MUST return THIS default in a local
  install, so a project with recorded deploys SEES its history with zero credentials; an empty store
  surfaces the honest empty state (FR-024, FR-007, NFR-005). Depends on T002, T014.
- **T021** `[ ]` Edit `packages/plugins/ui/src/plugin.ts` — register the deployments
  `UiSurfaceContribution` via `reg.get(UiSurfacePoint).add(...)` in the plugin's `register(reg)` (so it
  folds into the `DashboardPageRegistry` AFTER the built-ins, with `nav` metadata so `0 ui` routes it +
  `/pages` lists it); do NOT edit `serve.ts`'s router. This is the only dashboard-facing wiring.
  Depends on T020, T020b.
- **T022** `[ ]` Wire the `0 deployments`/`0 list` verb into the CLI command set
  (`apps/cli/src/commands/` registration) and the `OpsVerbName` enumeration additively, asserting no
  collision with the existing verbs (FR-011). Depends on T017.
- **T023** `[ ]` Wire the detail view's `log-stream` to drain/stream `DeployTargetOps.logs()` over the
  existing 019 loopback-bound, token-gated socket relay (reuse, do not fork); a one-shot `logs()`
  drain seeds the mount. NO iframe. Depends on T020.

## Phase E — Polish (docs, edge cases, eval hooks)

- **T024** `[ ]` [P] Edge-case hardening across `deploy-store.ts` / `render-deployments.ts` /
  `commands/deployments.ts`: pruned-id not-found, same-render-twice (1 render : N deployments),
  fire-and-forget lifecycle (never fabricate `building`), rolled-back current pointer, host-took-down
  url (last-known, no asserted liveness) — each surfaced distinctly. Extend the matching tests
  (FR-002, FR-019, FR-018, NFR-006).
- **T025** `[ ]` [P] Update READMEs in the same change: `apps/cli/README.md` (the `0 deployments`/
  `0 list` verb + the local `ever.output/deployments.json` store) and
  `packages/plugins/ui/README.md` (the Deployments page contributed via the 048 surface). Link
  `../../docs/specs/049-deployments/quickstart.md`.
- **T026** `[ ]` [P] Bi-modal check: assert the `/deployments` route projects the same history to a
  JSON/Markdown negotiation as the human table (one model, stable route) (FR-017, NFR-004,
  Principle 7).
- **T027** `[ ]` Add an acceptance-trace test mapping each quickstart step → scenario → FR/NFR (the
  quickstart Acceptance-trace table), flagging any `[NEEDS CLARIFICATION]`-gated assertion as pending
  until Governance rules; update plan.md **Progress** checkboxes.

---

## Dependencies

- **Setup before everything:** T001 (vendored contracts) blocks T005, T013, T017. T002 (token) blocks
  T009, T012b, T020, T020b. T003 (skeleton) + T004 (fixtures) block all Phase B tests.
- **TDD gate:** all Phase B tests (T005–T012, T012b) are written and failing BEFORE the Phase C impl
  that makes them pass.
- **Core impl chains:**
  - T013 (model) → T014 (store) → {T015 (record wrap), T016 (artifact promote), T017 (verb),
    T020b (creds-free default provider)}
  - T018 (badges) → T019 (projectors)
  - T015 depends on T013 + T014
- **Integration chain:** T019 → T020 (page descriptors, resolves via `ctx.resolve`) →
  {T021 (plugin register), T023 (log stream)}; T020b (default provider) → T021; T017 → T022 (verb
  wiring). T012b (provider-resolution test) is satisfied by T020 + T020b.
- **Polish (T024–T027)** runs after the modules they harden exist; T027 last.

## Parallel Execution Examples

- **Batch 1 — Setup (after T001):** run T002, T003, T004 in parallel — distinct files, no shared state.
- **Batch 2 — Tests first (after T003/T004):** run T005, T006, T007, T008, T009, T010, T011, T012,
  T012b in parallel — each is its own `test/*.test.ts`.
- **Batch 3 — Independent core modules:** run T014 (`deploy-store.ts`) and T018 (`deployment-badges.ts`)
  in parallel — different packages, no cross-imports; converge later at T015/T017/T019.
- **Batch 4 — Polish:** run T024, T025, T026 in parallel (edge/docs/bi-modal, separate files); then
  T027 alone.
