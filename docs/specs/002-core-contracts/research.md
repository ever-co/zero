# Phase 0 Research: Core contracts: Agent, Grounding, Decode

**Spec**: ./spec.md · **Plan**: ./plan.md · **Repo**: ever

Every decision below is grounded in the design doc. Anchors: §12 (model boundary), §16 (the protocol), §30 (a small core), §34 / §72.2 (the Agent layer), §75.3 (interlock), Appendix E.3 (Listing 12), Appendix F (threat model), Appendix L.2/L.3. Nothing is invented; genuine gaps are at the end as open clarifications.

---

## D1 — The Agent, not the model, is the contract

**Decision.** The core request-rendering seam is `AgentProvider { generate; stream }`. The model
is **one swappable field** of the Agent (a `ModelRef` — a gateway provider/model string), never the
handler. Selecting or changing the model MUST NOT change the `AgentProvider` contract.

**Rationale.** §34: "the unit is an Agent, not a bare model … The model is one field of the Agent."
§72.2: "Every framework is an adapter of one `AgentProvider` token, so exactly one Agent runtime
wins per environment, while the model and routing inside it are config." Listing 12 (Appendix E.3):
"The core primitive is an Agent, not a bare model." Constitution Principle 2. This is the load-bearing
inversion of the feature — encoding Principle 2 as a typed contract (FR-001/FR-005).

**Alternatives considered.** (a) A `ModelProvider` with `complete()` as the request seam — rejected:
collapses Agent into model, reducing Ever Zero to a prompt wrapper (§34 rationale; Constitution Principle 2
rationale). (b) Multiple model-location interfaces (hosted / local / browser as distinct contracts) —
rejected: §12/§34 require *one* adapter contract across all three locations because nearly every engine
speaks an OpenAI-compatible shape (FR-006).

---

## D2 — `generate` and `stream` are the entire Agent surface; tools are adapter-internal

**Decision.** `AgentProvider` exposes exactly two METHODS: `generate(p, o?) → Promise<Output>` and
`stream(p, o?) → AsyncIterable<Delta>`. The plan→act→observe tool loop is not a separate *method* on the
contract surface.

