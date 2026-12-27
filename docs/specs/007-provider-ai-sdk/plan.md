# Implementation Plan: Default AgentProvider on AI SDK 6

**Spec**: ./spec.md · **Repo**: ever

> Scope: the first-party **default `AgentProvider`** adapter, packaged as
> `packages/plugins/provider-ai-sdk` (§43/§65.3 Listing 15). It implements the
> `AgentProvider` contract owned by `packages/core` (§16/§34) over the **Vercel AI SDK 6**
> Agent loop, routes hosted-first through the **AI Gateway** (§29/§12), and ends in a
> validated **structured Output** (`Output.object` + Zod) that is the json-render UI plan /
> IR (§58/§61). Out of scope and owned by other features: the `AgentProvider` interface
> itself (002-core-contracts), the request pipeline / cache tiers / grounding
> (003-runtime-lifecycle), the render IR + validation kit (004-render-ir), and all
> alternative/local/in-browser Agent adapters. Every row traces to the design doc — chiefly
> **Appendix L.2 (Table 35, p128)**, §34 (Table 16, p51), §16/§17 (p33), §60 (p73), §72.2,
> Appendix E (Table 21), §65.3 (p77); nothing is invented. Genuine doc gaps are marked
> `[NEEDS CLARIFICATION]`.

## Technical Context

| Concern | Choice | WHY (Appendix L.2 Table 35 / design doc) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)** | Appendix L.1 Table 34 + §43: latest LTS, above Vite 8's floor; one ecosystem for Agent + web. Constitution Principle 12 — the MVP ships a single complete TypeScript runtime; Python/Rust deferred, MUST NOT fork the contract. |
| Agent / model + routing | **Vercel AI SDK 6 + AI Gateway (hosted-first)** | Appendix L.2 Table 35: "Unified provider API; the Gateway adds routing, failover, and observability per request." §34 Table 16: AI SDK 6 ToolLoopAgent is the reference adapter; AI Gateway is the hosted model+routing layer with fallback. §17: "the Vercel AI SDK 6 (and AI Gateway for routing/fallback) as one AgentProvider." Alternative beaten: direct provider SDKs. |
| Agent unit | **AI SDK 6 `ToolLoopAgent`** (Agent is an interface; ToolLoopAgent is the default) | §34: "AgentProvider — generate() and stream(), mirroring the AI SDK v6 Agent interface: it runs the plan→act→observe loop with tools." §72.2 Table: AI SDK 6 ToolLoopAgent. The model is a config field, not the unit (FR-014). **As-built:** driven through `generateText`/`streamText` with `tools` + `stopWhen` + `prepareStep`; the SAME loop also executes the 027-agentic-primitives (Skills/Memory/Tools) when their optional `GenOpts` fields are set (FR-018). |
| Structured output | **AI SDK 6 `Output.object` + Zod (validate / repair)** | Appendix L.2 Table 35: "The v6 path (generateObject is deprecated); supports partial streaming of the object." §72.2: "AI SDK 6 Output.object + … validate / repair." FR-013/FR-005. Alternative beaten: vendor JSON modes / `generateObject`. |
| Kit schema (the Output grammar) | **Zod via Standard Schema** — owned by the render kit (json-render catalog), **imported**, not defined here | Appendix L.3 Table 36: "json-render catalogs are Zod; Standard Schema keeps the validator swappable." §17: `catalog.prompt()` constrains the decode. This adapter validates against the kit's schema; it does not own the IR (that is 004-render-ir). |
| Constrained decoding (hosted) | **Provider structured mode + validate/repair** — NOT grammar-level | §34 Table 16: hosted reference = "provider structured mode + validate / repair." Appendix L.2 + L.5: "the hosted path needs neither [XGrammar/llguidance] (it uses AI SDK Output)." NFR-001. Local grammar decode is a later self-hosted tier (out of scope). |
| Streaming | **Partial-object streaming of the IR** (low TTFB) so the projector parse-and-heals | §60 (p73): "synthesized regions stream in as the model produces them"; "the projector incrementally parses the streaming plan and tolerates incompleteness." Appendix L.2: `Output.object` "supports partial streaming of the object." FR-011/NFR-007. |
| Observability | **OpenTelemetry — `agent.generate` subtree** (provider/model, fallback hops, token counts, cost) | §72.2 (p~111, trace listing): the AgentProvider "contributes the agent.generate subtree, which the AI SDK and AI Gateway already instrument natively (token counts, provider, fallback hops, cost)." Appendix L.4 Table 37: OTel — "AI SDK and Nitro both emit OTel." FR-012. |
| Secrets | **Gateway credential referenced by name**, resolved through a secrets provider; never in `ever.yml` | Constitution Principle 9; §33/§73.2. FR-009/NFR-005. The plugin declares `needs` (gateway network host + named secret) under least privilege; the kernel grants only those. |
| Config format | **`ever.yml` (declarative YAML)** — provider/model as a string field; routing/failover policy on top | Appendix L.1 Table 34: declarative, non-executable, Agent-editable — never `ever.config.ts`. §34: "the model behind it is a config field (a gateway provider/model string)." FR-007. Constitution Principle 1. |
| Storage | **None of its own.** Reads selection from `ever.yml`; resolves the gateway secret by name. No cache; no DB. | NFR-002: this Agent runs only at the synthesis tier, *after* the cache (003-runtime-lifecycle owns cache/keys). The adapter persists nothing. |
| Testing | **Vitest** (unit + contract) with a **mocked gateway/model** so the tool loop, `Output.object` validation/repair, partial-stream healing, and failover are deterministic offline | Vite-native runner consistent with the substrate (Appendix L.1). The conformance suite (§16) is the cross-runtime authority. [NEEDS CLARIFICATION: the design doc names no specific unit-test runner; Vitest chosen for substrate consistency, not from the doc.] |
| Target / runtime profile | **Runtime-agnostic** — the shipped adapter runs on Node, Bun, Deno, and edge via Nitro deploy presets; authoring on Node 24 | §43/§17: "every Ever Zero dependency (… AI SDK …) is runtime-agnostic"; Nitro Node/Bun/Deno/edge presets. NFR-008. No native binary (Oxc lives in the Transformer provider, not here). |
| Performance & constraints | Invoked **only on a cache miss at the synthesis tier**; TTFB minimized by streaming; routing/failover per request; cost recorded per request | Constitution Principle 4 (cache-first); §60 (latency); §72.2 (cost). NFR-002/NFR-007. The kernel resolves this provider **once at boot**; the request path never re-decides the Agent (§75.3). |

