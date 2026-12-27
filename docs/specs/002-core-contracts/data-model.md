# Data Model: Core contracts: Agent, Grounding, Decode

**Spec**: ./spec.md · **Plan**: ./plan.md · **Repo**: ever

These are **interface shapes only** — the entities the three seam contracts in `packages/core`
expose. They mirror Appendix E.3 Listing 12 and §34; types are TS-ish illustrations,
not the final signatures (those land in `contracts/`). No concrete vendor, model, retrieval engine, or
decode engine appears — only chosen adapters (outside the core) may name those (FR-016).

---

## Shared / primitive types

| Type | Shape (illustrative) | Notes / grounding |
|---|---|---|
| `Prompt` | `string \| StructuredPrompt` | The resolved intent + grounding, handed to the Agent. Listing 12 `generate(p: Prompt, …)`. The concrete shape is the runtime's resolved-intent type (feature 003); here it is the opaque input. |
| `GenOpts` | `{ model?: ModelRef; seed?: number; maxTokens?: number; signal?: AbortSignal; providerOptions?: Record<string, unknown>; skills?: SkillRef[]; memory?: MemoryStore; tools?: ToolSet; stopWhen?: StopCondition }` | Optional generation options. **`model` is a swappable field**, not a separate contract (D1; §34). `seed` supports reproducibility (Principle 3). `signal` carries cancellation (relates to open clarification C1). **Shipped additive fields (FR-018/FR-022):** `providerOptions` is an opaque-to-core adapter passthrough (tier/grammar internals stay out of the model contract, §75.3); `skills`/`memory`/`tools`/`stopWhen` are the OPTIONAL, GATED agentic primitives (feature 027 §16b), surfaced here so `generate()`/`stream()` MAY run a bounded loop while the surface stays two methods — this RESOLVES C4 additively. All optional: a pure deterministic render uses none. |
| `ModelRef` | `string` (gateway `provider/model` string) `\| { provider: string; model: string }` | The model is **one config field** of the Agent (§34/§72.2). Changing it MUST NOT change the `AgentProvider` contract (FR-005). |
| `Json` | recursive JSON value | Filters / context payloads. Listing 12 `filters?: Json`. |
| `Vector` | `number[] \| Float32Array` | Embedding vector. Listing 12 `embed?(…) → Vector`. |
| `Untrusted<T>` | branded `T & { readonly [UNTRUSTED]: true }` (phantom `unique symbol`) | Model output and grounding data are typed untrusted so the runtime cannot accidentally trust them (NFR-007; Appendix F). The brand carries **no** enforcement — the policy gate (feature 016) enforces. **Shipped helpers (FR-019):** `brandUntrusted` (pure type-level mark), `unwrap` (the single explicit trust boundary), `isUntrusted` (brand assert), and `mapUntrusted` (brand-preserving transform so an accidental `unwrap` never launders trust). The brand is erased at runtime. |
| `StandardSchema<T>` | the Standard-Schema interface (`{ "~standard": { version: 1; vendor; validate } }`) | Validator-agnostic description layer; Zod is the default validator, swappable (FR-013; Appendix L.3). **Shipped (FR-020):** the full `~standard`-compatible surface — `StandardSchemaV1`/`StandardSchemaProps`/`StandardSchemaIssue`/`StandardSchemaResult`/`StandardSchemaSuccess`/`StandardSchemaFailure`, `InferInput`/`InferOutput`, and the `isStandardSchema`/`isSchemaSuccess`/`isSchemaFailure`/`getSchemaVendor`/`validate`/`validateSync` helpers. Core depends on `@standard-schema/spec` for TYPES only (structurally re-declared, zero runtime validator import); never on Zod/Valibot/ArkType. |
| `DataVersion` / `DataRepoRef` | `string` / `{ path: string; dataVersion?: DataVersion }` | **Shipped (FR-021).** Vendor-free data-repo conventions the built-in retriever + adapters share: a content-addressed version stamp and a repo-relative POSIX path ref. Helpers `dataRepoUri`/`parseDataRepoUri`/`isDataRepoUri`/`normalizeRepoPath`/`dataRepoProvenance` + the `datarepo:` scheme (`DATA_REPO_URI_SCHEME`/`DATA_REPO_URI_PREFIX`). Pure path/version — no git/vector import; `normalizeRepoPath` strips leading `./`/`/`/`../` (path-traversal hardening). Constitution Principle 1; §75.3 GROUND; §10 cache key. |

