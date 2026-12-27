# Implementation Plan: Core contracts: Agent, Grounding, Decode

**Spec**: ./spec.md · **Repo**: ever

> Scope: the three seam interfaces that live in `packages/core` — `AgentProvider`,
> `GroundingProvider`, and the optional `DecodeBackend` — plus the shared structured-Output
> shape they converge on. This feature defines **interface shapes only**: no adapter, no
> vendor, no model, no retrieval engine. Those are separate plugins (`packages/plugins/*`,
> features 007+). The kernel that *resolves* these tokens is feature 001 (out of scope here;
> assumed to exist). Everything traces to the design doc — §12 (the model boundary),
> §16 (what the protocol specifies), §30 (a small core), §34 (the Agent layer), §72.2 (the pluggable mind), §75.3 (how the pieces interlock),
> Appendix E.3 (the agent provider, Listing 12), Appendix F (threat model),
> Appendix L.2/L.3 (the AI + render layers). Nothing is invented; genuine gaps are
> marked `[NEEDS CLARIFICATION]`.

## Technical Context

| Concern | Choice | WHY (Appendix L / design doc) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)** | Appendix L.1 Table 34: latest LTS, above Vite 8's floor. Constitution Principle 12 / NFR-006: the MVP ships a single complete TypeScript runtime; Python and Rust are deferred and MUST conform to the **same** contract later (§16), never fork it. These three interfaces are that contract. |
| Agent contract surface | **`AgentProvider { generate; stream }`** — generate → structured `Output`; stream → `AsyncIterable<Delta>` ending in a structured Output | Appendix E.3 Listing 12 (verbatim); §34 ("`generate()` and `stream()`, mirroring the AI SDK v6 Agent interface"); §16 ("generate / stream + structured Output"). The model is **one config field** of the Agent, not the handler (FR-001/FR-005; Constitution Principle 2). **Shipped (additive, FR-018/FR-022):** the surface stays exactly `generate`/`stream`, but `GenOpts` gained OPTIONAL fields — `providerOptions?` (adapter passthrough) and the agentic primitives `skills?`/`memory?`/`tools?`/`stopWhen?` (feature 027 §16b) — so a bounded, §58-gated tool loop runs INSIDE the adapter while the two-method surface is unchanged (resolves C4). |
| Default Agent adapter (out of core) | **AI SDK 6 + AI Gateway (hosted-first)** | Appendix L.2 Table 35: "Unified provider API; the Gateway adds routing, failover, observability per request." This is the *default plugin* (`provider-ai-sdk`, feature 007), **not** imported by core. The core defines the interface the AI SDK adapter satisfies (§34: "AI SDK is only the default adapter"; FR-016). Alternative considered: direct provider SDKs. |
| Structured output (default adapter route) | **AI SDK 6 `Output.object` + Zod** | Appendix L.2 Table 35: "the v6 path (`generateObject` is deprecated); supports partial streaming of the object." Justifies why `stream` emits partial-object deltas that converge on a complete Output (FR-003, Acceptance #2). The core names neither AI SDK nor Zod — it names the *shape* (`Output`) and the *Standard-Schema* description of it (FR-013). |
| Grounding contract surface | **`GroundingProvider { retrieve; embed? }`** — `retrieve(query, filters?) → SourceRef[]`, optional `embed` | Appendix E.3 Listing 12; §34 ("`retrieve(query, filters)` (+ optional rerank), keeping RAG out of the model contract"). Retrieval/RAG MUST stay out of the Agent contract (FR-007/FR-008). Default satisfied by a built-in retriever over the data repo (FR-009; §34 Table 16; §75.3 GROUND stage). |
| Decode contract surface (optional) | **`DecodeBackend { complete; constrain }`** — `complete → string`, `constrain(p, grammar) → AsyncIterable<Token>` (schema-guaranteed) | Appendix E.3 Listing 12; §12 ("the low-level decode surface it wraps is the `DecodeBackend` — complete / stream / constrain"). Optional; only local runtimes expose a token-level surface (FR-010/FR-012). |
| Constrained-decode engines (out of core) | **XGrammar (default) or llguidance** | Appendix L.2 Table 35: "Grammar-masked decode gives 100% structural validity on a self-hosted tier." §72.2: "local engines add XGrammar / llguidance grammar masking, which is what makes a local render as cacheable as a hosted one." Constitution baseline. These are *adapter* concerns behind `DecodeBackend`; core names only the `constrain` shape (FR-011). Alternative: Outlines. |
| Shared schema description | **Standard Schema (Zod default)** | Appendix L.3 Table 36: "json-render catalogs are Zod; Standard Schema keeps the validator swappable." §16 / Table 18: "the same field definitions feed REST, … MCP." The `Output` and `SourceRef` shapes are described against a validator-agnostic Standard-Schema interface so the validator is replaceable without changing the contract (FR-013, Acceptance #8). Alternative: Valibot / ArkType. **Shipped:** `@ever-zero/core` declares `@standard-schema/spec` as a (types-only) dependency and ALSO re-declares a structurally-compatible `StandardSchema` subset locally, so the core carries zero runtime validator import; the full surface (`StandardSchemaV1`/`*Props`/`*Issue`/`*Result`, `InferInput`/`InferOutput`, `isStandardSchema`/`validate`/`validateSync`/…) ships per FR-020. Zod/Valibot/ArkType appear only in adapters. |
| Output IR shape | **A typed UI plan / IR** (the `Output` the Agent emits into) | §34/§58: the Agent "may end in a structured Output — the UI plan / IR." §75.3: "ONE UI plan / IR (json-render catalog)." This feature defines `Output` as an **opaque-to-core, schema-described** result type; the concrete json-render IR catalog is feature 004 (render-ir), not this one. Core depends on the *abstract* Output shape, not json-render. |
| Storage | **None.** These are pure type/interface definitions plus optional runtime validators. No persistence; no I/O of their own. | The contracts are a "small, stable surface" (§16, spec Summary). Adapters do I/O; the core owns interface shapes only (NFR-004). |
| Testing | **Vitest** — type-level contract tests + a conformance-suite skeleton that any adapter must pass (generate→Output, stream→ends-in-Output, grounding empty-result, constrain validity) | §16: "A small, stable protocol plus a conformance suite is what keeps the TypeScript, Python, and Rust implementations equivalent." FR-017. Vite-native runner consistent with the Vite 8 substrate (Appendix L.1). [NEEDS CLARIFICATION: the doc names no unit-test runner; Vitest chosen for substrate consistency, not from the doc.] |
| Target / runtime profile | **Authoring on Node 24; pure-JS, runtime-agnostic** (runs anywhere Nitro deploys — Node/Bun/Deno/edge). No native binary. | §43: "every Ever Zero dependency … is runtime-agnostic." The core carries no native binary (Oxc lives in the Transformer provider; constrained-decode engines live behind `DecodeBackend` adapters). |
| Performance & constraints | The contracts impose **no** per-request resolution cost: the kernel resolves one `AgentProvider`, one `GroundingProvider`, at most one `DecodeBackend` **once at boot** (§75.3); the runtime thereafter holds typed tokens. `stream` MUST support incremental delivery for tail-latency; `Output` MUST be cacheable-by-construction (it is the plan keyed in §10's cache). | §75.3: "The kernel resolves providers once; the runtime never re-decides." §10/§75.3: the `Output`/Plan is what the two-layer cache stores; constrained validity is what makes it cacheable (FR-011, FR-014/FR-015). |

**Key dependencies (direct, with WHY):**

- **None on any vendor.** `packages/core` MUST NOT import a model SDK, an agent framework, a retrieval/vector engine, or a decode engine — only chosen adapters (outside core) may (FR-016; §30 "the core imports none of these"; §34 Table 16 footnote).
- A **Standard-Schema** type (Zod is the default *validator*, referenced by adapters; core depends only on the Standard-Schema *interface*, not on Zod itself) — to describe `Output` and `SourceRef` so the same field definitions feed validation and the validator stays swappable (FR-013; Appendix L.3). **Shipped:** this is `@standard-schema/spec` (a tiny, vendor-neutral **types-only** package, `^1.0.0`), plus a locally re-declared structurally-compatible subset so the core has zero runtime validator import. This is consistent with "no hard dependency on a *validator*" (Zod/Valibot/ArkType): `@standard-schema/spec` carries the interface, not an implementation (FR-020; NFR-004).
- `@ever-zero/plugin` (workspace, feature 001) re-exports the **typed token refs** (`AgentProvider`, `GroundingProviderRef`, `DecodeBackendRef`) that point at *these* interfaces; the interfaces themselves are owned here in `@ever-zero/core`. (§72.2: every framework is "an adapter of one `AgentProvider` token"; 001 plan §Project-Structure draws this split.)

The core deliberately does **not** depend on: AI SDK, AI Gateway, LangGraph/Mastra/LlamaIndex, vLLM/SGLang/Ollama/WebLLM, XGrammar/llguidance/Outlines, json-render, or Zod-as-a-hard-dependency. Each is a default recorded in Appendix L and selected by configuration (spec Out-of-Scope; §30 modularity invariant).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | These are framework code in `packages/core`, never committed to a data repo. The contracts carry no `ever.config.ts`; selection of an adapter happens in declarative `ever.yml` via the kernel (feature 001). FR-016. |
| 2 | The Agent is the request handler | **PASS (central)** | FR-001/FR-005: `AgentProvider` — not the model — is the request-rendering seam; the model is one swappable config field. This feature *is* the encoding of Principle 2 as a typed contract. §30, §34. |
| 3 | Probabilistic planning, deterministic output | **PASS** | FR-004/FR-011/NFR-002: the Agent's final result is a structured `Output` (plan/IR), never free-form markup; constrained decoding (`DecodeBackend.constrain` or an adapter's provider-mode) guarantees structural validity *by construction*. Determinism is recovered downstream at projection — the Agent contract MUST NOT emit the client-facing surface. §34, §75.3. |
| 4 | Cache-first | **NA (boundary honored)** | The cache/tier logic is the runtime (feature 003), not these contracts. But the `Output` is precisely the unit the two-layer cache stores (§10/§75.3), and the Agent is invoked **only on a miss** (§75.3) — the contract shape must not force inference into the hot path. The contracts add no per-request resolution. |
| 5 | No hallucinated facts — grounded | **PASS** | NFR-001: grounding is a separate, mandatory seam (`GroundingProvider`); the contracts provide no path that presents an ungrounded model assertion as fact. Empty grounding returns a well-formed empty result so the runtime can fall back rather than the Agent inventing facts (Edge case; spec). **Open:** whether provenance/`SourceRef` attribution rides on the Agent `Output` is `[NEEDS CLARIFICATION]` (Principle 5 requires provenance; Listing 12 places `SourceRef[]` on grounding + on `Plan`, §E.1, not on `AgentProvider`). |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | The contracts return data (a structured `Output` / `SourceRef[]`), never executable script, and define no isolation mechanism — so they introduce no iframe. NFR-007: model output and grounding data are typed as *untrusted* so the runtime's sandbox/policy gate (feature 016) governs anything executed. Appendix F. |
| 7 | One source, every audience | **PASS (boundary honored)** | The single `Output`/IR is what later projects to HTML / JSON / MCP / Markdown (§3, §75.3). This feature keeps the Agent's result a single audience-agnostic plan; the projection seam (feature 004) lowers it. The contract MUST NOT emit an audience-specific surface (NFR-002/NFR-005). |
| 8 | Everything swappable except the fixed substrate | **PASS (central)** | FR-014/FR-015/NFR-004: each contract is a typed seam resolved by capability token; exactly one Agent, one Grounding, at most one Decode wins per environment; swapping any adapter touches neither the core nor another seam. If any contract names a vendor, that is a defect. §30, §72.2, §75.3. |
| 9 | Plugins install at runtime, never build-wired | **NA** | Plugin loading is the kernel (feature 001). These interfaces are the *targets* the resolved tokens point at; they impose no build-wiring. |
| 10 | Self-improvement = reviewable, reversible commits | **NA** | Out of scope (spec). The contracts must not block it: the `Output` is the artifact that golden-snapshot evals later pin, but evals/promotion are features 013/017. |
| 11 | Stable, crawlable URLs | **NA** | Routing/projection concern. The Agent receives an already-resolved intent and returns a plan; URL stability is enforced downstream. |
| 12 | TypeScript first; one spec across languages | **PASS** | NFR-006/FR-017: the contracts ship complete in TS and are authored as a single conformance-testable spec future Python/Rust runtimes conform to without forking (§16). NFR-005: the Agent contract stays scoped to *serving the web* — orchestration frameworks are adapters behind it, not part of it ("Ever Zero is not LangChain," §12). |

**Violations / gates:** none. No principle is violated. Of the four genuine open items, **C4 (tool-loop on the contract surface) is now RESOLVED additively** (shipped, feature 027 §16b): the bounded tool loop is carried by OPTIONAL `GenOpts` fields and executed in the adapter, so the surface stays two methods (FR-018/FR-022). The remaining three open items (stream-abort behaviour C1; unsupported-constrained-generation handling C2; provenance placement C3) stay doc gaps captured as `[NEEDS CLARIFICATION]`, not constitutional conflicts — see Complexity & Risks.

**Constitution alignment of the shipped additive seams:** the agentic primitives keep Principle 3 (outputs fold into the structured `Output`, constrained decoding preserved), Principle 5 (memory/tool/grounding data stay `Untrusted<>` and gated; tool results are DATA, never a re-prompt), and Principle 6 (every primitive access clears the §58 gate before execution; a deny degrades attributably, never bypasses). The data-repo conventions encode Principle 1 (facts, never code) with no vendor import. None weakens FR-016 — the core still imports no model SDK / agent framework / retrieval engine / decode engine / sandbox runtime.

## Project Structure

Real paths this feature creates in the `ever` monorepo (per §43/§65.3 Listing 15: "`packages/core` — contracts (Agent + render runtime) + data-repo conventions"). This feature owns the **Agent / Grounding / Decode** slice of `@ever-zero/core`; the render-runtime types (`Intent`, `Plan`, `Renderer`, the DSL) are feature 004 and are referenced here only as imported types.

```
packages/
  core/                            # @ever-zero/core — interface shapes only, no vendor (§30, FR-016)
    package.json
    src/
      index.ts                     # public barrel: re-exports the three contracts + shared types
      agent/
        agent-provider.ts          # AgentProvider { generate; stream } (Listing 12)
        output.ts                  # Output (the structured UI plan / IR result), Delta, GenOpts, Prompt
        model-field.ts             # ModelRef — the swappable model field (provider/model string), a config type
      grounding/
        grounding-provider.ts      # GroundingProvider { retrieve; embed? } (Listing 12)
        source-ref.ts              # SourceRef (a pointer/provenance to a grounded fact), GroundingQuery, Vector
      decode/
        decode-backend.ts          # DecodeBackend { complete; constrain } — OPTIONAL seam (Listing 12)
        grammar.ts                 # Grammar / Token — the schema-constrained decode surface types
      schema/
        standard-schema.ts         # the Standard-Schema interface the shapes are described against (FR-013, FR-020)
      tokens.ts                    # the typed refs AgentProviderRef/GroundingProviderRef/DecodeBackendRef, defined here via @ever-zero/plugin's defineToken (FR-023)
      untrusted.ts                 # Untrusted<T> brand + unwrap/isUntrusted/mapUntrusted (NFR-007, FR-019, Appendix F)
      data-repo.ts                 # SHIPPED (FR-021): DataVersion/DataRepoRef + datarepo: URI helpers (Constitution P1; §75.3 GROUND)
      agentic/                     # SHIPPED (feature 027 §16b, surfaced on GenOpts via FR-018/FR-022)
        index.ts                   #   barrel for skills/memory/tools/loop/gate
        skills.ts memory.ts tools.ts loop.ts gate.ts
      policy/                      # SHIPPED (features 016/026): §58 gate over generated code + client-execution placement axis
        index.ts gate.ts profile.ts placement.ts runtime-capabilities.ts sandbox.ts
    test/                          # SHIPPED names differ from the original sketch (all conformance assertions are kept):
      conformance.ts                      # parameterised runAgentConformance / runGroundingConformance / runDecodeConformance (FR-017)
      fakes.ts                            # hosted/local/browser-style fake Agent + Grounding + Decode + StandardSchema
      contracts.test.ts                   # conformance §A/§B/§C run against the fakes (generate→Output; retrieve→SourceRef[]; constrain valid)
      swappability.test.ts                # §D: two fake AgentProviders satisfy one contract; one winner per seam; orchestration unchanged
      untrusted.test.ts                   # §B5/§D: Untrusted brand, no trusted/executable surface
      data-repo.test.ts                   # FR-021 data-repo URI / normalizeRepoPath helpers
      agentic.test.ts                     # FR-022 skills/memory/tools/loop/gate shapes + budget defaults
      placement.test.ts primitives.test.ts edge-and-boundary.test.ts improvements.test.ts  # policy/placement + edge/hardening coverage

docs/specs/002-core-contracts/
  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    agent-provider.ts              # the typed AgentProvider + Output/Delta/GenOpts contract (TS)
    grounding-provider.ts          # the typed GroundingProvider + SourceRef contract (TS)
    decode-backend.ts              # the typed optional DecodeBackend + Grammar/Token contract (TS)
    structured-output.schema.md    # the Standard-Schema sketch for Output + SourceRef (Zod-shaped, validator-agnostic)
    conformance.md                 # the conformance assertions any adapter MUST satisfy (the suite's spec)
```

Notes:
- These interfaces are **import-only** from `@ever-zero/core`; the kernel's typed token refs (`AgentProvider`, `GroundingProviderRef`, `DecodeBackendRef`, feature 001) point *at* them, so a wrong token is a compile error and a wrong adapter shape fails the conformance suite.
- `@ever-zero/core` for this slice depends on **no** runtime package other than the Standard-Schema *type*. `Output`'s concrete IR catalog (json-render) is wired in feature 004 behind `RenderEngine`; here `Output` is the abstract, schema-described plan the Agent emits into.
- `DecodeBackend` sits **below** `AgentProvider`: a local Agent adapter *wraps* a `DecodeBackend` (§12: "the low-level decode surface it wraps"); hosted adapters use it not at all (FR-012).

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded in §12/§16/§30/§34/§72.2/§75.3/Appendix E.3/Appendix L.2-L.3):

1. **Agent-not-Model encoding** — how `AgentProvider` exposes `generate`/`stream` while the model is a *field* (`ModelRef`, a provider/model string), so changing the model never changes the contract. (Decision: model as config field per §34/§72.2; Listing 12.)
2. **The structured `Output` shape** — `Output` as an abstract, Standard-Schema-described plan/IR vs. binding it to json-render here. (Decision: abstract in core; json-render is feature 004's `RenderEngine`. §58/§75.3.)
3. **Stream → Output equivalence** — `stream` emits `Delta`s (partial-object streaming, per AI SDK 6 `Output.object`) that terminate in an `Output` equivalent to `generate`'s. How the terminal Output is signalled. (§16; Appendix L.2.) Carries the `[NEEDS CLARIFICATION]` on abort.
4. **Grounding kept out of the Agent contract** — `GroundingProvider.retrieve` + optional `embed` is the only retrieval surface; RAG/vector/hybrid is purely an adapter. (§34: "keeping RAG out of the model contract.")
5. **Built-in data-repo retriever as default** — `GroundingProvider` satisfiable over the data repo (via `GitProvider`, §75.3 GROUND) with no external backend installed. (§34 Table 16; FR-009.)
6. **Decode optionality + two structured-output routes** — the structured-output guarantee met via (a) an adapter's provider-mode (hosted, AI SDK `Output`) *or* (b) `DecodeBackend.constrain` (local grammar-masking) — Agent contract identical in both. (FR-012; §17/§72.2; Appendix L.2.)
7. **Standard-Schema as the description layer** — `Output`/`SourceRef` described against a validator-agnostic Standard-Schema interface so the validator (Zod default) is swappable. (Appendix L.3; §16.)
8. **Token resolution = one winner per seam** — how each contract is referenced by a capability token so exactly one Agent / one Grounding / at most one Decode wins per environment, the runtime holding tokens not vendors. (§75.3; §72.2; FR-014.)
9. **Untrusted-by-construction shaping** — typing model output and grounding data so the surrounding runtime treats them as hostile (no execution of grounding instructions, no trusting raw output). (NFR-007; Appendix F.)

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design-doc section. The four doc gaps are recorded as open clarifications, not decisions. (Update: of those four, **C4 is since RESOLVED additively** — see research.md D12 / FR-022; C1/C2/C3 remain open. research.md also adds D12–D15 covering the shipped additive seams.)

## Phase 1 — Design

- **`data-model.md`** — the entities of §34 / Appendix E.3 (Listing 12) as TS-ish interfaces: `AgentProvider`, `Output` (+ `Delta`, `GenOpts`, `Prompt`), `ModelRef`, `GroundingProvider`, `SourceRef` (+ `GroundingQuery`, `Vector`), `DecodeBackend` (+ `Grammar`, `Token`), the `StandardSchema` description interface, the `Untrusted<T>` brand, and the three capability tokens — plus validation rules (final result is structured; grounding empty-result well-formed; constrain is structurally valid by construction; exactly one winner per seam; no vendor name in any shape).
- **`contracts/`**:
  - `agent-provider.ts` — the typed `AgentProvider` contract + `Output`/`Delta`/`GenOpts`/`Prompt` (Listing 12, typed and commented to the FRs).
  - `grounding-provider.ts` — the typed `GroundingProvider` + `SourceRef`/`GroundingQuery`/`Vector`.
  - `decode-backend.ts` — the typed **optional** `DecodeBackend` + `Grammar`/`Token`.
  - `structured-output.schema.md` — a Standard-Schema (Zod-shaped) sketch of `Output` and `SourceRef`, showing the same field definitions feed validation, validator swappable.
  - `conformance.md` — the conformance assertions any adapter MUST satisfy (the spec of the suite, per §16 / FR-017), incl. the two-Agent swap-equivalence test.
- **`quickstart.md`** — how a developer exercises the feature once built: implement a trivial fake `AgentProvider` and `GroundingProvider`, run the conformance suite, prove `generate`→Output and `stream`→ends-in-Output, prove an empty grounding result is well-formed, drop in a second fake Agent and show the orchestration is byte-identical, and (optionally) wire a fake `DecodeBackend` to show the constrained route satisfies the same guarantee with the Agent contract unchanged.

## Complexity & Risks

- **`Output` abstraction boundary is load-bearing.** `Output` must be concrete enough to be the *only* sanctioned final result (FR-004) and cacheable (§10), yet abstract enough not to drag json-render into the core (FR-016). If `Output` leaks the json-render catalog, feature 004 can no longer swap the `RenderEngine` without touching core. Mitigation: `Output` is described purely against Standard-Schema in this slice; the concrete IR catalog is referenced by the *adapter* and the `RenderEngine`, not by `@ever-zero/core`'s Agent contract.
- **Decode is below Agent, not beside it.** A frequent modelling error is to expose `DecodeBackend` as a peer the runtime calls directly. Per §12 the Agent adapter *wraps* the decode surface; the runtime only ever talks to `AgentProvider`. The plan keeps `DecodeBackend` an optional, lower seam consumed by local Agent adapters — never by the request pipeline.
- **Standard-Schema vs. Zod coupling.** Appendix L.3 makes Zod the default *validator* but Standard Schema the *interface*. Binding the contract to Zod (not Standard Schema) would violate FR-013/NFR-004. Mitigation: core depends on the Standard-Schema *type* only; Zod appears solely in adapters/tests.
- **Untrusted typing without over-reach.** NFR-007 wants model output + grounding data treated as untrusted, but the *enforcement* (policy gate, sandbox) is feature 016. Risk: smuggling sandbox logic into these contracts (scope creep, NFR-005). Mitigation: the contracts only *brand* the data `Untrusted<T>`; they enforce nothing — enforcement stays in the runtime/policy gate.
- **Doc gaps (three carried as `[NEEDS CLARIFICATION]`; one now RESOLVED additively):**
  - *Stream-abort behaviour* (C1, OPEN) — a cancelled/failed stream must not yield a partial mistaken for a finished Output; surfaced-error vs. discardable-partial is unspecified (Listing 12 says only "ends in a structured Output"). Shipped mitigation: `GenOpts.signal` + the `Delta` union make `final` distinguishable from `partial` by type; the abort conformance assertion A6 is committed `test.todo` pending Governance.
  - *Constrained generation against an incapable backend* (C2, OPEN) — reject / route-to-capable / validate-and-repair is unstated for this contract (§75.3 names validate/repair for the hosted path generally, not bound here). Shipped mitigation: `complete()` (raw) and `constrain()` (valid-by-construction) are separate methods so the two cannot be conflated by type; the C3d assertion is `test.todo` pending Governance.
  - *Provenance placement* (C3, OPEN) — whether `SourceRef`/provenance rides on the Agent `Output` or only on `GroundingProvider`/`Plan`. Constitution Principle 5 requires provenance; Listing 12 puts `SourceRef[]` on grounding and on `Plan` (§E.1), not on `AgentProvider`. Shipped: `OutputPayload.provenance?` is reserved (commented) in `output.ts` pending the decision.
  - *Tool-loop on the surface* (C4, **RESOLVED additively**) — §34 describes plan→act→observe with tools as Agent behaviour, but Appendix E.3 lists only `generate`/`stream`. **Shipped (feature 027 §16b; FR-018/FR-022):** tool invocation is carried as OPTIONAL `GenOpts` fields (`tools?`/`skills?`/`memory?`/`stopWhen?`) and executed inside the adapter, so the `AgentProvider` surface stays exactly `generate`/`stream` while `generate()`/`stream()` MAY run a bounded, §58-gated loop ending in the same structured `Output`. The remaining sub-questions (cache keying of a non-pure render; degraded-render on budget exhaustion) are tracked as TODOs in `packages/core/src/agentic/loop.ts`, owned by features 003/012.
- **New risk — package barrel breadth.** `@ever-zero/core`'s public barrel now also re-exports feature-027 (agentic) and feature-016/026 (policy/placement) surfaces that ship in the same package. Mitigation: those surfaces are *specified in their own features*; this feature owns only their SURFACING on `GenOpts` (agentic) and documents the rest as siblings re-exported from the same barrel, so the 002 contract shape is still the Agent/Grounding/Decode trio + shared schema/untrusted/data-repo.

## Progress

- [x] Spec read; every FR/NFR traced to a design-doc anchor or constitution principle
- [x] Phase 0 research complete (`research.md`) — 9 decisions recorded with rationale + alternatives; 4 gaps logged
- [x] Constitution Check passed (Principles 2, 3, 5, 8, 12 explicitly honored; no unjustified violation)
- [x] Contracts mirror Listing 12 exactly (generate/stream; retrieve/embed?; complete/constrain) — no added vendor surface
- [x] `Output` defined abstract + Standard-Schema-described; json-render not imported by `@ever-zero/core`
- [x] Decode modelled as an OPTIONAL seam *below* Agent; structured-output guarantee met via either route, Agent contract identical
- [x] Standard-Schema is the description interface; Zod appears only in adapters/tests (core depends on `@standard-schema/spec` types only)
- [x] Model output + grounding data branded `Untrusted<T>`; no enforcement logic smuggled into the contracts
- [x] Conformance suite proves one-winner-per-seam and two-Agent swap-equivalence (shipped as `test/conformance.ts` + `swappability.test.ts`)
- [x] No concrete model vendor / agent framework / retrieval backend / decode engine imported by `packages/core`
- [~] `[NEEDS CLARIFICATION]` items routed to Governance — **C4 resolved additively** (FR-022); C1/C2/C3 remain open (committed as `test.todo` / reserved fields)

**Shipped additive seams (post-implementation, additive — no original item changed):**

- [x] `GenOpts` additive optional fields shipped (`providerOptions`/`skills`/`memory`/`tools`/`stopWhen`); `generate`/`stream` surface unchanged (FR-018/FR-022)
- [x] Constructor/guard helpers shipped across all seams (FR-019); full Standard-Schema surface shipped (FR-020)
- [x] Vendor-free data-repo conventions shipped (`data-repo.ts`, FR-021)
- [x] Agentic primitives (skills/memory/tools/loop/§58-gate) shipped under `agentic/`, surfaced via `GenOpts` (FR-022)
- [x] Three capability-token refs defined in `src/tokens.ts` and exported from `@ever-zero/core` (FR-023)