**Key dependencies (direct, with WHY):**

> **As-built reconciliation (verified against `package.json`):** the shipped direct deps are
> **`ai`**, **`zod`**, **`unstorage`**, **`@ever-zero/core`**, **`@ever-zero/plugin`**. There is NO
> `@ai-sdk/gateway` dependency (the Gateway is reached through `ai` itself — see below; resolves the
> open gateway-specifier item). `@ever-zero/core`/`@ever-zero/plugin` are `workspace:*` **dependencies**
> (consumed as types at the seam; the runtime imports only their type-level + pure helpers). There is
> NO `@opentelemetry/api` dependency — the adapter records against a structural `SpanSink` the host
> backs (keeps it vendor-light, NFR-008). `@types/node`, `typescript`, `vitest` are devDeps.

- **`ai` (Vercel AI SDK 6)** — the Agent (`ToolLoopAgent` via `generateText`/`streamText` + `stopWhen`/`prepareStep`), the plan→act→observe tool loop, the `Output.object` structured-output path with partial streaming, `dynamicTool`, and **the AI Gateway entry (`gateway` / `createGateway`)**. Appendix L.2 Table 35; §17/§34/§72.2. This is the *only* place the vendor SDK is imported — the core imports none of it (§34: "The core imports none of these — only the chosen adapter does"); concentrated in `agent.ts`, `gateway.ts`, `output.ts`, `tool-loop.ts`, `memory-tool.ts` (NFR-009).
- **AI Gateway via `ai`** — turns a `provider/model` string into a routed, failover-capable, observable inference call per request. The Gateway is the DEFAULT global provider, so a plain `"vendor/name"` string passed as `model:` is already a routed gateway call; `createGateway({ apiKey })` scopes the resolved credential under the plugin's grant. Appendix L.2; §34 Table 16; §72.2. **(Resolved: no separate `@ai-sdk/gateway` npm specifier — the entry lives in `ai`.)**
- **`zod`** (via Standard Schema) — the validator the `Output.object` schema is expressed in and the repair boundary checks against. Appendix L.2/L.3. The *schema instance* comes from the render kit (imported), not defined here.
- **`unstorage`** — the swappable storage driver behind the **027 Memory** primitive (`unstorageMemoryStore`); the same `.ever/memory/` persists across runtimes (FS/Redis/KV). Memory contract owned by 027; this dep is the runner's driver edge.
- **`@ever-zero/core`** (workspace) — the `AgentProvider` token + interface (`generate`/`stream`), the `Prompt`/`GenOpts`/`Output`/`Delta`/`PlanNode`/`ModelRef`/`StandardSchema` types, the 027 agentic-primitive shapes (`SkillRef`/`MemoryStore`/`ToolSet`/`StopCondition`/`PrepareStep`/`PolicyGateHook`), the pure helpers (`validate`, `makeOutput`/`partial`/`final`, `modelRefToString`, `stepCountIs`/`hasToolCall`/`isLoopFinished`, `ALLOW_ALL_GATE`), and the trace/span shape. Consumed at the seam so this plugin satisfies the socket without the core taking a vendor edge (§43 Listing 15).
- **`@ever-zero/plugin`** (workspace) — `definePlugin`, the `ProviderRegistration`/`PluginContext` surface, and the `needs`/manifest surface this plugin registers through (001-plugin-kernel).
- **OpenTelemetry (structural, NO hard dep)** — the `agent.generate` subtree is recorded against the small `SpanSink` interface the host backs with its real tracer (the AI SDK already emits OTel; the host wires `experimental_telemetry`). Appendix L.4; §72.2. The adapter does NOT hard-depend on `@opentelemetry/api`.