**Rationale.** Listing 12 lists only `generate` / `stream`. §34 describes the tool loop as Agent
*behaviour* ("it runs the plan→act→observe loop with tools and may end in a structured Output") but the
*contract* the doc draws is two methods. Keeping tools off the METHOD surface holds NFR-005 ("Ever Zero is not
LangChain," §12) — orchestration frameworks (LangGraph, Mastra, LlamaIndex) are adapters *behind*
`AgentProvider`, so their tool machinery stays inside the adapter.

**Alternatives considered.** Exposing `act`/`observe` callbacks as separate methods on the contract —
rejected: pulls agent-orchestration scope into the core (NFR-005).

**UPDATE (shipped — feature 027-agentic-primitives §16b; resolves C4 additively, FR-018/FR-022).** The
tool loop IS now carried by the contract, but as OPTIONAL `GenOpts` *fields* (`tools?`/`skills?`/`memory?`/
`stopWhen?`), never as new methods. The runner adapter (007-provider-ai-sdk `ToolLoopAgent`) EXECUTES the
bounded loop; the core only carries the options. So `generate()`/`stream()` MAY run a bounded loop while
the surface stays two methods. The loop is bounded by `stopWhen` (default `stepCountIs(20)`, the §9.1
trajectory budget), every primitive access clears the §58 gate, and all tool/skill/memory outputs fold into
the SAME structured `Output` (constrained decoding preserved, FR-004). All four fields are optional — a pure
deterministic template-fill render uses none — so this is additive and never breaks an existing adapter.
This honours NFR-005 (the loop is adapter-EXECUTED; the contract only declares optional inputs) while
realising the §34 behaviour. See D12 below.

---

## D3 — The Agent's final result is a single structured `Output` (a UI plan / IR), never prose

**Decision.** Both `generate` and `stream` converge on one type, `Output`: a typed, validated UI
plan / intermediate representation the model emits *into*. `stream` emits `Delta`s that terminate in an
`Output` equivalent in kind to `generate`'s. Free-form markup or prose as the final response is
forbidden by the type.

**Rationale.** §16: "generate / stream + structured Output." §34/§58: "may end in a structured Output —
the UI plan / IR." §75.3: "Ends in a structured Output — ONE UI plan / IR (json-render catalog)."
Listing 12: `generate` returns `Output` ("structured UI plan / IR"); `stream` "ends in a structured
Output." Constitution Principle 3 (probabilistic planning, deterministic output) — probabilistic
*planning* inside the Agent is fine; probabilistic *final output* is not (FR-004/NFR-002).

**Alternatives considered.** Letting `generate` return a string and validating afterward — rejected:
Principle 3 demands structural validity *by construction*, not hoped-for-then-validated (§34; FR-011).
Returning the projected client surface (HTML) directly — rejected: NFR-002, the Agent produces a *plan*;
determinism is recovered downstream at projection (§3/§75.3 "One plan, three projections").

---

## D4 — `Output` is abstract and Standard-Schema-described in core; json-render stays out

**Decision.** In `@ever-zero/core`, `Output` is an **abstract, Standard-Schema-described** plan type. The
concrete IR catalog (json-render) is **not** imported by the Agent contract; it is wired behind the
`RenderEngine` provider in feature 004.

**Rationale.** §30 modularity invariant: "If a capability names a vendor, a protocol, or a runtime, it
belongs in a plugin — not the core." Appendix L.3: json-render is the *default* `RenderEngine`, reached
"through a provider interface and can be replaced." Appendix L.5: "Pin versions and wrap its API behind a
Ever Zero adapter so churn is absorbed in one place" — so the core must not depend on a pre-1.0 (~v0.19)
catalog directly (FR-016). The shared *field definitions* are described via Standard Schema so the same
shape feeds validation across the system (FR-013).

**Alternatives considered.** Binding `Output` to the json-render IR type in core — rejected: makes the
`RenderEngine` un-swappable and couples the core to a pre-1.0 dependency (Appendix L.5 watch item).
A hand-rolled IR — explicitly rejected by Appendix L.3 ("hand-rolled IR (don't)").

---

## D5 — Grounding is a separate seam; RAG never enters the Agent contract

**Decision.** `GroundingProvider { retrieve(query, filters?) → SourceRef[]; embed?(text) → Vector }`
is a distinct contract. Retrieval, vector DBs, hybrid search, and reranking are expressible purely as
Grounding adapters; none of it appears on `AgentProvider`. `embed` is **optional** — a backend that
cannot embed is still a valid Grounding provider.

**Rationale.** Listing 12: "Grounding is a separate contract — RAG / embeddings stay out of the Agent
contract." §34: "`GroundingProvider` — `retrieve(query, filters)` (+ optional rerank), keeping RAG out
of the model contract so a vector DB or LlamaIndex is just an adapter." §30 Table 14 puts
`GroundingProvider` in the core column and "LlamaIndex.TS, vector DBs, hybrid search" in plugins
(FR-007/FR-008). Constitution Principle 5.

**Alternatives considered.** Folding retrieval options into `GenOpts` on the Agent — rejected: leaks RAG
into the model contract (§34; FR-008). Making `embed` mandatory — rejected: §34 marks rerank/embedding
optional; an embedding-less backend must remain valid (Edge case in spec).

*Note:* the doc names "rerank" as the optional extra in §34 prose and "embed" in Listing 12. The contract
follows **Listing 12** (`embed?`) as the canonical interface; rerank is an adapter-internal refinement,
not a separate core method, for MVP.

---

## D6 — The built-in data-repo retriever is the default Grounding implementation

**Decision.** `GroundingProvider` is satisfiable by a built-in retriever over the data repo (read
through the `GitProvider` at HEAD), so grounding works with **no external retrieval backend** installed.

**Rationale.** §34 Table 16: the reference Grounding adapter is "built-in retriever over the data repo."
§75.3 GROUND stage: "`GroundingProvider`: context-load the jobs collection slice + RAG if needed;
`GitProvider` reads the tree at HEAD → `dataVersion` hash." This makes the default satisfiable config
work with the data repo alone (FR-009; Acceptance #5).

**Alternatives considered.** Requiring an external vector store as the default — rejected: violates
hosted-first / zero-extra-backend default and the "works with the data repo alone" guarantee (§75.3).

---

## D7 — `DecodeBackend` is an OPTIONAL seam *below* the Agent, for token-level backends only

**Decision.** `DecodeBackend { complete(p, o?) → string; constrain(p, grammar) → AsyncIterable<Token> }`
is **optional**. A local Agent adapter (vLLM / SGLang / Ollama) *wraps* a `DecodeBackend`; hosted /
gateway adapters use it not at all. The runtime never calls `DecodeBackend` directly — only an
`AgentProvider` does.

**Rationale.** Listing 12: "Optional low-level backend (local runtimes): raw + grammar-constrained
decode." §12: "the low-level decode surface it wraps is the `DecodeBackend` (complete / stream /
constrain)" — *wraps* is the key word: Decode sits below Agent. §34 Table 16: constrained-decode adapters
are "XGrammar / llguidance / Outlines via vLLM·SGLang·Ollama." Appendix L.2: local constrained decode
"only when a self-hosted serving tier is actually built — the hosted path needs neither (it uses AI SDK
Output)." (FR-010/FR-012.)

**Alternatives considered.** Making `DecodeBackend` a peer the request pipeline calls — rejected: §12
makes Agent the wrapper; runtime talks only to `AgentProvider` (§75.3). Making it mandatory — rejected:
hosted Agents need no Decode backend at all (FR-012; Appendix L.5 watch item).

---

## D8 — Two routes satisfy the structured-output guarantee; the Agent contract is identical for both

**Decision.** The structured-output guarantee is met **either** through a backend's own provider-level
structured-output mode (hosted: AI SDK 6 `Output.object` + Zod) **or** through `DecodeBackend.constrain`
(local: grammar-masked decode). The `AgentProvider` contract is byte-identical in both cases; the
difference is which adapter is resolved.

**Rationale.** §72.2: "What differs is constrained decoding: local engines add XGrammar / llguidance
grammar masking." Appendix L.2 Table 35: hosted uses "AI SDK 6 `Output.object` + Zod"; local uses
"XGrammar (or llguidance) — Grammar-masked decode gives 100% structural validity on a self-hosted tier."
§34 Table 16: "provider structured mode + validate / repair" (hosted) vs "XGrammar / llguidance /
Outlines" (local). Both yield a structurally-valid `Output` (FR-011/FR-012; Acceptance #6, #7).

**Alternatives considered.** A single mandatory constrained-decode path — rejected: forces a local GPU
tier the hosted-first default does not have (NFR-003; Appendix L.2). Validate-after-the-fact only —
rejected: Principle 3 requires validity by construction where constrained decoding is used (FR-011).

---

## D9 — Standard Schema is the description layer; Zod is the default validator, swappable

**Decision.** `Output` and `SourceRef` are described against a **validator-agnostic Standard-Schema
interface**. Zod is the default *validator* used by adapters; the core depends on the Standard-Schema
*type* only, so the validator is replaceable without changing the contract.

**Rationale.** Appendix L.3 Table 36: "json-render catalogs are Zod; Standard Schema keeps the validator
swappable" (alternatives: Valibot / ArkType). §16 / Table 18: "the same field definitions feed REST, …
MCP." §36/§43: shapes "projected from one Standard-Schema data definition." Constitution baseline:
"Standard Schema (Zod)." (FR-013; Acceptance #8.)

**Alternatives considered.** Hard-coding Zod into the contract — rejected: violates "validator
swappable" (FR-013/NFR-004). No schema layer (plain TS types) — rejected: the same field definitions
must *feed validation*, which plain types cannot do at runtime (§16; FR-013).

---

## D10 — Each contract is a typed seam resolved by token; exactly one winner per seam

**Decision.** Each of the three contracts is referenced by a capability token (`AgentProvider`,
`GroundingProviderRef`, `DecodeBackendRef`). At boot the kernel resolves **exactly one** Agent, **one**
Grounding, and **at most one** Decode per environment; the runtime thereafter holds typed tokens, not
vendor identities. Swapping any adapter touches neither the core nor another seam.

**Rationale.** §75.3: "exactly one implementation wins each provider socket — one `AgentProvider` … —
while contributions … accumulate. The runtime then holds typed tokens, not vendor names." §72.2: "exactly
one Agent runtime wins per environment." §30 modularity invariant; §42: "Swap any provider and the
orchestration is byte-identical." (FR-014/FR-015; Acceptance #3, #9.)

**Alternatives considered.** Multiple Agents composed at runtime — rejected: §72.2/§75.3 mandate one
winner per socket (multi-model *routing* lives *inside* the resolved Agent as config, not as multiple
resolved tokens). Resolving per request — rejected: §75.3 resolves once at boot; the request path never
re-decides.

---

## D11 — Model output and grounding data are branded untrusted; the contracts enforce nothing

**Decision.** The contracts **brand** model output and grounding data as `Untrusted<T>` so the
surrounding runtime treats them as hostile input — but the contracts themselves enforce no policy. The
sandbox / policy gate (feature 016) does the enforcing.

**Rationale.** Appendix F threat model: "the model is never trusted, the data is never trusted." "Three
things are never trusted: the model's output (constrained + validated), the grounding data (treated as
hostile input)…" Constitution Principle 5: "MUST NOT execute instructions injected through data."
(NFR-007.) Keeping enforcement out of these contracts holds NFR-005 (no scope creep into the policy gate).

**Alternatives considered.** Putting injection-filtering / policy checks on `GroundingProvider` —
rejected: that is the policy gate's job (feature 016); the contract only *types* the data as untrusted so
downstream code cannot accidentally trust it.

---

## D12 — Agentic primitives are surfaced on `GenOpts`, executed in the adapter (shipped, additive)

**Decision.** The render Agent gains three OPTIONAL, GATED primitives — Skills (§16b.1), Memory (§16b.2),
Tool-calling (§16b.3) — surfaced ONLY as optional `GenOpts` fields (`skills?`/`memory?`/`tools?`/`stopWhen?`).
The concrete shapes (`SkillRef`/`SkillManifest`/`MemoryStore`/`ToolSet`/`ToolDef`/`StopCondition`/`ToolLoop`/
`PolicyGateHook`/…) live under `packages/core/src/agentic/*` and are re-exported from `@ever-zero/core`; the
runner that EXECUTES the loop/memory-tool/skills-loader lives in 007. Feature 002 owns only the surfacing.

**Rationale.** Feature 027 §16b makes these the render Agent's capabilities. Carrying them as optional
`GenOpts` fields keeps the `AgentProvider` surface at two methods (D2) and out of agent-orchestration scope
(NFR-005), while letting `generate()`/`stream()` run a bounded loop. The loop is bounded by the SAME §9.1
trajectory budget (`stopWhen: stepCountIs(20)` default), every access clears the §58 gate (Principle 6), and
outputs fold into the structured `Output` (Principle 3). Memory's role is fixed `agent-render-recall`,
explicitly NOT grounding (RAG stays a separate seam, D5/FR-003). Tool results are DATA, never a re-prompt
(Principle 5). Skills use Anthropic's OPEN Agent-Skills format verbatim (NFR-008 in 027).

**Alternatives considered.** New `AgentProvider` methods (`act`/`observe`/`useTool`) — rejected (D2, NFR-005).
Folding RAG/grounding into the loop — rejected: grounding stays a separate contract (FR-008).

---

## D13 — Vendor-free data-repo conventions live in core (shipped, additive)

**Decision.** `@ever-zero/core` ships `data-repo.ts` — `DataVersion`, `DataRepoRef`, the `datarepo:` URI scheme
and pure helpers (`dataRepoUri`/`parseDataRepoUri`/`isDataRepoUri`/`normalizeRepoPath`/`dataRepoProvenance`).
No git/vector/SDK import (FR-016/FR-021).

**Rationale.** Constitution Principle 1 (facts, never code): the built-in grounding retriever (FR-009/D6)
reads over the data repo, and every grounded fact carries the `dataVersion` it was read at, which feeds the
deterministic cache key (§10; §75.3 GROUND). These are the lightweight conventions every adapter agrees on,
so they belong with the seam shapes. `normalizeRepoPath` defensively strips leading `./`/`/`/`../` so a URI
can never escape the repo root (security hardening; Appendix F).

**Alternatives considered.** Leaving the URI/version convention to each adapter — rejected: adapters would
re-derive (and diverge on) provenance/cache-key composition. Putting it in the GitProvider package — rejected:
the convention is shared by all grounding adapters, not just git-backed ones.

---

## D14 — Constructor & guard helpers ship alongside each seam shape (shipped, additive)

**Decision.** Each seam ships PURE constructors and runtime type-guards next to its interface:
`makeOutput`/`partial`/`final` + `isFinal`/`isPartial`/`isDelta`/`isPlanNode`/`isOutputPayload`;
`makeSourceRef`/`isVector`/`isSourceRefPayload`/`canEmbed`; `grammarFromSchema`;
`isStructuredModelRef`/`isModelRef`/`modelRefToString`/`parseModelRef`;
`brandUntrusted`/`unwrap`/`isUntrusted`/`mapUntrusted` (FR-019).

**Rationale.** Adapters and the conformance suite must BUILD and runtime-CHECK contract values without
importing a validator (FR-016 boundary). The guards (e.g. `isPlanNode`/`isOutputPayload`) are how the
conformance suite asserts "structured, not prose" at runtime (FR-002/FR-004). `mapUntrusted` exists so a
brand-preserving transform never needs `brandUntrusted(fn(unwrap(x)))`, which would launder the brand on the
request path (NFR-007). All helpers are pure — no I/O, no validation, no enforcement.

**Alternatives considered.** Types-only with no helpers — rejected: every adapter would re-implement the
same builders/guards and risk drifting from the contract; the conformance suite could not assert structure
at runtime.

---

## D15 — Standard-Schema interface via `@standard-schema/spec` (types only), full surface shipped

**Decision.** `@ever-zero/core` declares `@standard-schema/spec` (`^1.0.0`) as a TYPES-ONLY dependency and ALSO
re-declares a structurally-compatible `StandardSchema` subset locally, shipping the full `~standard` surface
(`StandardSchemaV1`/`*Props`/`*Issue`/`*Result`/`*Success`/`*Failure`, `InferInput`/`InferOutput`,
`isStandardSchema`/`isSchemaSuccess`/`isSchemaFailure`/`getSchemaVendor`/`validate`/`validateSync`) (FR-020).
Zod/Valibot/ArkType are NEVER imported by core.

**Rationale.** `@standard-schema/spec` is the vendor-neutral *interface* package — it carries no validator
implementation, so depending on it does not violate "no hard validator dependency" (D9/NFR-004). Re-declaring
the subset locally keeps the core compilable with zero runtime import even if the spec package is absent; an
adapter built on the real `@standard-schema/spec` satisfies the local interface by structural typing. The
`validate`/`validateSync` runners only call the schema's own `validate` — core imports no validator.

**Alternatives considered.** Inlining the interface with no dependency at all — viable but loses the shared
canonical type; the chosen hybrid keeps both (canonical types-only dep + local fallback). Hard-coding Zod —
rejected.

---

## Open clarifications (genuine doc gaps — routed to Governance, not decided here)

- **C1 — Stream-abort behaviour.** When `stream` is cancelled or fails before completion, must the
  contract surface an explicit error, or may it yield a discardable partial? Listing 12 says only the
  stream "ends in a structured Output"; abnormal termination is unspecified. → `[NEEDS CLARIFICATION]`
- **C2 — Constrained generation against an incapable backend.** Reject / route-to-capable /
  validate-and-repair? §75.3 names validate/repair for the hosted path generally but does not bind it to
  this contract. → `[NEEDS CLARIFICATION]`
- **C3 — Provenance placement.** Does `SourceRef`/provenance ride on the Agent `Output`, or only on
  `GroundingProvider` and the downstream `Plan`? Constitution Principle 5 requires provenance; Listing 12
  places `SourceRef[]` on grounding and (in §E.1) on `Plan`, **not** on `AgentProvider`. → `[NEEDS
  CLARIFICATION]`
- **C4 — Tool loop on the surface. RESOLVED additively (shipped, feature 027 §16b; D2 UPDATE / D12;
  FR-018/FR-022).** Tool invocation is carried by the contract as OPTIONAL `GenOpts` fields
  (`tools?`/`skills?`/`memory?`/`stopWhen?`) and EXECUTED by the runner adapter, so the `AgentProvider`
  surface stays exactly `generate`/`stream` while `generate()`/`stream()` MAY run a bounded, §58-gated loop
  ending in the same structured `Output`. The remaining sub-questions (cache keying of a non-pure render;
  degraded-render on budget exhaustion) are tracked as TODOs in `packages/core/src/agentic/loop.ts`, owned
  by features 003/012. No longer blocking.

---

## Known gaps / follow-ups (docs-only pass observations)

No code or test was changed in this pass. Observations recorded for the owning features (NOT defects in
the 002 contract shape):

- **Open governance items still pending decisions** (C1 stream-abort, C2 incapable-constrain, C3 provenance-
  on-Output). Each is encoded in code as a stable seam (C1: `GenOpts.signal` + `Delta` union; C2: separate
  `complete`/`constrain`; C3: reserved `OutputPayload.provenance?` comment) with `test.todo` placeholders
  (A6, C3d) in `packages/core/test/conformance.ts`. When Governance decides, the `test.todo`s become real
  assertions — no contract reshape required.
- **`grammarFromSchema` is a brand-only adapter today** (TODO(M1) at `packages/core/src/decode/grammar.ts`):
  it brands a `StandardSchema` as a `Grammar` carrier; lowering to a concrete GBNF/regex/FSM constraint is
  correctly deferred to the local decode adapter (XGrammar/llguidance). This matches FR-011/FR-016 (core
  names only the `constrain` shape) — noted so the deferral is tracked, not lost.
- **Barrel breadth:** `@ever-zero/core`'s public barrel re-exports feature-027 (agentic) and feature-016/026
  (policy/placement) surfaces that ship in the same package. They are specified in their own features; this
  feature owns only the agentic SURFACING on `GenOpts`. Cross-feature spec ownership is correct; documented
  here so a reader of 002 is not surprised by the wider barrel.
