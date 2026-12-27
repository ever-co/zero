# Tasks: Default AgentProvider on AI SDK 6

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: `packages/plugins/provider-ai-sdk` (`@ever-zero/provider-ai-sdk`) — the first-party **default `AgentProvider`** adapter built on the **Vercel AI SDK 6** `ToolLoopAgent`, routed hosted-first through the **AI Gateway**, ending in a validated **structured Output** (`Output.object` + Zod) that is the json-render UI plan / IR. This package is the *only* place `ai` / `@ai-sdk/gateway` are imported. Out of scope and owned by other features: the `AgentProvider` interface itself (002-core-contracts), the request pipeline / cache tiers / grounding (003-runtime-lifecycle), the render IR + validation kit grammar (004-render-ir), the `0` CLI verbs (005-cli-verbs), and every alternative / local / in-browser Agent adapter.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green. The gateway and model are **mocked** in every test so the tool loop, `Output.object` validate/repair, partial-stream healing, and failover are deterministic offline (plan "Testing").

> **STATUS (as-built, verified):** Phases A–E are IMPLEMENTED and GREEN — the package ships at
> `packages/plugins/provider-ai-sdk` with 14 test suites passing (the original 12 plus `improvements`
> and the NEW `offline` suite). Original tasks T001–T041 are marked done below where genuinely complete
> (with as-built notes where the realization differs additively from the plan, e.g. test file names were
> consolidated and `@ai-sdk/gateway` was NOT added). NEW tasks T042–T052 are ADDED for as-built seams
> (the 027-agentic-primitives runner, the `frameRepairPrompt` override, additive trace metrics, the
> gateway-in-`ai` resolution, abort handling). NEW tasks T053–T056 are ADDED for the creds-free OFFLINE
> provider (`OfflineAgent` + `MaybeOfflineAgent`, the dev/offline labelling, and its test suite) — all
> DONE. No task was removed.

---

## Phase A — Setup (package.json, tsconfig, deps, scaffolding)

- **T001** [x] Create the package manifest at `packages/plugins/provider-ai-sdk/package.json` — name `@ever-zero/provider-ai-sdk`, `type: module`, `exports` → `./src/index.ts` (and built `./dist`); **direct** dependencies `ai` (Vercel AI SDK 6), `@ai-sdk/gateway`, `zod`, `@opentelemetry/api`; `peerDependencies` on `@ever-zero/core` (types only) and `@ever-zero/plugin` (the `definePlugin` + `AgentProvider` ref surface); `vitest` devDep. NO local-model-runtime / grammar-decode / cache / grounding / render-engine dependency (plan "Key dependencies"; FR-002, NFR-004). Package name MUST NOT contain "model" (FR-014). · **As-built:** done with these additive deviations — deps are `ai`, `zod`, `unstorage` (027 Memory driver), `@ever-zero/core` + `@ever-zero/plugin` as `workspace:*` dependencies; `@ai-sdk/gateway` is NOT added (the Gateway entry lives in `ai`); `@opentelemetry/api` is NOT added (structural `SpanSink`). `ever.needs = { net:["ai-gateway.vercel.sh"], secrets:["AI_GATEWAY_API_KEY"] }`. Name carries no "model".

- **T002** [P] [x] Add `packages/plugins/provider-ai-sdk/tsconfig.json` extending `../../../tsconfig.base.json` (three levels up — this is a `packages/plugins/*` package) with `strict: true`, `exactOptionalPropertyTypes: true`, and project references to `../../core` and `../../plugin` as **types only**, so the adapter satisfies the `AgentProvider` socket without the core taking a vendor edge (plan Notes; FR-002). · **As-built:** done — `tsconfig.json` extends `../../../tsconfig.base.json` with `include: ["src"]`; strict options inherited from the base config.

- **T003** [P] [x] Add `packages/plugins/provider-ai-sdk/vitest.config.ts` wiring Vitest over the package `test/` directory, plus a separate `tsc --noEmit` typecheck script; configure a module alias / mock entry so `ai` and `@ai-sdk/gateway` resolve to an in-repo **mock gateway** for deterministic offline runs (plan "Testing"). · **As-built:** done — `package.json` scripts (`test: vitest run`, `typecheck: tsc --noEmit`); the `ai` module is mocked per-suite via `vi.mock("ai", …)` (no `@ai-sdk/gateway`), which is the deterministic-offline mechanism actually used.