---

## Entity: `AgentProvider` (the request-rendering seam)

The core primitive — the unit that handles a request and renders a response (FR-001; §34; Principle 2).
The model is a field of it, not the handler.

```ts
interface AgentProvider {
  // Non-streaming: produces a single structured Output (a typed UI plan / IR). FR-002.
  generate(p: Prompt, o?: GenOpts): Promise<Output>;

  // Streaming: emits incremental deltas; the stream TERMINATES in a structured Output
  // equivalent in kind to generate()'s result. FR-003.
  stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta>;
}
```

| Field | Type | Rules / grounding |
|---|---|---|
| `generate` | `(Prompt, GenOpts?) → Promise<Output>` | Result MUST be a structured `Output`, never free-form markup/prose (FR-004; Principle 3). Listing 12. |
| `stream` | `(Prompt, GenOpts?) → AsyncIterable<Delta>` | Deltas are partial-object increments (AI SDK 6 `Output.object` partial streaming, Appendix L.2); the terminal value is an `Output` equivalent to the non-streaming path (FR-003; Acceptance #2). Abort behaviour: open clarification C1. |

**Validation / invariants.**
- The final result of **both** paths is a structured `Output` — probabilistic *planning* is allowed,
  probabilistic *final output* is not (FR-004; NFR-002).
- The contract MUST be satisfiable by hosted, local, and in-browser backends through one adapter shape
  (FR-006; §12). Location is a deployment detail, not an architectural one.
- No retrieval/RAG surface here — grounding is a separate seam (FR-008; D5).
- Tools (plan→act→observe) stay off the METHOD surface — there is no `act`/`observe`/`tools` *method*. **Shipped resolution of C4 (additive, FR-022):** the bounded tool loop is driven through OPTIONAL `GenOpts` fields (`tools?`/`skills?`/`memory?`/`stopWhen?`) and EXECUTED by the runner adapter, so `generate()`/`stream()` MAY run a §58-gated, `stopWhen`-bounded loop while the surface stays exactly two methods. Tool/skill/memory outputs fold into the SAME structured `Output` (constrained decoding preserved, FR-004). (D2; feature 027 §16b)

---

## Entity: `Output` (structured UI plan / IR) — and `Delta`

The typed, validated result of generation: a plan / intermediate representation the model emits into,
never free-form markup. The shared unit both paths converge on (FR-002/FR-003; §58/§75.3).

```ts
// Abstract in @ever-zero/core: described against Standard Schema, NOT bound to json-render here (D4).
// Shipped: the inner shape is factored out as `OutputPayload`; `Output` is its Untrusted brand.
interface OutputPayload {
  readonly plan: PlanNode;        // the UI plan / IR tree the RenderEngine later lowers (feature 004)
  readonly schema: StandardSchema<unknown>;  // the schema the plan was validated against (FR-013)
  // provenance?: SourceRef[];    // OPEN: clarification C3 — provenance on Output vs grounding only
}
type Output = Untrusted<OutputPayload>;

type Delta =
  | { kind: "partial"; patch: unknown }      // incremental update toward the Output
  | { kind: "final"; output: Output };       // terminal: the complete structured Output

// Shipped helpers (FR-019), pure / no validator import:
//   makeOutput(payload) → Output         partial(patch) / final(output) → Delta
//   isFinal / isPartial / isDelta        isPlanNode / isOutputPayload (runtime "structured, not prose" guards)
```

| Field | Type | Rules / grounding |
|---|---|---|
| `plan` | `PlanNode` (abstract here) | The UI plan / IR. Concrete catalog (json-render) is feature 004 behind `RenderEngine`; core stays catalog-agnostic (D4; FR-016; Appendix L.3/L.5). |
| `schema` | `StandardSchema<unknown>` | The same field definitions feed validation and the validator is swappable (FR-013; Appendix L.3). |
| `Delta.final` | `{ output: Output }` | How the stream signals completion (Acceptance #2). |

**Validation / invariants.**
- `Output` is `Untrusted<>` — the runtime validates and the policy gate clears it before anything renders
  (NFR-007; §75.3 VALIDATE stage; Appendix F).
- An aborted/failed stream MUST NOT surface a `partial` the runtime could mistake for a `final` `Output`
  (Edge case; open clarification C1).

---

## Entity: `GroundingProvider` (the retrieval seam)

Separate from the Agent; supplies references to grounding sources, keeping RAG out of the model contract
(FR-007/FR-008; §34; Principle 5).

```ts
interface GroundingProvider {
  // Retrieve references to grounding sources for a query (with optional filters). FR-007.
  retrieve(query: string, filters?: Json): Promise<SourceRef[]>;

  // OPTIONAL embedding capability — a backend that cannot embed is still valid. FR-007 (edge case).
  embed?(text: string): Promise<Vector>;
}

// Shipped helper (FR-019): canEmbed(provider) — capability guard narrowing to the embed surface.
```

| Field | Type | Rules / grounding |
|---|---|---|
| `retrieve` | `(string, Json?) → Promise<SourceRef[]>` | Returns **references** to sources, not raw asserted facts. Empty retrieval MUST return a **well-formed empty array**, never a fabricated fact (Edge case; Principle 5). Listing 12 / §34. |
| `embed?` | `(string) → Promise<Vector>` | Optional. Absence keeps the backend valid (Edge case). Listing 12. |

**Validation / invariants.**
- Default satisfiable by a built-in retriever over the data repo, no external backend (FR-009; §75.3
  GROUND). A vector DB / hybrid search / external index is purely a different adapter (FR-008; D5).
- `SourceRef[]` is `Untrusted<>` — grounding data is treated as hostile input (NFR-007; Appendix F);
  the runtime MUST NOT execute instructions arriving through it (Principle 5).

---

## Entity: `SourceRef` (a grounded-fact pointer / provenance)

A pointer to a fact/source used to ground (and provenance) the response rather than letting the model
assert facts (Principle 5; §E.1 `Plan.provenance: SourceRef[]`).

```ts
// Shipped: the inner shape is factored out as `SourceRefPayload`; `SourceRef` is its Untrusted brand.
interface SourceRefPayload {
  readonly id: string;            // stable identifier of the source
  readonly uri?: string;          // where it came from (data-repo path, data source, retrieval hit)
  readonly dataVersion?: string;  // the data-version hash this fact was read at (§75.3 GROUND)
  readonly snippet?: string;      // the grounding excerpt
  readonly score?: number;        // optional relevance/rerank score
}
type SourceRef = Untrusted<SourceRefPayload>;

// Shipped helpers (FR-019): makeSourceRef(payload) → SourceRef; isVector / isSourceRefPayload guards.
// Data-repo provenance (FR-021): dataRepoProvenance(ref) builds the { uri, dataVersion } convention.
```

| Field | Rules / grounding |
|---|---|
| `id` / `uri` | Identify and locate the source for provenance (Principle 5). |
| `dataVersion` | Ties the fact to the data-repo version it was read at, feeding the cache key (§75.3; §10). |
| `score` | Optional; supports the adapter-internal rerank (§34 "optional rerank"). |

**Open:** whether `SourceRef[]` is also surfaced on the Agent `Output` (provenance on output) or only
here + on the downstream `Plan` — clarification C3.

---

## Entity: `DecodeBackend` (optional low-level seam)

For backends that expose a token-level surface (local runtimes). **Optional**; sits *below* the Agent —
a local Agent adapter wraps it; hosted adapters do not use it (FR-010/FR-012; §12; D7).

```ts
interface DecodeBackend {
  // Raw completion (no structural guarantee). Listing 12.
  complete(p: Prompt, o?: GenOpts): Promise<string>;

  // Grammar/schema-constrained decode: output structurally valid BY CONSTRUCTION via
  // token-level masking — guaranteed, not validated after the fact. FR-011.
  constrain(p: Prompt, g: Grammar): AsyncIterable<Token>;
}
```

| Field | Type | Rules / grounding |
|---|---|---|
| `complete` | `(Prompt, GenOpts?) → Promise<string>` | Raw, unconstrained. Used by the adapter for non-structured sub-tasks. Listing 12. |
| `constrain` | `(Prompt, Grammar) → AsyncIterable<Token>` | Token-level masking to the grammar/schema → 100% structural validity (FR-011; Appendix L.2; §72.2 XGrammar/llguidance). |

**Validation / invariants.**
- Optional: absence MUST NOT weaken the structured-output guarantee for backends that provide their own
  provider-mode (FR-012; Acceptance #7). The two routes (provider-mode vs `constrain`) leave the
  `AgentProvider` contract identical (D8).
- A backend that cannot guarantee structural validity MUST NOT silently degrade to unconstrained output
  presented as constrained (Edge case; open clarification C2).

---

## Entities: `Grammar`, `Token`

```ts
type Grammar = Untrusted<unknown>;   // a schema/grammar derived from the target StandardSchema (D9)
type Token   = { id: number; text: string };  // one decoded token in the constrained stream
```

`Grammar` is derived from the same Standard-Schema description that validates `Output` (FR-013) — the
same field definitions drive both validation and constrained decode. **Shipped helper (FR-019):**
`grammarFromSchema(schema)` brands a `StandardSchema` as a `Grammar` carrier (lowering it to a concrete
GBNF/regex/FSM constraint format is the local decode adapter's job — XGrammar / llguidance — never the
core's; TODO(M1) tracked at `packages/core/src/decode/grammar.ts`).

---

## Entity: capability tokens / seam sockets

The typed references by which the kernel resolves exactly one implementation per seam (FR-014/FR-023;
§75.3). **Shipped:** the token-factory machinery (`defineToken`/`ProviderRef`) is owned by feature 001
in `@ever-zero/plugin`; the three token INSTANCES are defined in `packages/core/src/tokens.ts` (each
`defineToken<T>("@ever-zero/core:…")`) and exported from `@ever-zero/core`. The ref type `ProviderRef` is
re-exported so adapters can annotate `provides` entries without a plugin import.

| Token | Points at | Cardinality |
|---|---|---|
| `AgentProviderRef` | `AgentProvider` interface | **exactly one** wins per environment (§72.2/§75.3) |
| `GroundingProviderRef` | `GroundingProvider` interface | **exactly one** wins per environment |
| `DecodeBackendRef` | `DecodeBackend` interface | **at most one** (optional seam) |

**Invariant.** The runtime holds these tokens, never vendor identities; swapping the adapter behind a
token touches neither the core nor another seam, and orchestration stays byte-identical (FR-015; §42/§75.3).

---

## Entities (shipped, additive): data-repo conventions & agentic primitives

These shipped after the original data-model and are **additive** — every entity above is unchanged.

### Data-repo conventions (FR-021) — `packages/core/src/data-repo.ts`

```ts
type DataVersion = string;                      // content-addressed version stamp (GitProvider decides scheme)
interface DataRepoRef { readonly path: string; readonly dataVersion?: DataVersion } // repo-relative POSIX path
const DATA_REPO_URI_SCHEME = "datarepo";        // SourceRef.uri scheme; prefix "datarepo:"
// Helpers (pure, no I/O): isDataRepoUri, dataRepoUri, parseDataRepoUri, normalizeRepoPath, dataRepoProvenance.
//   normalizeRepoPath strips leading "./", "/", and "../" (path-traversal hardening) — backward-compatible.
```

Facts, never code (Constitution Principle 1). The built-in retriever (FR-009) grounds over the data repo;
each fact carries the `dataVersion` it was read at, feeding the deterministic cache key (§10; §75.3 GROUND).

### Agentic primitives (FR-022) — `packages/core/src/agentic/*`, owned by feature 027 §16b

Surfaced ONLY as the optional `GenOpts` fields `skills?`/`memory?`/`tools?`/`stopWhen?`; the render Agent
MAY run a bounded loop, never via a new `AgentProvider` method.

| Entity | Shape (illustrative) | Notes / grounding |
|---|---|---|
| `SkillRef` / `SkillManifest` / `SkillBody` / `BundledResource` | `{ id; manifest{ name; description }; loadBody() }` + 3-level disclosure | SKILL.md open Agent-Skills format, progressive disclosure (§16b.1). Validators `isValidSkillName`/`isValidSkillDescription`/`validateSkillManifest`; `SKILL_NAME_PATTERN`/`SKILL_NAME_MAX`/`SKILL_DESCRIPTION_MAX`. |
| `MemoryStore` / `MemoryBackend` / `MemoryOp` / `MemoryRole` | `{ read; write; update; delete; list }` over a `/memory` path | Model-driven CRUD, `unstorage`-backed (§16b.2). Role fixed `agent-render-recall`, `memoryIsGrounding: false` (distinct from grounding/state.json/journal). `MEMORY_OPS`/`MEMORY_ROLE`/`isMemoryOp`. |
| `ToolDef` / `ToolSet` / `ToolSource` / `ToolContribution` | `{ name; inputSchema: StandardSchema; execute?; source }` | AI-SDK `tool()` shape (§16b.3). No `execute` = stop signal. Guards `isStopTool`/`isExecutableTool`/`isToolDef`. Outputs fold into the structured `Output` (FR-004). |
| `StopCondition` / `ToolLoop` / `LoopOpts` / `PrepareStep` / `StepDirective` / `StepContext` | `stepCountIs(n)` \| `hasToolCall(name)` \| `isLoopFinished()` | Trajectory budget (§9.1); default `stepCountIs(20)` (`DEFAULT_STEP_COUNT`/`defaultStopCondition`). Helpers `isValidStepCount`/`isStopCondition`/`resolveStopCondition`/`hasToolCall`/`isLoopFinished`. |
| `PolicyGateHook` / `PrimitiveAccess` / `GateDecision` | `{ check(access) → { allow; reason? } }` | The §58 policy-before-execution gate every primitive access clears (FR-022). `ALLOW_ALL_GATE` (tests only), `ALLOW`, `deny(reason)`, `isAllowed`. Deny DEGRADES the render, attributably — never bypasses. |

**Note:** the executable runner that DRIVES the loop / memory tool / skills loader lives in feature
007-provider-ai-sdk; `@ever-zero/core` declares only the shapes (CON-001, vendor-free). The policy seam
`packages/core/src/policy/*` (the §58 gate over generated CODE, 016; the client-execution placement axis,
026) is a sibling concern re-exported from `@ever-zero/core` and specified in its own features — listed here
only because it ships in the same package barrel.

## Relationships (at a glance)

```
                    resolves (boot, once)            wraps (local only)
 ever.yml ──token──► AgentProvider ──────────────────► DecodeBackend?  (optional)
                          │  emits                         complete / constrain
                          ▼
                       Output ───described-by──► StandardSchema ◄──derives── Grammar
                          │  (UI plan / IR)
                          ▼  validated + projected downstream (features 003/004)
 ever.yml ──token──► GroundingProvider ──retrieve──► SourceRef[]  (Untrusted)
                          (separate seam — RAG stays out of AgentProvider)
```

All of `Output`, `SourceRef`, `Grammar` are `Untrusted<>` (NFR-007; Appendix F). One `AgentProvider`,
one `GroundingProvider`, at most one `DecodeBackend` resolve per environment (FR-014).
