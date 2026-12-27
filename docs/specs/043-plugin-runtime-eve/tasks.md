# Tasks: Runtime provider — Eve (`@ever-zero/plugin-runtime-eve`)

**Plan**: ./plan.md · **Spec**: ./spec.md · **Contracts**: ./contracts/

> Scope: build the **opt-in plugin** `packages/plugins/plugin-runtime-eve` (`@ever-zero/plugin-runtime-eve`)
> that **PROVIDES** the `AgentRuntimeRef`/`RuntimeProviderRef` seam (035) by integrating **Eve**
> (Vercel's Apache-2.0 durable-agent framework) as an Ever Zero runtime through Eve's **public surface
> only** — the `eve` CLI, the `eve/client` package, and the stable `/eve/v1` protocol — never
> vendoring, forking, copying, or reimplementing Eve's internals. The plugin declares an Eve
> **required-artifacts manifest** for the materialization layer (037), supervises/attaches an Eve
> service in three run modes (subprocess / attach / remote), and adapts it into the
> runtime facets (request-path `AgentProvider` over `eve/client`, durable sessions, channels
> bridged onto `ChannelProviderRef` (038), schedules). Out of scope and owned by other features:
> the seam itself (035), the generation engine (037 — this plugin declares the manifest + reload
> wiring only), the layout seam (036), the channels seam (038), the §58 policy gate (016), the cache
> tiers (003/012), the Flue plugin (ever#66), export adapters, compliance, the client SDK (040), and
> the `0` runtime verbs. The native runtime stays the zero-config default (OSS-only-default); Eve
> loads only when `runtime: eve` is selected.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in
> parallel (different files, no shared state); every task names the concrete file path it touches.
> Order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core → Integration →
> Polish.
> **TDD rule:** every test file is authored to FAIL before its implementation begins (committed
> red); the corresponding Core/Integration task makes it green. The Eve service in the green suite
> is a **FAKE/loopback** (or `just-bash`) so boot/attach/request-path/teardown run **creds-free**;
> a cred-gated `test/live/` drives a real `eve start` + `eve/client` only when a model credential is
> discoverable (`it.skipIf`), skipping cleanly otherwise (plan "Testing", NFR-009). **No Eve
> internal is ever imported — `eve`/`eve/client` appear ONLY in this package (NFR-005).**

---

## Phase A — Setup

- **T001** Add the spec contracts so tests and impl share one source: `docs/specs/043-plugin-runtime-eve/contracts/eve-runtime.ts` (the `EveRuntime ⊨ RuntimeProvider` mapping — lifecycle + `requestFacet` + sessions/channels/schedules/connections facets + capabilities, with the `LOAD-BEARING INVARIANT` header: public-surface-only, `Untrusted` output, opt-in, no core edit), `contracts/eve-config.schema.json` (the `runtime: eve` + `eve:` options block; secrets by name), and `contracts/eve-required-artifacts.schema.json` (the Eve `agent/` manifest handed to 037) (FR-001/FR-004/FR-016).
- **T002** Scaffold the package `packages/plugins/plugin-runtime-eve/` — `package.json` (`@ever-zero/plugin-runtime-eve`, `private`/`publishConfig.access:"restricted"`, `"type":"module"`, deps `@ever-zero/core`/`@ever-zero/plugin`/`@ever-zero/runtime` + `eve`/`eve/client`, scripts `build`/`typecheck`/`test` matching the other plugins), `tsconfig.json` extending `../../../tsconfig.base.json`, and an empty `src/index.ts` so the package resolves (CON-001).
- **T003** [P] Add the core source stubs that exports must compile against: empty `src/{plugin,runtime,config,manifest,materialize-handoff,request-facet,channels-bridge,schedules,connections,capabilities,trace,needs}.ts` and `src/service/{supervise,attach,health}.ts` (typed signatures only, throwing `NotImplemented`) so Phase B tests compile and fail (plan "Project Structure").
- **T004** [P] Add the shared test fixtures `packages/plugins/plugin-runtime-eve/test/fixtures/eve.ts` — a **FAKE `eve/client`** (`Client`/`ClientSession` stand-ins that emit a scripted `/eve/v1` NDJSON stream and a health/info response), a **loopback Eve service** handle (no real `eve start`), a recording `SpanSink`, by-name `fakeSecret` handles (model cred, channel token, bearer), and a `fakeEveSelection` (`runtime: eve` + `eve:` options) reused across the suite (plan "Testing"; NFR-009).
- **T005** [P] Add a creds-free **facts fixture** `packages/plugins/plugin-runtime-eve/test/fixtures/facts/` — a minimal code-free data repo (instructions, one `tools/*.yaml`, one Agent-Skills `skills/*/SKILL.md`) plus a fake `MaterializationProviderRef` that records the declared Eve manifest and returns deterministic stub artifacts, so the manifest/hand-off tests run without invoking the real 037 engine (FR-004/FR-005).

## Phase B — Tests first (TDD, written to FAIL)

- **T006** [P] Write `packages/plugins/plugin-runtime-eve/test/plugin.test.ts` — the default export is a `definePlugin` value that `provides` `AgentRuntimeRef`; it is **opt-in** (absent from any default set) and **additive** (re-exporting/using existing seams removes/renames nothing) (FR-001/FR-002/FR-015, acceptance #1/#2). Must fail.
- **T007** [P] Write `packages/plugins/plugin-runtime-eve/test/config.test.ts` — `parseEveConfig` accepts `mode: subprocess|attach|remote`, `baseUrl`, `sandbox`, `channels`, `codegen.outDir`; a `secretRef` that looks like an inlined value **fails loud**; a blank/whitespace credential is treated as **absent**; secrets are names only (FR-016/NFR-002, acceptance #5/#10, edge "blank credential"). Must fail.
- **T008** [P] Write `packages/plugins/plugin-runtime-eve/test/manifest.test.ts` — `EVE_REQUIRED_ARTIFACTS` declares the Eve `agent/` manifest (`agent.ts`, `tools/<n>.ts`, `channels/<n>.ts`, `connections/<n>.ts`, `sandbox.ts`, `schedules/<n>.ts`, `subagents/<id>/`); when materialization is **not** enabled the runtime reports a typed **pending** status (which artifacts, target = Eve) and fabricates nothing; a user's existing `agent/` artifact is used as-is and only the gap is requested (FR-004/FR-005/CON-002, acceptance #3, edges "materialization off" / "user brings own"). Must fail.
- **T009** [P] Write `packages/plugins/plugin-runtime-eve/test/request-facet.test.ts` — `requestFacet()` returns an `AgentProvider` whose `generate`/`stream` open/continue a (FAKE) `eve/client` `ClientSession`, consume the scripted `/eve/v1` stream, and return a **schema-valid `Output`**; the result is `Untrusted` (FR-008, acceptance #6). Must fail.
- **T010** [P] Write `packages/plugins/plugin-runtime-eve/test/untrusted.test.ts` — every `Output` from the Eve facet is `Untrusted<…>`; the plugin exposes no API that marks Eve stream output trusted or bypasses the gate; Eve content is fed as **data, never a prompt** (FR-014, Principles 5/6, acceptance #6, edge "Eve marks output trusted"). Must fail.
- **T011** [P] Write `packages/plugins/plugin-runtime-eve/test/capabilities.test.ts` — the capabilities descriptor honestly reports request-path (always), sessions (durable, present), channels, and schedules **per run mode**; an unsupported/mode-limited capability (e.g. Ever Zero-fired schedules under attach) surfaces as a typed "not provided" / "host-fired," never faked (FR-009/FR-013, acceptance #8/#9, edge "unsupported capability"). Must fail.
- **T012** [P] Write `packages/plugins/plugin-runtime-eve/test/supervise.test.ts` — **subprocess** mode spawns `eve build` then `eve start` (dev: `eve dev`) via an injected `spawn`, gates "ready" on the FAKE `/eve/v1` health route, and on teardown **reaps the child** (no orphan); a service that never becomes healthy **fails loud** with the run mode + spawn target (FR-006/FR-010/NFR-008, acceptance #4, edge "service fails to start"). Must fail.
- **T013** [P] Write `packages/plugins/plugin-runtime-eve/test/attach.test.ts` — **attach** mode does **not** spawn; it connects the `eve/client` `Client` to `EVE_BASE_URL` (+ optional bearer by name) and verifies health/info; an unreachable base URL **fails loud** and **no URL is fabricated**; **remote** mode drives the same client with credentials by name (FR-007, acceptance #5, edge "unreachable"). Must fail.
- **T014** [P] Write `packages/plugins/plugin-runtime-eve/test/channels.test.ts` — the channels facet maps Eve's eight channels (HTTP/Slack/Discord/Telegram/Twilio/Teams/Linear/GitHub) and **bridges** them onto a fake `ChannelProviderRef` (038); a channel not configured/available is reported absent, never faked (FR-009/FR-013, acceptance #8). Must fail.
- **T015** [P] Write `packages/plugins/plugin-runtime-eve/test/needs.test.ts` — `EVE_NEEDS` declares least-privilege `{ net: [eve host], secrets: [model cred, channel tokens, bearer], fs: [codegen outDir, proc cwd] }`; the kernel-granted needs match exactly; a credential is resolved **by name**; blank ⇒ absent (FR-016/NFR-002, acceptance #10). Must fail.
- **T016** [P] Write `packages/plugins/plugin-runtime-eve/test/no-vendor-leak.test.ts` — assert `eve`/`eve/client` are imported **only** within `packages/plugins/plugin-runtime-eve/src/**` and that **no Eve type crosses `@ever-zero/core`'s `AgentRuntimeRef`/`AgentProvider` contracts** (the facet exposes only `@ever-zero/core` shapes); `@ever-zero/core` depends on no runtime plugin (NFR-005, Principle 8). Must fail.
- **T017** [P] Write `packages/plugins/plugin-runtime-eve/test/native-default.test.ts` — with **no** `runtime: eve` selection (or the plugin uninstalled) the **native** runtime stays the default and a code-free repo renders with zero Eve wiring; loading this package imposes **no** cost on the native hot path (FR-003/NFR-001/NFR-004, acceptance #2). Must fail.

## Phase C — Core implementation

- **T018** Implement `packages/plugins/plugin-runtime-eve/src/config.ts` — `parseEveConfig` + `EveConfigSchema` (run mode, `baseUrl`, sandbox choice, channel enablement, `codegen.outDir`), `assertNoInlineSecret` (a `secretRef` that looks like a value fails loud), blank ⇒ absent; secrets by name only (FR-016/NFR-002). Makes T007 green.
- **T019** Implement `packages/plugins/plugin-runtime-eve/src/needs.ts` — `EVE_NEEDS` (frozen): the Eve service network host(s), the by-name secrets, and the filesystem scope (`codegen.outDir` + supervised process cwd); `needsFor(config)` narrows by run mode (FR-016/NFR-002). Makes T015 green.
- **T020** Implement `packages/plugins/plugin-runtime-eve/src/manifest.ts` — `EVE_REQUIRED_ARTIFACTS`: the Eve `agent/` required-artifacts manifest (paths + kind + the facts each derives from), matching `contracts/eve-required-artifacts.schema.json` (FR-004). Makes the manifest half of T008 green.
- **T021** Implement `packages/plugins/plugin-runtime-eve/src/materialize-handoff.ts` — declare `EVE_REQUIRED_ARTIFACTS` to `MaterializationProviderRef` (037), consume materialized artifacts (or a user's existing `agent/` via `ProjectLayoutRef`, 036), and return a typed **pending** status when materialization is off; generate nothing here, commit nothing, keep `.ever/` code-free (FR-004/FR-005/CON-002, Principle 1). Makes the pending/use-existing half of T008 green.
- **T022** [P] Implement `packages/plugins/plugin-runtime-eve/src/capabilities.ts` — the honest `RuntimeCapabilities` for Eve, computed **per run mode** (request always; sessions durable; channels/schedules mode-aware); unsupported/mode-limited ⇒ a typed "not provided" / "host-fired" (FR-013). Makes T011 green.
- **T023** Implement `packages/plugins/plugin-runtime-eve/src/service/health.ts` — gate "ready" on the real `/eve/v1` health/info via `eve/client`; never fabricate a URL or a ready state; return a typed unhealthy/unreachable result (honest-seams). (Shared by T024/T025.)
- **T024** Implement `packages/plugins/plugin-runtime-eve/src/service/supervise.ts` — **subprocess** mode: spawn/supervise `eve build` then `eve start` (dev: `eve dev`) through an **injected** `spawn` (testable), gate ready on `health.ts`, reap the child idempotently on teardown (no orphan), fail loud on never-healthy (FR-006/FR-010/NFR-008). Makes T012 green.
- **T025** Implement `packages/plugins/plugin-runtime-eve/src/service/attach.ts` — **attach**/**remote** modes: connect the `eve/client` `Client` to `EVE_BASE_URL` (+ bearer by name) and verify health/info **without** spawning; fail loud + fabricate no URL on unreachable (FR-007). Makes T013 green.
- **T026** Implement `packages/plugins/plugin-runtime-eve/src/request-facet.ts` — the `AgentProvider` over `eve/client`: `generate`/`stream` open/continue a `ClientSession`, send the grounded turn (content framed as data), consume the `/eve/v1` stream, and return a schema-valid **`Untrusted` `Output`**; expose only `@ever-zero/core` shapes (FR-008/FR-014; NFR-005). Makes T009 + T010 green.
- **T027** [P] Implement `packages/plugins/plugin-runtime-eve/src/channels-bridge.ts` — map Eve's eight channels onto `ChannelProviderRef` (038) and normalize inbound messages into the pipeline; report absent honestly (FR-009/FR-013). Makes T014 green.
- **T028** [P] Implement `packages/plugins/plugin-runtime-eve/src/schedules.ts` — surface Eve schedules through the schedules facet: Ever Zero-supervised Nitro firing in subprocess, host-fired (reported) in attach/remote (FR-009/FR-013; CL-4). (Asserted via T011/T022.)
- **T029** [P] Implement `packages/plugins/plugin-runtime-eve/src/connections.ts` — map Ever Zero MCP/OpenAPI facts to Eve connections, bridging through `@ever-zero/proto-mcp` / `0 connect` or Eve's own connections; sandbox host stays an `ever.yml` choice (Ever Zero `node:vm` default or an Eve backend, OSS-default avoids commercial) (FR-011; NFR-004). (Asserted via T011/T022.)
- **T030** Implement `packages/plugins/plugin-runtime-eve/src/runtime.ts` — `EveRuntime ⊨ RuntimeProvider`: `boot`/`attach`/`teardown` (dispatch to `service/*` by run mode), `requestFacet()` → `request-facet.ts`, the `sessions`/`channels`/`schedules`/`connections` facets, and `capabilities` → `capabilities.ts`; resolve the run mode once at boot; idempotent teardown (FR-001/FR-008/FR-009/FR-010/NFR-008). Anchors T006.
- **T031** Implement `packages/plugins/plugin-runtime-eve/src/plugin.ts` + `src/index.ts` — `definePlugin` `provides: [{ ref: AgentRuntimeRef, impl: (ctx) => new EveRuntime(parseEveConfig(ctx), ctx) }]`, declares `EVE_NEEDS`, `enforce`/`apply` as needed; `index.ts` named exports (`default`, `EveRuntime`, `EVE_NEEDS`, `EVE_RUNTIME`, `EveConfig`/`EveConfigSchema`, `parseEveConfig`, `EVE_REQUIRED_ARTIFACTS`, `PLUGIN_NAME`, `VERSION`). Makes T006 green; keeps native default untouched for T017.

## Phase D — Integration

- **T032** Wire the request-path facet end-to-end against the REAL kernel/runtime — selecting `runtime: eve` makes `@ever-zero/runtime`'s cache-miss synthesis path obtain the Eve `AgentProvider` from the active runtime (035 FR-003) over the FAKE `eve/client`; add `packages/plugins/plugin-runtime-eve/test/integration/request-path.test.ts` proving a turn flows facts → Eve session → `Untrusted` `Output` → the §58 gate, creds-free (FR-008/FR-014, acceptance #6).
- **T033** Wire the materialization hand-off end-to-end — with the fake `MaterializationProviderRef` (T005) enabled, booting the Eve runtime declares `EVE_REQUIRED_ARTIFACTS`, receives generated stub artifacts into `codegen.outDir`, and points the supervised `eve build` at that dir; add `test/integration/materialize.test.ts` proving the data repo stays code-free and nothing lands in `.ever/` (FR-004/FR-005/FR-012, acceptance #3/#7; CL-5).
- **T034** Wire **reload-on-regenerate** — on a fact change that re-materializes affected artifacts (037), the plugin reloads the service: `eve dev` watch in development, a clean child restart in production (subprocess), a typed "redeploy required" for attach/remote; extend `test/integration/materialize.test.ts` or add `test/integration/reload.test.ts` (FR-012; CL-6).
- **T035** Wire runtime selection + the `eve:` options block through the declarative-selection waterfall — `apps/cli/src/config/` recognizes the `ever.yml` `eve:` block and threads it to the kernel as part of the `DeclarativeSelection` (the kernel still never opens `ever.yml`); the options reach `EveRuntime` at boot (FR-016, Principle 1/9). Updates `apps/cli` config parse + adds `apps/cli` coverage.
- **T036** Wire runtime observability — record which runtime is active + the run mode + service boot/teardown + the `eve/client` request subtree against the host `SpanSink` (consistent with 007), nested under the pipeline's structural spans; no secret value in any span (FR-015; NFR-002). Implements `src/trace.ts`; add `test/trace.test.ts`.
- **T037** Prove the swap seam end-to-end — selecting `runtime: eve` replaces the native runtime with **no edit** to `@ever-zero/core`/`@ever-zero/kernel`/`@ever-zero/runtime`/any other plugin, and removing it restores the native default; add `packages/plugins/plugin-runtime-eve/test/integration/swap.test.ts` (FR-002/NFR-003, acceptance #1/#2).
- **T038** Add the cred-gated live suite `packages/plugins/plugin-runtime-eve/test/live/eve.live.test.ts` — drive a **real** `eve start` subprocess + `eve/client` against a tiny materialized `agent/`, `it.skipIf(!hasCred("<model-cred-name>"))`; a fresh checkout with no credential skips cleanly (NFR-009).
- **T039** Workspace wiring so everything builds + tests from the repo root — `@ever-zero/plugin-runtime-eve` resolves; its workspace deps on `@ever-zero/core`/`@ever-zero/plugin`/`@ever-zero/runtime` (+ the external `eve`/`eve/client`) link; `pnpm build`/`typecheck`/`test` stay green across `packages/*` and `packages/plugins/*`; the package is **not** added to any default plugin set (NFR-001/NFR-004).

## Phase E — Polish

- **T040** [P] Author `packages/plugins/plugin-runtime-eve/README.md` from `quickstart.md` — the integration-plugin README (the `@ever-zero/deploy-vercel` precedent): names **Eve** as the integrated external **Apache-2.0** OSS project, the `AgentRuntimeRef` seam, "one wins per environment / resolved once at boot / swap, never fork the core (Principle 8)", the public-surface-only posture (`eve`/`eve/client`/`/eve/v1`), the three run modes, honest seams, and boundaries (FR-001/FR-006/FR-013/FR-017). Docs-only.
- **T041** [P] Add the integration doc `docs/extending/runtime-eve.md` (YAML frontmatter, `sidebar_position`) — how to opt into the Eve runtime, the `ever.yml` `runtime: eve` + `eve:` block, run modes, materialization-from-facts, secrets by name; names Eve, **framed strictly as integration** (an external OSS project Ever Zero integrates via its public surface — never copied/forked). Docs-only.
- **T042** [P] No-vendor-leak / core-purity guard (promote T016 to a standing guard) — assert `eve`/`eve/client` stay confined to this package and `@ever-zero/core` carries no Eve edge; wire it into the package's test run (NFR-005, Principle 8).
- **T043** [P] OSS-default-preserving guard — assert the native runtime stays the zero-config default and that the creds-free default path uses no commercial sandbox/host (Ever Zero `node:vm` or `just-bash`); extend `test/native-default.test.ts` (FR-003/NFR-004; CL-2).
- **T044** [P] Honest-seams guard — assert no fabricated base URL / "ready" service / faked capability anywhere: unreachable ⇒ fail loud, unsupported ⇒ typed "not provided," missing artifacts ⇒ typed pending (FR-013/FR-006/FR-007; honest-seams). Extend `capabilities.test.ts`/`attach.test.ts`/`manifest.test.ts`.
- **T045** [P] Record the open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites, each linked to `research.md`: run-mode default & dev variant (`src/config.ts`, CL-1), sandbox default (`src/connections.ts`, CL-2), channel bridge vs Eve-native serving (`src/channels-bridge.ts`, CL-3), schedules under attach/remote (`src/schedules.ts`, CL-4), materialized-artifact location vs discovery root (`src/materialize-handoff.ts`, CL-5), reload strategy (`src/service/supervise.ts`, CL-6).

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T005 precede Phase B and C. The FAKE `eve/client` + loopback service (T004) and the facts/materialization fixtures (T005) gate the request-path, supervise/attach, and hand-off tests.
- **TDD ordering:** every Phase B test (T006–T017) is authored *red* before its Phase C/D counterpart: T006→T031, T007→T018, T008→T020+T021, T009→T026, T010→T026, T011→T022(+T028/T029), T012→T024, T013→T025, T014→T027, T015→T019, T016→T042, T017→T031(+T043).
- **Contract first:** T001 (the shared contracts) blocks the typed stubs (T003) and every test/impl that imports them.
- **Core chain:** T018/T019/T020 (config/needs/manifest) → T021 (hand-off) → T022 (capabilities) → T023 (health) → T024+T025 (supervise/attach) → T026 (request facet) → T027/T028/T029 (channels/schedules/connections) → T030 (EveRuntime) → T031 (plugin + index).
- **Integration after core:** T032 (request path) depends on T026+T030+T031; T033 (materialize) on T021+T024; T034 (reload) on T033; T035 (selection) on T031; T036 (observability) on T030; T037 (swap) on T031; T038 (live) on a green T032/T033; T039 (workspace wiring) once `src/` compiles (after T031).
- **Polish last:** T040–T045 depend on a green Phase C/D (the modules they document/guard must exist).

## Parallel Execution Examples

**Batch 1 — Setup (after T001 contracts + T002 package skeleton):**
```
T003 [P]  packages/plugins/plugin-runtime-eve/src/*.ts + src/service/*.ts stubs
T004 [P]  test/fixtures/eve.ts (FAKE eve/client + loopback service + span sink + secrets)
T005 [P]  test/fixtures/facts/ + fake MaterializationProviderRef
```

**Batch 2 — Tests-first, written red in parallel (after T002–T005):**
```
T006 [P]  test/plugin.test.ts
T007 [P]  test/config.test.ts
T008 [P]  test/manifest.test.ts
T009 [P]  test/request-facet.test.ts
T010 [P]  test/untrusted.test.ts
T011 [P]  test/capabilities.test.ts
T012 [P]  test/supervise.test.ts
T013 [P]  test/attach.test.ts
T014 [P]  test/channels.test.ts
T015 [P]  test/needs.test.ts
T016 [P]  test/no-vendor-leak.test.ts
T017 [P]  test/native-default.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins.

**Batch 3 — Independent core modules (after T020 manifest + T023 health exist):**
```
T022 [P]  src/capabilities.ts
T027 [P]  src/channels-bridge.ts
T028 [P]  src/schedules.ts
T029 [P]  src/connections.ts
```
No shared file; they converge at `src/runtime.ts` (T030) → `src/plugin.ts` (T031).

**Batch 4 — Polish (after Phase C/D green):**
```
T040 [P]  packages/plugins/plugin-runtime-eve/README.md
T041 [P]  docs/extending/runtime-eve.md
T042 [P]  no-vendor-leak / core-purity guard
T043 [P]  OSS-default-preserving guard
T044 [P]  honest-seams guard
T045 [P]  NEEDS-CLARIFICATION TODOs (CL-1…CL-6)
```
