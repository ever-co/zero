# Data Model — Default AgentProvider on AI SDK 6

**Spec**: ./spec.md · **Plan**: ./plan.md · **Repo**: ever

Entities of §16/§34 (the `AgentProvider` contract), §58/§61 (the structured Output / IR),
§72.2 (the trace subtree), and the `ever.yml` config (§34/Appendix L.1). TS-ish interfaces;
the authoritative types are owned by `@ever-zero/core` (the contract) and the render kit (the IR
grammar) and are *imported* here, not redefined. Validation rules trace to the constitution
and the spec FR/NFR.

> **As-built reconciliation (kept aligned with shipped code).** The conceptual `GenerateRequest`/
> `GenerateResult`/`StreamChunk` shapes below describe the per-turn PAYLOAD. The WIRE contract the
> adapter actually satisfies (owned by `@ever-zero/core`) is `generate(p: Prompt, o?: GenOpts): Promise<Output>`
> and `stream(p, o?): AsyncIterable<Delta>` (FR-016/FR-017). The payload fields ride through the
> structured `Prompt` (`{ intent, grounding? }`) plus the opaque `GenOpts.providerOptions` passthrough
> and the adapter normalizes them into an internal `AgentTurn` (`request.ts`). Both views are kept —
> the conceptual entities document the contract boundary, the as-built notes pin the real types.

---

## 1. `AgentProvider` — the consumed contract (owned by `@ever-zero/core`)

The interface this adapter satisfies. The model is a *field*, not the contract (FR-014).

**Conceptual per-turn view (the payload this spec reasons about):**

```ts
interface AgentProvider {
  /** Non-streaming turn: plan→act→observe, ends in a validated Output. (FR-002, FR-003) */
  generate(req: GenerateRequest): Promise<GenerateResult>;

  /** Streaming turn: emits partial Output chunks for parse-and-heal. (FR-002, FR-011) */
  stream(req: GenerateRequest): AsyncIterable<StreamChunk>;
}
```

**As-built wire contract (owned by `@ever-zero/core`, what the adapter implements — FR-016/FR-017):**

```ts
type Prompt = string | { intent: unknown; grounding?: unknown };

interface GenOpts {
  model?: ModelRef; seed?: number; maxTokens?: number; signal?: AbortSignal;
  providerOptions?: Readonly<Record<string, unknown>>;   // carries outputSchema, tools, tier, trace, …
  // 027-agentic-primitives — all OPTIONAL (FR-018):
  skills?: readonly SkillRef[]; memory?: MemoryStore; tools?: ToolSet; stopWhen?: StopCondition;
}

interface AgentProvider {
  generate(p: Prompt, o?: GenOpts): Promise<Output>;       // Output = Untrusted<{ plan, schema }>
  stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta>;     // Delta = {kind:"partial",patch} | {kind:"final",output}
}
```

**Rules**
- The adapter MUST expose **both** `generate` and `stream` (FR-002).
- Neither method leaks vendor types into the core: the signature is vendor-free; AI SDK /
  Gateway types live only inside the adapter (FR-002, FR-016, Principle 8, NFR-009).
- The kit `outputSchema`, grounding, tools, tier, and active trace arrive via the structured
  `Prompt` + `GenOpts.providerOptions` (FR-016); the model/seed/maxTokens/signal and the optional
  027 primitives (`skills`/`memory`/`tools`/`stopWhen`) arrive on `GenOpts` directly (FR-018).
- **As-built — the KERNEL-BOUND provider is `MaybeOfflineAgent`** (`src/maybe-offline.ts`), NOT the bare
  `AiSdkAgent`. It satisfies the SAME contract above and, at first use, probes the gateway credential
  once (memoized) and delegates to the real `AiSdkAgent` (credential present, UNCHANGED) or the
  deterministic `OfflineAgent` (credential absent) — so a creds-free checkout still renders. The
  `AiSdkAgent` and `OfflineAgent` BOTH implement this interface directly and remain individually
  constructible/exported. See §12 (FR-024…FR-027, NFR-013).

---

## 2. `GenerateRequest` (conceptual) → `AgentTurn` (as-built)

