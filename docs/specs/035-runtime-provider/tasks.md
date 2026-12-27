# Tasks: Runtime Provider seam (`AgentRuntimeRef`)

**Plan**: ./plan.md · **Spec**: ./spec.md · **Contracts**: ./contracts/

> Scope: mint the new **core runtime seam** `AgentRuntimeRef` / `RuntimeProviderRef` — the
> vendor-agnostic `RuntimeProvider` contract + token in `@ever-zero/core`, the selection-token
> re-export in `@ever-zero/plugin`, the resolve-once-at-boot path in `@ever-zero/kernel`, the
> request-path-facet consumption in `@ever-zero/runtime`, and the **native Ever Zero runtime** as the
> always-present default (its request-path facet is the existing default `AgentProvider`, 007).
> `AgentProvider` (002/007) is re-framed as the runtime's request-path facet and is otherwise
> UNCHANGED. Out of scope and owned by other features: the concrete guest-runtime plugins (each
> PROVIDES this seam, incl. the Flue plugin), the materialization engine
> (`MaterializationProviderRef` — this feature only defines the hand-off), `ProjectLayoutRef`,
> native inbound channels (`ChannelProviderRef`), the §58 policy gate internals (016), the cache
> tiers (003/012), and the `0` runtime verbs / client SDK / compliance engine.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in
> parallel (different files, no shared state); every task names the concrete file path it
> touches. Order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core →
> Integration → Polish.
> **TDD rule:** every test file is authored to FAIL before its implementation begins (committed
> red); the corresponding Core/Integration task makes it green. The kernel boot is REAL (not
> mocked); a small FAKE guest runtime exercises swap/capabilities without depending on any real
> guest plugin (plan "Testing").

---

## Phase A — Setup

- **T001** Add the spec contracts so tests and impl share one source: `docs/specs/035-runtime-provider/contracts/runtime-provider.ts` (the `RuntimeProvider` contract — lifecycle + `requestFacet` + sessions/channels/schedules facets + capabilities), `contracts/tokens.ts` (`AgentRuntimeRef = defineToken<RuntimeProvider>('ever.runtime')`), `contracts/runtime-capabilities.schema.json`, and `contracts/ever-config.runtime.schema.json` (FR-001/FR-013/FR-016).
- **T002** [P] Add `packages/core/src/runtime/` directory scaffolding — empty `runtime-provider.ts`, `capabilities.ts`, `session.ts` stubs that export the contract/types so Phase B tests in `@ever-zero/core` compile and fail (plan "Project Structure"; FR-001/FR-005/FR-013).
- **T003** [P] Add the kernel scaffolding `packages/kernel/src/lifecycle/resolve-runtime.ts` and `packages/kernel/src/registry/runtime-registry.ts` as stubs so `@ever-zero/kernel` Phase B tests compile and fail (FR-004/FR-009/FR-010).
- **T004** [P] Add the native-runtime package scaffolding `packages/plugins/runtime-native/` (`package.json` `@ever-zero/runtime-native` private/`restricted`, `tsconfig.json` extending `../../../tsconfig.base.json`, `src/plugin.ts` + `src/native-runtime.ts` stubs) so the default-runtime tests compile and fail (FR-002/FR-010/NFR-004). *(Placement note: per plan, the native runtime MAY instead be registered by the default plugin set inside `@ever-zero/runtime`; if so, scaffold there.)*
- **T005** [P] Add the shared test fixtures `packages/core/test/fixtures/runtime.ts` — a FAKE guest `RuntimeProvider` (declares custom capabilities + a stub `requestFacet`), a fake `AgentProvider` request-path facet, a recording span sink, a by-name `fakeSecret` handle, and a `fakeRuntimeSelection` (`runtime:` token + options) reused across the core/kernel/runtime suites (plan "Testing").

## Phase B — Tests first (TDD, written to FAIL)

