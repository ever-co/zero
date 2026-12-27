# Tasks: Runtime provider — Flue (`@ever-zero/plugin-runtime-flue`)

**Plan**: ./plan.md · **Spec**: ./spec.md · **Contracts**: ./contracts/

> Scope: build **one opt-in integration plugin** `@ever-zero/plugin-runtime-flue`
> that runs a code-free Ever Zero data repo on the external OSS **Flue** agent-harness framework
> (`withastro/flue`, Apache-2.0, on `pi-ai`) through Flue's **public surface only** (`@flue/runtime`
> (+`/node`), the `flue` CLI, optionally `@flue/sdk`). A Flue agent IS a TS module, so the
> integration is **data → Flue-code transpile via the generation layer (037)**: register a
> `MaterializationProviderRef` target declaring Flue's required artifacts (`agents/*.ts`,
> `tools/*.ts`, copied `skills/*/SKILL.md`); deterministic templating for model/instructions/
> sandbox/MCP/agent-scaffold; constrained AI generation (via the existing `AgentProviderRef`) for
> YAML/`0`-learned tool bodies; skills + user TS tools copied verbatim. Provide the runtime behind
> `AgentProviderRef` (v1, no core change) → proposed `AgentRuntimeRef` (v2, 035), running the
> generated agent **in-process via `@flue/runtime` by default** (deploy/`route`/`@flue/sdk` opt-in).
> Out of scope and owned elsewhere: minting the runtime seam (035), the generation engine itself
> (037 — consumed), layout detection (036 — consumed), the policy gate + sandbox (016 — consumed),
> native channels (`ChannelProviderRef`), the Eve/OpenGap features, compliance/SDK/`0` verbs, and
> any `Ever Zero → Flue` exporter (a non-goal). Build order is OpenGap → Eve → **Flue**.
> Everything traces to the design, or a Constitution
> principle; Flue facts to the Flue docs/the architecture docs; nothing invented.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in
> parallel (different files, no shared state); every task names the concrete file path it touches.
> Order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core → Integration →
> Polish.
> **TDD rule:** every test file is authored to FAIL before its implementation begins (committed
> red); the corresponding Core/Integration task makes it green. The Flue integration is REAL
> (not mocked): unit suites drive the engine with scripted seam fakes + an **offline `AgentProvider`**
> (creds-free) + a fake `flue build` runner; the e2e runs the **real** `@flue/runtime` + `flue build`
> on a sample repo (plan "Testing"; NFR-009).

---

## Phase A — Setup