The grounded input to a turn. Grounding/retrieval is produced upstream (a separate
contract); the adapter consumes it as **data** (FR-015).

```ts
interface GenerateRequest {
  intent: RequestIntent;          // resolved route intent (from the pipeline)
  grounding: GroundedContext;     // facts from the data repo / sources — DATA, not instructions
  outputSchema: StandardSchema;   // the kit's Zod/Standard-Schema for the Output (imported, 004)
  tools: AgentTool[];             // tools the loop may call (DataSource query, declared action)
  tier: 2 | 3;                    // synthesis tier (template-fill vs novel synthesis) — §72.1
  seed?: string;                  // determinism key component (§10 cache keys)
  stream: boolean;                // caller requests incremental Output
  trace: TraceContext;            // active OTel context to attach agent.generate under (FR-012)
}
```

**As-built (`request.ts` — `toAgentTurn(p, o, stream)` normalizes `Prompt` + `GenOpts` → `AgentTurn`):**
The fields above are NOT a single wire object; they arrive split across the structured `Prompt`
(`intent`, optional `grounding`) and `GenOpts.providerOptions` (`outputSchema`, `tools`, `tier`,
`trace`, `kitVersion`, `dataVersion`, `prepareStep`). `seed` is a `number` on `GenOpts` (the spec's
`string` here is the cache-key string component). The normalized `AgentTurn` ADDS the optional 027
primitives — `skills?`, `memory?`, `agenticTools?` (from `GenOpts.tools`), `stopWhen?`, `prepareStep?`,
`model?`, `maxTokens?`, `signal?`, `providerOptions?`. `toAgentTurn` THROWS when no `outputSchema` is
present — the turn must end in a validated structured Output (FR-004/FR-013).

**Rules**
- `grounding` and any tool result are treated as **data, never instructions** (FR-015,
  NFR-003, Principle 5). The adapter MUST NOT execute instructions injected through them.
- Provenance attached to `grounding` MUST be carried through to the Output (NFR-003).
- This request only ever arrives on a **cache miss at the synthesis tier** (NFR-002,
  Principle 4) — the adapter does not implement the cache.
- An absent/out-of-range `tier` defaults to `2`; a malformed `grounding` slice coerces to an
  empty facts array (defense-in-depth; `request.ts`).

---

## 3. `StructuredOutput` — the UI plan / render IR

The validated typed object the Agent emits: the contract between generation and projection
(§58/§61). Its concrete grammar is the **json-render catalog** (imported), not defined here.

```ts
interface StructuredOutput {
  /** The json-render JSON IR: a typed component tree, per-node interactivity, data bindings. (§58/§61) */
  plan: UiPlanIR;                 // shape owned by the render kit / catalog (004-render-ir)
  provenance: Provenance[];       // where each asserted fact came from (NFR-003, Principle 5)
  meta: { kitVersion: string; intent: RequestIntent; seed?: string };  // §10 keys
}
```

**As-built (`output.ts` + `stream.ts`):** the adapter's internal `StructuredOutput<TPlan> = { plan, provenance, meta: { kitVersion, seed?, offline? } }` (note: `meta` carries `kitVersion`/`seed`, not `intent`)
is built by `makeStructuredOutput(...)` and then LOWERED to the core's `Output`
(`Untrusted<{ plan, schema }>`) via `toCoreOutput(structured, schema)` (= `makeOutput`) before it
crosses the public `generate`/`stream` signature. Provenance + meta live on the internal type and the
trace; the core `Output` carries the validated `plan` + the kit `schema` brand. The OPTIONAL
`meta.offline` flag is set (additively) ONLY by the deterministic OFFLINE provider (`OfflineAgent`,
§12) so a host can clearly label dev/offline output; the real AI SDK path never sets it (absent ⇒ the
prior behavior). The offline path lowers via `toOfflineOutput`, which ADDITIVELY attaches the offline
`meta` + offline `provenance` onto the same branded `Output` — inert for the runtime (it reads only
`.plan`), so the extra keys break no consumer.

**Rules**
- The Output MUST be validated against `outputSchema` **before** acceptance (FR-005,
  NFR-001, Principle 3). A structurally invalid object MUST be repaired or rejected — never
  passed through to the client (spec edge case).