- **T006** [P] Write `packages/core/test/runtime-provider.contract.test.ts` — assert a value structurally satisfies the `RuntimeProvider` contract from `contracts/runtime-provider.ts`: it exposes the lifecycle (`boot`/`attach`/`teardown`), a `requestFacet()` returning an `AgentProvider`-shaped capability, and a `capabilities` descriptor; prove no guest-runtime/vendor type leaks across the contract (FR-001/FR-002/NFR-005, acceptance #1/#2). Must fail.
- **T007** [P] Write `packages/core/test/capabilities.test.ts` — a runtime reports which facets it provides; an unsupported facet (e.g. channels on a request-only runtime) surfaces as a typed "not provided," never faked/undefined-thrown (FR-013, acceptance #6, edge case "unsupported capability"). Must fail.
- **T008** [P] Write `packages/core/test/runtime-untrusted.test.ts` — render `Output` obtained through any runtime's request-path facet is `Untrusted<…>`; the seam exposes no API that marks runtime output trusted or bypasses the gate (FR-014, Principle 6, acceptance #9, edge case "fact-like output"). Must fail.
- **T009** [P] Write `packages/core/test/runtime-tokens.test.ts` — `AgentRuntimeRef` is minted via `defineToken<RuntimeProvider>('ever.runtime')`, is phantom-typed like the existing refs, and is **additive**: `AgentProviderRef`/`GroundingProviderRef`/`DecodeBackendRef` still exist and are unchanged (FR-001/FR-015). Must fail.
- **T010** [P] Write `packages/plugin/test/runtime-token.test.ts` — the runtime selection token is re-exported for `ever.yml` selection the same way `ever.agent` et al. are, resolves through the declarative-selection surface, and adds nothing-removing to the existing token set (FR-004/FR-016/FR-015). Must fail.
- **T011** [P] Write `packages/kernel/test/runtime-resolve.test.ts` — with **no** `runtime:` selection the **native** runtime wins as default; with a `runtime:` token selected the FAKE guest runtime wins and native steps aside; exactly **one** winner (two selections ⇒ a clear conflict error); a selected-but-**missing** runtime **fails loud** (actionable, token-named) and does NOT silently fall back; the runtime is resolved **once at boot** (FR-004/FR-009/FR-010, §75.3, acceptance #1/#3, edge cases). Must fail.
- **T012** [P] Write `packages/kernel/test/runtime-needs.test.ts` — a runtime plugin's least-privilege `needs { net, secrets, fs }` are granted exactly; the credential is resolved **by name** through the secrets boundary (never read from `ever.yml`); a blank/whitespace credential is treated as **absent** (fail loud / pending), never sent as an empty token (FR-011/NFR-002, acceptance #4, edge case "missing secret"). Must fail.
- **T013** [P] Write `packages/runtime/test/runtime-facet.test.ts` — the request pipeline obtains its request-path facet (`AgentProvider`) **from the active runtime**; with the native runtime active the synthesis hot path is byte-identical to today (no added per-request resolution/indirection) (FR-003/NFR-001, acceptance #2/#8). Must fail.
- **T014** [P] Write `packages/plugins/runtime-native/test/native-default.test.ts` — the native runtime provides `AgentRuntimeRef`, wins with no selection, its `requestFacet()` returns the **existing default `AgentProvider`** (007) unchanged, and its capabilities honestly report `sessions/channels/schedules` **absent** today (FR-002/FR-010/FR-013/NFR-004, acceptance #1/#2). Must fail.
- **T015** [P] Write `packages/core/test/session.test.ts` — a runtime that declares `durable` sessions exposes `openSession`/`resumeSession`/`closeSession` as first-class handles that can span turns, and per-turn `generate`/`stream` rides inside a session; a runtime that does not support sessions reports the capability absent rather than faking one (FR-005/FR-013, acceptance #5, edge cases). Must fail.
- **T016** [P] Write `packages/core/test/artifacts-handoff.test.ts` — a code-shaped runtime declares a `RequiredArtifactsManifest`; when materialization is not enabled the seam reports a typed **pending** status (which artifacts, which target) and does NOT fabricate artifacts or require code in the data repo (FR-008/CON-002, Principle 1, acceptance #7, edge case "needs code but materialization off"). Must fail.

## Phase C — Core implementation

- **T017** Implement the `RuntimeProvider` contract in `packages/core/src/runtime/runtime-provider.ts` — the lifecycle (`boot`/`attach`/`teardown`), `requestFacet(): AgentProvider` (the request-path facet, mapping to the existing 002/007 contract), the optional `sessions`/`channels`/`schedules` facets, and the `capabilities` descriptor; vendor/runtime-agnostic, no guest edge (FR-001/FR-002/FR-005/NFR-005). Makes T006 green.
- **T018** [P] Implement the honest capabilities descriptor in `packages/core/src/runtime/capabilities.ts` — `RuntimeCapabilities` (request always; sessions/channels/schedules optional, each provided/not-provided with detail); an unsupported facet is a typed "not provided" (FR-013). Makes T007 green.
- **T019** [P] Implement the session lifecycle types in `packages/core/src/runtime/session.ts` — `Session` handle (`open`/`resume`/`close`, `durable: boolean`); seam declares lifecycle + durability only, leaving resume/ACL semantics to the runtime (FR-005, NFR-008; CL-2 noted). Makes T015 green.
- **T020** Mint the token in `packages/core/src/tokens.ts` — `AgentRuntimeRef = defineToken<RuntimeProvider>('ever.runtime')` (alias `RuntimeProviderRef`), ALONGSIDE the existing `AgentProviderRef`/`GroundingProviderRef`/`DecodeBackendRef` (additive — FR-001/FR-015; CL-5 token-name TODO). Update `packages/core/src/index.ts` to re-export the runtime contract + token. Makes T009 green.
- **T021** Define the materialization hand-off types in `packages/core/src/runtime/runtime-provider.ts` (or a sibling `artifacts.ts`) — `RequiredArtifactsManifest` + `RuntimeArtifactStatus` (typed pending), defining ONLY the hand-off; no generation here (FR-008/CON-002, Principle 1). Makes T016 green.
- **T022** Re-export the runtime selection token in `packages/plugin/src/tokens.ts` for `ever.yml` selection (matching the `ever.agent` et al. pattern), additive to the existing token set (FR-004/FR-016/FR-015). Makes T010 green.
- **T023** Implement the boot-time resolution in `packages/kernel/src/lifecycle/resolve-runtime.ts` — resolve `AgentRuntimeRef` **once** at the kernel `resolve` phase: native default when no `runtime:` is selected; the selected runtime when present; exactly one winner (conflict ⇒ clear error); selected-but-missing ⇒ **fail loud**, no silent fallback (FR-004/FR-009/FR-010, §75.3; CL-3 working decision). Makes the resolution half of T011 green.
- **T024** Implement the runtime registry in `packages/kernel/src/registry/runtime-registry.ts` — hold the single winning runtime and expose its request-path facet to the runtime pipeline; the request path never re-decides (FR-003/FR-009/FR-010). Makes the registry/one-winner half of T011 green.
- **T025** Implement least-privilege `needs` granting for runtimes in the kernel path (extend `resolve-runtime.ts` + the secrets boundary) — grant exactly the declared `{ net, secrets, fs }`; resolve the credential by name; blank ⇒ absent (FR-011/NFR-002). Makes T012 green.
- **T026** Implement the native Ever Zero runtime in `packages/plugins/runtime-native/src/native-runtime.ts` + `src/plugin.ts` — `NativeEverRuntime` provides `AgentRuntimeRef`; `boot`/`attach`/`teardown` are no-op-safe + idempotent; `requestFacet()` returns the existing default `AgentProvider` (007) UNCHANGED; capabilities honestly report sessions/channels/schedules absent today; registered through the default plugin set (FR-002/FR-010/FR-013/NFR-001/NFR-004/NFR-008). Makes T014 green.

## Phase D — Integration

- **T027** Wire `@ever-zero/runtime` to obtain its request-path facet from the active runtime — update `packages/runtime/src/providers.ts` and `packages/runtime/src/handle.ts` so the cache-miss synthesis path calls the runtime-supplied `AgentProvider` (via the kernel registry) instead of resolving an `AgentProvider` independently; byte-identical hot path for the native default (FR-003/NFR-001, Principle 4). Makes T013 green.
- **T028** Wire runtime selection through the kernel's declarative-selection waterfall — the `runtime:` `ever.yml` token reaches `resolve-runtime.ts` as one more `providers` entry (the kernel never opens `ever.yml` itself); options block threaded to the runtime at boot (FR-016, Principle 1/9). Updates the kernel select/resolve path.
- **T029** Wire the `Untrusted` invariant end-to-end — confirm render `Output` flowing from the active runtime through `@ever-zero/runtime` stays `Untrusted<…>` until the §58 gate (016) clears it; the seam adds no trusted/bypass path (FR-014, Principle 6). Makes T008 green at the integration boundary; updates `packages/runtime/src/handle.ts` only if needed (no new trusted path).
- **T030** Wire runtime observability — record which runtime is active + boot/teardown + the request-path subtree against the host `SpanSink` (consistent with 007), nested under the pipeline's structural spans (FR-012). Updates `packages/kernel/src/lifecycle/resolve-runtime.ts` + `packages/runtime/src/handle.ts`.
- **T031** Prove the swap seam end-to-end — selecting a different `AgentRuntimeRef` token in `ever.yml` replaces the native runtime with **no edit** to `@ever-zero/core`, `@ever-zero/kernel`, `@ever-zero/runtime`, or any other plugin; the FAKE guest runtime from fixtures wins and serves the request path (FR-004/FR-010/NFR-003, acceptance #3). Add `packages/kernel/test/runtime-swap.test.ts`.
- **T032** Workspace wiring so everything builds + tests from the repo root — `@ever-zero/runtime-native` resolves and its workspace deps on `@ever-zero/core`/`@ever-zero/plugin` (and the default `AgentProvider` from 007) link; the new `packages/core/src/runtime/*` is exported; `pnpm build`/`typecheck`/`test` stay green across `packages/*` and `packages/plugins/*`.

## Phase E — Polish

- **T033** [P] Author `packages/plugins/runtime-native/README.md` from `quickstart.md` — what the native default provides, the `AgentRuntimeRef` seam, "one wins per environment / resolved once at boot / swap, never fork the core (Principle 8)", and the honest-capabilities posture (FR-002/FR-010/FR-013). Docs-only.
- **T034** [P] Add the runtime concept doc `docs/concepts/runtimes.md` (YAML frontmatter, `sidebar_position`) — describe runtimes GENERICALLY: the native runtime is the default; additional runtimes are opt-in plugins selected by token in `ever.yml`; lifecycle/sessions/channels/schedules; `AgentProvider` is the request-path facet. No product names (NATIVE phrasing). Docs-only.
- **T035** [P] Boot-once / no-re-resolution guard — assert the runtime is resolved once at boot and the request path never re-decides it (extend `packages/kernel/test/runtime-resolve.test.ts` or add `packages/runtime/test/boot-once.test.ts`) (FR-009/NFR-001, §75.3).
- **T036** [P] No-vendor-leak / core-purity guard — assert `@ever-zero/core`'s `RuntimeProvider` contract imports no guest-runtime/vendor type and `@ever-zero/core` depends on no runtime plugin (add `packages/core/test/runtime-no-vendor-leak.test.ts`) (NFR-005, Principle 8).
- **T037** [P] Additive-surface guard — assert minting `AgentRuntimeRef` removed/renamed nothing: existing tokens, the `AgentProvider` contract, and a plugin that provides ONLY `AgentProvider` still work (adapted by the native runtime as host) (FR-002/FR-015). Extend `packages/core/test/runtime-tokens.test.ts`.
- **T038** [P] Record the open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites, each linked to `research.md`: capabilities-descriptor shape (`packages/core/src/runtime/capabilities.ts`, CL-1), durable-session contract depth (`packages/core/src/runtime/session.ts`, CL-2), missing-runtime fail-vs-fallback (`packages/kernel/src/lifecycle/resolve-runtime.ts`, CL-3), channels/schedules bridge ownership (`packages/core/src/runtime/runtime-provider.ts`, CL-4), token naming (`packages/core/src/tokens.ts`, CL-5).

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T005 precede Phase B and C. The FAKE-runtime fixtures (T005) gate the kernel/runtime swap + facet tests.
- **TDD ordering:** every Phase B test (T006–T016) is authored *red* before its Phase C/D counterpart: T006→T017, T007→T018, T015→T019, T009→T020, T016→T021, T010→T022, T011→T023+T024, T012→T025, T014→T026, T013→T027, T008→T029.
- **Contract first:** T017 (the `RuntimeProvider` contract) + T020 (the token) block every other Core module and the native runtime (T018–T026).
- **Core chain:** T017/T018/T019/T021 (core types) → T020 (token) → T022 (plugin re-export) → T023+T024 (kernel resolve+registry) → T025 (needs) → T026 (native runtime).
- **Integration after core:** T027 (runtime facet) depends on T024+T026; T028 (selection waterfall) on T023; T029 (`Untrusted`) on T017+T027; T030 (observability) on T023+T027; T031 (swap) on T026+T024; T032 (workspace wiring) once `src/` compiles (after T026).
- **Polish last:** T033–T038 depend on a green Phase C/D (the modules they document/guard must exist).

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 contracts exist):**
```
T002 [P]  packages/core/src/runtime/* stubs
T003 [P]  packages/kernel/src/{lifecycle/resolve-runtime,registry/runtime-registry}.ts stubs
T004 [P]  packages/plugins/runtime-native/ scaffolding
T005 [P]  packages/core/test/fixtures/runtime.ts (fake guest runtime + facet + selection)
```

**Batch 2 — Tests-first, written red in parallel (after T002–T005):**
```
T006 [P]  packages/core/test/runtime-provider.contract.test.ts
T007 [P]  packages/core/test/capabilities.test.ts
T008 [P]  packages/core/test/runtime-untrusted.test.ts
T009 [P]  packages/core/test/runtime-tokens.test.ts
T010 [P]  packages/plugin/test/runtime-token.test.ts
T011 [P]  packages/kernel/test/runtime-resolve.test.ts
T012 [P]  packages/kernel/test/runtime-needs.test.ts
T013 [P]  packages/runtime/test/runtime-facet.test.ts
T014 [P]  packages/plugins/runtime-native/test/native-default.test.ts
T015 [P]  packages/core/test/session.test.ts
T016 [P]  packages/core/test/artifacts-handoff.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins.

**Batch 3 — Independent core modules (after T017 contract + T020 token):**
```
T018 [P]  packages/core/src/runtime/capabilities.ts
T019 [P]  packages/core/src/runtime/session.ts
T021 [P]  packages/core/src/runtime/artifacts (RequiredArtifactsManifest / RuntimeArtifactStatus)
```
No shared file; they converge at the kernel (T023/T024) → the native runtime (T026).

**Batch 4 — Polish (after Phase C/D green):**
```
T033 [P]  packages/plugins/runtime-native/README.md
T034 [P]  docs/concepts/runtimes.md
T035 [P]  boot-once guard
T036 [P]  core no-vendor-leak guard
T037 [P]  additive-surface guard
T038 [P]  NEEDS-CLARIFICATION TODOs (CL-1…CL-5)
```
