# Tasks: Core contracts: Agent, Grounding, Decode

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: the three seam interfaces that live in `packages/core` (`@ever-zero/core`) — `AgentProvider`, `GroundingProvider`, and the OPTIONAL `DecodeBackend` — plus the shared structured-`Output` shape they converge on, the `StandardSchema` description layer, the `Untrusted<T>` brand, and the re-export of the three capability-token refs owned by `@ever-zero/plugin` (feature 001). This feature defines **interface shapes only** + a parameterised conformance suite. No adapter, no model SDK, no agent framework, no retrieval/vector engine, no decode engine (FR-016). Adapters (`packages/plugins/*`, features 007+), the request runtime (`packages/runtime`, feature 003), the render IR catalog / json-render (`RenderEngine`, feature 004), the kernel resolution machinery (feature 001), and the policy gate (feature 016) live in other features and are out of scope here — referenced only as imported types or seams.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish. Real paths come from the plan's "Project Structure".
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green. The conformance suites are parameterised (`run*Conformance(make)`, per `contracts/conformance.md`) exercised against trivial **fakes**; the same assertion lists future Python/Rust runtimes re-run (FR-017, NFR-006).
>
> **STATUS (shipped — docs alignment pass).** The contracts shipped: `packages/core/src/{agent,grounding,decode,schema}/*`, `untrusted.ts`, `tokens.ts`, `data-repo.ts`, plus the additive `agentic/` and `policy/` subsystems. Tests shipped under `packages/core/test/`. **Shipped file-name reconciliation:** the parameterised runners live in `test/conformance.ts`; the fakes in `test/fakes.ts`; the per-seam assertions run from `test/contracts.test.ts` (A/B/C) and `test/swappability.test.ts` (D), with `test/untrusted.test.ts`, `test/data-repo.test.ts`, `test/agentic.test.ts`, `test/placement.test.ts`, `test/primitives.test.ts`, `test/edge-and-boundary.test.ts`, `test/improvements.test.ts` covering the rest. The per-file task names below (e.g. `agent-provider.contract.test.ts`) are the ORIGINAL plan; the assertions they specify all SHIPPED, consolidated into the files just listed — no assertion was dropped. Tasks are checked `[x]` where genuinely complete; new Phase F tasks cover the additive seams (FR-018…FR-023).

---

## Phase A — Setup (package.json, tsconfig extending ../../tsconfig.base.json, deps, src scaffolding stubs)

- [x] **T001** Update the `@ever-zero/core` package manifest at `packages/core/package.json` — keep `name: @ever-zero/core`, `type: module`; add `peerDependencies` on `@ever-zero/plugin` (workspace, types only — for the re-exported token refs, plan "Key dependencies"); add `vitest` (+ `@vitest/coverage` optional) and `typescript` devDeps; add a `test` script (`vitest run`) alongside the existing `build`/`typecheck`. Assert **NO** dependency on a model SDK, agent framework, retrieval/vector engine, or decode engine, and **no** hard dependency on Zod — only the Standard-Schema *type* (CON / FR-016, NFR-001, plan "Key dependencies", §30 invariant). **Shipped:** the manifest declares `@standard-schema/spec` (`^1.0.0`, the vendor-neutral schema *interface*, types only — NOT a validator), `@ever-zero/plugin` (peer + dev, workspace), and `vitest`/`typescript`/`@types/node` devDeps, with a `test` (`vitest run`) script. This satisfies the assertion: `@standard-schema/spec` is the interface, not Zod/Valibot/ArkType (FR-020).

- [x] **T002** [P] Add `packages/core/tsconfig.json` extending the repo base with `"extends": "../../tsconfig.base.json"`, `"include": ["src"]`, `strict: true`, and a `composite`/`references` project ref to `../plugin` (types only) so the token refs import as types without a vendor edge (plan Project Structure note; tsconfig.base `docs`: `packages/*` → `../../tsconfig.base.json`). Add a sibling `packages/core/tsconfig.test.json` (or `include` widening) covering `test/` for the conformance suite.

- [x] **T003** [P] Add `packages/core/vitest.config.ts` wiring Vitest over `packages/core/test/`, including a separate `tsc --noEmit` type-check pass for the type-level contract tests and support for `// @ts-expect-error` negative fixtures (FR-002/FR-004 structured-only typing; conformance C-suite is type-driven). Node ≥ 24 + Vitest per plan "Testing" / Appendix L.1.