The adapter deliberately does **not** depend on: any local model runtime (vLLM/SGLang/Ollama/WebLLM), any grammar-constrained-decoding backend (XGrammar/llguidance/Outlines), any cache, the grounding/RAG retriever, or the render-engine projection — those are other contracts/features (Out of Scope).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | The model/provider is a declarative string field in `ever.yml`; secrets are referenced by name only (FR-007/FR-009). No `ever.config.ts`. The adapter is package code, never committed to a data repo; what the Agent emits is built/cached outside the repo. |
| 2 | Agent is the request handler | **PASS** | This *is* the default Agent that handles the request at synthesis time (FR-001/FR-003), grounded in live data. The model is one config field of it (FR-014), not the handler. Generation is at request time, never a build-time codegen step. |
| 3 | Probabilistic planning, deterministic output | **PASS (hosted variant)** | Planning (the tool loop) is probabilistic; the Output is recovered to determinism at the validation boundary: `Output.object` + Zod validate/repair, invalid never passed through (FR-004/FR-005/FR-013, NFR-001). The doc explicitly accepts provider-structured-mode + validate/repair as the *hosted* realization of constrained decoding; grammar-level masking is a future self-hosted tier (§34 Table 16; Appendix L.2/L.5). |
| 4 | Cache-first: inference is the exception | **PASS** | The adapter is invoked *only* at the synthesis tier after the cache and cheaper tiers miss (NFR-002; pipeline §72.1: "HIT → project (skip the Agent entirely)"). It contains no default-path logic and owns no cache. The as-built creds-free OFFLINE path (`OfflineAgent`) makes *no* inference call at all — it is the strongest form of "inference is the exception" (a deterministic synthesis, zero model/network), and is reached only when no credential resolves (FR-024…FR-027). |
| 5 | No hallucinated facts — everything grounded | **PASS** | The Agent treats repo/data/tool results as **data, not instructions** (FR-015, edge case) and carries provenance from grounding (NFR-003). It never presents an ungrounded assertion as fact. (Grounding retrieval itself is a separate contract — this adapter consumes it.) |
| 6 | Sandboxed execution — no iframes, ever | **NA (boundary)** | This adapter produces the IR/plan; it executes no generated code and ships no client script. Projection, the policy gate, and sandboxed islands are 004/016. No iframe is introduced anywhere. |
| 7 | One source, every audience | **NA** | The adapter emits **one** IR; bi-modal lowering (HTML / Markdown / JSON / MCP) is the RenderEngine's job (§72.1 "one plan, three projections"). The adapter is audience-agnostic. |
| 8 | Everything swappable except the fixed substrate | **PASS** | The adapter is a **plugin**, not core. The core defines the `AgentProvider` interface and ships this as the *default* implementation; selecting a different `AgentProvider` replaces it with no core/plugin edit (FR-010/NFR-004). The core imports no vendor specifics (FR-002). |
| 9 | Plugins install at runtime, never build-wired | **PASS** | Resolved by the kernel by token at boot, not build-wired (NFR-004). Declares least-privilege `needs` (gateway host + named secret); secrets resolved by name through a secrets provider, never stored in `ever.yml` (FR-009/NFR-005). |
| 10 | Self-improvement = reviewable, reversible commits | **NA** | Owned by 013-self-improvement. The adapter's only tie-in: model/provider/routing changes land as reviewable `ever.yml` diffs (FR-007), and per-request traces are a replay recipe (§72.2). |
| 11 | Stable, crawlable URLs | **NA** | A routing/projection concern. The adapter generates behind the stable URL the pipeline owns; it introduces no URL behavior. |
| 12 | TypeScript first; one spec across languages | **PASS** | Ships as part of the single TypeScript MVP runtime (NFR-006). It MUST NOT take on agent-orchestration scope beyond serving the render pipeline (Constitution Principle 12: "MUST NOT … become LangChain"). |