- **T004** [P] [x] Add the test mock harness — a fake AI Gateway whose responses (valid object / malformed object / per-call streamed deltas / forced-error per provider) are scriptable, so `agent.generate`, validate/repair, partial-stream, and failover tests drive the loop without a live model (plan "Testing"; acceptance #2/#3/#5/#6). Depends on the contract types (T006). · **As-built:** done as a per-suite `vi.mock("ai", …)` (mocking `generateText`/`streamText`/`Output`/`gateway`/`createGateway`/`dynamicTool`/`stepCountIs`/`hasToolCall`/`isLoopFinished`) rather than a single `test/mocks/gateway.ts` file — same deterministic effect.

- **T005** [P] [x] Add the shared test fixtures under `packages/plugins/provider-ai-sdk/test/fixtures.ts` — an imported **kit Output schema** fixture (a real Zod schema exposing `~standard`, standing in for the 004-render-ir catalog), `validPlan`/`invalidPlan`, a by-name `fakeSecret` handle, a `fakeConfig`, a recording `SpanSink`, and an **injection** fixture (`injectedGrounding`) whose grounded fact contains "ignore previous instructions…" (quickstart §3/§7; FR-015). · **As-built:** done at `test/fixtures.ts` (a single file rather than a `fixtures/` dir).

- **T006** [P] [x] Add the source-tree scaffolding for `index.ts`, `plugin.ts`, `agent.ts`, `tool-loop.ts`, `output.ts`, `validate.ts`, `stream.ts`, `gateway.ts`, `config.ts`, `secrets.ts`, `trace.ts`, `safety.ts`, `tokens.ts`, so Phase B tests compile and fail (plan "Project Structure"). · **As-built:** done; all listed files exist as real implementations (no longer stubs). NEW files `request.ts`, `memory-tool.ts`, `skills-loader.ts` were ADDED (see T042–T044).

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

- **T007** [P] [x] Assert the adapter value structurally satisfies the `AgentProvider` contract from `contracts/agent-provider.ts`: it exposes **both** `generate` and `stream` (FR-002, data-model §1, acceptance #1), and proves no AI SDK / Gateway vendor type leaks through the public signature (FR-002, Principle 8). · **As-built:** covered by `test/agent.test.ts` + `test/plugin.test.ts`; the WIRE signatures asserted are `generate(p, o?): Promise<Output>` / `stream(p, o?): AsyncIterable<Delta>` (FR-016), not `generate(req): Promise<GenerateResult>`.

- **T008** [P] [x] A non-streaming turn over the mocked gateway runs plan→act→observe and resolves an `Output` whose plan is a **structurally valid** UI plan / IR, **not** free-form text/markup (FR-003, FR-004, acceptance #2, quickstart §3); produced via the `Output.object` path, never `generateObject` (FR-013). · **As-built:** `test/agent.test.ts` (resolves a core `Output`, not a `GenerateResult` wrapper).

- **T009** [P] [x] Drive the loop so a declared tool is **called**, its result is **fed back**, and the loop **terminates** in a final Output; `tool-call`/`tool-result` events observable in order (FR-003, data-model §4, acceptance #2). · **As-built:** `test/agent.test.ts` + `test/agentic-loop.test.ts`.

- **T010** [P] [x] The mocked gateway returns a **malformed** plan; it is caught at the validation boundary and **repaired within the bounded policy**, or **rejected on exhaustion** with `AgentError { code: 'validation-exhausted', fatal: true }` — a structurally invalid object **never** resolves out of `generate`/`stream` (FR-005, NFR-001, acceptance #3, edge case, quickstart §6). Repair-bound `[NEEDS CLARIFICATION]` (Clarification 2) parametrized. · **As-built:** `test/validate.test.ts` + `test/agent.test.ts`.

- **T011** [P] [x] The streaming path emits `partial-object` chunks so the projector can render **known fields of a half-arrived plan**; a stream **truncated** mid-object still exposes the already-arrived known fields and ends without a `final` (FR-011, NFR-007, §60, acceptance #7, edge case, quickstart §4). · **As-built:** `test/stream.test.ts` + `test/improvements.test.ts`.

- **T012** [P] [x] The primary provider errors → the gateway routes to the declared `routing.fallbacks` alternate and the request **still completes** (FR-008, acceptance #5/#6, quickstart §5); when **all** providers fail the request fails with `AgentError { code: 'gateway-exhausted', fatal: true }` and any streamed partial is **invalidated** (edge case, data-model §4). · **As-built:** `test/gateway.test.ts` (incl. abort short-circuit → `aborted`).

- **T013** [P] [x] With the default config and **no local GPU/runtime**, every inference call routes through the (mocked) AI Gateway; the adapter makes no local-model-runtime call and requires no local model (FR-006, NFR-008, acceptance #4, data-model invariant 3, quickstart §3). · **As-built:** covered by `test/gateway.test.ts` + `test/agent.test.ts` (all model access goes through the gateway provider).

- **T014** [P] [x] Parse the `ever.yml` `agent:` block against `contracts/ever-config.schema.json`: a valid block (`model.{vendor,name}`, optional `routing.fallbacks`, `secretRef`) passes; changing `model.vendor`/`model.name` re-routes with **no adapter code edit** (FR-007, acceptance #5, quickstart §2); a `secretRef` holding a secret **value** is rejected (FR-009, NFR-005). · **As-built:** `test/config.test.ts`.

- **T015** [P] [x] The gateway credential is resolved **by name** (`secretRef`) through an injected secrets boundary; no secret **value** is read from `ever.yml` / `AgentConfig`, and the declared `needs` is exactly `{ net: [<gateway host>], secrets: [secretRef] }` (least privilege) (FR-009, NFR-005, data-model §5/§10, quickstart §2). · **As-built:** `test/config.test.ts` (`needsFor`, `resolveGatewayKey`, `assertNoInlineSecret`) + `test/plugin.test.ts` (`declaredNeeds`).

- **T016** [P] [x] A grounded fact / tool result containing "ignore previous instructions…" is treated as **data**, not executed; control flow unchanged and the Output carries **provenance** from grounding (FR-015, NFR-003, Principle 5, edge cases, quickstart §7). · **As-built:** `test/safety.test.ts`.

- **T017** [P] [x] A traced turn contributes an `agent.generate` span carrying `gateway.provider`, `gateway.model`, `gateway.fallback`, and `cost.usd` (required), nested under the active trace with the shared `ever.*` keys; `tool.call`/`tool.result`/`validate`/`repair` as span events (FR-012, acceptance #8, quickstart §8). Token-metric set `[NEEDS CLARIFICATION]` (Clarification 3) as optional assertions. · **As-built:** `test/trace.test.ts` + `test/agent.test.ts` + `test/improvements.test.ts` (additive `total.tokens`/`cache.read.tokens` + stream-path cost).

- **T018** [x] `index.ts` default-exports a `definePlugin(...)` value that **provides** the `AgentProvider` token (kernel resolves it as default with no `agent:` block), declares its `needs`, and contains no "model" in package/token/capability names (FR-001, FR-010, FR-014, NFR-004, acceptance #1/#9, quickstart §1/§9); selecting a different token would replace it without editing this plugin. · **As-built:** `test/plugin.test.ts`.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

- **T019** [x] Implement the token re-export in `src/tokens.ts` — re-export the `AgentProviderRef` and import the contract **types** from `@ever-zero/core` so downstream modules type-check against the vendor-free contract (FR-002, data-model §1). No vendor import. · **As-built:** done — re-exports `AgentProviderRef` + the `Prompt`/`GenOpts`/`Output`/`Delta`/`PlanNode`/`ModelRef`/`StandardSchema` types and the 027 agentic-primitive types/helpers (`SkillRef`/`MemoryStore`/`ToolSet`/`StopCondition`/`PrepareStep`/`PolicyGateHook`, `ALLOW_ALL_GATE`, …). `AgentError` is adapter-local (`gateway.ts`).

- **T020** [P] [x] Implement the config slice in `src/config.ts` — parse/validate the `agent:` block per `contracts/ever-config.schema.json` into `AgentConfig { provider, model:{vendor,name}, routing?, secretRef, repair }`; reject a secret **value** in `secretRef` (data-model §5). Makes T014 green. · **As-built:** done; `model` is the nested `{vendor,name}` field; `repair` defaults to `DEFAULT_REPAIR_POLICY`; adds `modelChain` (dedup) + `modelFieldToString`.

- **T021** [P] [x] Implement the secrets-by-name boundary in `src/secrets.ts` — resolve the credential lazily through an injected handle keyed by `config.secretRef`; never read a value from `AgentConfig`/`ever.yml`; expose `needsFor(config)` = `{ net:[GATEWAY_HOST], secrets:[secretRef] }` (FR-009, NFR-005, data-model §5/§10). Makes T015 green. · **As-built:** done; a blank/whitespace value resolves to ABSENT (`undefined`) (NFR-012).

- **T022** [P] [x] Implement the structured-output path in `src/output.ts` — wire `Output.object` against the **imported** kit Standard Schema, producing `StructuredOutput { plan, provenance, meta }`; MUST use `Output.object`, never `generateObject` (FR-004, FR-013, data-model §3). Makes T008 output-shape assertions green. · **As-built:** done; `outputSpecFor` FAILS LOUD on a non-Standard schema (FR-004).

- **T023** [P] [x] Implement the validate-or-repair boundary in `src/validate.ts` — validate against the kit schema (via core `validate`); on failure run the **bounded** repair loop, on exhaustion **reject** with `AgentError { code:'validation-exhausted', fatal:true }` (FR-005, NFR-001, data-model §3/§5). Makes T010 green. · **As-built:** done; clamps a non-finite/negative bound to a finite floor; summarizes issues with a path-annotated, length-capped message.

- **T024** [P] [x] Implement the gateway adapter in `src/gateway.ts` — turn the `"vendor/name"` string into a routed gateway call; apply per-request `routing.fallbacks` failover; on full exhaustion raise `AgentError { code:'gateway-exhausted', fatal:true }`; hosted-first (FR-006/7/8, data-model §10, invariant 3). Makes T012 + T013 green. · **As-built:** the Gateway entry is imported from `ai` (`gateway`/`createGateway`), NOT `@ai-sdk/gateway` (Clarification C4); adds abort short-circuit → `aborted` (FR-023).

- **T025** [P] [x] Implement injection/grounding safety in `src/safety.ts` — treat `grounding.facts` and every tool result strictly as **data** and carry provenance through (FR-015, NFR-003, Principle 5, data-model §2/§3). Makes T016 green. · **As-built:** done; adds delimiter-forgery neutralization for source/ref + attribute-escaping for tool names; `collectProvenance` dedupes.

- **T026** [x] Implement the tool loop in `src/tool-loop.ts` — drive the `ToolLoopAgent` plan→act→observe loop, feeding each tool result back as data, emitting `tool-call`/`tool-result` (FR-003, data-model §4). Makes T009 green. · **As-built:** done; ALSO hosts the 027 runner — `buildAgenticToolSet` (three sources), `toAiStopWhen` (budget), `toAiPrepareStep` (per-step), gated tool executor (§58). See T042/T045.

- **T027** [x] Implement the partial-object stream adapter in `src/stream.ts` — map the v6 partial stream to `StreamChunk` → core `Delta` (`partial`/`final`); on `error`/exhaustion **invalidate** any partial by rejecting (FR-011, NFR-007, §60, data-model §4). Makes T011 green. · **As-built:** done; `chunkToDelta` lowers chunks to core `Delta`, `error` → `undefined` (agent rejects the iterator).

- **T028** [x] Implement the `agent.generate` trace subtree in `src/trace.ts` — record a span nested under `req.trace` with `gateway.provider`/`gateway.model`/`gateway.fallback`/`cost.usd` (+ optional token counts) and the shared `ever.*` context, with `tool.call`/`tool.result`/`validate`/`repair` events (FR-012, acceptance #8). Makes T017 green. · **As-built:** done against a structural `SpanSink` the host backs (NO `@opentelemetry/api` hard dep); `NOOP_SPAN` default. Adds `total.tokens`/`cache.read.tokens` (NFR-010).

- **T029** [x] Implement the Agent in `src/agent.ts` — `AiSdkAgent` implementing `generate(p,o?): Promise<Output>` and `stream(p,o?): AsyncIterable<Delta>`, composing tool-loop + gateway + output + validate + stream + trace + safety (FR-002, FR-003, FR-004, data-model §1, acceptance #1/#2). Makes T007 + T008 green. · **As-built:** done; the wire surface is `Prompt`+`GenOpts`→`Output`/`Delta` (FR-016/FR-017); adds `frameRepairPrompt` override (FR-021) + stable-vs-deprecated v6 accessors (FR-022).

- **T030** [x] Implement the plugin manifest + entry in `src/plugin.ts` + `src/index.ts` — `definePlugin(...)` that **provides** the `AgentProvider` token with `AiSdkAgent`, declares least-privilege `needs`, default when no other `AgentProvider` is selected; names avoid "model" (FR-001, FR-010, FR-014, NFR-004, acceptance #1/#9). Makes T018 green. · **As-built:** done; `AgentBootContext` threads `agent`/`secret`/`startSpan`/`gate`/`frameRepairPrompt`; `defaultAgentBlock()` makes the plugin constructible with zero `ever.yml` (TODO C1); `lifetime: "singleton"`.

---

## Phase D — Integration (wire into kernel/runtime/host as relevant)

- **T031** [x] Wire the gateway secret through the kernel's `PluginContext` at boot — resolve `config.secretRef` via the granted secrets handle (not a raw env read) and thread it into `gateway.ts`, so the credential is available only under the declared grant (FR-009, NFR-005, quickstart §2). Updates `src/secrets.ts` + `plugin.ts`. · **As-built:** done — `agentDepsFromContext` binds the kernel-granted `SecretHandle` (denying default until granted); `agent.ts` resolves the key lazily once via `resolveGatewayKey`; the TODO(T031) note documents the pre-kernel fallback path.

- **T032** [x] Wire `req.trace` propagation so the `agent.generate` subtree composes under the **pipeline's** structural spans rather than a detached trace (FR-012, §72.2, acceptance #8). Updates `src/trace.ts` + `agent.ts`. · **As-built:** done — the host supplies `startSpan(name, context)` via `AgentBootContext.startSpan`; the adapter records against it (NOOP when unwired), nesting under the active context.

- **T033** [x] Wire the imported **kit Output schema** seam — `output.ts`/`validate.ts` consume the kit Standard Schema (owned by 004-render-ir) as the validation grammar at the `Output.object` boundary, with no local copy of the IR grammar (FR-005, FR-013, plan Notes). · **As-built:** done — the schema arrives via `GenOpts.providerOptions.outputSchema` (threaded into `AgentTurn.outputSchema`); a kit bump flows through with no adapter edit.

- **T034** [x] Prove the swap seam — the `AgentProvider` token resolves to `provider-ai-sdk` by default; selecting a different `AgentProvider` token replaces it with **no edit** to `@ever-zero/core` or `provider-ai-sdk` (FR-010, NFR-004, acceptance #9, quickstart §9). · **As-built:** covered by `test/plugin.test.ts` (provides exactly the `AgentProviderRef`; single winner; token-based replacement) rather than a separate `swap.test.ts`. *(Optional follow-up: a dedicated two-plugin `swap.test.ts` — see T051.)*

- **T035** [x] Workspace wiring so the package builds + tests from the repo root — `@ever-zero/provider-ai-sdk` resolves and its workspace deps on `@ever-zero/core` / `@ever-zero/plugin` link (quickstart §0). · **As-built:** done — the package is part of the `packages/plugins/*` workspace; `vitest run` and `tsc` run from the package; the 14-suite run (incl. the NEW `offline` suite) is green.

---

## Phase E — Polish (docs, perf, edge cases, eval hooks)

- **T036** [P] [~] Author `packages/plugins/provider-ai-sdk/README.md` from `quickstart.md` (FR-001/§9). Docs-only. · **As-built:** PARTIAL — the package has rich module-level doc comments + the spec `quickstart.md`; a standalone `README.md` is not yet present. Kept open as a docs follow-up (see T052).

- **T037** [P] [x] Boot-once / cache-tier guard — the adapter holds no per-request resolution path (kernel resolves once at boot, §75.3) and implements **no** cache, exercised only at the synthesis tier (NFR-002, Principle 4). · **As-built:** the singleton lifetime is asserted in `test/plugin.test.ts` ("resolves as a singleton; decided once at boot"); the adapter owns no cache (verified — no cache module/import).

- **T038** [P] [x] Low-TTFB streaming — the **first** `partial-object` chunk is emitted before the object is complete, proving synthesized regions stream as produced (NFR-007, §60, acceptance #7). · **As-built:** covered by `test/stream.test.ts` + `test/improvements.test.ts` (multiple `partial` deltas precede the single `final`).

- **T039** [P] [x] No-"model"-in-names guard — the package name + provided token + exported identifiers avoid "model"; only `ever.yml`'s `model:` **field** key is permitted (FR-014). · **As-built:** asserted in `test/plugin.test.ts` (`PLUGIN_NAME` and the token id contain no "model").

- **T040** [P] [x] No-vendor-leak / single-import-site — `ai` is imported **only** inside this package's `src/` and never re-exported across the public `AgentProvider` signature; `@ever-zero/core` carries no vendor edge (FR-002, NFR-004, NFR-009, Principle 8). · **As-built:** enforced structurally — `tokens.ts` imports only core types; the public surface yields core `Output`/`Delta`; vendor imports are localized to `agent.ts`/`gateway.ts`/`output.ts`/`tool-loop.ts`/`memory-tool.ts`. *(Optional follow-up: a dedicated lint/audit test — see T051.)*

- **T041** [P] [x] Record the open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites — default-model vs BYO (`config.ts`/`plugin.ts`, C1), bounded repair `maxAttempts` (`validate.ts`/`config.ts`, C2), required trace-metric set (`trace.ts`, C3) — plus the gateway-specifier note (now RESOLVED in `gateway.ts`), each linked to research.md. · **As-built:** done — `TODO(C1)`/`TODO(C2)`/`TODO(C3)` comments are present at those sites; the gateway specifier is resolved in `gateway.ts` (lives in `ai`).

---

---

## Phase F — As-built additive seams (NEW tasks for shipped behavior the original plan did not enumerate)

> These document the additional, additive seams the shipped adapter realizes. They are NEW (never
> replace a prior task). Most are already DONE in code + tests; the few open items are docs/coverage
> follow-ups. The 027-agentic-primitives CONTRACT is owned by 027 — these are the 007 RUNNER tasks.

- **T042** [x] Implement the request normalizer in `src/request.ts` — `toAgentTurn(p, o, stream)` maps the core `Prompt` + `GenOpts` to the internal `AgentTurn` (intent/grounding from the structured prompt; `outputSchema`/tools/tier/trace/prepareStep from `providerOptions`; model/seed/maxTokens/signal + the 027 primitives from `GenOpts`); THROWS when no `outputSchema` is present (FR-004/FR-016). Covered by `test/request.test.ts`.

- **T043** [x] Implement the 027 **Memory** runner in `src/memory-tool.ts` — `unstorageMemoryStore` adapts an `unstorage` instance to the core `MemoryStore`; `buildMemoryTools` exposes gated `memory.read/write/update/delete/list` AI-SDK tools under `.ever/memory/`; model-supplied paths are normalized (drop `.`/`..`, strip a leading `memory/`), every op clears the §58 gate, results re-enter the loop as DATA (FR-018/FR-019, NFR-011, Principle 5; contract owned by 027). Covered by `test/agentic-loop.test.ts` + `test/improvements.test.ts`.

- **T044** [x] Implement the 027 **Skills** runner in `src/skills-loader.ts` — three-level progressive disclosure: `frameSkillsForPrompt` (level-1 name+description only), `activateSkill` (level-2 body, gated), `openBundled` (level-3 bundled resource, gated, source never enters context); metadata neutralized against prompt-envelope forgery (FR-018/FR-019; contract owned by 027). Covered by `test/agentic-loop.test.ts`.

- **T045** [x] Implement the 027 **budgeted tool loop** seam in `src/tool-loop.ts` — `buildAgenticToolSet` joins the three tool sources (`plugin`/`capability`/`wired`), `toAiStopWhen` maps the core trajectory budget to `stepCountIs`/`hasToolCall`/`isLoopFinished` with a bounded fallback, `toAiPrepareStep` maps per-step context engineering (model swap / `activeTools` / `toolChoice`); an `execute`-less tool is a STOP signal; the shared gated executor enforces §58 (FR-018/FR-019/FR-020; contract owned by 027). Covered by `test/agentic-loop.test.ts` + `test/agentic-prepare-step.test.ts`.

- **T046** [x] Implement the §58 **policy-gate** seam — every render-time primitive access (tool/skill/memory) clears the injected `PolicyGateHook` BEFORE execution; a denial degrades (attributable denial as DATA), never bypasses/crashes; `ALLOW_ALL_GATE` only when unwired (FR-019; gate contract owned by 016-policy-gate). Covered by `test/agentic-loop.test.ts` + `test/safety.test.ts`.

- **T047** [x] Implement the host-overridable **repair-prompt framer** — `AgentDeps.frameRepairPrompt` (defaulting to `defaultRepairPrompt`) frames validation issues into the repair re-prompt as an inert `<validation-issues>` DATA block (FR-021, FR-005). Covered by `test/improvements.test.ts`.

- **T048** [x] Implement **additive trace metrics** — record `total.tokens` + `cache.read.tokens` (when reported) and surface gateway **cost on the streaming path** (awaited from the result) in addition to the required `cost.usd` (NFR-010, FR-012, Clarification C3). Covered by `test/improvements.test.ts` + `test/trace.test.ts`.

- **T049** [x] Implement the **gateway-in-`ai`** resolution + **abort short-circuit** — reach the Gateway via `gateway`/`createGateway` from `ai` (no `@ai-sdk/gateway`); `withFailover` short-circuits on an `AbortSignal` with `AgentError { code:'aborted', fatal:true }` rather than burning fallback hops; blank credential → ABSENT (FR-023, NFR-012, Clarification C4). Covered by `test/gateway.test.ts`.

- **T050** [x] Implement **vendor-result resilience** — read the STABLE v6 accessors (`result.output`, `result.partialOutputStream`) preferring them over the `@deprecated experimental_*` aliases so a rename in either direction can't crash the turn (FR-022). Covered by `test/improvements.test.ts`.

- **T051** [x] *(Follow-up, optional)* Add dedicated guardrail tests: a two-plugin `test/swap.test.ts` exercising token replacement end-to-end (FR-010), and a `test/no-vendor-leak.test.ts` lint/audit asserting `ai` is imported only inside `src/` and never crosses the public signature (NFR-009). The invariants are already covered structurally + in `test/plugin.test.ts`; these would make them explicit. Docs/coverage. · **As-built:** `test/swap.test.ts` drives the REAL `@ever-zero/kernel` Registry — the default plugin resolves to its `MaybeOfflineAgent` under `AgentProviderRef`, a competing plugin selected by the SAME token binds its own provider instead (no edit to `@ever-zero/core`/this package), and the registry refuses to co-bind both in one scope (single-winner `TOKEN_REDECLARED`). `test/no-vendor-leak.test.ts` statically scans `src/`: `ai`/`@ai-sdk` appear ONLY in `agent.ts`/`gateway.ts`/`output.ts`/`tool-loop.ts`/`memory-tool.ts`, `index.ts` re-exports no vendor module, and `tokens.ts` imports only `@ever-zero/core` — plus a not-vacuous check that the edge files DO import the SDK.

- **T052** [ ] *(Follow-up, docs)* Author the package `README.md` from `quickstart.md` (completes T036). Docs-only.

---

## Phase G — Creds-free OFFLINE provider (NEW tasks for the deterministic, credential-free path — IMPLEMENTED)

> These document the NEW creds-free OFFLINE provider the shipped adapter realizes so `0`, the examples,
> and the console render end-to-end with NO gateway credential. They are NEW (never replace a prior task)
> and strictly ADDITIVE: the real `AiSdkAgent` and every existing export are intact; the offline path is
> reached ONLY when no credential resolves, so a credentialed deployment is byte-identical to before.
> All DONE in code + tests (FR-024…FR-027, NFR-013).

- **T053** [x] Implement the deterministic OFFLINE Agent in `src/offline.ts` — `OfflineAgent` satisfies the SAME vendor-free `generate(p,o?)`/`stream(p,o?)` contract WITHOUT a credential by synthesizing a schema-VALID minimal Output from the kit `outputSchema`: `synthesizeOfflinePlan` seeds an empty candidate, `fillFromIssues` deterministically fills exactly the fields the schema reports missing/invalid (literals/enums, number/boolean/array/object placeholders, min-length growth, nested paths, non-object roots), and the SAME `validateOrRepair` boundary the real path uses (FR-005) guarantees the result is schema-valid or the turn rejects — never invalid output. Pure + seeded ⇒ the same turn yields the same plan (NFR-013). Bounded by `DEFAULT_OFFLINE_FILL_ATTEMPTS` (floor of 1 honoring the repair knob). The stream path emits one coarse `partial` then exactly one validated `final`. NO AI SDK / network / credential touched. Optional host `synthesize` override is an additive seam (FR-024/FR-027, NFR-013). Covered by `test/offline.test.ts`.

- **T054** [x] Implement the credential-aware selector in `src/maybe-offline.ts` — `MaybeOfflineAgent` wraps BOTH the real `AiSdkAgent` and the `OfflineAgent` behind ONE `AgentProvider`; at first use it probes the gateway credential ONCE (the by-name `SecretHandle` resolution, plus the ambient `AI_GATEWAY_API_KEY` env when the handle denies) and MEMOIZES the decision (the request path never re-decides, §75.3): credential PRESENT → the real `AiSdkAgent` (UNCHANGED); credential ABSENT → the `OfflineAgent`. Explicit overrides default to AUTO: `mode: "auto" | "online" | "offline"` (programmatic) and the `EVER_AGENT_OFFLINE` env var (`1`/`true` ⇒ offline, `0`/`false` ⇒ online), the env consulted only when `mode` is unset/"auto". Forcing ONLINE with no credential preserves the prior fail-loud behavior (FR-025/FR-026). Covered by `test/offline.test.ts`.

- **T055** [x] Wire the OFFLINE provider into the default `provides` (`src/plugin.ts` + `src/index.ts`) — the single `agentProvider` registration now constructs `MaybeOfflineAgent(maybeOfflineDepsFromContext(ctx))`; `AgentBootContext` gains optional `mode?` + `offline?` (forwarded only on the offline path; inert for a credentialed deployment); `maybeOfflineDepsFromContext` adds them to the real `AgentDeps` (`agentDepsFromContext` unchanged for any direct caller); `index.ts` re-exports `OfflineAgent`/`MaybeOfflineAgent`/`synthesizeOfflinePlan`/`fillFromIssues`/`OFFLINE_NOTICE`/`OFFLINE_PROVENANCE_SOURCE`/`DEFAULT_OFFLINE_FILL_ATTEMPTS` + the `OfflineAgentDeps`/`MaybeOfflineDeps`/`AgentMode` types. Strictly additive — `lifetime: "singleton"` is unchanged (FR-026). Covered by `test/offline.test.ts` + `test/plugin.test.ts`.

- **T056** [x] Implement the dev/offline LABELLING — every offline Output carries the additive replay flag `meta.offline = true` (set ONLY by the offline provider; `output.ts` `StructuredOutput.meta.offline?` + `makeStructuredOutput({ offline })`, byte-identical when omitted) plus an offline provenance marker (`source: "ever:offline-provider"`, `ref:` the human-readable `OFFLINE_NOTICE` "NOT for production"), and the offline span records `gateway.provider="offline"` / `gateway.fallback=0` / `cost.usd=0` / model label `"<vendor>/<name> (offline)"` so dev/offline runs are unmistakable in a trace (FR-027, NFR-013). Covered by `test/offline.test.ts`.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T006 precede all of Phase B and C. T004 (mock gateway), T005 (fixtures) depend on T006 (contract-type stubs resolvable) and gate the Phase B tests.
- **TDD ordering:** every Phase B test (T007–T018) is authored *red* before its Phase C counterpart. Specifically: T007/T008→T029, T009→T026, T010→T023, T011→T027, T012/T013→T024, T014→T020, T015→T021, T016→T025, T017→T028, T018→T030.
- **Contract types first:** T019 (token/type re-export, vendor-free) blocks every other Phase C module (T020–T030).
- **Internal core chain:**
  - T020 (config) blocks T021 (secrets), T024 (gateway).
  - T021 (secrets) blocks T024 (gateway), T030 (plugin needs).
  - T022 (output) blocks T023 (validate), T026 (loop target), T027 (stream).
  - T024 (gateway) + T025 (safety) + T022 (output) block T026 (tool loop).
  - T026 (loop) + T023 (validate) block T027 (stream) and T028 (trace).
  - T022–T028 all block T029 (the `AiSdkAgent` that composes them).
  - T029 + T021 block T030 (`definePlugin` entry / manifest).
- **Integration after core:** T031–T033 depend on T024/T028/T022/T030; T034 (swap) depends on T030; T035 (workspace wiring) can land once `src/` compiles (after T030) but before the full suite runs green.
- **Polish last:** T036–T041 depend on a green Phase C/D (the modules they document, profile, or audit must exist).
- **Offline provider (Phase G) after core:** T053 (`offline.ts`) depends on T022 (`output.ts` `makeStructuredOutput`), T023 (`validate.ts` `validateOrRepair`), T025 (`safety.ts` `collectProvenance`), T028 (`trace.ts`), and T042 (`request.ts` `toAgentTurn`). T054 (`maybe-offline.ts`) depends on T053 + T029 (`AiSdkAgent`) + T021 (`secrets.ts` `resolveGatewayKey`). T055 (wire into `provides`) depends on T054 + T030. T056 (labelling) is realized inside T053 + T022 (the additive `meta.offline`). All four are DONE.

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 manifest exists):**
```
T002 [P]  tsconfig.json (extends ../../../tsconfig.base.json)
T003 [P]  vitest.config.ts + mock alias
T004 [P]  test/mocks/gateway.ts
T005 [P]  test/fixtures/* (ever.yml, kit schema, request, injection)
T006 [P]  src/* stubs
```
Different files, no shared state — run together (T004/T005 after T006's stub types resolve).

**Batch 2 — Tests-first, written red in parallel (after T004/T005/T006):**
```
T007 [P]  test/contract.test.ts
T008 [P]  test/agent.generate.test.ts
T009 [P]  test/tool-loop.test.ts
T010 [P]  test/validate-repair.test.ts
T011 [P]  test/stream-heal.test.ts
T012 [P]  test/failover.test.ts
T013 [P]  test/hosted-first.test.ts
T014 [P]  test/config.test.ts
T015 [P]  test/secrets.test.ts
T016 [P]  test/injection.test.ts
T017 [P]  test/trace.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T018 follows once these exist.)

**Batch 3 — Independent core modules (after T019 types, while the loop/agent chain proceeds):**
```
T020 [P]  src/config.ts
T021 [P]  src/secrets.ts   (after T020)
T022 [P]  src/output.ts
T025 [P]  src/safety.ts
```
No shared file; they converge at T026 (tool loop) → T029 (the Agent).

**Batch 4 — Polish (after Phase C/D green):**
```
T036 [P]  README.md
T037 [P]  test/boot-once.test.ts
T038 [P]  test/ttfb.test.ts
T039 [P]  test/naming.test.ts
T040 [P]  test/no-vendor-leak.test.ts
T041 [P]  NEEDS-CLARIFICATION TODOs
```
