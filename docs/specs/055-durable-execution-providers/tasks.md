# Tasks: Pluggable durable execution (`DurableExecutionProviderRef`)

**Plan**: ./plan.md · **Spec**: ./spec.md · **Contracts**: ./contracts/

> **DEFERRED — in-repo OSS consumer (`0 ui` console / 031 re-bake through `ResolvedRuntime.durable`).**
> The seam, the `process` default, the Rivet/Temporal plugins, and the `runner:` selection are shipped
> and resolve the winner at boot, but NO OSS in-repo caller yet drives `start`/`attach`/`end` through
> the booted `DurableRegistry` — the `0 ui` console still drives its own PTY spawner directly, and the
> 031 re-bake path does not start a `kind:'rebake'` durable job. The REAL first consumer is the
> **hosted platform's wrap** (the hosted console + re-bake runner), which IS wired through this seam.
> Rewiring the OSS console PTY through the durable registry is intentionally deferred to avoid
> regressing the stable console suite. This is an implementation-status deferral, NOT a spec change;
> the same marker lives in `packages/kernel/src/registry/durable-registry.ts` and `spec.md`. Selecting
> `runner: rivet`/`temporal` in the OSS CLI resolves the winner but changes nothing observable until
> that consumer lands.

> Scope: mint the new **durable-execution seam** `DurableExecutionProviderRef` — the vendor-agnostic
> `DurableExecutionProvider` / `DurableJobSpec` / `DurableJobHandle` / `DurableChannel` contract in
> `@ever-zero/core`, the selection-token re-export in `@ever-zero/plugin`, the resolve-once-at-boot path in
> `@ever-zero/kernel`, the **creds-free local `process` runner** bound as the default, the OSS opt-in **Rivet** provider
> (`@ever-zero/plugin-runner-rivet`), and the optional 048 "Durable runner" status page. The platform
> `ConsoleRunner` becomes a `kind:'console'` provider behind the ref (ADDITIVE). Out of scope and
> owned by other features: the platform's per-deployment backend UI / relay service / `mayAttach`
> (the hosted platform), 035's facets, the server-sandbox internals (026), and the 031 re-bake body. The OSS
> opt-in **Temporal** provider (`@ever-zero/plugin-runner-temporal`) ships in parallel to Rivet (see the
> Temporal Phase A/B/C/D tasks T039–T044 below).
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in
> parallel (different files, no shared state); every task names the concrete file path it touches.
> Order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core → Integration → Polish.
> **TDD rule:** every test file is authored to FAIL before its implementation begins (committed red);
> the corresponding Core/Integration task makes it green. The kernel boot is REAL (not mocked); a small
> FAKE durable provider + a fake RivetKit exercise swap/mapping without depending on any real backend.

---

## Phase A — Setup

- **T001** Add the spec contracts so tests and impl share one source: `docs/specs/055-durable-execution-providers/contracts/durable-execution-seam.ts` (the core seam — token + `DurableJobSpec`/`DurableJobHandle`/`DurableChannel`/`DurableExecutionProvider` + the `process` default constants + the 035/server-sandbox notes) and `contracts/runner-rivet.ts` (the Rivet manifest + actor→job mapping + WS-stream→channel adapter) (FR-001/FR-007/FR-008).
- **T002** [P] Add `packages/core/src/durable/` scaffolding — empty `durable-execution.ts`, `durable-channel.ts`, `durable-status.ts` stubs exporting the contract/types so Phase B tests in `@ever-zero/core` compile and fail (plan "Project Structure"; FR-001/FR-004/FR-007/FR-013).
- **T003** [P] Add the kernel scaffolding `packages/kernel/src/lifecycle/resolve-durable.ts` and `packages/kernel/src/registry/durable-registry.ts` as stubs so `@ever-zero/kernel` Phase B tests compile and fail (FR-001/FR-005/FR-006/FR-014).
- **T004** [P] Add the `process`-runner scaffolding `packages/runtime/src/durable/process-runner.ts` (the creds-free local provider) as a stub so the default-provider tests compile and fail (FR-006/NFR-001). *(Placement note: per plan, the `process` default MAY instead be registered by the default plugin set inside `@ever-zero/runtime`.)*
- **T005** [P] Add the Rivet plugin scaffolding `packages/plugins/runner-rivet/` (`package.json` `@ever-zero/plugin-runner-rivet` carrying `publishConfig.access: "restricted"` — scoped, non-public, like every `@ever-zero/*` package, so `release.yml`'s private-scope guard passes and auto-publish includes it; NOT the npm `private: true` field, which would exclude it from the publish flow — per the project's Private-publishing rule, `tsconfig.json` extending `../../../tsconfig.base.json`, `src/plugin.ts` + `src/rivet-provider.ts` + `src/rivet-channel.ts` stubs, the `ever` manifest block) so the Rivet tests compile and fail (FR-007/FR-008/NFR-004).
- **T006** [P] Add the shared test fixtures `packages/core/test/fixtures/durable.ts` — a FAKE `DurableExecutionProvider` (declares custom `kinds` + a stub channel), an in-memory `DurableChannel` pipe, a recording message sink, a `fakeDurableJobSpec` per kind, and a `fakeRunnerSelection` (`runner:` token + options) reused across the core/kernel/runtime suites (plan "Testing").