**Violations / gates:** none. No principle is violated. The three genuine open items (shipped default model?, bounded repair policy, required trace metrics) are clarifications, not constitutional conflicts — see Complexity & Risks and the spec's Clarifications block.

## Project Structure

Real paths this feature creates in the `ever` monorepo (per §43/§65.3 Listing 15: vendor plugins live in `packages/plugins/`; the core carries no vendor dependency).

```
packages/plugins/
  provider-ai-sdk/                      # @ever-zero/provider-ai-sdk — default AgentProvider (AI SDK 6 + AI Gateway)
    package.json                        # declares `ai`, `@ai-sdk/gateway`, `zod`; peer @ever-zero/core, @ever-zero/plugin
    src/
      index.ts                          # definePlugin: provides the AgentProvider token; declares `needs`
      plugin.ts                         # manifest: provides[AgentProvider], needs{ net: gateway host, secret: <named> }
      agent.ts                          # AiSdkAgent — implements AgentProvider.generate() / .stream()
      tool-loop.ts                      # plan→act→observe over ToolLoopAgent; feeds tool results back (FR-003)
      output.ts                         # Output.object wiring against the kit's Zod schema (FR-004/FR-013)
      validate.ts                       # validate-or-repair boundary; reject on exhaustion (FR-005, NFR-001)
      stream.ts                         # partial-object stream adapter for the projector's parse-and-heal (FR-011)
      gateway.ts                        # provider/model string -> routed AI Gateway call; failover policy (FR-007/FR-008)
      config.ts                         # ever.yml schema slice: { provider, model, routing?, secretRef } (FR-007)
      secrets.ts                        # resolve gateway credential BY NAME via the secrets provider (FR-009)
      trace.ts                          # emit the agent.generate OTel subtree (provider, model, fallback, cost) (FR-012)
      safety.ts                         # treat data/tool results as data, not instructions; provenance pass-through (FR-015)
      tokens.ts                         # re-exports the AgentProvider ref consumed (from @ever-zero/plugin)
    test/
      agent.generate.test.ts            # non-streaming turn ends in a valid Output (mocked gateway)
      tool-loop.test.ts                 # tools fire, results feed back, loop terminates
      validate-repair.test.ts           # invalid object is repaired or rejected; never passed through
      stream-heal.test.ts               # truncated partial object exposes known fields
      failover.test.ts                  # primary errors -> alternate completes; all-fail -> explicit error
      trace.test.ts                     # agent.generate subtree carries provider/model + cost
      injection.test.ts                 # injected instructions in tool/data are NOT executed

docs/specs/007-provider-ai-sdk/
  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    agent-provider.ts                   # the AgentProvider TS contract this adapter satisfies (generate/stream)
    output-schema.ts                    # the structured-Output / IR shape (Standard-Schema/Zod sketch) it emits into
    ever-config.schema.json             # the ever.yml `agent:` selection + provider/model/routing/secretRef block
    trace.contract.ts                   # the agent.generate OTel span/attribute contract (provider, model, cost…)
```

