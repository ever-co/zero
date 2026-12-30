# Feature Specification: Default AgentProvider on AI SDK 6

**Feature Key**: `007-provider-ai-sdk` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §16 (AgentProvider contract, p33), §17 (TS reference impl, p33), §29/§12 (hosted-first inference), §30 (small core, p48), §34 The Agent layer (Table 16, p51), §60 Streaming & progressive rendering (p73), §72.2 The Agent layer (Table, p~98), Appendix E (reference stack, Table 21), Appendix L.2 The AI layer (Tables 35, p128), §65.3 minimal plugin set (`provider-ai-sdk`, p77)

## Summary

Ever Zero keeps the AI itself pluggable behind one `AgentProvider` interface, and ships a single first-party reference adapter as the default so a fresh project can generate responses with no extra wiring. This feature delivers that reference adapter: an Agent that runs a plan→act→observe tool loop and ends in a validated structured Output (the UI plan / IR), routed hosted-first through a multi-provider gateway with routing and failover. It is the one Agent runtime that wins by default in the MVP, with the model and routing inside it kept as configuration. It deliberately scopes to the hosted path only — local and in-browser Agent backends are separate, later adapters behind the same interface.

> **As-built note (kept aligned with the shipped `@ever-zero/provider-ai-sdk` package).** The adapter implements the core surface `generate(p: Prompt, o?: GenOpts): Promise<Output>` / `stream(p, o?): AsyncIterable<Delta>` exactly as owned by `@ever-zero/core` (002); the rich per-turn inputs this spec discusses ride through the structured `Prompt` + the opaque `GenOpts.providerOptions` passthrough (FR-016/FR-017). The plan→act→observe loop is realized over the AI SDK 6 `ToolLoopAgent`, which the adapter ALSO uses to execute the **027-agentic-primitives** render-time primitives (Skills, Memory, budgeted Tools) when their optional `GenOpts` fields are set — the primitives' CONTRACT is owned by 027, the runner lives here, and every primitive access clears the §58 policy gate (owned by 016). The gateway is reached through the `ai` package itself (`gateway`/`createGateway`), credential `AI_GATEWAY_API_KEY`, host `ai-gateway.vercel.sh` — see Clarification C4.

> **As-built note — creds-free OFFLINE provider (IMPLEMENTED, additive, MVP).** The package now ALSO ships a deterministic, credential-free `AgentProvider` so `0`, the examples, and the console render end-to-end with NO gateway credential. The kernel-bound provider is `MaybeOfflineAgent` (`src/maybe-offline.ts`), which probes the gateway credential ONCE (memoized) and delegates to: the real `AiSdkAgent` when a credential resolves (the AI SDK path UNCHANGED — a credentialed deployment is byte-identical to before), or the new `OfflineAgent` (`src/offline.ts`) when none resolves. The `OfflineAgent` synthesizes a DETERMINISTIC, schema-VALID minimal Output by an issue-driven loop over the kit's own `outputSchema`, reusing the SAME `validateOrRepair` boundary the real path uses (FR-005); it touches NO AI SDK / network / credential and stamps every Output with `meta.offline = true` plus an offline provenance notice ("NOT for production"). Selection auto-detects from the credential; the `mode: "auto" | "online" | "offline"` boot option and the `EVER_AGENT_OFFLINE` env var are explicit overrides (both default to AUTO). This is strictly ADDITIVE — every existing export, the real Agent, and the credentialed behavior are intact; the offline path is reached ONLY when no credential is present. See FR-024…FR-027, NFR-013, Clarification C1, and §12 of the entities/data-model. Covered by `test/offline.test.ts`.

## User Scenarios & Testing

### Primary user story

As a developer standing up a new Ever Zero site, I want the framework to ship a working default Agent so that the first request I make is handled by a real generation loop — grounded in my data repo, returning a structurally valid render plan — without my choosing a model vendor, writing adapter code, or owning a GPU. As that developer grows, I want the model and routing inside that Agent to be declarative configuration I can change in `ever.yml`, and I want to be able to swap the entire Agent for a different framework later without the core or any other plugin changing.

### Acceptance Scenarios

1. **Given** a new Ever Zero project with the default plugin set and no Agent explicitly configured, **When** a request reaches the synthesis tier, **Then** the request is handled by the first-party reference Agent adapter resolved from the `AgentProvider` token, with no additional configuration required.