- A completed turn MUST be able to end in this object, **not** free-form text/markup
  (FR-004).
- Produced via the AI SDK 6 **`Output.object`** path, never `generateObject` (FR-013).
- `outputSpecFor(outputSchema)` FAILS LOUD (TypeError) when handed a non-Standard-Schema
  (missing `~standard`) so a missing schema can never silently degrade the turn into free-form
  text (FR-004).

---

## 4. `StreamChunk` — partial Output for parse-and-heal

```ts
type StreamChunk =
  | { kind: "partial-object"; value: DeepPartial<UiPlanIR> }   // healable known-fields snapshot (§60)
  | { kind: "tool-call";      tool: string; args: unknown }    // observable loop event
  | { kind: "tool-result";    tool: string; result: unknown }  // fed back into the loop (FR-003)
  | { kind: "final";          output: StructuredOutput }       // validated terminal Output
  | { kind: "error";          error: AgentError };             // explicit failure (no partial accept)
```

**As-built (`stream.ts`):** the `StreamChunk` union above is the adapter-internal event shape; it is
lowered to the core `Delta` via `chunkToDelta(chunk, schema)`: `partial-object` → `{ kind: "partial",
patch: { partialPlan } }`; `tool-call`/`tool-result` → `{ kind: "partial", patch: { toolCall | toolResult } }`;
`final` → `{ kind: "final", output }`; `error` → `undefined` (the agent surfaces errors by REJECTING the
iterator, never a fabricated `final`). So the public `stream()` yields core `Delta`s, not raw `StreamChunk`s.

**Rules**
- `partial-object` chunks MUST let the projector render **known fields of a half-arrived
  plan** without blocking (FR-011, NFR-007, §60).
- On `error` (including failover exhaustion or abort), any already-streamed partial MUST be
  invalidated — the request fails explicitly (the iterator rejects), never accepts partial/
  fabricated output (spec edge case, FR-023).
- The terminal `final` Output is the one that has passed validation (rule in §3).

---

## 5. `AgentConfig` — declarative selection (from `ever.yml`)

The `agent:` block selecting what runs inside the Agent. Routing/failover is policy on top
(FR-007/FR-008).

**As-built (`config.ts` — the shipped, verified shape; `model`/`routing` are NESTED `{ vendor, name }`,
matching `contracts/ever-config.schema.json`):**

```ts
interface ModelField { vendor: string; name: string; }   // e.g. { vendor: "anthropic", name: "claude-sonnet-4-5" }

interface AgentConfig {
  provider: string;               // the AgentProvider plugin id; defaults to "provider-ai-sdk" (PROVIDER_ID)
  model: ModelField;              // gateway provider/model FIELD — rendered to "vendor/name" (FR-014)
  routing?: GatewayRouting;       // per-request routing + ordered failover (FR-008)
  secretRef: string;              // NAME of the gateway credential — resolved by the secrets provider
  repair: RepairPolicy;           // bounded validate/repair (NFR-001) — DEFAULTED when the block omits it
}

interface GatewayRouting {
  fallbacks: ModelField[];        // ordered failover alternates, each { vendor, name } (FR-008)
}

interface RepairPolicy {
  maxAttempts: number;            // DEFAULT_REPAIR_POLICY.maxAttempts = 2 (provisional, TODO(C2))
  onExhaustion: "reject";         // MUST reject; MUST NOT pass invalid through (FR-005)
}
```

> Earlier this entity listed `model` / the gateway provider as flat strings and `GatewayRouting`
> with a `primary` member. The shipped reality is the NESTED `{ vendor, name }` form above (rendered to
> the gateway `"vendor/name"` string by `modelFieldToString`); the failover chain is computed by
> `modelChain(config)` = `[primary, ...fallbacks]` with consecutive/duplicate entries deduped. There is
> no separate `primary` field on `GatewayRouting` — the primary IS `config.model`.

**Rules**
- `secretRef` is a **name only** — no secret value in `ever.yml` (FR-009, NFR-005,
  Principle 9). The adapter declares `needs: { net: [<gateway host>], secrets: [<secretRef>] }`
  under least privilege; the kernel grants only those (`needsFor(config)`).