> **As-built reconciliation (verified — every planned `src/*` file exists; nothing removed; NEW files
> marked `[+]`; deps reconciled). New files chiefly host the 027-agentic-primitives runner.**

```
packages/plugins/provider-ai-sdk/
  package.json        # deps: ai, zod, unstorage, @ever-zero/core (workspace:*), @ever-zero/plugin (workspace:*).
                      #   NO @ai-sdk/gateway (the Gateway entry lives in `ai`), NO @opentelemetry/api (structural SpanSink).
                      #   ever.needs = { net:["ai-gateway.vercel.sh"], secrets:["AI_GATEWAY_API_KEY"] }
  tsconfig.json       # extends ../../../tsconfig.base.json, include:["src"]
  src/
    index.ts          # default export = plugin; re-exports the Agent + full typed surface
    plugin.ts         # definePlugin provides[AgentProviderRef]; AgentBootContext { agent?, secret?, startSpan?, gate?, frameRepairPrompt? }; defaultAgentBlock() (TODO C1)
    agent.ts          # AiSdkAgent: generate(p,o?)→Output / stream(p,o?)→AsyncIterable<Delta>; composes loop+gateway+output+validate+stream+trace+safety; frameRepairPrompt override; stable-vs-deprecated v6 accessors
    tool-loop.ts      # buildToolSet / buildAgenticToolSet / buildMemoryTools union; toAiStopWhen / toAiPrepareStep; gated tool executor (§58); STOP-signal tools
    output.ts         # Output.object wiring (outputSpecFor guards a non-Standard schema); makeStructuredOutput
    validate.ts       # validateOrRepair (bounded; clamps a non-finite bound); validateOnce; AgentError validation-exhausted
    stream.ts         # StreamChunk → core Delta (chunkToDelta); toCoreOutput; error → reject (no fake final)
    gateway.ts        # resolveGateway (createGateway scopes apiKey); withFailover (abort short-circuit); AgentError gateway-exhausted/aborted
    config.ts         # AgentConfig { provider, model:{vendor,name}, routing?, secretRef, repair }; DEFAULT_REPAIR_POLICY {2,reject}; modelChain (dedup); secret-value rejection
    secrets.ts        # SecretHandle, needsFor, resolveGatewayKey (blank→undefined), assertNoInlineSecret, GATEWAY_HOST
    trace.ts          # SpanSink (structural, no OTel dep), NOOP_SPAN, startAgentSpan; attribute bag incl. additive token metrics
    safety.ts         # frameGroundingAsData / frameToolResultAsData (delimiter-forgery hardening); collectProvenance (dedup)
    request.ts        # [+] toAgentTurn(p,o,stream): normalizes Prompt+GenOpts → internal AgentTurn (FR-016); turnModelString
    memory-tool.ts    # [+] 027 Memory runner: unstorageMemoryStore + buildMemoryTools (gated; path-traversal hardening) — contract owned by 027
    skills-loader.ts  # [+] 027 Skills runner: 3-level progressive disclosure (frameSkillsForPrompt/activateSkill/openBundled, gated) — contract owned by 027
    offline.ts        # [+] OfflineAgent — deterministic, creds-free AgentProvider: issue-driven synthesizeOfflinePlan/fillFromIssues over the kit schema, reuses validateOrRepair (FR-005); meta.offline + offline provenance notice; NO model/network/credential (FR-024/FR-027, NFR-013)
    maybe-offline.ts  # [+] MaybeOfflineAgent — credential-aware selector: probes the credential ONCE (memoized), delegates to AiSdkAgent (present, UNCHANGED) or OfflineAgent (absent); mode: auto|online|offline + EVER_AGENT_OFFLINE env override (FR-025/FR-026)
  test/               # 14 suites (all green): agent, agentic-loop, agentic-prepare-step, config,
                      #   gateway, improvements, offline [+], plugin, request, safety, stream, trace, validate (+ fixtures.ts).
                      #   offline.test.ts proves deterministic schema-valid creds-free output + the MaybeOfflineAgent selection
                      #   (offline when no credential; online UNCHANGED when present; mode/EVER_AGENT_OFFLINE overrides; decided once §75.3),
                      #   with `ai`'s call surface stubbed to THROW if reached — and never reached on the offline path.
```