- [x] **T004** [P] Scaffold the `@ever-zero/core` source tree — replace the placeholder `packages/core/src/index.ts` barrel and create typed stub files (each exporting the interface name with a `// @ts-expect-error not-implemented` body or `throw new Error('not implemented')` for value exports) so imports resolve while tests are written red:
  - `packages/core/src/agent/agent-provider.ts`, `packages/core/src/agent/output.ts`, `packages/core/src/agent/model-field.ts`
  - `packages/core/src/grounding/grounding-provider.ts`, `packages/core/src/grounding/source-ref.ts`
  - `packages/core/src/decode/decode-backend.ts`, `packages/core/src/decode/grammar.ts`
  - `packages/core/src/schema/standard-schema.ts`
  - `packages/core/src/untrusted.ts`
  - `packages/core/src/tokens.ts`
  - `packages/core/src/index.ts` (re-export barrel)
  (Project Structure; existing `src/index.ts` placeholder is overwritten.)

- [x] **T005** [P] Add the three typed capability-token refs to `@ever-zero/plugin` at `packages/plugin/src/tokens.ts` (or extend `packages/plugin/src/index.ts` where `ProviderRef<T>`/`defineToken` already live) — `AgentProviderRef`, `GroundingProviderRef`, `DecodeBackendRef`, each `ProviderRef<…>` pointing *at* the `@ever-zero/core` interfaces (imported as **types only** so plugin does not gain a core value edge). `@ever-zero/core/src/tokens.ts` re-exports these (data-model "capability tokens / seam sockets"; plan "Key dependencies"; FR-014). Depends on the core stubs (T004) existing for the type targets. **Shipped (drift note, FR-023):** the three ref INSTANCES are defined in `packages/core/src/tokens.ts` itself, each `defineToken<T>("@ever-zero/core:…")` using `@ever-zero/plugin`'s factory and pointing at the core interfaces; `@ever-zero/plugin` separately keeps its own known-ref set (including its `AgentProviderRef`) pointing at the same `@ever-zero/core` `AgentProvider` type — so the FACTORY is owned by 001 but the 002 token instances live in core. `ProviderRef` is re-exported from core for adapter annotations.

- [x] **T006** Add the shared test fakes/fixtures used across the conformance suites under `packages/core/test/fixtures/` — `fake-agent.ts` (a hosted-style + a local-style `AgentProvider`, both `generate`→`Output` / `stream`→ends-in-`final`, mirroring quickstart §1/§4), `fake-grounding.ts` (a `GroundingProvider` with an empty-result branch and **no** `embed`, quickstart §3), `fake-decode.ts` (a `DecodeBackend` whose `constrain` is valid-by-construction, quickstart §5), a `fake-standard-schema.ts` (a trivial `StandardSchema` validator, not Zod), and a sample `Output`/`SourceRef` value. Depends on T004 (type exports import-resolvable). **Shipped as** a single `packages/core/test/fakes.ts` — `makeFakeAgent(label)` (hosted/local/browser-style), `makeFakeGrounding(facts, withEmbed)` (empty-result branch; `embed` optional), `makeFakeDecode()` (valid-by-construction `constrain`), and `fakeSchema` (vendor "fake", no validator) — all helpers consolidated into one file; no fixture was dropped.

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### AgentProvider conformance (`contracts/conformance.md` §A)