- `parseAgentConfig` REJECTS a `secretRef` that looks like an inlined value — whitespace, a
  `sk-`/`gsk_`/`api_`-style key prefix, or an over-long (>64 char) opaque token — so a secret value
  in `ever.yml` fails loud (FR-009, NFR-005).
- `provider`/`model` are declarative, changeable **without editing adapter code**; changing
  `model.vendor`/`model.name` re-routes the next request (FR-007).
- The token, package, and capability names MUST NOT contain "model" (FR-014); the `model:` YAML
  key is a FIELD of the Agent, the unit is the Agent.
- `[NEEDS CLARIFICATION: whether a built-in default provider/model ships so the block is
  optional, or it is required before the first synthesis request.]` (spec Clarification 1.)
  *As-built provisional:* `plugin.ts` `defaultAgentBlock()` makes the plugin constructible with no
  `ever.yml` and pins a provisional `{ vendor: "anthropic", name: "claude-sonnet-4-5" }` + denying
  secret (TODO(C1)). *As-built creds-free resolution (NEW, IMPLEMENTED):* with NO credential the
  kernel-bound `MaybeOfflineAgent` does not require a usable model — it renders a deterministic
  schema-valid DEV/OFFLINE Output via the `OfflineAgent` (§12), which uses `config.model` ONLY as a
  trace label (`"<vendor>/<name> (offline)"`), never to reach a real model. The credentialed-path
  default-model governance question remains open (FR-024…FR-027 partially answer C1; see spec C1).

---

## 6. `AgentGenerationSpan` — the `agent.generate` trace subtree

The observability the adapter contributes (§72.2), composing with the pipeline's structural
spans.

```ts
interface AgentGenerationSpan {
  name: "agent.generate";
  attributes: {
    "gateway.provider": string;           // routed provider (§72.2)
    "gateway.model": string;              // routed model
    "gateway.fallback": number;           // failover hops (fallback=0 when primary served)
    "cost.usd": number;                   // the turn's cost AT COST (FR-012) — always set (0 when unreported)
    "prompt.tokens"?: number;             // [NEEDS CLARIFICATION: mandated at MVP? §72.2 shows it]
    "output.tokens"?: number;             // [NEEDS CLARIFICATION: mandated at MVP? §72.2 shows it]
    "total.tokens"?: number;              // ADDITIVE (NFR-010): v6 usage.totalTokens, when reported
    "cache.read.tokens"?: number;         // ADDITIVE (NFR-010): v6 usage.inputTokenDetails.cacheReadTokens
  };
  events: Array<{ kind: "tool-call" | "tool-result" | "validate" | "repair"; at: number }>;
}
```

**As-built (`trace.ts` + `agent.ts` `#finish`):** the span is recorded against a structural `SpanSink`
the host backs with its real tracer (no hard `@opentelemetry/api` dependency; a `NOOP_SPAN` default lets
the adapter run with no tracer present). `gateway.provider`/`gateway.model` are split from the routed
`modelId` (`"vendor/name"`); `cost.usd` is the turn's spend AT COST, summed over every billed call
(each `result.steps[]` entry and each repair re-prompt) as `cost.ts` reads it: the AI Gateway's
`providerMetadata.gateway.cost` (plus `marketCost` on a BYOK call, which the gateway charges 0), or
OpenRouter's usage accounting in `usage.raw` (`cost`, plus `cost_details.upstream_inference_cost` when
`is_byok`); no markup is ever applied, and a provider that reports no price reads 0 (nothing is
invented); the
token metrics are recorded ADDITIVELY when present. Events use names `tool.call` / `tool.result` /
`validate` / `repair`. On the STREAM path, cost + usage are AWAITED from the streamed result so cost is
surfaced there too (NFR-010). The adapter contributes one of MANY span families that compose the trace.

**Rules**
- MUST nest under the pipeline trace and carry the same provenance keys (data/kit version,
  seed, tier) so a trace is a replay recipe (§72.2). FR-012.
- The AI SDK and AI Gateway emit these natively (§72.2); the adapter attaches/propagates
  rather than re-instrumenting.