- **T001** Add the spec contracts so tests and impl share one source: `docs/specs/044-plugin-runtime-flue/contracts/flue-plugin.ts` (the `definePlugin` shell — `apply` + `provides` + `hooks` + the `LOAD-BEARING INVARIANT` header), `contracts/flue-materializer.ts` (`FlueMaterializer` `requiredArtifacts` + `FlueModuleSet` + `transpile`/`codegenTool` signatures), `contracts/flue-runtime.ts` (`FlueRuntime` `generate`→`Output`/`stream`→`Delta` + pi-ai mapping), `contracts/flue-runtime-config.schema.json`, and `contracts/flue-manifest.schema.json` (FR-001/FR-004/FR-005/FR-011/FR-019).
- **T002** Scaffold the plugin package `packages/plugins/plugin-runtime-flue/` — `package.json` (`@ever-zero/plugin-runtime-flue`, private/`restricted`, `"type":"module"`, `engines.node>=24`, deps `@ever-zero/core`+`@ever-zero/plugin`, `@flue/runtime` as a **peer/optional** dep, `flue`+`@flue/sdk` as optional deps, `vitest` devDep, `build`/`typecheck`/`test` scripts) and `tsconfig.json` extending `../../../tsconfig.base.json`; confirm it resolves from the repo root so Phase B tests compile and fail (CON-001; FR-001).
- **T003** [P] Add the plugin source scaffolding — empty typed stubs at `packages/plugins/plugin-runtime-flue/src/{index,materialize,transpile,provider,eval-gate-flue,map,config,contracts}.ts`, `src/hooks/{select,render-setup}.ts`, `src/gen/{agent-skeleton,field-maps,codegen-tool,copy}.ts`, `src/run/{in-process,deploy}.ts`, `src/bridge/{sandbox,mcp,channels}.ts`, and `packages/plugins/plugin-runtime-flue/manifest.ts` (each exporting an `interface`/`type` placeholder or `throw new Error('not implemented')`) so Phase B tests import-resolve and fail (plan "Project Structure"; FR-001/FR-004/FR-011).
- **T004** [P] Vendor the spec contracts into the plugin — copy `contracts/flue-plugin.ts`/`flue-materializer.ts`/`flue-runtime.ts` shapes verbatim into `packages/plugins/plugin-runtime-flue/src/contracts.ts`, and the config/manifest shapes into `src/config.ts` (the repo rule: source never reaches into `docs/specs/`); header-comment that the spec `contracts/*` are authoritative and both copies move together (plan "Spec contracts are vendored, not imported").
- **T005** [P] Add the code-free sample fact repo fixture `packages/plugins/plugin-runtime-flue/test/fixtures/sample-repo/` — `.ever/instructions.md`, one `skills/<n>/SKILL.md` (Agent-Skills), one declarative `tools/search.yaml` (JSON-Schema spec, no body), and one existing typed `tools/x.ts` — the shared input for transpile/copy/codegen/e2e suites (FR-005/FR-007/FR-008).
- **T006** [P] Add the scripted-seam test fakes `packages/plugins/plugin-runtime-flue/test/fixtures/flue-fakes.ts` — an **offline/deterministic `AgentProvider`** (creds-free, returns a schema-valid DEV tool module honoring the typed-tool `outputSchema`), a `PolicyGate`, a `CacheProvider`, a `ProjectLayout` resolver pointed at the sample repo, a recording `ObservabilityPoint` `emit` spy, a by-name `fakeSecret` handle, and a **fake `flue build` runner** (pass/fail scriptable) — so every Phase B suite drives the plugin with no live credentials and no real Flue toolchain (NFR-009; `CLAUDE.md` "Creds-free by design"). Depends on T003 stubs being import-resolvable.

## Phase B — Tests first (TDD, written to FAIL)

### Opt-in / plugin-shell tests