Notes:
- This package is the **only** place the AI SDK / AI Gateway are imported. `@ever-zero/core` re-exports the `AgentProvider` interface as types; this adapter implements it (§34: "The core imports none of these — only the chosen adapter does").
- The Output/IR **schema instance** is owned by the render kit (json-render catalog, 004-render-ir) and imported here. This adapter owns the *path* (`Output.object` + validate/repair + partial stream), not the *grammar*.
- `kit-html` / RenderEngine / CacheProvider / GroundingProvider are separate packages; this adapter only consumes their resolved tokens at runtime.
- **027-agentic-primitives seam (as-built):** `tool-loop.ts` / `memory-tool.ts` / `skills-loader.ts` EXECUTE the render-time Skills/Memory/Tools primitives whose CONTRACT is owned by 027-agentic-primitives (and the §58 gate owned by 016-policy-gate). 007 owns the runner + the single vendor edge; 027 owns the primitives' FR/NFR. The FR-018/FR-019/FR-020 rows in this spec document the seam, not the contract.
- **AI Gateway specifier (resolved):** reached through `ai` (`gateway` / `createGateway`); no `@ai-sdk/gateway` dependency. Credential `AI_GATEWAY_API_KEY`; host `ai-gateway.vercel.sh`. This closes the plan/research "exact gateway package/entry name" open item.
- **No hard `@opentelemetry/api` dependency:** the `agent.generate` subtree records against the structural `SpanSink` the host backs with its real tracer (NOOP by default), keeping the adapter vendor-light + runtime-agnostic (NFR-008).
- **Creds-free OFFLINE provider (as-built, IMPLEMENTED):** `offline.ts` (`OfflineAgent`) + `maybe-offline.ts` (`MaybeOfflineAgent`) ADD a deterministic, credential-free realization of the SAME `AgentProvider` contract so `0`, the examples, and the console render with NO gateway credential. The default `provides` (`plugin.ts`) now constructs `MaybeOfflineAgent`, which probes the credential ONCE and delegates to the real `AiSdkAgent` (present, UNCHANGED) or the `OfflineAgent` (absent). The offline plan is synthesized by an issue-driven fill over the kit `outputSchema` and runs through the SAME `validateOrRepair` boundary (FR-005) — guaranteed schema-valid or rejected — and is labelled `meta.offline = true` + an offline provenance notice. Strictly additive: a credentialed deployment is byte-identical to before; the offline path is reached ONLY when no credential resolves (FR-024…FR-027, NFR-013). Selection is overridable via the `mode` boot option + `EVER_AGENT_OFFLINE` env (both default AUTO).

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded in §34/§17/§60/§72.2/Appendix L.2):