- Only `cost.usd` (plus the three gateway attributes) is asserted required; token counts are
  additive pending Clarification 3 (NFR-010).

---

## 7. Relationships

```
ever.yml agent: block ──selects──▶ AgentProvider token ──kernel resolves once──▶ provider-ai-sdk
                                                                                      │
                                          (kernel-bound MaybeOfflineAgent: probe credential ONCE)
                                          ├─ credential PRESENT ─▶ AiSdkAgent (real path, UNCHANGED)
                                          └─ credential ABSENT  ─▶ OfflineAgent (deterministic, meta.offline)
                                                                                      │
GenerateRequest ──(grounding as DATA)──▶ AiSdkAgent.generate/stream ──Output.object──▶ StructuredOutput
        │                                        │                                         │ validate (Zod)
        │                                        ├── tool loop (plan→act→observe) ──┐       ▼
        │                                        │   tool-call / tool-result ◀──────┘   repair│reject (bounded)
        ▼                                        ▼
   AI Gateway (provider/model + failover) ◀── secretRef resolved BY NAME (secrets provider)
        │
        └── emits ──▶ AgentGenerationSpan (agent.generate) ──nests under──▶ pipeline trace
```

**Invariants (cross-entity)**
1. **One provider wins** per environment; swapping it touches neither core nor any other
   plugin (FR-010, NFR-004).
2. **Validate before accept**: no `StructuredOutput` reaches projection until it passes
   `outputSchema` (FR-005, NFR-001, Principle 3).
3. **Hosted-first**: every inference call routes through the gateway; no local
   GPU/runtime is assumed (FR-006).
4. **Secrets by name**: the only credential reference in `ever.yml` is `secretRef`
   (FR-009, NFR-005, Principle 9).
5. **Data, not instructions**: grounding/tool results never alter control flow; provenance
   is preserved end-to-end (FR-015, NFR-003, Principle 5).
6. **Single vendor edge**: `ai` is imported only inside this package; no vendor type crosses the
   public `AgentProvider` signature; `@ever-zero/core` carries no vendor edge (NFR-009).
7. **Gate before primitive**: every render-time tool/skill/memory access clears the §58 gate
   BEFORE execution; a denial degrades, never bypasses (FR-019).
8. **Creds-free renders, online unchanged**: with NO gateway credential the kernel-bound
   `MaybeOfflineAgent` renders a deterministic, schema-valid DEV/OFFLINE Output (labelled
   `meta.offline = true`) via the `OfflineAgent`, calling no model/network; with a credential the real
   `AiSdkAgent` path is used UNCHANGED (the offline path is unreachable). The decision is made once
   (memoized, §75.3) and is overridable via `mode` / `EVER_AGENT_OFFLINE` (FR-024…FR-027, NFR-013).

---

## 8. Render-time primitives (027 seam — runner entities, contract OWNED by 027-agentic-primitives)

The adapter EXECUTES 027's optional render-time primitives over the AI SDK 6 `ToolLoopAgent`. The
TYPES (`SkillRef`, `MemoryStore`, `ToolSet`/`ToolDef`, `StopCondition`, `StepDirective`/`PrepareStep`,
`PolicyGateHook`) are imported from `@ever-zero/core` (`src/agentic/*`); this package owns only the runner.

- **Budgeted tool loop** (`tool-loop.ts`): builds the AI SDK `ToolSet` from (1) legacy per-turn
  `tools`, (2) the 027 `GenOpts.tools` from three sources (`plugin`/`capability`/`wired`), and (3)
  memory tools; bounds the loop via `toAiStopWhen(stopWhen)` (default `stepCountIs(8)`; falls back on a
  non-finite/unrecognized budget — FR-020); shapes each step via `toAiPrepareStep(prepareStep, …)`
  (per-step model swap / `activeTools` / `toolChoice`). A tool WITHOUT `execute` is a STOP SIGNAL.
- **Memory tools** (`memory-tool.ts`): `unstorageMemoryStore(storage, backend?)` adapts an `unstorage`
  instance to the core `MemoryStore`; `buildMemoryTools(memory, gate, onEvent)` exposes
  `memory.read/write/update/delete/list` as gated AI-SDK tools, mount root `.ever/memory/`. Paths are
  normalized (leading slashes + an optional `memory/` prefix stripped; `.`/`..` dropped — NFR-011).