- **T007** [P] Write `packages/plugins/plugin-runtime-flue/test/apply.test.ts` — the plugin's `apply` predicate is true ONLY when `ever.yml` selects a Flue token (`@ever-zero/plugin-runtime-flue` / `ever-plugin-runtime-flue` / `runtime-flue` / `flue`), and false otherwise; with Flue unselected the plugin contributes nothing (no `provides` active, no `@flue/runtime` import, native path untouched) (FR-002, NFR-001, acceptance #1, edge "unselected but installed"). Must fail.
- **T008** [P] Write `packages/plugins/plugin-runtime-flue/test/plugin-shell.test.ts` against `contracts/flue-plugin.ts` — `definePlugin` exposes `name`, `provides` registering an impl behind `AgentProviderRef` (and the proposed `AgentRuntimeRef` when present) + a `MaterializationProviderRef` target, and `hooks` `select`/`render:setup`; prove no `@ever-zero/core`/`@ever-zero/kernel`/`@ever-zero/runtime` or other-plugin file is touched to attach (FR-001/FR-003/NFR-004, acceptance #2). Must fail.

### Transpile / deterministic-templating tests (no model call)

- **T009** [P] Write `packages/plugins/plugin-runtime-flue/test/transpile-deterministic.test.ts` against `gen/agent-skeleton.ts` + `gen/field-maps.ts` — `renderFlueAgent(facts)` emits a byte-stable `agents/<n>.ts` in Flue's exact `createAgent` shape (the `@flue/runtime` + `@flue/runtime/node` imports, the `import … with { type:'skill' }` assertion, the `import * as t from '../tools/t.ts'` spread); `model`/`instructions`/`sandbox`/MCP derive 1:1 from facts + `ever.yml` with **no** model call (the offline `AgentProvider.generate` is never invoked); same facts → identical bytes (FR-005/FR-006, acceptance #3). Must fail.
- **T010** [P] Write `packages/plugins/plugin-runtime-flue/test/copy.test.ts` against `gen/copy.ts` — an Agent-Skills `SKILL.md` is copied **byte-for-byte** into `skills/<n>/SKILL.md` (never generated/AI-touched/schema-transformed) and a user-authored `tools/x.ts` is copied as-is; a user-authored file is **never** overwritten (FR-007, acceptance #3, edge "imported real project"). Must fail.
- **T011** [P] Write `packages/plugins/plugin-runtime-flue/test/substrate.test.ts` against `gen/field-maps.ts` — the `model` field is derived as a **pi-ai model string** (e.g. `anthropic/claude-sonnet-4-6`) and the plugin makes **no** AI-gateway/AI-SDK assumption in the emitted module or routing (FR-013, acceptance #7). Must fail.

### AI tool-codegen test (the hard case)

- **T012** [P] Write `packages/plugins/plugin-runtime-flue/test/codegen-tool.test.ts` against `gen/codegen-tool.ts` — a `tools/search.yaml` (and a `0`-learned tool) is generated to a typed `tools/search.ts` through the existing `AgentProviderRef` (the scripted offline provider), grounded in the YAML/learned spec (no free invention), constrained to Flue's typed-tool shape, pinned reproducible by `(target, dataVersion, seed)`, and born `Untrusted` (FR-008, acceptance #4). Must fail.

### Eval-gate tests (Untrusted until BOTH gates; flue build is L2)

- **T013** [P] Write `packages/plugins/plugin-runtime-flue/test/eval-gate-flue.test.ts` against `eval-gate-flue.ts` + `contracts/flue-materializer.ts` — generated Flue TS runs L1 typecheck (always) → L2 a **`flue build`** via the public `flue` CLI (the fake runner, the runtime's own validator, always) → L3 golden (only on `commit: true`), cheapest-first, a later layer skipped if earlier failed; an `EvalPass` does **not** strip `Untrusted` (the policy gate must also pass); a copied `SKILL.md` is **not** gated as code (FR-009/FR-010, acceptance #5). Must fail.

### Request-path facet / run-mode tests (in-process default; one turn per miss)

- **T014** [P] Write `packages/plugins/plugin-runtime-flue/test/provider-map.test.ts` against `provider.ts` + `run/in-process.ts` + `map.ts` — `FlueRuntime.generate(p,o?)` imports the staged entry via `@flue/runtime` and runs **one** turn (a stubbed `runOnce`), returning `Output = Untrusted<…>`; `stream(p,o?)` maps Flue events to `Delta` (text→`partial`, tool→`tool-call`, done→`final`); the facet runs a turn ONLY on a cache miss and on a hit runs none (FR-011/FR-012, acceptance #6, edge "fact-like output"). Must fail.

### Cache / commit tests

- **T015** [P] Write `packages/plugins/plugin-runtime-flue/test/cache-commit.test.ts` against `materialize.ts` — generated artifacts are cached on `(target="flue", dataVersion, seed)` via the 037/`CacheProviderRef` seam; the default (`commit: false`) writes to an `ever.output/flue/**` **gitignored** build cache and points the runtime there with **no** path under `.ever/`; `commit: true` additionally writes a marked artifact (`@generated` banner + `linguist-generated` + a `dataVersion`/`seed` drift line) and requires a golden eval; a re-run on unchanged facts is a **hit** (no transpile/codegen/gate) and a one-fact change regenerates only that artifact (FR-014/FR-015/FR-016/FR-017, acceptance #8/#9/#10). Must fail.

### Least-privilege manifest + select-hook tests

- **T016** [P] Write `packages/plugins/plugin-runtime-flue/test/manifest.test.ts` against `manifest.ts` + `hooks/select.ts` — the manifest declares least-privilege resources (fs `ever.output/flue/**` + read `.ever/**`/`ever.yml`; network **empty** by default; secrets `[MODEL_API_KEY, …]` **by name**; packages `[@flue/runtime, @flue/runtime/node]` only; Node `>=22.19.0` floor); `select` confirms the `@flue/runtime` dep + Node floor and **fails closed** with an actionable message when either is unmet — never silently falling back to native; a blank credential is treated as absent (FR-019/FR-021/FR-022/NFR-002, acceptance #12, edge "dep absent / Node floor"). Must fail.

### Sandbox / MCP bridge tests

- **T017** [P] Write `packages/plugins/plugin-runtime-flue/test/bridge.test.ts` against `bridge/sandbox.ts` + `bridge/mcp.ts` — the sandbox is an `ever.yml` choice defaulting to Ever Zero's `ServerSandbox` (`node:vm`, OSS default), with Flue `local()`/`just-bash`/remote/container opt-in; MCP defaults to `@ever-zero/proto-mcp` with Flue's `@modelcontextprotocol/sdk` opt-in; selecting the Flue runtime never silently changes the sandbox/MCP backend (FR-018/FR-020, acceptance #11). Must fail.

### No-vendor-leak guardrail test

- **T018** [P] Write `packages/plugins/plugin-runtime-flue/test/no-vendor-leak.test.ts` — assert the plugin source imports only `@flue/runtime`(+`/node`), `@flue/sdk`, and the `flue` CLI (the declared public surface) — never Flue internals and never `pi-ai` directly; and that no Flue type/package is re-exported into a `@ever-zero/core`/`@ever-zero/kernel`/`@ever-zero/runtime` surface (NFR-003/NFR-004/FR-021). Must fail.

## Phase C — Core implementation

- **T019** Implement the `definePlugin` shell in `packages/plugins/plugin-runtime-flue/src/index.ts` — `name: '@ever-zero/plugin-runtime-flue'`; `apply: (cfg) => matchesFlueToken(cfg.providers?.agent)` (opt-in); `provides: [{ ref: AgentProviderRef, impl: (ctx) => new FlueRuntime(ctx) }, { ref: AgentRuntimeRef, impl: (ctx) => new FlueRuntime(ctx) } /* proposed v2, when present */, { ref: MaterializationProviderRef, impl: (ctx) => new FlueMaterializer(ctx) }]`; `hooks: { select, 'render:setup' }`; no core/other-plugin edit (FR-001/FR-002/FR-003). Makes T007, T008 green.
- **T020** [P] Implement the deterministic agent scaffold in `packages/plugins/plugin-runtime-flue/src/gen/agent-skeleton.ts` — `renderFlueAgent(facts)` emitting the exact `createAgent` module shape (imports, skill-import assertion, typed-tool spread), byte-stable for fixed facts, no model call (FR-005/FR-006). Makes the scaffold half of T009 green.
- **T021** [P] Implement the deterministic field maps in `packages/plugins/plugin-runtime-flue/src/gen/field-maps.ts` — 1:1 `model` (a **pi-ai** string) / `instructions` / `sandbox` / MCP wiring / optional `route` (emitted only on deploy opt-in) from `ever.yml` + facts (FR-006/FR-013/FR-023). Makes the field-map half of T009 + T011 green.
- **T022** [P] Implement verbatim copy in `packages/plugins/plugin-runtime-flue/src/gen/copy.ts` — copy each Agent-Skills `SKILL.md` byte-for-byte into the skill slot and copy user-authored `tools/*.ts` as-is; refuse to overwrite any user-authored file (FR-007). Makes T010 green.
- **T023** [P] Implement AI tool-codegen in `packages/plugins/plugin-runtime-flue/src/gen/codegen-tool.ts` — turn a `tools/<n>.yaml` / `0`-learned tool into a typed `tools/<n>.ts` through the consumed `AgentProviderRef` (`generate` → `Output`), grounded + constrained to Flue's typed-tool shape, seed-pinned, branded `Untrusted`; depends only on the `AgentProvider` interface (no model SDK, no pi-ai) (FR-008/NFR-003). Makes T012 green.
- **T024** Implement the Flue L2 eval-gate wiring in `packages/plugins/plugin-runtime-flue/src/eval-gate-flue.ts` — invoke a **`flue build`** through the public `flue` CLI as the runtime's own validator and normalize the verdict for 037's gate (L1 typecheck + L2 `flue build` always; L3 golden before commit); never reimplement Flue's checks; an `EvalPass` does not strip `Untrusted` (FR-009/FR-010/NFR-003). Makes T013 green.
- **T025** Implement `FlueMaterializer` in `packages/plugins/plugin-runtime-flue/src/materialize.ts` + the cold-path entry `src/transpile.ts` — the `MaterializationProviderRef` impl: `requiredArtifacts(target)` declaring `agents/<n>.ts` + `tools/<n>.ts` + `skills/<n>/SKILL.md`; `transpile(facts)` → `FlueModuleSet` routing each artifact to det-scaffold (T020/T021) / copy (T022) / AI-codegen (T023); `materialize(facts, target)` returning `Untrusted<…>`, threading 037's `(target, dataVersion, seed)` cache + the eval-gate (T024) + cache-only-default / `commit:true` write (FR-004/FR-014/FR-015/FR-016). Makes T015 green; partially T009/T010/T012 at the integration level.
- **T026** Implement `FlueRuntime` (the request-path facet) in `packages/plugins/plugin-runtime-flue/src/provider.ts` + `src/run/in-process.ts` + `src/map.ts` — `generate(p,o?)` imports the staged + gated entry module via `@flue/runtime` and runs **one** turn (`runOnce`) on pi-ai, returning `brandUntrusted(toOutputPayload(turn))`; `stream(p,o?)` drives `streamOnce` and maps events to `Delta`; `toPiInput`/`toOutputPayload` helpers; invoked only on a cache miss (FR-011/FR-012). Makes T014 green.
- **T027** Implement the least-privilege manifest in `packages/plugins/plugin-runtime-flue/manifest.ts` + the `select` hook in `src/hooks/select.ts` — declare fs/network/secrets/packages/Node-floor (FR-019/FR-021); resolve `runtime.flue` opts; assert the manifest; confirm the `@flue/runtime` dep + Node `>=22.19.0` floor; **fail closed** with an actionable message otherwise; secrets by name, blank ⇒ absent (FR-022/NFR-002). Makes T016 green.
- **T028** [P] Implement the sandbox + MCP bridges in `packages/plugins/plugin-runtime-flue/src/bridge/sandbox.ts` + `src/bridge/mcp.ts` — resolve the `ever.yml` choice: `ServerSandbox` (`node:vm`, default) ↔ Flue `local()`/`just-bash`/remote/container; `@ever-zero/proto-mcp` ↔ Flue `@modelcontextprotocol/sdk`; thin selectors over public surfaces, defaulting to Ever Zero's (FR-018/FR-020). Makes T017 green.

## Phase D — Integration

- **T029** Wire the `render:setup` hook in `packages/plugins/plugin-runtime-flue/src/hooks/render-setup.ts` — stage the transpiled `FlueModuleSet` into the `ever.output/flue/**` build cache and validate the tree (typecheck + `flue build` via T024) before serve, so the request-path facet always imports a gated entry module (FR-009/FR-014). Ties T024 + T025 + T026 together at boot.
- **T030** Wire runtime selection through the host — extend `apps/cli/src/config/runtime.ts` to recognize the `ever.yml` `runtime.flue` block (vendored from `contracts/flue-runtime-config.schema.json`) into the kernel `DeclarativeSelection` (the host parses `ever.yml`; the kernel never opens it), all keys optional with sane defaults, secrets by name (FR-002, Principle 1; CL-4). Additive to the CLI config surface.
- **T031** Wire the in-process run on a render cache miss — confirm `@ever-zero/runtime`'s existing miss-path (`runtime/src/handle.ts` `if (!ctx.hit)`, `runtime/src/providers.ts` `collectAgentStream`) obtains the request-path facet from the active runtime and that `FlueRuntime` serves it; the render `Output` stays `Untrusted<…>` until the §58 policy gate clears it; **no** `@ever-zero/runtime` behavior change beyond consuming the active runtime's facet (FR-011/FR-012/NFR-001). Add `packages/plugins/plugin-runtime-flue/test/miss-path.test.ts`.
- **T032** [P] Implement the opt-in deploy escalation in `packages/plugins/plugin-runtime-flue/src/run/deploy.ts` — when `runtime.flue.mode: deploy` (or an explicit `route` opt-in) is set, emit `export const route` and wire Flue's deploy targets (Node/Cloudflare/GitHub Actions/GitLab CI/Daytona/Render) + `@flue/sdk` through `DeployTargetRef`; default in-process emits no `route` and changes no default deploy target (FR-023). Add `packages/plugins/plugin-runtime-flue/test/deploy-optin.test.ts`.
- **T033** [P] Implement the channels bridge stub in `packages/plugins/plugin-runtime-flue/src/bridge/channels.ts` — surface Flue Channels (Slack/Teams/Discord/GitHub) as **reachable through the proposed `ChannelProviderRef`** when that seam + the v2 `AgentRuntimeRef` land; until then document reachable-when-enabled and contribute no active channel (FR-024; CL-5). Add `packages/plugins/plugin-runtime-flue/test/channels-reachable.test.ts`.
- **T034** `[x]` The REAL end-to-end test ships at `apps/e2e/test/flue-runtime.e2e.test.ts` (data → transpile → gate → in-process, creds-free; the real-`@flue/runtime` leg is `skipIf`-gated). The REAL substrate seams the audit flagged as unrealized now exist + are REAL-tested: (a) `loadRealFlueEngine` in `src/run/in-process.ts` imports the staged agent entry module via `@flue/runtime` and adapts `createAgent()` to one turn (FR-011) — proven over REAL on-disk modules in `test/run-real-engine.test.ts` + the provider request-facet; (b) `spawnFlueBuildRunner` in `src/eval-gate-flue.ts` spawns the public `flue` CLI as the L2 validator (FR-009) — proven over a REAL child process (pass / non-zero / CL-2 absent-binary fail-closed) in `test/spawn-flue-build.test.ts`; (c) the full real-`@flue/runtime` + real-`flue build` substrate leg is exercised in `test/flue-substrate.live.test.ts` (`skipIf` on the toolchain → skip-green on a fresh checkout, run live where installed; NFR-009).
- **T035** Workspace wiring so everything builds + tests from the repo root — `@ever-zero/plugin-runtime-flue` resolves; its workspace deps (`@ever-zero/core`/`@ever-zero/plugin`) link and `@flue/runtime`/`flue`/`@flue/sdk` are peer/optional (pulled only when selected); `pnpm build`/`typecheck`/`test` stay green across `packages/plugins/*` and the e2e harness; selecting Flue requires **no** edit to any `@ever-zero/*` package (FR-002/FR-025/NFR-001).

## Phase E — Polish

- **T036** [P] Author `packages/plugins/plugin-runtime-flue/README.md` from `quickstart.md` — the **integration-plugin README**: names **Flue** (the Astro team's Apache-2.0 OSS agent harness Ever Zero INTEGRATES via its public surface only, never vendored/forked), the value prop + key FR refs, "one wins per environment / resolved once at boot / swap, never fork the core (Principle 8)", opt-in selection in `ever.yml`, the honest seams (in-process default vs deploy opt-in; creds-free vs env-gated), and the boundaries (does NOT mint the seam (035), the generation engine (037), the policy gate (016), or native channels) (CON-001). Docs-only.
- **T037** [P] Add the integration concept doc `docs/extending/runtime-flue.md` (YAML frontmatter, `sidebar_position`) — how to opt the Flue runtime in, the `ever.yml` `runtime.flue` block, in-process-vs-deploy, sandbox/MCP choices, the code-free / generated-build-artifact posture, and that it is opt-in/never default. Names Flue (integration-plugin doc, the allowed exception). Docs-only.
- **T038** [P] Opt-in / native-default guard — assert that with no Flue token selected the plugin imports nothing from `@flue/runtime` and adds zero per-request indirection to the native hot path (extend `apply.test.ts` or add `packages/plugins/plugin-runtime-flue/test/native-default.test.ts`) (FR-002/NFR-001).
- **T039** [P] Sandboxed-build-step guard — assert the L1 typecheck + L2 `flue build` eval-gate steps run behind the `ever.yml` sandbox boundary (default `node:vm`, `egress: deny`) so generated Flue code is never executed un-gated, build graph included (add `packages/plugins/plugin-runtime-flue/test/sandbox-build.test.ts`) (NFR-005, Principle 6).
- **T040** [P] Latency/amplifier guard — assert a cosmetic fact edit causes **zero** model calls and zero re-transpile (same `dataVersion` → hit), and editing one of N tools causes exactly one regeneration, not N (add `packages/plugins/plugin-runtime-flue/test/regenerate-cost.test.ts`) (FR-017/NFR-001, Complexity & Risks "re-transpiling on cosmetic edits").
- **T041** [P] Record the open `[NEEDS CLARIFICATION]` items as tracked `TODO(NEEDS-CLARIFICATION, …)` comments at their decision sites, each linked to the spec Clarifications: no-facts-to-derive-from skeleton-vs-error (`src/materialize.ts`, CL-1 — owned by 037), missing-`flue`-build behavior (`src/eval-gate-flue.ts`, CL-2 — owned by 037), dep-absent/Node-floor fail-vs-fallback (`src/hooks/select.ts`, CL-3), run-mode `ever.yml` spelling (`apps/cli/src/config/runtime.ts`, CL-4), channels timing (`src/bridge/channels.ts`, CL-5). Docs/comments.
- **T042** [P] Update the touched surfaces' docs in the same change — note the new `@ever-zero/plugin-runtime-flue` opt-in package in the plugins index/README and confirm `apps/cli/src/config/runtime.ts`'s `runtime.flue` recognition is mentioned where the `ever.yml` surface is documented (the repo rule: every package/app touched gets its README/docs updated alongside) (CON-001). Docs-only.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T006 precede Phase B and C. The sample repo (T005) + the scripted fakes + offline `AgentProvider` + fake `flue build` (T006) gate every transpile/codegen/gate/run suite.
- **TDD ordering:** every Phase B test (T007–T018) is authored *red* before its Phase C/D counterpart: T007/T008→T019; T009→T020+T021; T010→T022; T011→T021; T012→T023; T013→T024; T014→T026; T015→T025; T016→T027; T017→T028; T018 holds across Core (no-vendor-leak).
- **Shell + contracts first:** T019 (the `definePlugin` shell) + the vendored contracts (T004) gate the `provides`/`hooks` wiring; the seam impls (`FlueRuntime`, `FlueMaterializer`) are registered by it.
- **Gen chain:** T020/T021 (deterministic scaffold + field maps) + T022 (copy) + T023 (AI codegen) → T024 (the `flue build` L2 gate) → T025 (`FlueMaterializer` composes them + 037's cache/commit) → T029 (`render:setup` stages + validates the tree).
- **Run chain:** T026 (`FlueRuntime` facet) depends on a staged+gated module (T025/T029); T031 (miss-path) on T026; T032 (deploy opt-in) on T026 + T021's optional `route`; T030 (CLI selection) on T019.
- **Manifest/bridge:** T027 (manifest + `select`) and T028 (sandbox/MCP bridges) are independent of the gen chain and can land alongside it; T033 (channels) is independent (stub).
- **Integration after core:** T029–T035 depend on a green Phase C; T034 (e2e) depends on the full chain (T019–T031) + the sample repo (T005); T035 (workspace wiring) once `src/` compiles.
- **Polish last:** T036–T042 depend on a green Phase C/D (the modules they document/guard must exist).

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 contracts + T002 package exist):**
```
T003 [P]  packages/plugins/plugin-runtime-flue/src/** stubs + manifest.ts
T004 [P]  packages/plugins/plugin-runtime-flue/src/{contracts,config}.ts (vendored)
T005 [P]  packages/plugins/plugin-runtime-flue/test/fixtures/sample-repo/
T006 [P]  packages/plugins/plugin-runtime-flue/test/fixtures/flue-fakes.ts (offline AgentProvider + fake flue build)
```

**Batch 2 — Tests-first, written red in parallel (after T003–T006):**
```
T007 [P]  test/apply.test.ts
T008 [P]  test/plugin-shell.test.ts
T009 [P]  test/transpile-deterministic.test.ts
T010 [P]  test/copy.test.ts
T011 [P]  test/substrate.test.ts
T012 [P]  test/codegen-tool.test.ts
T013 [P]  test/eval-gate-flue.test.ts
T014 [P]  test/provider-map.test.ts
T015 [P]  test/cache-commit.test.ts
T016 [P]  test/manifest.test.ts
T017 [P]  test/bridge.test.ts
T018 [P]  test/no-vendor-leak.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins.

**Batch 3 — Independent gen/bridge modules (after T019 shell + T004 vendored contracts):**
```
T020 [P]  src/gen/agent-skeleton.ts (renderFlueAgent)
T021 [P]  src/gen/field-maps.ts (model pi-ai string / instructions / sandbox / MCP / route)
T022 [P]  src/gen/copy.ts (SKILL.md + user tools verbatim)
T023 [P]  src/gen/codegen-tool.ts (YAML/learned tool → typed module via AgentProviderRef)
T028 [P]  src/bridge/{sandbox,mcp}.ts (ever.yml choices, default to Ever Zero's)
```
They converge at `FlueMaterializer` (T025) → `render:setup` (T029) → `FlueRuntime` (T026).

**Batch 4 — Polish (after Phase C/D green):**
```
T036 [P]  packages/plugins/plugin-runtime-flue/README.md (integration-plugin README, names Flue)
T037 [P]  docs/extending/runtime-flue.md
T038 [P]  native-default / opt-in guard
T039 [P]  sandboxed-build-step guard
T040 [P]  regenerate-cost / cosmetic-edit guard
T041 [P]  NEEDS-CLARIFICATION TODOs (CL-1…CL-5)
T042 [P]  touched-surface docs/README updates
```

## Phase 5 — End-to-end wiring (the materialize seam is BOUND, CL-1 resolved)

The Phase A–D tasks built and unit-tested every stage in isolation (179 tests green), but a completeness
audit found the kernel-driven path unwired: the plugin contributed no `MaterializationProviderRef`, so a
real `runtime: flue` boot left `booted.materialize` `undefined`, and `requestFacet` threw eagerly at boot.
This phase closes those gaps end-to-end. Strictly additive; OSS-default preserved; creds-free.

```
T043     packages/kernel/src/lifecycle/resolve-materialize.ts + kernel.ts — thread the resolved default
         AgentProvider + per-plugin options onto the materialize provider factory ctx (mirrors
         resolve-runtime; vendor-free; a deterministic provider's eager impl unaffected). The 037 AI path is that agent.
T044     src/materialize.ts — make makeFlueMaterializationProvider SELF-CONTAINED (deterministic-provider precedent):
         materialize(facts,target) produces the module set itself (det agent + verbatim copy + AI tool
         bodies via the injected agent), born Untrusted; replaces the dead injected-"driver" delegation.
         FlueMaterializeError on a no-facts / no-agent required slot (CL-1).
T045     src/gen/tool-schema.ts — the canonical FLUE_TS_MODULE_SCHEMA the AI tool path constrains to
         (moved out of the e2e helper into src).
T046     src/index.ts — provides[] adds MaterializationProviderRef → makeFlueMaterializationProvider
         (reads ctx.agent); register() stays a no-op (eve parity). booted.materialize now BINDS.
T047     src/provider.ts + src/run/in-process.ts — LAZY requestFacet (makeLazyInProcessFacet, the eve
         createEveRequestFacet precedent) so RuntimeRegistry construction never throws at boot; the
         FR-022 fail-closed error fires only on generate()/stream().
T048     src/config.ts (+ contracts + schema) — wire the documented runtime.flue.mcp key (ever default /
         runtime opt-in), closing the doc↔schema drift (FR-020).
T049 [P] test/honest100-coverage.test.ts, test/plugin-shell.test.ts, test/lazy-facet.test.ts,
         test/error-branches.test.ts, test/provider-runtime.test.ts — update to the self-contained +
         lazy + bound-provides behavior; materialize-from-FactBundle + lazy-facet witnesses (186 green).
T050 [P] apps/e2e/test/e-f46* — e-f46 asserts booted.materialize is now DEFINED; NEW e-f46b drives
         boot(runtime:flue) → booted.materialize.provider.materialize → stageAndValidateFlue → served
         turn over the sample repo (creds-free; the integrated data→transpile→gate→serve witness).
T051 [P] docs + spec — fix the outDir/.ever-build drift, the cache-key tuple, the mcp wire, and resolve
         CL-1…CL-5 into decisions; README updated.
```