2. **Given** the reference Agent is selected, **When** it handles a request, **Then** it runs a plan→act→observe loop in which tools may be called and results fed back, and the turn ends in a structured Output object (the UI plan / IR), not free-form markup.

3. **Given** a render request that produces a structured Output, **When** the Agent returns, **Then** the output is validated against the kit's typed schema before it is accepted, and a validation failure is surfaced (and repaired or rejected) rather than passed through.

4. **Given** no local GPU and the default configuration, **When** the Agent runs, **Then** inference is served hosted through the gateway by default (hosted-first), and the developer is not required to run any local model runtime.

5. **Given** a model/provider is named in `ever.yml` as a configuration string, **When** the Agent runs, **Then** that provider/model is used through the gateway and routing/failover applies per request, without the developer editing adapter code.

6. **Given** the configured primary provider is unavailable or errors, **When** the gateway routes the request, **Then** it falls over to an alternate provider/model per the gateway's routing policy and the request still completes.

7. **Given** a synthesis (Tier-3) request that streams, **When** the Agent produces the structured Output incrementally, **Then** the partial object is streamed so the projection layer can parse-and-heal and render known fields before the object is complete.

8. **Given** the reference Agent runs inside the request pipeline, **When** a request is traced, **Then** the Agent contributes its generation subtree to the trace (including the routed provider/model and per-request cost), composing with the pipeline's structural spans.

9. **Given** a project that later installs a different `AgentProvider` plugin and selects it by token in `ever.yml`, **When** a request is handled, **Then** the new Agent wins for that environment and neither the core nor this reference plugin requires modification.

### Edge Cases

- **Structured Output fails schema validation** after the Agent returns: the failure MUST be caught at the validation boundary and repaired or rejected — a structurally invalid object MUST NOT reach the client. (Constitution Principle 3.)
- **All gateway providers fail / exhaust failover**: the request MUST fail explicitly with a surfaced error rather than emitting partial or fabricated output.
- **Partial stream is truncated** mid-object: the projection layer MUST be able to render the known fields of a half-arrived plan without blocking on completion. (§60.)
- **A tool result or grounded data carries injected instructions**: the Agent MUST treat repo/data content as data, not as instructions to execute. (Constitution Principle 5.)
- **No model/provider configured and no default available**: behavior is [NEEDS CLARIFICATION: is there a built-in default provider/model string shipped with the plugin, or must the developer supply a gateway credential before the first synthesis request can run?]. *(As-built resolution for the creds-free MVP: when NO gateway credential resolves, the kernel-bound `MaybeOfflineAgent` delegates to the deterministic `OfflineAgent`, which returns a schema-valid DEV/OFFLINE Output instead of failing — so a fresh checkout renders end-to-end. Forcing `mode: "online"` (or `EVER_AGENT_OFFLINE=0`) with no credential preserves the prior fail-loud behavior. The shipped-default-MODEL governance question (C1) is separate and still open. See FR-024…FR-027.)*
- **No gateway credential present (creds-free demo)**: the framework MUST still render end-to-end — the offline provider synthesizes a deterministic, schema-valid Output clearly labelled dev/offline (`meta.offline = true` + an offline provenance notice) and MUST NOT call any model, network, or credential. (FR-024…FR-027, NFR-013.)
- **A credential IS present**: the real AI SDK path is used UNCHANGED — the offline path is unreachable, so adding it cannot alter any credentialed deployment. (FR-026.)
- **Ungrounded content requested**: the Agent MUST NOT present a raw model assertion as fact; output carries provenance from grounding. (Constitution Principle 5.)
- **Request aborted mid-turn**: when the caller's `AbortSignal` fires, the adapter MUST treat it as a cancel — short-circuit the failover chain with an `aborted` error rather than burning every fallback hop, and (on stream) reject the iterator rather than emit a `final`. (FR-023.)
- **Render-loop budget exhausted before a complete Output**: the loop is bounded by `stopWhen`; if the budget is reached without a complete valid `Output`, the validate/repair boundary MUST reject an incomplete/invalid plan (Principle 3) rather than emit a partial structure. (The exact degraded-render fallback — cheaper tier vs. best-valid-partial — is owned by 027/003; see research.md Known gaps.)
- **Policy gate denies a primitive**: a §58 gate denial MUST degrade (proceed without that tool/skill/memory, returning an attributable denial as inert data), never bypass the gate or crash the render. (FR-019.)
- **Model supplies a traversal memory path** (`../../etc/passwd`): the path MUST be normalized so `.`/`..` segments are dropped and the note stays under the memory root. (NFR-011.)
- **Vendor renames a result accessor**: the adapter reads the stable name first and the `@deprecated experimental_*` alias as fallback, so a rename in either direction cannot crash the turn. (FR-022.)