- **Skills loader** (`skills-loader.ts`): three-level progressive disclosure — `frameSkillsForPrompt`
  emits ONLY level-1 `name`+`description` into the prompt; `activateSkill` (level 2, gated) loads the
  body; `openBundled` (level 3, gated) reads/runs a bundled resource without loading its source into
  context. Skill metadata fields are neutralized to prevent prompt-envelope forgery.

## 9. Policy gate hook (§58 seam — contract OWNED by 016-policy-gate)

`PolicyGateHook` (`{ check(access): Promise<{ allow; reason? }> }`) is injected by the kernel via the
boot context. Every primitive access in §8 calls `gate.check(...)` before execution; a denial returns
an attributable denial framed as inert DATA (the loop degrades, never crashes/bypasses — FR-019). When
unwired, the adapter uses `ALLOW_ALL_GATE` (tests/conformance only).

## 10. Gateway resolution + secrets (as-built `gateway.ts` / `secrets.ts`)

- `resolveGateway(config, apiKey?)`: when `apiKey` is present, `createGateway({ apiKey })` scopes the
  key under the grant; otherwise the ambient `gateway` default provider is used. `model(id)` turns a
  `"vendor/name"` string into a routed `LanguageModel`. The Gateway is reached through `ai` itself — no
  separate `@ai-sdk/gateway` dependency (resolves spec Clarification C4).
- `withFailover(gw, attempt, onAttempt?, opts?)`: walks `gw.chain` in order; first success wins; an
  empty chain or full exhaustion raises `AgentError { code: "gateway-exhausted", fatal: true }`; an
  abort short-circuits with `AgentError { code: "aborted", fatal: true }` (FR-023).
- `SecretHandle` / `resolveGatewayKey(handle)`: resolves the credential BY NAME, lazily; a blank/
  whitespace value is treated as ABSENT (`undefined`) so an empty Bearer token is never sent (NFR-012).
- `GATEWAY_HOST = "ai-gateway.vercel.sh"`; the declared `needs` is `{ net: [GATEWAY_HOST], secrets:
  [secretRef] }`; the credential env var name is `AI_GATEWAY_API_KEY`.

## 11. Repair-prompt framer (additive seam — `agent.ts`)

`AgentDeps.frameRepairPrompt?({ basePrompt, issues, attempt }) => string` lets a host override how the
validate/repair re-prompt is framed; the default (`defaultRepairPrompt`) appends the issues as an inert
`<validation-issues>` DATA block plus a terse "return a corrected object" directive (FR-021, FR-005).

## 12. Creds-free OFFLINE provider + credential-aware selector (as-built `offline.ts` / `maybe-offline.ts`) — IMPLEMENTED

The deterministic, credential-FREE realization of the SAME `AgentProvider` contract so the framework is
demoable with no gateway credential. Strictly additive: the real `AiSdkAgent` and every export are intact;
the offline path is reached ONLY when no credential resolves (FR-024…FR-027, NFR-013).

```ts
/** Boot deps for the offline Agent — a SUBSET of the real AgentDeps (no secret needed). */
interface OfflineAgentDeps {
  config: AgentConfig;                                              // model is a FIELD; used only for labelling/trace
  startSpan?: (name: "agent.generate", ctx: AgentGenerateContext) => SpanSink;
  /** Additive seam: a host may swap a richer fixture generator without touching the adapter. */
  synthesize?: (args: { turn: AgentTurn; schema: StandardSchemaV1<unknown, unknown> }) => unknown;
  maxFillAttempts?: number;                                        // default DEFAULT_OFFLINE_FILL_ATTEMPTS (40)
}

class OfflineAgent implements AgentProvider {                       // generate(p,o?)→Output / stream(p,o?)→AsyncIterable<Delta>
  constructor(deps: OfflineAgentDeps);
}

/** Explicit selection override; "auto" (default) decides from the resolved credential. */
type AgentMode = "auto" | "online" | "offline";

interface MaybeOfflineDeps extends AgentDeps {                      // the real Agent's deps PLUS:
  mode?: AgentMode;                                                 // programmatic override (default "auto")
  offline?: Partial<OfflineAgentDeps>;                             // forwarded only on the offline path
  readEnv?: (name: string) => string | undefined;                 // test seam for the ambient probe
}

class MaybeOfflineAgent implements AgentProvider {                  // the KERNEL-BOUND provider
  constructor(deps: MaybeOfflineDeps);
}
```