- [x] **T007** [P] Write `packages/core/test/agent-provider.contract.test.ts` as the parameterised suite `runAgentConformance(make: () => AgentProvider)` and run it against the two fakes (T006): **A1** `generate(p,o)` resolves to a single `Output` whose `plan` is a structured IR node (`type`/`props`), never a markup/prose string (FR-002, FR-004, acceptance #1); **A2** `stream(p,o)` yields ≥0 `{kind:"partial"}` deltas and terminates in exactly one `{kind:"final", output}` equivalent in kind to `generate`'s result (FR-003, acceptance #2); **A3** changing `opts.model` (`ModelRef`) changes neither contract shape nor result kind — the model is a field, not the handler (FR-001, FR-005, acceptance #3); **A5** the surface is `generate`/`stream` ONLY — assert (type-level + runtime) no retrieval/RAG method exists on `AgentProvider` (FR-008, D5, acceptance #4). Must fail (stubs). **Shipped as** `runAgentConformance(make)` in `test/conformance.ts`, exercised from `test/contracts.test.ts`; A6 (abort) is a `test.todo` pending C1; the new **A7** (optional agentic `GenOpts` fields keep the surface at two methods, FR-022) is covered in `test/agentic.test.ts` — see new task T035.

- [x] **T008** [P] Write `packages/core/test/agent-location.contract.test.ts` — **A4**: the identical adapter shape is satisfiable by a hosted, a local, and an in-browser fake (three `make()`s all pass A1–A5); the suite asserts the **interface**, not the location (FR-006, §12, acceptance #3). Must fail.

- [x] **T009** [P] Write the abort edge-case test `packages/core/test/agent-abort.contract.test.ts` — **A6 (open)**: on `opts.signal` abort mid-`stream`, the stream does NOT emit `{kind:"final"}` and surfaces termination distinctly from completion (data-model "aborted stream MUST NOT surface a partial mistaken for final"; FR-003 edge case). Encode the open `[NEEDS CLARIFICATION] C1` (surfaced-error vs discardable-partial) as a `test.todo`/skipped assertion pending Governance. Must fail.

### GroundingProvider conformance (`contracts/conformance.md` §B)

- [x] **T010** [P] Write `packages/core/test/grounding-provider.contract.test.ts` as `runGroundingConformance(make: () => GroundingProvider)`: **B1** `retrieve(query, filters?)` resolves to `SourceRef[]`, each carrying an `id` (and optionally `uri`/`dataVersion`/`snippet`/`score`) (FR-007, acceptance #4); **B2** a no-match query returns a **well-formed empty array**, never a fabricated `SourceRef` (edge case, Principle 5, NFR-001, acceptance "grounding returns nothing"); **B3** an adapter with **no** `embed` is still conformant — the suite passes with `embed` absent (FR-007, edge case "backend lacks embeddings"). Must fail.

- [x] **T011** [P] Write `packages/core/test/grounding-default.contract.test.ts` — **B4**: a built-in data-repo-style retriever fake conforms with **no external backend** configured (FR-009, §75.3 GROUND, acceptance #5); assert (type-level) that a vector-DB/hybrid adapter would be expressible purely as a different `GroundingProvider` without touching `AgentProvider` (FR-008). Must fail.

### Untrusted-by-construction (`contracts/conformance.md` §B5, §D; NFR-007)

- [x] **T012** [P] Write `packages/core/test/untrusted.contract.test.ts` — **B5**: returned `SourceRef`s and the `Output` are typed `Untrusted<>` such that no API path lets the runtime treat them as trusted/executable without an explicit unwrap; assert the brand carries **no enforcement** (the policy gate, feature 016, enforces) via positive + `// @ts-expect-error` negative fixtures (NFR-007, Appendix F, data-model `Untrusted<T>`). Must fail.

### DecodeBackend conformance (`contracts/conformance.md` §C)

- [x] **T013** [P] Write `packages/core/test/decode-backend.contract.test.ts` as `runDecodeConformance(make: () => DecodeBackend)`: **C1d** when a `DecodeBackend` is resolved, `constrain(prompt, grammar)` yields a `Token` stream whose concatenation is **structurally valid against the grammar by construction** (not by post-hoc validation) (FR-011, Principle 3, acceptance #6); **C2d** with **no** `DecodeBackend` resolved, the trio still satisfies the structured-output guarantee via the adapter's provider-mode and the `AgentProvider` contract is byte-identical to the with-Decode case (FR-012, acceptance #7). Must fail.

- [x] **T014** [P] Write the unsupported-constrain edge test `packages/core/test/decode-incapable.contract.test.ts` — **C3d (open)**: a backend asked to `constrain` against a grammar it cannot guarantee does NOT silently return unconstrained output presented as constrained (edge case "constrained generation against an unsupported backend"). Encode the open `[NEEDS CLARIFICATION] C2` (reject vs route vs validate-and-repair) as a `test.todo`/skipped assertion pending Governance. Must fail.

### Schema description layer (FR-013)

- [x] **T015** [P] Write `packages/core/test/standard-schema.test.ts` — an `Output.schema` and a `Grammar` are described against the validator-agnostic `StandardSchema<T>` interface (the `~standard` shape), so the **same field definitions** feed validation and (via `Grammar`) constrained decode, and the validator (Zod default) is swappable without changing the contract; assert (type-level) the contract does NOT import Zod (FR-013, acceptance #8, plan "Standard-Schema vs Zod coupling"). Must fail.

### Seam-resolution & swappability (`contracts/conformance.md` §D)

- [x] **T016** Write `packages/core/test/swappability.contract.test.ts` end-to-end against the three token refs and the fakes (T006) — **D1s** exactly **one** `AgentProvider`, **one** `GroundingProvider`, and **at most one** `DecodeBackend` resolve per environment (FR-014, acceptance #9); **D2s** two different fake `AgentProvider`s (hosted-style → local-style) both pass A1–A5 and the surrounding orchestration (resolve → ground → cache → generate → validate → project, stubbed) is **behaviourally identical** across the swap — only the resolved token differs (FR-015, acceptance #3, §75.3, quickstart §4); **D3s** each seam is referenced by **typed token**, never a vendor identity on the request path (FR-014). Depends on the fakes (T006) and the per-seam suites (T007–T015) existing red.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

> Implement in dependency order: shared primitives (`untrusted`, `standard-schema`) → `Output` → `AgentProvider` → `GroundingProvider`/`SourceRef` → `DecodeBackend` → token re-exports → barrel.

- [x] **T017** Implement the `Untrusted<T>` brand in `packages/core/src/untrusted.ts` — `Untrusted<T> = T & { readonly __untrusted: unique symbol }` with a typed (no-enforcement) `brandUntrusted`/`unwrap` boundary; the brand carries NO policy logic (enforcement is feature 016) (NFR-007, Appendix F, data-model "Untrusted<T>"). Makes T012 green. No model/grounding import.

- [x] **T018** [P] Implement the `StandardSchema<T>` description interface in `packages/core/src/schema/standard-schema.ts` — the validator-agnostic `~standard`-style `{ validate(input): T | Issues }` shape, depending on the Standard-Schema *type* only and importing **no** Zod (FR-013, D9, plan "Standard-Schema vs Zod coupling"). Makes T015 green.

- [x] **T019** Implement `Output`/`Delta` (+ `PlanNode` abstract placeholder) in `packages/core/src/agent/output.ts` — `Output = Untrusted<{ plan: PlanNode; schema: StandardSchema<unknown> }>` (abstract `PlanNode`, NOT bound to json-render — that catalog is feature 004's `RenderEngine`), and `Delta = {kind:"partial";patch} | {kind:"final";output}` per `contracts/agent-provider.ts` + data-model "Output / Delta" (FR-002, FR-003, FR-004, FR-013, D4, plan "Output abstraction boundary"). Depends on T017, T018.

- [x] **T020** Implement `ModelRef`/`Prompt`/`GenOpts` and the `AgentProvider` interface in `packages/core/src/agent/model-field.ts` + `packages/core/src/agent/agent-provider.ts` — `ModelRef = string | {provider;model}` as one swappable **field** (not a contract), `Prompt`/`StructuredPrompt`, `GenOpts {model?,seed?,maxTokens?,signal?}`, and `AgentProvider { generate(p,o?): Promise<Output>; stream(p,o?): AsyncIterable<Delta> }` with **no** retrieval surface and tools kept adapter-internal, per `contracts/agent-provider.ts` (FR-001–FR-006, FR-008, D1/D2). Makes T007, T008, T009 green. Depends on T019.

- [x] **T021** [P] Implement `Json`/`Vector`/`SourceRef` and the `GroundingProvider` interface in `packages/core/src/grounding/source-ref.ts` + `packages/core/src/grounding/grounding-provider.ts` — `SourceRef = Untrusted<{id; uri?; dataVersion?; snippet?; score?}>`, `Vector = number[] | Float32Array`, and `GroundingProvider { retrieve(query, filters?: Json): Promise<SourceRef[]>; embed?(text): Promise<Vector> }` (embed OPTIONAL), per `contracts/grounding-provider.ts` (FR-007, FR-008, FR-009, Principle 5). Makes T010, T011 green. Depends on T017.

- [x] **T022** [P] Implement `Grammar`/`Token` and the optional `DecodeBackend` interface in `packages/core/src/decode/grammar.ts` + `packages/core/src/decode/decode-backend.ts` — `Grammar = Untrusted<unknown>` (derived from the target `StandardSchema`), `Token = {id;text}`, and `DecodeBackend { complete(p,o?): Promise<string>; constrain(p, g: Grammar): AsyncIterable<Token> }`, importing `Prompt`/`GenOpts` from the agent contract, per `contracts/decode-backend.ts` (FR-010, FR-011, FR-012, D7/D8). Makes T013, T014 green. Depends on T017, T020 (Prompt/GenOpts), T018 (Grammar↔schema link).

- [x] **T023** Implement the token re-export in `packages/core/src/tokens.ts` — re-export `AgentProviderRef`, `GroundingProviderRef`, `DecodeBackendRef` from `@ever-zero/plugin` (the refs owned by feature 001) pointed at the now-real `@ever-zero/core` interfaces, asserting cardinality intent (one/one/at-most-one) in comments (FR-014, data-model "capability tokens"). Depends on T005 (plugin refs), T020–T022 (interfaces exist). Makes T016's token resolution typecheck.

- [x] **T024** Implement the public barrel `packages/core/src/index.ts` — re-export the three contracts, `Output`/`Delta`/`ModelRef`/`Prompt`/`GenOpts`, `SourceRef`/`Json`/`Vector`, `Grammar`/`Token`, `StandardSchema`, `Untrusted`, and the three token refs; remove the pre-alpha placeholder `AgentProvider`/`GroundingProvider` interfaces and `VERSION` stub. Makes T016 (+ all imports in B) green. Depends on T017–T023.

---

## Phase D — Integration (wire the conformance suite into the runner; expose the seam to runtime/kernel)

- [x] **T025** Wire the parameterised conformance suites into the package test runner so `runAgentConformance` / `runGroundingConformance` / `runDecodeConformance` (T007/T010/T013) are exported from `packages/core/test/conformance.ts` and re-runnable by any adapter package (the executable form of `contracts/conformance.md` / §16 / FR-017). This is the seam features 007+ adapters import to self-certify; assert the suite runs green against the fakes (T006). Updates `packages/core/test/conformance.ts` + `packages/core/vitest.config.ts`.

- [x] **T026** Confirm the token-resolution seam against the feature-001 kernel — an integration test `packages/core/test/seam-resolution.test.ts` that registers the fakes behind `AgentProviderRef`/`GroundingProviderRef`/`DecodeBackendRef` in a kernel registry and asserts exactly one Agent / one Grounding / at most one Decode resolve, the runtime thereafter holding tokens not vendors (FR-014, FR-015, §75.3, plan "Token resolution = one winner per seam"). Imports `@ever-zero/kernel`/`@ever-zero/plugin` as the resolver; no vendor wiring. Extends T016.

- [x] **T027** Document and pin the `Output`→`RenderEngine` seam boundary in `packages/core/src/agent/output.ts` — a typed comment/marker that `PlanNode` is abstract here and the concrete json-render IR catalog is lowered by feature 004's `RenderEngine`, so `@ever-zero/core` never imports json-render (the seam feature 004 consumes) (FR-016, plan "Output abstraction boundary is load-bearing", §58/§75.3). No vendor wiring; abstract `PlanNode` only.

- [x] **T028** Wire workspace + scripts so `@ever-zero/core` builds/tests/typechecks from the repo root — confirm `packages/core` is covered by the existing `pnpm-workspace.yaml` (`packages/*` glob) and that root `package.json` `build`/`test`/`typecheck` (`pnpm -r …`) pick up the new `test` script (T001) and `tsconfig.json` (T002); confirm `@ever-zero/core` and the `@ever-zero/plugin` token refs resolve across the workspace (quickstart prereqs). Touches root `package.json`/`pnpm-workspace.yaml` only if a gap is found; otherwise verification-only.

---

## Phase E — Polish (docs, perf, edge cases, eval hooks)

- [ ] **T029** [P] Author `packages/core/README.md` from `quickstart.md` — the three contracts, the model-as-field point (§2), the separate grounding seam (§3), the Agent swap proving byte-identical orchestration (§4), the optional Decode + two structured-output routes (§5), and the no-vendor invariant check (§6). Docs-only (FR-001–FR-016). **STATUS: not yet shipped** — `packages/core/README.md` does not exist as of this docs pass (the package self-documents via rich JSDoc in `src/index.ts` and per-file headers). Left OPEN, not removed; covers T040's scope too.

- [x] **T030** [P] Add the no-vendor dependency-boundary guard `packages/core/test/dependency-boundary.test.ts` (the **D4s** assertion + a lint rule) — assert no `@ever-zero/core` source file imports a concrete model SDK, agent framework, retrieval/vector engine, or decode engine, and **no** hard Zod import (only the Standard-Schema type) (FR-016, NFR-004, §30 invariant, quickstart §6). If any contract names a vendor, fail the build.

- [x] **T031** [P] Add the boot-once / no-per-request-resolution assertion `packages/core/test/no-hot-path.test.ts` — assert the contract shapes impose no per-request resolution cost: the kernel resolves one Agent / one Grounding / at most one Decode once at boot and the request path holds tokens only; `stream` supports incremental delivery and `Output` is cacheable-by-construction (the unit §10's cache keys) (FR-014, plan "Performance & constraints", §75.3). Edge case / perf.

- [x] **T032** [P] Add the structured-output-only guard `packages/core/test/structured-only.test.ts` — positive + `// @ts-expect-error` negative fixtures proving the Agent's final result can ONLY be a structured `Output` (plan/IR), never free-form markup/prose, on both `generate` and the `stream` terminal `final` (FR-004, NFR-002, Principle 3, acceptance #1). Edge case.

- [x] **T033** [P] Record the four open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites, each linked to `quickstart.md`/`plan.md` "Complexity & Risks" and routed to Governance — **C1** stream-abort behaviour (`packages/core/src/agent/agent-provider.ts`, T020/T009), **C2** constrained-generation-on-incapable-backend (`packages/core/src/decode/decode-backend.ts`, T022/T014), **C3** provenance-on-`Output` vs grounding-only (`packages/core/src/agent/output.ts`, T019), **C4** tool-loop on the `AgentProvider` surface vs adapter-internal (`packages/core/src/agent/agent-provider.ts`, T020). Docs/comments.

- [x] **T034** [P] Add the conformance-suite reuse note in `packages/core/test/conformance.ts` (and `README.md`) — document that future Python/Rust runtimes re-run the SAME assertion lists (A/B/C/D) over their native adapters so the implementations stay equivalent without forking the contract (FR-017, NFR-006, §16). Docs/comments.

> **Shipped-test consolidation note (T030–T032).** The `dependency-boundary.test.ts` / `no-hot-path.test.ts` / `structured-only.test.ts` assertions shipped consolidated into `test/edge-and-boundary.test.ts`, `test/improvements.test.ts`, and the structured-Output guards exercised from `test/contracts.test.ts` (via `isPlanNode`/`isOutputPayload`). No assertion was dropped; only the file grouping differs from the original plan.

---

## Phase F — Shipped additive seams (FR-018…FR-023; additive — no Phase A–E task removed)

> These tasks were added after the original A–E plan to cover the OPTIONAL seams hardening introduced WITHOUT changing the Agent/Grounding/Decode trio. Each is `[x]` because the seam shipped; they exist so the task list stays complete and traceable. New per-seam conformance is §E of `contracts/conformance.md`.

- [x] **T035** [P] Surface the OPTIONAL agentic primitives on `GenOpts` in `packages/core/src/agent/agent-provider.ts` — add the optional fields `providerOptions?`, `skills?: SkillRef[]`, `memory?: MemoryStore`, `tools?: ToolSet`, `stopWhen?: StopCondition`, all imported as types from `../agentic/*`, WITHOUT adding any `AgentProvider` method (surface stays `generate`/`stream`). RESOLVES C4 additively: the bounded loop is adapter-executed; outputs fold into the structured `Output` (FR-018, FR-022). Covered by `test/agentic.test.ts` (assertion §E4 / A7).

- [x] **T036** [P] Implement the agentic-primitive shapes under `packages/core/src/agentic/` (owned by feature 027 §16b, surfaced here) — `skills.ts` (`SkillRef`/`SkillManifest`/`BundledResource` + `validateSkillManifest`/`SKILL_NAME_PATTERN`), `memory.ts` (`MemoryStore`/`MemoryBackend`/`MemoryOp`/`MEMORY_ROLE`), `tools.ts` (`ToolDef`/`ToolSet`/`isStopTool`/`isExecutableTool`), `loop.ts` (`StopCondition`/`stepCountIs`/`DEFAULT_STEP_COUNT`/`resolveStopCondition`/`ToolLoop`/`PrepareStep`), `gate.ts` (`PolicyGateHook`/`PrimitiveAccess`/`GateDecision`/`ALLOW_ALL_GATE`/`deny`), and an `index.ts` barrel. Vendor-free; the executing runner lives in 007. Re-exported from `@ever-zero/core` (FR-022). Covered by `test/agentic.test.ts`.

- [x] **T037** [P] Implement the vendor-free data-repo conventions in `packages/core/src/data-repo.ts` — `DataVersion`, `DataRepoRef`, the `datarepo:` scheme (`DATA_REPO_URI_SCHEME`/`DATA_REPO_URI_PREFIX`) and pure helpers `isDataRepoUri`/`dataRepoUri`/`parseDataRepoUri`/`normalizeRepoPath`/`dataRepoProvenance`; `normalizeRepoPath` strips leading `./`/`/`/`../` (traversal hardening). No git/vector/SDK import (FR-021, Constitution P1, §75.3 GROUND). Covered by `test/data-repo.test.ts` (assertion §E3).

- [x] **T038** [P] Ship the constructor/guard helpers + full Standard-Schema surface (FR-019/FR-020) — `makeOutput`/`partial`/`final`/`isFinal`/`isPartial`/`isDelta`/`isPlanNode`/`isOutputPayload` (`output.ts`); `makeSourceRef`/`isVector`/`isSourceRefPayload`/`canEmbed` (`source-ref.ts`/`grounding-provider.ts`); `grammarFromSchema` (`grammar.ts`); `isStructuredModelRef`/`isModelRef`/`modelRefToString`/`parseModelRef` (`model-field.ts`); `brandUntrusted`/`unwrap`/`isUntrusted`/`mapUntrusted` (`untrusted.ts`); the `StandardSchema*`/`Infer*`/`isStandardSchema`/`isSchemaSuccess`/`isSchemaFailure`/`getSchemaVendor`/`validate`/`validateSync` surface (`standard-schema.ts`), depending on `@standard-schema/spec` types only — no validator import. Covered by `test/contracts.test.ts` / `test/untrusted.test.ts` (assertions §E1/§E2).

- [x] **T039** Define the three capability-token refs in `packages/core/src/tokens.ts` (FR-023) — `AgentProviderRef`/`GroundingProviderRef`/`DecodeBackendRef`, each `defineToken<T>("@ever-zero/core:…")` via `@ever-zero/plugin`'s factory and pointing at the core interfaces; re-export `ProviderRef`. Exported from `@ever-zero/core`'s barrel. Covered by `test/swappability.test.ts` (assertion §E5).

- [ ] **T040** [P] Update `packages/core/README.md` to document the shipped additive seams (the optional agentic `GenOpts` fields with the surface unchanged; data-repo conventions; the constructor/guard helper surface; the `@standard-schema/spec` types-only dependency) so the README matches the shipped `@ever-zero/core` barrel. Docs-only (FR-018…FR-023).

> **Open governance items (NOT tasks — pending decisions, encoded as stable seams):** C1 (stream-abort) — `GenOpts.signal` + `Delta` union, A6 `test.todo`; C2 (incapable-constrain) — separate `complete`/`constrain`, C3d `test.todo`; C3 (provenance-on-`Output`) — reserved `OutputPayload.provenance?` comment in `output.ts`. When Governance decides, the `test.todo`s become real assertions with no contract reshape (research.md "Known gaps / follow-ups").

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T004 precede all of Phase B and C. T005 (plugin token refs) depends on the core stubs (T004) for its type targets; T006 (fakes) depends on T004 and gates the conformance tests T007–T016.
- **TDD ordering:** every Phase B test is authored *red* before its Phase C counterpart. Specifically: T007/T008/T009→T020, T010/T011→T021, T012→T017, T013/T014→T022, T015→T018, T016→{T023, T024}.
- **Shared primitives before contracts:** T017 (`Untrusted`) blocks T019, T020, T021, T022. T018 (`StandardSchema`) blocks T019, T022. T019 (`Output`/`Delta`) blocks T020. T020 (Agent + `Prompt`/`GenOpts`) blocks T022 (Decode imports `Prompt`/`GenOpts`).
- **Token re-export needs both ends:** T023 depends on T005 (refs in `@ever-zero/plugin`) and T020–T022 (the interfaces the refs point at). T024 (barrel) depends on T017–T023.
- **Integration after core:** T025 depends on T007/T010/T013 + T024; T026 depends on T023/T024 + the feature-001 kernel; T027 refines T019; T028 lands once the package compiles (after T024) and runs before the full suite is reported green.
- **Polish last:** T029–T034 depend on a green Phase C/D (the modules they document, profile, or audit must exist).
- **Phase F (additive seams):** T035 (GenOpts surfacing) depends on T036 (agentic shapes) for its imported types and on T020 (the `AgentProvider`/`GenOpts` base). T037 (data-repo) depends on T021 (`SourceRef`). T038 (helpers) refines T017–T022. T039 (token instances) supersedes the T005/T023 "re-export" plan with in-core `defineToken` definitions (FR-023) and depends on T020–T022. T040 (README) depends on T029 + a green Phase F. None of T035–T040 changes a Phase A–E task.

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 manifest exists):**
```
T002 [P]  packages/core/tsconfig.json (+ tsconfig.test.json)
T003 [P]  packages/core/vitest.config.ts
T004 [P]  packages/core/src/** stubs (agent/, grounding/, decode/, schema/, untrusted, tokens, index)
```
Different files, no shared state — run together. (T005 then T006 follow once T004's type exports resolve.)

**Batch 2 — Tests-first, written red in parallel (after T006 fakes exist):**
```
T007 [P]  test/agent-provider.contract.test.ts
T008 [P]  test/agent-location.contract.test.ts
T009 [P]  test/agent-abort.contract.test.ts
T010 [P]  test/grounding-provider.contract.test.ts
T011 [P]  test/grounding-default.contract.test.ts
T012 [P]  test/untrusted.contract.test.ts
T013 [P]  test/decode-backend.contract.test.ts
T014 [P]  test/decode-incapable.contract.test.ts
T015 [P]  test/standard-schema.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T016 swappability follows once these exist.)

**Batch 3 — Independent core contract modules (after T017 `Untrusted` + T018 `StandardSchema`):**
```
T021 [P]  src/grounding/{source-ref,grounding-provider}.ts   (needs T017)
T022 [P]  src/decode/{grammar,decode-backend}.ts             (needs T017, T018, T020)
```
The Agent chain (T019→T020) proceeds in series; grounding and decode converge only at the barrel (T024).

**Batch 4 — Polish (after Phase C/D green):**
```
T029 [P]  packages/core/README.md
T030 [P]  test/dependency-boundary.test.ts   (no-vendor / no-Zod guard) → shipped in edge-and-boundary.test.ts
T031 [P]  test/no-hot-path.test.ts           (boot-once / no per-request resolve) → shipped in improvements.test.ts
T032 [P]  test/structured-only.test.ts       (structured-Output-only guard) → shipped via contracts.test.ts guards
T033 [P]  C1–C4 NEEDS-CLARIFICATION TODOs at decision sites
T034 [P]  conformance-suite reuse note (Python/Rust equivalence)
```

**Batch 5 — Additive seams (Phase F; shipped):**
```
T036 [P]  src/agentic/{skills,memory,tools,loop,gate,index}.ts   (feature 027 shapes)
T037 [P]  src/data-repo.ts                                        (datarepo: conventions, FR-021)
T038 [P]  constructor/guard helpers + full StandardSchema surface (FR-019/FR-020)
T035      src/agent/agent-provider.ts GenOpts surfacing           (needs T036; FR-018/FR-022)
T039      src/tokens.ts defineToken instances                     (needs T020–T022; FR-023)
T040 [P]  packages/core/README.md additive-seams update           (OPEN — README not yet created)
```