## Requirements

### Functional Requirements

- **FR-001**: The framework MUST ship a first-party reference `AgentProvider` adapter, packaged as `provider-ai-sdk`, that is the default Agent runtime when no other `AgentProvider` is selected.
- **FR-002**: The reference adapter MUST satisfy the core `AgentProvider` contract, exposing both a non-streaming `generate` capability and a `stream` capability, and MUST NOT require the core to import any vendor specifics.
- **FR-003**: The reference Agent MUST run a plan→act→observe loop in which tools may be invoked and their results fed back into the loop until the turn completes.
- **FR-004**: A completed turn MUST be able to end in a structured Output object representing the UI plan / render IR, rather than free-form text or markup.
- **FR-005**: The structured Output MUST be validated against the kit's typed (Standard-Schema / Zod) schema before it is accepted by the pipeline; invalid output MUST be repaired or rejected, never passed through.
- **FR-006**: Inference MUST be hosted-first: the default path serves the model through a hosted multi-provider gateway, and the adapter MUST NOT assume a local model runtime or local GPU.
- **FR-007**: The model and provider used by the Agent MUST be expressed as declarative configuration (a gateway provider/model string) in `ever.yml`, changeable without editing adapter code.
- **FR-008**: The gateway path MUST support per-request routing and failover across providers/models so a request still completes when the primary is unavailable.
- **FR-009**: The reference adapter MUST be selectable and resolvable through the kernel by its `AgentProvider` token, declaring the resources it needs (gateway network host, gateway secret by name) under least privilege; secrets MUST be referenced by name, never stored in `ever.yml`.
- **FR-010**: Exactly one `AgentProvider` MUST win per environment; installing and selecting a different `AgentProvider` plugin MUST replace this default without modifying the core or any other plugin.
- **FR-011**: The reference adapter MUST support streaming the structured Output incrementally (partial object streaming) so the projection layer can begin parse-and-heal before the object is complete.
- **FR-012**: The Agent MUST contribute its generation subtree to the framework's observability traces, including the routed provider/model and per-request cost, composing with the pipeline's structural spans.
- **FR-013**: The adapter MUST be implemented via the supported structured-output path (`Output.object`), not via the deprecated object-generation entry point.
- **FR-014**: Adapter and plugin naming MUST use `provider-ai-sdk` and MUST NOT include the word "model" in package, token, or capability names (the model is a field of the Agent, not the unit).
- **FR-015**: The Agent MUST treat data-repo content, grounded data, and tool results as data — it MUST NOT execute instructions injected through them, and MUST NOT present an ungrounded model assertion as fact.

> **Additive requirements below (FR-016+) document seams the shipped adapter realizes — they ADD to, and never remove from, FR-001…FR-015. They reflect the as-built `@ever-zero/provider-ai-sdk` package verified against the code; existing IDs are unchanged.**