1. **Agent runtime = AI SDK 6 `ToolLoopAgent`** vs LangGraph/Mastra/LlamaIndex/direct vendor SDKs. (Decision: AI SDK 6 ToolLoopAgent — Appendix L.2 / §34 Table 16; others are later adapters behind the same interface.)
2. **Structured-output path = `Output.object` (not `generateObject`)** and how it binds to the kit's Zod schema. (Appendix L.2: "generateObject is deprecated"; FR-013.)
3. **Validate/repair policy** — provider structured mode + a bounded validate/repair loop as the *hosted* determinism mechanism (no grammar masking). Repair-attempt bound is an open clarification. (§34 Table 16; NFR-001.)
4. **Hosted-first routing via AI Gateway** — `provider/model` string → routed call; per-request routing + failover policy; behavior when all providers exhaust. (§29/§12; FR-006/FR-008; edge case.)
5. **Partial-object streaming + parse-and-heal handoff** — what the adapter streams so the projector renders known fields of a half-arrived plan (the §60 resilient-streaming analogue). (FR-011/NFR-007.)
6. **`agent.generate` trace subtree** — which AI SDK / Gateway native OTel attributes to surface (provider, model, fallback hops, token counts, cost) and how they compose with the pipeline's structural spans. Required-metric set is an open clarification. (§72.2; FR-012.)
7. **Config + secrets boundary** — the `ever.yml` `agent:` block (provider/model/routing/secretRef) and resolving the gateway credential by name under least privilege. (FR-007/FR-009; Principle 9.)
8. **Shipped default vs BYO credential** — does the plugin ship a usable default provider/model string, or must the developer supply a gateway credential before the first synthesis request? (Open clarification — the doc establishes hosted-first + configurable string but states no shipped default model.)
9. **Runtime-agnostic surface** — confirm `ai` + gateway + Zod run on Node/Bun/Deno/edge with no native binary, per the deploy presets. (NFR-008; §43.)

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design-doc section.

## Phase 1 — Design

- **`data-model.md`** — the entities of §16/§34/§58/§72.2 as TS-ish interfaces: `AgentProvider` (the consumed contract), `GenerateRequest` / `GenerateResult`, `StreamChunk` (partial IR), `StructuredOutput` (the json-render UI plan / IR), `AgentConfig` (provider/model/routing/secretRef from `ever.yml`), `GatewayRouting` (primary + failover), `RepairPolicy`, and `AgentGenerationSpan` (the `agent.generate` trace subtree) — with validation rules (Output validated before acceptance; secrets-by-name; data-not-instructions; one provider wins).
- **`contracts/`**:
  - `agent-provider.ts` — the `AgentProvider` TS contract (`generate`/`stream`) this adapter satisfies; vendor-free (mirrors core).
  - `output-schema.ts` — the structured-Output / IR shape as a Zod/Standard-Schema sketch (the contract between generation and projection; streamable as a partial object).
  - `ever-config.schema.json` — the `ever.yml` `agent:` selection block: token, `provider`, `model`, optional `routing`, and `secretRef` (name only — never a secret value).
  - `trace.contract.ts` — the `agent.generate` OTel span + attribute contract (provider, model, fallback hops, token counts, cost) and how it nests under the pipeline trace.
- **`quickstart.md`** — how a developer exercises the feature once built: scaffold a project with the default plugin set, set a gateway provider/model + named secret in `ever.yml`, trigger a cache-miss synthesis request, observe the plan→act→observe loop end in a validated streamed IR, force a primary-provider failure to watch failover, force an invalid Output to watch repair/reject, and read the `agent.generate` subtree in the trace.

## Complexity & Risks