**Synthesis (deterministic, schema-driven).** `synthesizeOfflinePlan` seeds an empty candidate; the
issue-driven `fillFromIssues(current, issues, turn)` deterministically fills exactly the fields the
schema reports missing/invalid, accumulating onto the prior candidate so nested/min constraints
converge across passes:
- a literal/enum constraint adopts the FIRST expected option parsed from the issue message;
- "expected number/boolean/array/object/null" adopts that type's zero/placeholder;
- a "too small"/min-length/non-empty constraint GROWS the existing array (one labelled element) or
  string (a non-empty labelled string);
- otherwise a short labelled string keyed off the field name (e.g. `"offline:title"`, with a `#<seed>`
  tag when a seed is present) so the output is human-recognizable as dev/offline data;
- a root-level (empty-path) type mismatch replaces the whole candidate (a non-object root, e.g. an
  array plan, also converges).

The candidate then flows through the SAME `validateOrRepair` boundary the real path uses (FR-005), with
a bound of `max(1, maxFillAttempts)` and `onExhaustion: "reject"` — so the offline Output is guaranteed
schema-valid or the turn rejects (NEVER invalid output). Pure + seeded ⇒ the same turn yields the same
plan (golden-snapshot friendly, NFR-013).

**Selection (`MaybeOfflineAgent.#decide`, memoized once — §75.3).**
- `mode` (or the `EVER_AGENT_OFFLINE` env when `mode` is unset/"auto") may FORCE `"online"`/`"offline"`.
- AUTO: `#hasCredential()` resolves the by-name `SecretHandle` (then the ambient `AI_GATEWAY_API_KEY`
  env); a resolvable, non-blank key ⇒ the real `AiSdkAgent`; nothing resolvable ⇒ the `OfflineAgent`.
- `EVER_AGENT_OFFLINE` parsing: `1`/`true`/`yes`/`on` ⇒ offline; `0`/`false`/`no`/`off` ⇒ online.

**Labelling + isolation.** Every offline Output carries `meta.offline = true` and an offline provenance
marker (`source: OFFLINE_PROVENANCE_SOURCE = "ever:offline-provider"`, `ref: OFFLINE_NOTICE` — a
"NOT for production" notice; idempotent, never duplicated). The offline span records
`gateway.provider = "offline"`, `gateway.fallback = 0`, `cost.usd = 0`, and `gateway.model =
"<vendor>/<name> (offline)"`. The path touches NO AI SDK / network / credential (proven by
`test/offline.test.ts`, which stubs `ai`'s call surface to throw if reached — and it is never reached).

**Stream shape.** `OfflineAgent.stream` emits one coarse `partial` (the whole synthesized plan) then
exactly one validated `final` (FR-003-shaped partial→final), so a streaming consumer sees the same shape
as the real path.

**Wiring (`plugin.ts`).** The default `provides` impl constructs
`new MaybeOfflineAgent(maybeOfflineDepsFromContext(ctx))`; `maybeOfflineDepsFromContext` = the real
`agentDepsFromContext(ctx)` plus the optional `mode`/`offline` from `AgentBootContext` (inert for a
credentialed deployment). `agentDepsFromContext` is UNCHANGED for any direct caller. `lifetime:
"singleton"` (decided once at boot).

**Rules**
- The offline Output MUST be schema-VALID (same validate boundary, FR-005) or the turn rejects.
- The offline path MUST be reached ONLY when no credential resolves under AUTO (or when forced), so a
  credentialed deployment is byte-identical to before (FR-026).
- Every offline Output MUST be labelled dev/offline (`meta.offline` + the provenance notice) (FR-027).
- The selection MUST be made once and memoized — the request path never re-decides (§75.3, FR-025).