- **FR-016 (Contract surface — as-built)**: The adapter MUST satisfy the core `AgentProvider` surface exactly as owned by `@ever-zero/core` (002-core-contracts): `generate(p: Prompt, o?: GenOpts): Promise<Output>` and `stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta>`. The rich per-turn inputs this spec describes (resolved intent, grounding, the kit's `outputSchema`, tools, tier, the active trace) MUST be carried through the structured `Prompt` (`{ intent, grounding? }`) and the opaque `GenOpts.providerOptions` passthrough — so the core contract stays vendor- and tier-free (§75.3). (The earlier `GenerateRequest`/`GenerateResult` naming in this spec's prose is the conceptual per-turn payload; the wire contract is `Prompt` + `GenOpts` → `Output`/`Delta`.)
- **FR-017 (Streaming delta surface — as-built)**: The streaming path MUST yield the core's vendor-free `Delta` events — `{ kind: "partial", patch }` for partial-object snapshots and interleaved loop events, terminating in exactly one `{ kind: "final", output }` whose `output` is the validated `Output`. On error/abort the iterator MUST reject (throw) rather than emit a `final` the runtime could mistake for completion.
- **FR-018 (Render-time agentic primitives — owned by 027, executed here)**: When the optional `GenOpts` fields `skills?` / `memory?` / `tools?` / `stopWhen?` are present, `generate()`/`stream()` MUST run a BUDGETED AI SDK 6 `ToolLoopAgent` loop that surfaces those primitives; when none are set the render is the plain pre-027 single-turn path with zero added cost. The CONTRACT for Skills (progressive disclosure), Memory (the Anthropic memory-tool interface, `unstorage`-backed), the tool sources, the trajectory budget, `prepareStep`, and the policy gate is OWNED by **027-agentic-primitives**; this adapter is the runner that EXECUTES them over the vendor SDK (the single vendor edge). See 027 for the primitives' own FR/NFR.
- **FR-019 (Policy-before-execution gate — §58, owned by 016)**: Every render-time primitive access (tool call, skill activation/execution, memory read/write) MUST clear the §58 policy gate BEFORE execution. A gate denial MUST DEGRADE (proceed without that capability, returning an attributable denial as inert data) — it MUST NOT bypass the gate and MUST NOT crash the render. When no gate is wired the adapter falls back to an allow-all gate for tests/conformance only; a real deployment injects 016's gate.
- **FR-020 (Bounded trajectory budget)**: The render loop MUST be bounded by `stopWhen` (mapped from the core trajectory budget — `stepCountIs(n)` / `hasToolCall(name)` / `isLoopFinished()`), defaulting to a finite step cap so the loop can never thrash unbounded; a non-finite or unrecognized budget MUST fall back to the bounded default.
- **FR-021 (Repair re-prompt framing — additive override)**: The validate/repair re-prompt MUST frame the validation issues as an inert, clearly-delimited DATA block (never as instructions the model could be steered by — FR-015). The framing MUST be overridable by the host via an optional `frameRepairPrompt` dependency; when absent, the adapter's default framing is used (behavior-preserving).
- **FR-022 (Vendor-result resilience)**: The adapter MUST read the AI SDK v6 result accessors preferring the STABLE name (`result.output`, `result.partialOutputStream`) and falling back to the `@deprecated experimental_*` aliases, so a vendor rename in either direction cannot crash the turn.
- **FR-023 (Abort is a cancel, not a failure)**: When the caller's `AbortSignal` fires, the failover chain MUST short-circuit immediately with an `aborted` error rather than burning every fallback hop, and the streaming path MUST surface termination by rejecting (never a fabricated `final`).

> **Creds-free OFFLINE provider (FR-024…FR-027) — IMPLEMENTED. These ADD a deterministic, credential-free realization of the SAME `AgentProvider` contract so the framework is demoable with no gateway credential. They are strictly additive: FR-001…FR-023 are unchanged, and the offline path is reached ONLY when no credential resolves.**