## Phase B — Tests first (TDD, written to FAIL)

- **T007** `[x]` [P] Write `packages/core/test/durable-contract.test.ts` — assert a value structurally satisfies `DurableExecutionProvider` from `contracts/durable-execution-seam.ts`: `runner`, `kinds`, and `start`/`status`/`attach`/`end`; prove no vendor/backend type leaks across the contract (FR-001/FR-003/NFR-005, acceptance #2/#3). Must fail.
- **T008** `[x]` [P] Write `packages/core/test/durable-channel.test.ts` — a `DurableChannel` round-trips both `DurableMessage` variants (`bytes` + `event`) through `send`/`onMessage`, fires `onClose` once with a terminal reason, and the local in-process pipe's `publishUrl` is `undefined`; assert NO core field is a relay URL except the optional `publishUrl` (FR-007/NFR-001, acceptance #4/#5, INV-3). Must fail.
- **T009** `[ ]` **DEFERRED (never created as a standalone file).** No `packages/core/test/durable-untrusted.test.ts`. The FR-011 Untrusted-until-gate / channel-never-executes invariant is asserted indirectly by `packages/core/test/durable-channel.test.ts` (the channel carries bytes verbatim and exposes no trust-marking API) and the seam's type surface (no trusted-marking method). A direct FR-011 assertion (channel carries bytes verbatim; no iframe kind anywhere) remains a recommended add — fold into `durable-channel.test.ts`. (FR-011, Principle 6, INV-6).
- **T010** `[ ]` **DEFERRED (never created as a standalone file).** No `packages/core/test/durable-kinds.test.ts`. Kind honesty (a `start` whose `kind` the winner does not advertise throws the typed `UnsupportedDurableJobKindError`, never a silent no-op) is enforced in ONE place — `DurableRegistry.start` (`assertSupportedDurableKind`) — and exercised via `packages/kernel/test/durable-resolve.test.ts` + `packages/runtime/test/process-runner.test.ts` (the `console`/`rebake`/`task` union). (FR-002, acceptance #3).
- **T011** `[x]` [P] Write `packages/plugin/test/durable-token.test.ts` — `DurableExecutionProviderRef` is minted via `defineToken<DurableExecutionProvider>('ever.durable-execution')`, is phantom-typed like the existing refs, and is **additive**: the sibling SELECTION refs `AgentRuntimeRef` and `DeployTargetRef` still exist unchanged (the new ref sits alongside THESE — the one-winner-per-ref selection tokens). Separately assert `AgentProviderRef` (the ORTHOGONAL 035 request-path FACET token, not a sibling selection ref) is likewise unchanged — but as a distinct check, so the test does not blur the selection-ref/facet-token distinction the seam is careful about (FR-001/FR-012). Must fail.
- **T012** `[x]` [P] Write `packages/kernel/test/durable-resolve.test.ts` — with **no** `runner:` selection the creds-free `process` default wins; with a `runner:` token selected the FAKE provider wins and the default steps aside; exactly **one** winner (two selections ⇒ a clear conflict error); a selected-but-**missing** runner **fails loud** (actionable, token-named) and does NOT silently fall back to `process`; resolved **once at boot** (FR-001/FR-005/FR-006/FR-014, acceptance #1/#2/#9, CL-1). Must fail.
- **T013** `[ ]` **DEFERRED (never created as a standalone file).** No `packages/kernel/test/durable-needs.test.ts`. The least-privilege `needs { net, secrets }` grant + by-name credential resolution + blank-credential-as-absent are asserted in the provider manifest tests (`packages/plugins/runner-rivet/test/rivet-manifest.test.ts` + `runner-temporal/test/temporal-manifest.test.ts` — `needs.secrets:[…]` BY NAME, non-secret endpoint/address as `net`/config) and the mapping tests (blank token ⇒ absent). A dedicated kernel-grant test remains a recommended add. (FR-011/NFR-006, acceptance #8).
- **T014** `[ ]` **DEFERRED (never created as a standalone file).** No `packages/kernel/test/durable-untrusted-boundary.test.ts`. The NFR-007 request-boundary discipline (a handle keeps `running`/`starting` across a request/HTTP boundary; `ended` only on explicit `end` or a real terminal state) is enforced structurally by `DurableRegistry` (its header documents "adds NO timeout, NO idle-teardown") and exercised via `packages/runtime/test/process-runner.test.ts`. A direct simulated-timeout assertion remains a recommended add. (NFR-007, acceptance #7, INV-5).
- **T015** `[x]` [P] Write `packages/runtime/test/process-runner.test.ts` — the `process` provider runs `start`/`status`/`attach`/`end` IN-PROCESS with ZERO credentials for each `kind` (`console`/`rebake`/`task`); `attach` returns an in-process pipe (no socket, `publishUrl` undefined); `status` is content-free bookkeeping (FR-006/NFR-001/NFR-004, acceptance #1/#4). Must fail.
- **T016** `[x]` [P] Write `packages/plugins/runner-rivet/test/rivet-manifest.test.ts` — the Rivet manifest declares `provides:['ever.durable-execution']`, `category:'runner'`, `kind:'provider'`, `selectionKey:'runner'`, `selectionId:'rivet'`, and `needs.secrets:['RIVET_TOKEN']` (the bearer credential BY NAME, ONLY) + `needs.net:[endpoint host]` with the NON-SECRET endpoint as a `net` host / `ever.yml` option (NOT a secret); readable WITHOUT executing the plugin (FR-007/FR-008/NFR-004/NFR-006/NFR-009, acceptance #8, R1/R2). Must fail.
- **T017** `[x]` [P] Write `packages/plugins/runner-rivet/test/rivet-mapping.test.ts` — using a FAKE RivetKit (`RivetActorSurface`), assert `start`/`status`/`attach`/`end` map onto `getOrCreate+connect` / `state` / the WS stream / `terminate`; `attach` returns a `DurableChannel` (a byte/event pipe), NOT a raw relay URL; Rivet is OPT-IN (absent/unselected ⇒ `process` wins); a blank `RIVET_TOKEN` ⇒ absent, the non-secret endpoint comes from `ever.yml` config (not a secret) (FR-007/NFR-005/NFR-006, R3/R4/R5/R6). Must fail.
- **T018** `[ ]` **DEFERRED (never created as a standalone file).** No `packages/core/test/durable-035-orthogonal.test.ts`. The FR-009 orthogonality (055 declares no `sessions`/`schedules` facet; a hosted 035 session/schedule is a `kind:'task'` job; `AgentRuntimeRef` vs `DurableExecutionProviderRef` are distinct tokens) holds by construction — `DurableExecutionProvider` has no session/schedule members and `durable-token.test.ts` asserts the two refs are distinct — but there is no direct type-level orthogonality assertion. Recommended add: a small `durable-035-orthogonal.test.ts`. (FR-009, acceptance #10, INV-7).
> **DEFERRED (T019/T033 — the "Durable runner" 048 status page).** 048 DID ship in this program, so
> the conditional gate is satisfied — yet the status page was NOT built. It is a `MAY` (FR-013), not a
> violation, but the omission is recorded honestly here rather than left implicit: `@ever-zero/core`'s
> `DurableRunnerStatus` / `DURABLE_STATUS_EMPTY_TEXT` (`packages/core/src/durable/durable-status.ts`)
> and `DurableRegistry.runnerStatus()` are shipped but currently have NO page consumer, so acceptance
> scenario #12 has no coverage. This is intentionally deferred alongside the broader 055 in-repo
> consumer deferral above (the page's value is realized once a real caller drives the durable seam —
> the hosted platform's wrap). To un-defer: add `packages/plugins/ui/src/render/durable-status-page.ts`
> (nav `{ group:'Project', label:'Durable runner' }`, tier `'cached'`,
> `PageContext.resolve(DurableExecutionProviderRef)`, `DURABLE_STATUS_EMPTY_TEXT` empty state)
> contributed via `UiSurfacePoint` like `sandbox-page.ts`, plus the T019 test.

- **T019** [P] *(CONDITIONAL — gated on feature 048 being present; DEFERRED even though 048 shipped, see the note directly above; the page is a `MAY`-contributed surface per FR-013/spec "Out of Scope", so this test ships RED only when the `@ever-zero/plugin-ui` 048 surface exists, and is skipped otherwise — it is NOT a mandatory deliverable of the core seam.)* Write the 048-page test `packages/plugins/ui/test/durable-status-page.test.ts` — the "Durable runner" `DashboardPage` (`tier:'cached'`) resolves the active provider via `PageContext.resolve(DurableExecutionProviderRef)` and renders a value-free `DurableRunnerStatus` (runner + kinds + creds-free flag) using only existing + 048-added kinds (`nav`/`table`/`key-value`/`log-stream`/`metric`; the page uses the `nav`/`key-value`/`table` subset); when `ctx.resolve(...)` is `undefined` it renders 048's honest empty state (`table.emptyText`), never a hard error and never a secret (FR-013, acceptance #12, 048 FR-012/FR-032). Must fail when 048 is present.

## Phase C — Core implementation

- **T020** `[x]` Implement the `DurableExecutionProvider` contract in `packages/core/src/durable/durable-execution.ts` — `runner`, `kinds`, `start`/`status`/`attach`/`end`, `DurableJobSpec`/`DurableJobHandle`, the `DurableJobKind`/`DurableRunnerToken` unions; vendor-agnostic, no backend edge (FR-001/FR-002/FR-003/FR-004/NFR-005). Makes T007/T010 green.
- **T021** `[x]` [P] Implement the channel in `packages/core/src/durable/durable-channel.ts` — `DurableChannel` (`send`/`onMessage`/`onClose` + optional `publishUrl`) + `DurableMessage` (`bytes`/`event`); NO relay URL in the core except `publishUrl` (FR-007/NFR-001). Makes T008 green.
- **T022** `[x]` [P] Implement `DurableRunnerStatus` in `packages/core/src/durable/durable-status.ts` — the value-free status model for the 048 page; carries no secret (FR-013/NFR-006). Makes part of T019 green.
- **T023** `[x]` Mint the token in `packages/plugin/src/tokens.ts` — `DurableExecutionProviderRef = defineToken<DurableExecutionProvider>('ever.durable-execution')`, ALONGSIDE the existing `AgentRuntimeRef`/`DeployTargetRef` (additive — FR-001/FR-012). Update `packages/core/src/index.ts` to re-export the durable contract + types. Makes T011 green.
- **T024** `[x]` Implement the `DEFAULT_DURABLE_RUNNER` constant + the product-neutral `isOptInDurableRunner(token)` helper (a token is opt-in iff it is not the NATIVE default) in `packages/core/src/durable/durable-execution.ts` — `process` is the creds-free default and is NEVER opt-in; the core enumerates NO product token (the named opt-in tokens live ONLY in their scoped integration sections) (FR-006/NFR-005, INV-2). Makes the default-constants half of T012/T015 green.

## Phase D — Integration

- **T025** `[x]` Implement the creds-free `process` provider in `packages/runtime/src/durable/process-runner.ts` — lift the platform `runner-process` semantics: `start`/`status`/`attach`/`end` IN-PROCESS for each `kind`; `attach` returns an in-process `DurableChannel` pipe (`publishUrl` undefined); content-free `status`; zero credentials (FR-006/NFR-001/NFR-004). Makes T015 green.
- **T026** `[x]` Implement the boot-time resolution in `packages/kernel/src/lifecycle/resolve-durable.ts` — resolve `DurableExecutionProviderRef` ONCE at the kernel `resolve` phase: the creds-free `process` default when no `runner:` is selected; the selected provider when present; exactly one winner (conflict ⇒ clear error); selected-but-missing ⇒ **fail loud**, no silent fallback (FR-001/FR-005/FR-006/FR-014, CL-1). Makes the resolution half of T012 green.
- **T027** `[x]` Implement the durable registry in `packages/kernel/src/registry/durable-registry.ts` — hold the single winning provider and expose `start`/`status`/`attach`/`end`; the request path never re-decides (FR-005/NFR-008). Makes the registry/one-winner half of T012 green.
- **T028** `[x]` Implement least-privilege `needs` granting for durable providers in the kernel path (extend `resolve-durable.ts` + the secrets boundary) — grant exactly the declared `{ net, secrets }`; resolve the credential by name; blank ⇒ absent (FR-011/NFR-006). Makes T013 green.
- **T029** `[x]` Implement the durable-vs-request-boundary discipline in `packages/kernel/src/registry/durable-registry.ts` (+ `process-runner.ts`) — a handle reports `running`/`starting` across a request/HTTP timeout; `ended` only on explicit `end` or a real terminal state (NFR-007). Makes T014 green.
- **T030** `[x]` Implement the Rivet provider in `packages/plugins/runner-rivet/src/rivet-provider.ts` + the WS-stream→channel adapter in `src/rivet-channel.ts` (`adaptRivetConnectionToChannel`) — `start`→`getOrCreate+connect`, `status`→`state`, `attach`→the WS stream as a `DurableChannel`, `end`→`terminate`; the RivetKit surface loaded structurally (typechecks with the SDK absent); the secret `RIVET_TOKEN` resolved by name (blank ⇒ absent), the NON-SECRET endpoint read from the `ever.yml` `runners.rivet.endpoint` option / `net` host (not a secret) (FR-007/FR-008/NFR-005/NFR-006). Makes T017 green.
- **T031** `[x]` Wire the Rivet plugin manifest + `definePlugin` in `packages/plugins/runner-rivet/src/plugin.ts` — `provides[DurableExecutionProviderRef] = rivetProvider`; the `ever` manifest block (`provides`/`category`/`kind`/`selectionKey`/`selectionId`/`kinds`/`needs`) readable without execution (FR-007/FR-008/NFR-009). Makes T016 green.
- **T032** `[x]` Implement the 035-orthogonality guard — confirm 055 declares no `sessions`/`schedules` facet and that a hosted 035 session/schedule is expressible ONLY as a `kind:'task'` job (a small adapter in `packages/core/src/durable/durable-execution.ts` doc + a type-level assertion) (FR-009). Makes T018 green.
- **T033** `[ ]` **DEFERRED (pairs with the deferred T019 — the "Durable runner" 048 status page was NOT built).** Although 048 shipped (the conditional gate is satisfied), the page is a `MAY` (FR-013) and was intentionally not built alongside the broader 055 in-repo-consumer deferral; `@ever-zero/core`'s `DurableRunnerStatus`/`DURABLE_STATUS_EMPTY_TEXT` + `DurableRegistry.runnerStatus()` are shipped but have no page consumer, so acceptance #12 has no coverage. To un-defer, implement the "Durable runner" status page in `packages/plugins/ui/src/render/durable-status-page.ts` — a `DashboardPage` (`tier:'cached'`) contributed via 048's `UiSurfacePoint` with `nav { group:'Project', label:'Durable runner' }`; resolves `DurableExecutionProviderRef` via `PageContext.resolve` / `PageDataResolver`; renders `DurableRunnerStatus` (value-free, using only the `nav`/`key-value`/`table` subset of 048's kinds) or 048's `table.emptyText` honest empty state when unbound (FR-013, 048 FR-012/FR-032). Makes the conditional T019 green.

## Phase E — Polish

- **T034** `[x]` [P] Add the `quickstart.md` walkthrough as an executable smoke (where creds-free): drive the `process` default through `start`/`attach`/`send`/`onMessage`/`end` for `console`/`rebake`/`task` over the in-process channel; assert zero credentials needed (quickstart steps 1–3; FR-006). *(Covered by `packages/runtime/test/process-runner.test.ts` + `local-durable-driver.test.ts`.)*
- **T035** `[x]` [P] Document the platform-consume picture in `packages/plugins/runner-rivet/README.md` : the platform `ConsoleRunner` becomes a `kind:'console'` `DurableExecutionProvider`; the platform `relayUrl` binds via `DurableChannel.publishUrl` (FR-012; NFR-001/NFR-002). *(The platform code change itself is Out of Scope — the hosted platform.)*
- **T036** `[x]` [P] Update every touched package README (`@ever-zero/core`, `@ever-zero/plugin`, `@ever-zero/kernel`, `@ever-zero/runtime`, `@ever-zero/plugin-runner-rivet`, `@ever-zero/plugin-runner-temporal`, `@ever-zero/plugin-ui`) to mention the new durable seam, the creds-free `process` default, and the `runner:` selection (project rule: every package has a README; keep it current). *(The `@ever-zero/plugin-runner-temporal` README is the relay-binding/Signals OSS opt-in entry fed by T039–T044.)*
- **T037** `[x]` [P] Record the six `[NEEDS CLARIFICATION]` items (CL-1…CL-6) as tracked TODOs at their decision sites (`resolve-durable.ts` for CL-1, the secrets boundary for CL-2, `process-runner.ts`/`durable-registry.ts` for CL-3/CL-4, the Rivet/AgentOS sections for CL-5, the status page `emptyText` for CL-6) and route them to Governance (spec Clarifications).
- **T038** `[x]` Run `pnpm build`, `pnpm typecheck`, `pnpm test` from the root; confirm green and that the seam is additive (existing token/seam tests unchanged) — the COMPLETENESS-PROGRAM REAL-tested bar (no mocks of the kernel).

## Phase A/B/C/D — Temporal provider (`@ever-zero/plugin-runner-temporal`, SHIPPED parallel to Rivet)

> Mirrors the Rivet tasks (T005 scaffold / T016 manifest test / T017 mapping test / T030 provider impl /
> T031 plugin wiring) for the new `@ever-zero/plugin-runner-temporal` package. Contract source:
> `contracts/runner-temporal.ts` (FR-007a/FR-008). Temporal is MIT OSS but OPT-IN (NFR-005); the
> credential is BY NAME (`TEMPORAL_API_KEY` / mTLS key NAME(s)); the address/namespace/taskQueue are
> non-secret `ever.yml` config; the channel's byte transport BINDS TO THE PLATFORM RELAY (the KEY NUANCE)
> + Signals for stdin — proven against a FAKE `@temporalio/client` surface so it typechecks/tests with
> the SDK absent.

### Phase A — Setup

- **T039** `[x]` [P] Add the Temporal plugin scaffolding `packages/plugins/runner-temporal/` (`package.json` `@ever-zero/plugin-runner-temporal` carrying `publishConfig.access: "restricted"` — scoped, non-public, like every `@ever-zero/*` package, so `release.yml`'s private-scope guard passes and auto-publish includes it; NOT the npm `private: true` field; `tsconfig.json` extending `../../../tsconfig.base.json`, `src/plugin.ts` + `src/temporal-provider.ts` + `src/temporal-channel.ts` stubs, the `ever` manifest block) so the Temporal tests compile and fail (FR-007a/FR-008/NFR-004). Mirrors T005 (Rivet).

### Phase B — Tests first (TDD, written to FAIL)

- **T040** `[x]` [P] Write `packages/plugins/runner-temporal/test/temporal-manifest.test.ts` — the Temporal manifest declares `provides:['ever.durable-execution']`, `category:'runner'`, `kind:'provider'`, `selectionKey:'runner'`, `selectionId:'temporal'`, and `needs.secrets:['TEMPORAL_API_KEY']` (the connection credential BY NAME, ONLY — or the mTLS key NAME(s) for self-host-with-TLS) + `needs.net:[<Temporal address host>]` with the NON-SECRET address/namespace/taskQueue as `net` host / `ever.yml` options (NOT secrets); readable WITHOUT executing the plugin (FR-007a/FR-008/NFR-004/NFR-006/NFR-009, acceptance #13, T1/T2). Must fail. Mirrors T016 (Rivet).
- **T041** `[x]` [P] Write `packages/plugins/runner-temporal/test/temporal-mapping.test.ts` — using a FAKE `@temporalio/client` (`TemporalClientSurface`/`TemporalWorkflowHandle`), assert `start`/`status`/`attach`/`end` map onto `workflow.start` / `describe` / the relay-bound channel + Signals / `terminate|cancel`; `attach` returns a `DurableChannel` whose byte transport is BOUND TO THE PLATFORM RELAY (`publishUrl` = the relay publish endpoint) and whose uplink `send` rides `handle.signal('input', …)`, NOT a raw relay URL field; Temporal is OPT-IN (absent/unselected ⇒ `process` wins); a blank `TEMPORAL_API_KEY` ⇒ absent, the non-secret address/namespace come from `ever.yml` config (not a secret); the `TemporalClientSurface` typechecks with `@temporalio/*` ABSENT (the structural-surface-without-SDK check) (FR-007a/NFR-001/NFR-005/NFR-006, T3/T4/T5/T6). Must fail. Mirrors T017 (Rivet).

### Phase C/D — Implementation + integration

- **T042** `[x]` Implement the Temporal provider in `packages/plugins/runner-temporal/src/temporal-provider.ts` — `start`→`client.workflow.start(jobWorkflow, { taskQueue, workflowId, args:[spec] })`, `status`→`handle.describe()`→`WorkflowExecutionStatus`→`DurableJobState`, `attach`→the relay-bound `DurableChannel` (delegates to `adaptTemporalToChannel`), `end`→`handle.terminate(reason)`|`handle.cancel()`; the `@temporalio/client` surface loaded structurally (typechecks with the SDK absent); the credential (`TEMPORAL_API_KEY`/mTLS key NAME) resolved by name (blank ⇒ absent), the NON-SECRET address/namespace/taskQueue read from the `ever.yml` `runners.temporal.{address,namespace,taskQueue}` options / `net` host (not a secret) (FR-007a/FR-008/NFR-005/NFR-006). Makes the provider/mapping half of T041 green.
- **T043** `[x]` Implement the relay-binding channel adapter in `packages/plugins/runner-temporal/src/temporal-channel.ts` (`adaptTemporalToChannel(id, handle, relayPublishUrl)`) — the KEY NUANCE: bind the channel's downlink byte transport to the platform relay (`DurableChannel.publishUrl = relayPublishUrl`, the Worker→relay publish leg), route uplink `send` to Temporal SIGNALS (`handle.signal('input', data)`) and/or the relay, fire `onClose` from the Workflow Execution terminal status; the channel NEVER executes received bytes (output stays `Untrusted` until §58) (FR-007a/FR-011/NFR-001, T4/T6). Makes the channel half of T041 green.
- **T044** `[x]` Wire the Temporal plugin manifest + `definePlugin` in `packages/plugins/runner-temporal/src/plugin.ts` — `provides[DurableExecutionProviderRef] = temporalProvider`; the `ever` manifest block (`provides`/`category`/`kind`/`selectionKey`/`selectionId`/`kinds`/`needs`) readable without execution (FR-007a/FR-008/NFR-009). Makes T040 green.

## Dependencies

- Phase A (T001–T006) precedes everything.
- Phase B (T007–T019) is written RED before Phase C/D; each Core/Integration task names the test it greens.
- T020/T021/T022 (core types) precede T023 (token) and T024 (default constants).
- T024 precedes T025 (`process` provider) and T026 (resolution).
- T025/T026/T027 precede T028 (needs), T029 (boundary), T030/T031 (Rivet), T033 (page).
- T020–T033 precede the Phase E polish; T038 is last.
- The Temporal provider tasks mirror the Rivet ones: T039 (scaffold) precedes T040/T041 (RED tests); T020–T024 (core types + token + default constants) precede T042–T044; T042 (provider) + T043 (relay channel) make T041 green, T044 (plugin manifest) makes T040 green; T039–T044 precede the Phase E polish (and feed T036's README list); T038 is last.

## Parallel Execution Examples — Temporal provider

- **Phase B (Temporal, RED, different files):** T040 and T041 in parallel after T039.
- **Phase C/D (Temporal):** T042 (provider) parallel with T043 (relay channel) once T020–T024 land; T044 after.
- **Cross-provider:** the Temporal tasks (T039–T044) run parallel with the Rivet tasks (T005/T016/T017/T030/T031) and the 048 page (T033) — different packages, no shared state.

## Parallel Execution Examples

- **Phase B (all RED, different files):** T007, T008, T009, T010, T011, T012, T013, T014, T015, T016, T017, T018, T019 in parallel.
- **Core types:** T021 and T022 in parallel after T020.
- **Integration backends:** T030+T031 (Rivet) parallel with T033 (the 048 page) once T025–T027 land.
- **Polish:** T034, T035, T036, T037 in parallel before T038.