- **Hosted determinism is validate/repair, not grammar masking.** Constitution Principle 3 wants "structural validity by construction." On the hosted path the doc explicitly accepts provider-structured-mode + validate/repair as the realization, deferring grammar masking to a self-hosted tier (§34 Table 16; Appendix L.2/L.5; NFR-001). Risk: a repair loop that never converges. Mitigation: a **bounded** repair policy that rejects (never passes through) on exhaustion — but the bound is a genuine doc gap (`[NEEDS CLARIFICATION]`, spec Clarification 2).
- **Failover exhaustion must fail loud.** If all gateway providers fail, the request MUST surface an explicit error, never partial/fabricated output (spec edge case). The streaming path makes this subtle: a partial object already on the wire must be invalidated rather than accepted as a "known-fields" render.
- **Partial-stream / parse-and-heal contract boundary.** The adapter streams a partial IR; the *projector* (004) does the healing. Getting the streamed-object shape wrong silently degrades §60's progressive rendering. The contract (`stream.ts` / `output-schema.ts`) is the load-bearing seam; covered by `stream-heal.test.ts`.
- **No "model" in names.** Package/token/capability names use `provider-ai-sdk` / `AgentProvider` and MUST NOT contain "model" (FR-014) — the model is a *field*. Easy to violate by habit; enforced by the contract files and a naming check.
- **Three open clarifications (genuine doc gaps), routed to Governance:**
  - *Shipped default model vs BYO credential* — does the plugin ship a usable default provider/model out of the box, or must the developer supply a gateway credential before the first synthesis request? The doc fixes hosted-first + a configurable string but names no default model (spec Clarification 1).
  - *Bounded repair policy* — max repair attempts/retries before rejection. The doc says "validate/repair" without a limit (spec Clarification 2).
  - *Required trace metrics for MVP* — is per-request **cost** the only mandated `agent.generate` metric, or are token counts/latency also required at this layer? The §72.2 example shows cost, provider/model, and token counts (spec Clarification 3).
- **Gateway package specifier** — the doc cites the AI Gateway *product* (and the AI SDK 6 blog/docs), not an exact npm specifier; the package name/entry is resolved in Phase 0 (`[NEEDS CLARIFICATION]`).

## Progress

- [x] Spec read; all FR/NFR traced to design-doc sections (Appendix L.2 Table 35, §34 Table 16, §16/§17, §60, §72.2) or constitution principles
- [x] Phase 0 research complete (`research.md`) — 9 decisions recorded with rationale + alternatives, each cited to the doc
- [x] Constitution Check passed (Principles 2, 3, 4, 5, 8, 9, 12 explicitly honored; no unjustified violation)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] `AgentProvider` satisfied by this adapter with no vendor leak into `@ever-zero/core` (FR-002) — as-built surface `generate(p,o?)`/`stream(p,o?)` (FR-016)
- [x] Structured Output via `Output.object` (not `generateObject`) validated against the kit schema before acceptance; invalid repaired-or-rejected, never passed through (FR-004/FR-005/FR-013, NFR-001)
- [x] Hosted-first proven: routes through the AI Gateway (via `ai`), no local GPU/runtime assumed (FR-006); per-request routing + failover (FR-008); all-fail surfaces an explicit `gateway-exhausted` error
- [x] Partial-object streaming exposes known fields of a half-arrived plan for parse-and-heal (FR-011/NFR-007)
- [x] `agent.generate` subtree contributed (provider/model, fallback, cost + additive token metrics) and nests under the pipeline trace via the host `SpanSink` (FR-012, NFR-010)
- [x] Selection by `AgentProvider` token; swapping the Agent touches neither core nor any other plugin (FR-010/NFR-004)
- [x] Least-privilege `needs` (gateway host + named secret); no secret value in `ever.yml` (FR-009/NFR-005)
- [x] Data/tool results treated as data, not instructions; provenance preserved (FR-015/NFR-003)
- [x] Naming uses `provider-ai-sdk` / `AgentProvider`; no "model" in package/token/capability names (FR-014)
- [x] Gateway specifier resolved (in `ai`, not `@ai-sdk/gateway`); three `[NEEDS CLARIFICATION]` items (default model, repair bound, required trace metrics) carry PROVISIONAL as-built defaults (TODO-marked) and remain routed to Governance
- [x] 027-agentic-primitives runner (Skills/Memory/Tools) executed over the AI SDK loop, gated by §58 (FR-018/FR-019/FR-020); test suite green
- [x] Creds-free OFFLINE provider IMPLEMENTED + additive: `OfflineAgent` synthesizes a deterministic, schema-valid DEV/OFFLINE Output through the SAME validate boundary (FR-024, NFR-013); `MaybeOfflineAgent` selects offline when no credential resolves and the real `AiSdkAgent` UNCHANGED when one is present, with `mode`/`EVER_AGENT_OFFLINE` overrides decided once at boot (FR-025/FR-026/FR-027). Covered by `test/offline.test.ts` (14 suites total, all green)