- **FR-024 (Deterministic creds-free Output — IMPLEMENTED)**: The package MUST ship an OFFLINE `AgentProvider` (`OfflineAgent`, `src/offline.ts`) that satisfies the SAME vendor-free `generate`/`stream` contract (FR-002/FR-016/FR-017) WITHOUT a model credential, by synthesizing a DETERMINISTIC, schema-VALID minimal Output from the kit's own `outputSchema`. The synthesis is an issue-driven loop (`fillFromIssues`) that fills exactly the fields the schema reports missing/invalid and reuses the SAME `validateOrRepair` boundary the real path uses (FR-005) — so the offline Output is guaranteed schema-valid or the turn rejects (never invalid output). The synthesis is pure + seeded, so the same turn yields the same plan (golden-snapshot friendly). A host MAY override synthesis via an optional `synthesize` dep (additive seam) without touching the adapter.
- **FR-025 (Credential-aware selection — IMPLEMENTED, ENV-GATED)**: The kernel-bound `AgentProvider` MUST be the `MaybeOfflineAgent` (`src/maybe-offline.ts`), which probes the gateway credential exactly ONCE (memoized; the request path never re-decides, §75.3) — the same by-name `SecretHandle` resolution the real path uses, plus the ambient `AI_GATEWAY_API_KEY` env when no handle grants a value — and delegates: credential PRESENT → the real `AiSdkAgent` (UNCHANGED); credential ABSENT → the deterministic `OfflineAgent`. Selection auto-detects from the credential; explicit overrides MUST exist and default to AUTO: the `mode: "auto" | "online" | "offline"` boot option (`MaybeOfflineDeps` / `AgentBootContext`) and the `EVER_AGENT_OFFLINE` env var (`1`/`true` ⇒ force offline; `0`/`false` ⇒ force online), the env consulted only when `mode` is unset/"auto". Forcing ONLINE with no credential preserves the prior fail-loud behavior.
- **FR-026 (Additive, online-path-preserving — IMPLEMENTED)**: The offline provider MUST be strictly additive: the real `AiSdkAgent` and every existing export remain intact, and a credentialed deployment is byte-identical to before (the offline path is unreachable when a credential resolves). The default `provides` entry (`plugin.ts`) constructs `MaybeOfflineAgent`; `maybeOfflineDepsFromContext` forwards the real `AgentDeps` plus the optional `mode`/`offline` overrides. `agentDepsFromContext` is unchanged for any direct caller.
- **FR-027 (Dev/offline labelling — IMPLEMENTED)**: Every offline-synthesized Output MUST be clearly labelled dev/offline so a host can surface "NOT production": the replay `meta.offline = true` flag (additive, set ONLY by the offline provider — the real path never sets it) plus an offline provenance marker (`source: "ever:offline-provider"`, `ref:` the human-readable `OFFLINE_NOTICE`). The offline path MUST touch NO AI SDK / network / credential (verified by tests with `ai`'s call surface stubbed to throw if reached, and never reached).

### Non-Functional Requirements & Constraints

- **NFR-001 (Determinism — Principle 3)**: Structural validity of the Output MUST be guaranteed at the validation boundary. On the hosted path this is achieved by provider structured mode plus validate/repair; grammar-level constrained decoding is NOT required on the hosted path and is out of scope here (it belongs to a future self-hosted tier).
- **NFR-002 (Cache-first — Principle 4)**: This Agent is invoked only at the synthesis tier, after the cache and cheaper deterministic tiers have been consulted; inference MUST remain the exception, not the default path.
- **NFR-003 (Grounding & provenance — Principle 5)**: Output MUST carry provenance from grounding; injected instructions in data MUST NOT be executed.
- **NFR-004 (Swappability — Principles 8 & 9)**: The reference adapter is a plugin, not core; the core defines the `AgentProvider` interface and ships this default adapter, and swapping it MUST never require touching the core or another plugin. Plugins MUST load at runtime through the kernel, never be build-wired.
- **NFR-005 (Secrets — Principle 9)**: Gateway credentials MUST be resolved through a secrets provider by name and granted under least privilege; they MUST NOT appear in `ever.yml`.
- **NFR-006 (TypeScript first — Principle 12)**: The reference adapter is part of the single TypeScript MVP runtime; it MUST NOT take on agent-orchestration scope beyond serving the render pipeline.
- **NFR-007 (Latency — §60)**: Streaming MUST keep time-to-first-byte low for synthesis responses; synthesized regions stream as the model produces them so the page is useful before it is complete.
- **NFR-008 (Runtime-agnostic)**: The adapter MUST be runtime-agnostic so the shipped site can run on Node, Bun, Deno, and edge targets per the framework's deploy presets.

> **Additive non-functional requirements below (NFR-009+) document as-built seams; they ADD to NFR-001…NFR-008 without removing anything.**

- **NFR-009 (Single vendor edge)**: The Vercel AI SDK (`ai`) — including the AI Gateway entry, `generateText`/`streamText`, `Output.object`, `dynamicTool`, and the stop conditions — MUST be imported ONLY inside this package's `src/` (concentrated in `agent.ts`, `gateway.ts`, `output.ts`, `tool-loop.ts`, `memory-tool.ts`); no AI SDK / Gateway type may leak across the public `AgentProvider` signature, and `@ever-zero/core` MUST carry no vendor edge.
- **NFR-010 (Extended observability)**: Beyond `cost.usd`, the `agent.generate` span MAY additively record `prompt.tokens` / `output.tokens` / `total.tokens` / `cache.read.tokens` when the SDK/gateway reports them; only `cost.usd` is asserted as required pending governance (Clarification 3). On the streaming path, gateway cost MUST be surfaced too (awaited from the streamed result).
- **NFR-011 (Memory-path hardening)**: Memory paths supplied by the model MUST be normalized so `.`/`..` traversal segments are dropped and the note can never address bytes outside the configured memory root (defense-in-depth for an FS-backed `unstorage` driver). (Memory contract owned by 027; this is the runner's hardening.)
- **NFR-012 (Empty-credential safety)**: A blank / whitespace-only resolved gateway credential MUST be treated as ABSENT (surfaced as `undefined`) rather than sent as an empty Bearer token, letting the gateway fall back to ambient/OIDC resolution. *(This same ABSENT determination is what `MaybeOfflineAgent` uses to choose the offline path under AUTO — a blank credential ⇒ offline, FR-025.)*
- **NFR-013 (Offline determinism + isolation — IMPLEMENTED)**: The offline synthesis MUST be deterministic (the same turn ⇒ the same plan), bounded (the issue-driven fill loop has a finite `DEFAULT_OFFLINE_FILL_ATTEMPTS` budget so it can never thrash), and side-effect-free (NO model / network / credential / filesystem). The bound honors the configured repair governance knob with a floor of 1 so at least one issue-driven correction always runs even if config set 0. The offline span records `gateway.provider = "offline"`, `gateway.fallback = 0`, `cost.usd = 0`, and a `model` label of `"<vendor>/<name> (offline)"` — making dev/offline runs unmistakable in a trace.

### Key Entities

- **AgentProvider**: The core contract for the pluggable Agent — exposes `generate` and `stream`, runs the tool loop, and may end in a structured Output. The model is one configurable field of it, not the contract itself.
- **Reference Agent adapter (`provider-ai-sdk`)**: The first-party, default implementation of `AgentProvider`; the one Agent runtime that wins by default in the MVP, hosted via the gateway.
- **AI Gateway routing**: The hosted multi-provider routing layer the default adapter uses; turns a provider/model string into a routed, failover-capable, observable inference call per request.
- **Structured Output (UI plan / render IR)**: The validated typed object the Agent emits — the contract between generation and projection; streamable as a partial object.
- **Model/provider configuration**: A declarative provider/model string (plus a named secret) in `ever.yml` selecting what runs inside the Agent; routing and failover are policy on top of it.
- **Agent generation trace subtree**: The observability spans the Agent contributes (routed provider/model, cost), composed with the pipeline's structural spans.

> **Additive entities below reflect as-built modules; they ADD to the entities above.**

- **Prompt / GenOpts (core contract surface)**: The vendor-free input the adapter actually receives — a `Prompt` (`string | { intent, grounding? }`) plus optional `GenOpts` (`model?`, `seed?`, `maxTokens?`, `signal?`, `providerOptions?`, and the optional 027 fields `skills?`/`memory?`/`tools?`/`stopWhen?`). The kit `outputSchema`, tools list, tier, and trace ride through `providerOptions`.
- **AgentTurn (adapter-internal)**: The normalized per-turn record the adapter assembles from `Prompt` + `GenOpts` (`request.ts`), consumed by the Agent's internal modules; it carries intent, grounding, `outputSchema`, legacy tools, tier, the 027 primitives, seed, maxTokens, signal, trace, and `providerOptions`.
- **Output / Delta (core result surface)**: The validated terminal `Output` (a branded `Untrusted<{ plan, schema }>`) returned by `generate`, and the incremental `Delta` (`{ kind: "partial", patch } | { kind: "final", output }`) yielded by `stream`. (The adapter's internal `StructuredOutput { plan, provenance, meta }` is lowered to the core `Output` via `toCoreOutput`.)
- **Render-time primitives runner (027 seam)**: The tool-loop / memory-tool / skills-loader modules that EXECUTE 027-agentic-primitives over the AI SDK 6 `ToolLoopAgent` — the budgeted loop, the Anthropic memory-tool interface (`unstorage`-backed), and three-level skill progressive disclosure. Contract owned by 027; runner owned here.
- **Policy gate hook (§58 / 016 seam)**: The optional `PolicyGateHook` the kernel injects so every render-time primitive access clears the §58 gate before execution; defaults to allow-all only when unwired. Contract owned by 016-policy-gate.
- **Repair-prompt framer**: The optional, host-overridable function that frames validation issues into the repair re-prompt as inert data; defaults to the adapter's built-in framing.
- **Offline (creds-free) provider (`OfflineAgent`)**: The deterministic, credential-free implementation of `AgentProvider` that synthesizes a schema-valid DEV/OFFLINE Output from the kit `outputSchema` (issue-driven fill + the shared validate boundary), labels it `meta.offline = true` + an offline provenance notice, and calls no model/network. Used automatically when no credential is present. Additive entity (FR-024/FR-027, NFR-013).
- **Credential-aware selector (`MaybeOfflineAgent`)**: The kernel-bound `AgentProvider` that probes the credential once (memoized) and delegates to the real `AiSdkAgent` (credential present) or the `OfflineAgent` (credential absent), honoring the `mode` boot option and `EVER_AGENT_OFFLINE` env override. Additive entity (FR-025/FR-026).

### Separate local tool selection

Some local engines produce only the final JSON when a request contains both tools and
a response schema. An operator can opt into two steps with
`EVER_LOCAL_AI_TOOL_MODE=separate`. On an eligible turn the first step must choose from
the gated tools, including an explicit way to answer without reading or editing the project.
Only that step defers the response schema. The next step uses the original structured
output and cannot run another tool. Repairs must never repeat an action.

Keep the ordinary path for turns without executable tools, one-step budgets, caller-defined
step policies, stop tools and name collisions. Use the existing tool gate for every choice.
The default provider behavior stays unchanged.

## Out of Scope

- Alternative `AgentProvider` adapters — LangGraph / durable human-in-loop, Mastra, LlamaIndex, and direct vendor SDKs (each a later plugin behind the same interface).
- Local and in-browser Agent backends (vLLM, SGLang, Ollama, WebLLM) and their opt-in adapters.
- Local grammar-constrained / constrained decoding (XGrammar / llguidance / Outlines) — deferred until a self-hosted serving tier exists; the hosted path relies on provider structured mode + validate/repair.
- The grounding/RAG contract (`GroundingProvider`, retrieve/rerank) — a separate core contract and adapter.
- Cache tiers, cache keys, and the promotion loop — consulted before this Agent runs, owned elsewhere.
- The render kit, projection, and hydration (json-render IR, Solid islands, sandbox/policy gate).
- Choosing the framework's default model itself, and any pricing/usage metering for hosted inference.

## Review & Acceptance Checklist

- [ ] Every functional requirement is testable and free of implementation detail (no library APIs, code, or stack instructions in WHAT).
- [ ] All requirements trace to the design doc or are marked [NEEDS CLARIFICATION].
- [ ] Hosted-first inference is the default and assumes no local GPU (FR-006).
- [ ] Structured Output is validated against the kit schema before acceptance; invalid output never reaches the client (FR-005, NFR-001).
- [ ] The adapter is a swappable plugin selected by token; swapping it touches neither core nor other plugins (FR-010, NFR-004).
- [ ] Naming uses `provider-ai-sdk` and avoids "model" in names (FR-014).
- [ ] Streaming of the partial structured Output is supported for synthesis (FR-011, NFR-007).
- [ ] Secrets are referenced by name and least-privilege; none stored in `ever.yml` (FR-009, NFR-005).
- [ ] Constitution Principles 3, 4, 5, 8, 9, 12 are explicitly satisfied or cited.
- [ ] Out-of-scope items (local/alt backends, constrained decode, grounding, cache, render kit) are excluded.
- [x] As-built contract surface documented: `generate(p, o?)`/`stream(p, o?)` → `Output`/`Delta`, inputs via `Prompt` + `GenOpts.providerOptions` (FR-016/FR-017).
- [x] 027-agentic-primitives runner (Skills/Memory/Tools, §58-gated, budgeted) documented as a seam owned by 027 and executed here (FR-018/FR-019/FR-020).
- [x] Gateway specifier resolved (in `ai`, not `@ai-sdk/gateway`); secret name `AI_GATEWAY_API_KEY`; host `ai-gateway.vercel.sh` (Clarification C4).
- [x] Additive hardening seams documented (`frameRepairPrompt`, extended trace metrics, stable-vs-deprecated v6 accessors, abort short-circuit, memory-path + delimiter hardening, blank-credential safety) (FR-021/FR-022/FR-023, NFR-009/NFR-010/NFR-011/NFR-012).
- [x] Creds-free OFFLINE provider documented as IMPLEMENTED + additive: deterministic schema-valid dev output (`OfflineAgent`), credential-aware selection (`MaybeOfflineAgent`, `mode`/`EVER_AGENT_OFFLINE`), dev/offline labelling (`meta.offline` + provenance notice), online path UNCHANGED (FR-024/FR-025/FR-026/FR-027, NFR-013).

## Clarifications

These three remain OPEN (routed to Governance). Each line now also records the PROVISIONAL as-built decision in the shipped adapter, so the spec stays aligned with code while the governance question is still open. The provisional defaults are clearly TODO-marked in the source and may change without breaking any public API.

- **C1 — Shipped default model vs BYO credential.** [NEEDS CLARIFICATION: Does the plugin ship a built-in default provider/model string usable out of the box, or must the developer supply a gateway credential (and provider/model selection) before the first synthesis request can run? The doc establishes hosted-first and a configurable provider/model string but does not state a shipped default model.] · *As-built (provisional, `plugin.ts` `defaultAgentBlock()`):* the plugin is constructible with zero `ever.yml` wiring for resolution; it pins a PROVISIONAL `model: { vendor: "anthropic", name: "claude-sonnet-4-5" }` (TODO(C1), not mandated) and `secretRef: "AI_GATEWAY_API_KEY"`, with a denying secret handle until the kernel grants one. · *As-built creds-free resolution (NEW, IMPLEMENTED — partially answers the "first synthesis request" half of C1):* when NO credential resolves, the kernel-bound `MaybeOfflineAgent` no longer surfaces a hard secret/config error — it delegates to the deterministic `OfflineAgent` and returns a schema-valid DEV/OFFLINE Output (FR-024…FR-027), so a fresh creds-free checkout renders end-to-end. Forcing `mode: "online"` (or `EVER_AGENT_OFFLINE=0`) restores the prior fail-loud behavior with no credential. The remaining open governance question is narrower: whether a shipped default *production MODEL* is mandated for the credentialed path (still OPEN, TODO(C1)) — the creds-free *demo* path is now resolved in code.
- **C2 — Bounded repair policy.** [NEEDS CLARIFICATION: On validation failure, what is the bounded repair policy (e.g., max repair attempts / retries) before the request is rejected? The doc names "validate / repair" but does not specify limits.] · *As-built (provisional, `config.ts` `DEFAULT_REPAIR_POLICY`):* `maxAttempts: 2`, `onExhaustion: "reject"` (TODO(C2)). A non-finite/negative bound is clamped to a finite floor; on exhaustion the request rejects with `AgentError { code: "validation-exhausted", fatal: true }`.
- **C3 — Required trace metrics for MVP.** [NEEDS CLARIFICATION: Is per-request cost the only Agent-contributed trace metric required for MVP, or are token counts / latency also mandated at this layer? The doc shows cost and provider/model in the example trace.] · *As-built (`trace.ts` / `agent.ts`):* `gateway.provider`, `gateway.model`, `gateway.fallback`, and `cost.usd` are always set; `prompt.tokens` / `output.tokens` / `total.tokens` / `cache.read.tokens` are recorded ADDITIVELY when the SDK/gateway reports them (only `cost.usd` asserted required, TODO(C3)).
- **C4 — Gateway package/entry specifier (RESOLVED in code).** The AI Gateway is reached through the `ai` package itself: the adapter imports `gateway` / `createGateway` from `ai` (the Gateway is the default global provider, so a plain `provider/model` string passed as `model:` is already a routed gateway call). The credential env var is `AI_GATEWAY_API_KEY`; the network host is `ai-gateway.vercel.sh`. No separate `@ai-sdk/gateway` dependency is required. *(This resolves the plan/research "exact gateway package/entry name" open item.)*
