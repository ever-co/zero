# Phase 0 — Research: Default AgentProvider on AI SDK 6

**Spec**: ./spec.md · **Plan**: ./plan.md · **Repo**: ever

Each decision is **Decision / Rationale / Alternatives considered**, grounded in the design
doc (chiefly Appendix L.2 Table 35 p128, §34 Table 16 p51, §16/§17 p33, §60 p73, §72.2
p~111) and the constitution. Nothing is invented; genuine gaps are flagged
`[NEEDS CLARIFICATION]` and routed to Governance.

---

## D1 — Agent runtime: AI SDK 6 `ToolLoopAgent`

**Decision.** The default `AgentProvider` is implemented over the **Vercel AI SDK 6**
Agent, using its `ToolLoopAgent` as the plan→act→observe loop.

**Rationale.** §34 (Table 16, p51) names "AI SDK 6 ToolLoopAgent (Agent is an interface)"
as the reference adapter for the Agent unit, and states the `AgentProvider` `generate()` /
`stream()` contract "mirror[s] the AI SDK v6 Agent interface: it runs the plan→act→observe
loop with tools and may end in a structured Output." §17 (p33) confirms "the Vercel AI SDK 6
(and AI Gateway for routing/fallback) as one AgentProvider." Appendix L.2 Table 35 lists
"AI SDK 6 + AI Gateway (hosted-first)" as the decided MVP choice. The unit is the **Agent**,
not a bare model (§34: "the model is one field of the Agent").

**Alternatives considered.** LangGraph (durable/human-in-loop), Mastra, LlamaIndex, and
direct OpenAI/Anthropic SDKs (§34 Table 16; §43 footnote line 2494). All are deferred — each
is "a later plugin behind the same interface" (spec Out of Scope) and beaten for the MVP
default by the AI SDK's unified provider API.

---

## D2 — Structured output: `Output.object` (not `generateObject`)

**Decision.** The Output (the UI plan / IR) is produced through the AI SDK 6
**`Output.object`** path, never the deprecated `generateObject` entry point.

**Rationale.** Appendix L.2 Table 35 (p128) is explicit: "AI SDK 6 Output.object + Zod —
The v6 path (generateObject is deprecated); supports partial streaming of the object."
§72.2 (line 7097) repeats "AI SDK 6 Output.object." FR-013 mandates the supported path.
`Output.object` binds to a Zod schema and supports partial streaming — both required
(FR-011).

**Alternatives considered.** Vendor JSON modes (Appendix L.2 "Alternative"); `generateObject`
(explicitly deprecated). Rejected.

---

## D3 — Hosted determinism: provider structured mode + validate/repair (no grammar masking)

**Decision.** On the hosted path, structural validity of the Output is guaranteed by
**provider structured mode plus a bounded validate/repair loop** against the kit's Zod
schema. Grammar-level constrained decoding (token masking) is **not** used here.

**Rationale.** §34 Table 16 (p51) lists the hosted constrained-decode reference as "provider
structured mode + validate / repair," distinct from the local row "XGrammar / llguidance /
Outlines via vLLM·SGLang·Ollama." Appendix L.2 Table 35 + L.5 state "the hosted path needs
neither [XGrammar/llguidance] (it uses AI SDK Output)." This satisfies Constitution
Principle 3's determinism requirement at the **validation boundary**: invalid output is
repaired or rejected, never passed through (FR-005, NFR-001). Grammar masking belongs to a
future self-hosted serving tier (spec Out of Scope).

**Alternatives considered.** Local grammar-constrained decoding now — rejected as
out-of-scope until a self-hosted tier exists (Appendix L.5; spec Out of Scope). Trusting
raw provider output without a validate boundary — rejected (violates Principle 3).

**Open.** `[NEEDS CLARIFICATION: bounded repair policy — max repair attempts/retries before
the request is rejected. The doc names "validate / repair" but specifies no limit.]`
(spec Clarification 2.)

---

## D4 — Hosted-first routing via the AI Gateway

**Decision.** Inference is served **hosted-first** through the **Vercel AI Gateway**: a
declarative `provider/model` string in `ever.yml` becomes a routed call, with per-request
routing and failover policy on top. The adapter assumes no local GPU/runtime.

**Rationale.** §29/§12 + §34 Table 16: "AI Gateway — hosted, provider/model strings,
fallback." Appendix L.2: "the Gateway adds routing, failover, and observability per
request." The pipeline trace (§72.2 line 6096) shows
`gateway.provider=anthropic model=… (fallback=0)`. FR-006 (hosted-first), FR-007
(provider/model as config string), FR-008 (routing + failover). §34: "The default is a
hosted Agent via the gateway — most users have no GPU."

**Alternatives considered.** Direct provider SDKs (Appendix L.2 "Alternative") — lose
unified routing/failover/observability. Local backends vLLM/SGLang/Ollama and in-browser
WebLLM (§34 Table 16) — opt-in later adapters, out of scope.

**Open.** `[NEEDS CLARIFICATION: exact AI Gateway npm package/entry specifier — the doc
cites the AI Gateway product and the AI SDK 6 docs, not a package name.]`
`[NEEDS CLARIFICATION: does the plugin ship a usable default provider/model string out of
the box, or must the developer supply a gateway credential + selection before the first
synthesis request? Doc fixes hosted-first + a configurable string but names no default
model.]` (spec Clarification 1.)

**RESOLVED in code (gateway specifier — C4):** the AI Gateway entry lives in `ai` itself —
the adapter imports `gateway` / `createGateway` from `ai` and passes a `"vendor/name"` string as
`model:`. There is NO separate `@ai-sdk/gateway` dependency. Credential env var `AI_GATEWAY_API_KEY`;
network host `ai-gateway.vercel.sh`. The default-model question (C1) remains open with a provisional
as-built value (`anthropic/claude-sonnet-4-5`, TODO-marked in `plugin.ts`).

---

## D5 — Partial-object streaming + parse-and-heal handoff

**Decision.** The adapter streams the **partial structured Output** incrementally; the
projection layer (separate feature) parse-and-heals it, rendering known fields before the
object is complete. The adapter's job is to emit the partial-object stream with low TTFB.

**Rationale.** §60 (p73): "synthesized regions stream in as the model produces them — the
page is useful before it is complete"; "the projector incrementally parses the streaming
plan and tolerates incompleteness, so a half-arrived component renders its known fields
rather than blocking." Appendix L.2: `Output.object` "supports partial streaming of the
object" (line 7100). FR-011, NFR-007. The spec edge case requires a truncated mid-object
stream to still expose known fields.

**Alternatives considered.** Non-streaming generate only — rejected; would block TTFB and
violate §60/NFR-007. (The non-streaming `generate` capability is still required by FR-002,
but streaming is the synthesis default.)

---

## D6 — `agent.generate` OpenTelemetry trace subtree

**Decision.** The adapter contributes an **`agent.generate`** span subtree to the active
OpenTelemetry trace, surfacing the routed provider/model, fallback hops, and per-request
cost (and token counts), composing with the pipeline's structural spans.

**Rationale.** §72.2 (p~111, trace listing lines 6093–6103): the render pipeline contributes
structural spans (route, ground, project, cache, eval) and "the AgentProvider contributes
the agent.generate subtree, which the AI SDK and AI Gateway already instrument natively
(token counts, provider, fallback hops, cost)." The example shows
`prompt.tokens / output.tokens`, `gateway.provider / model (fallback=0)`, and
`cost.usd`. Appendix L.4 Table 37: OTel is the observability default — "AI SDK and Nitro
both emit OTel." FR-012. Because the AI SDK and Gateway emit OTel natively, the adapter
primarily *attaches/propagates* the subtree rather than re-instrumenting.

**Alternatives considered.** Vendor APM only (Appendix L.4 "Alternative") — rejected;
not vendor-neutral. A bespoke metrics format — rejected; OTel is the decided default.

**Open.** `[NEEDS CLARIFICATION: for MVP, is per-request cost the only mandated
agent.generate metric, or are token counts/latency also required at this layer? The §72.2
example shows cost, provider/model, and token counts.]` (spec Clarification 3.)

---

## D7 — Config + secrets boundary

**Decision.** Selection and tuning live in a declarative `ever.yml` `agent:` block —
`{ provider, model, routing?, secretRef }`. The gateway credential is referenced **by name**
(`secretRef`) and resolved through the secrets provider under least privilege; no secret
value ever appears in `ever.yml`.

**Rationale.** §34: "the model behind it is a config field (a gateway provider/model
string)." Appendix L.1 Table 34: `ever.yml` is declarative, non-executable, Agent-editable —
never `ever.config.ts`. Constitution Principle 9 + §33/§73.2: "Secrets MUST be referenced by
name and resolved through a secrets provider — never stored in `ever.yml`." FR-007, FR-009,
NFR-005. The plugin declares `needs` (gateway network host + the named secret), and the
kernel grants only those (Principle 9, least privilege).

**Alternatives considered.** An executable `ever.config.ts` — rejected by Principle 1 and
Appendix L.1 ("rejected: executable"). Inlining the gateway key — rejected by Principle 9.

---

## D8 — Swappability: one provider wins, no core/plugin edit

**Decision.** Exactly one `AgentProvider` wins per environment, resolved by token through the
kernel at boot. Installing and selecting a different `AgentProvider` plugin replaces this
default with no change to `@ever-zero/core` or any other plugin.

**Rationale.** Constitution Principles 8 & 9; §34: "The core imports none of these — only the
chosen adapter does." §72.1 (line 5841): "the kernel … already resolved provider-ai-sdk as
the AgentProvider"; the runtime "only ever talks to the resolved interface." FR-010,
NFR-004. The AI SDK / AI Gateway imports live **only** in this package; the core holds the
interface (§43 Listing 15: "The core carries no vendor dependency").

**Alternatives considered.** Build-wiring the default Agent into the runtime — rejected by
Principle 9 (no build-wired plugins).

---

## D9 — Runtime-agnostic surface

**Decision.** The adapter is runtime-agnostic and ships no native binary, so the deployed
site runs on Node, Bun, Deno, and edge via Nitro deploy presets; authoring runs on Node 24.

**Rationale.** §43/§17 (lines 3234–3240): "every Ever Zero dependency (unstorage, Better Auth,
AI SDK, json-render, isomorphic-git) is runtime-agnostic"; Nitro ships Node/Bun/Deno/edge
presets; the one native binary (Oxc) lives in the Transformer provider, not here. NFR-008.

**Alternatives considered.** A Node-only adapter — rejected; would break the deploy-anywhere
promise (NFR-008).

---

## D10 — Creds-free OFFLINE provider (deterministic, credential-free demo path) — IMPLEMENTED

**Decision.** The package ALSO ships a deterministic, credential-FREE `AgentProvider` (`OfflineAgent`)
behind a credential-aware selector (`MaybeOfflineAgent`) so `0`, the examples, and the console render
end-to-end with NO gateway credential. When a credential resolves, the real `AiSdkAgent` path is used
UNCHANGED; when none resolves, the `OfflineAgent` synthesizes a DETERMINISTIC, schema-VALID minimal
Output from the kit `outputSchema` (issue-driven fill + the SAME `validateOrRepair` boundary, FR-005)
and labels it dev/offline (`meta.offline = true` + an offline provenance notice). Selection auto-detects
from the credential, overridable via a `mode: "auto" | "online" | "offline"` boot option and the
`EVER_AGENT_OFFLINE` env var.

**Rationale.** The MVP must be demoable creds-free (the broader "creds-free MVP" goal) without weakening
any credentialed behavior. Constitution Principle 4 ("inference is the exception") is honored in its
strongest form on this path — there is NO inference at all, just a deterministic synthesis. Principle 3
(deterministic output) is honored because the offline plan flows through the SAME validate-or-repair
boundary the real path uses, so it is schema-valid or the turn rejects. Principle 8 (swappable) is
honored because the offline provider satisfies the SAME vendor-free `AgentProvider` contract and is
selected behind the same token — no core/contract change. The whole addition is strictly ADDITIVE: the
real Agent and every export are intact, and the offline path is reachable ONLY when no credential
resolves (so a credentialed deployment is byte-identical to before).

**Alternatives considered.** (a) Fail loud with a secret/config error when no credential is present
(the prior behavior) — rejected as the DEFAULT because it blocks a creds-free demo; still reachable via
`mode: "online"` / `EVER_AGENT_OFFLINE=0`. (b) A canned/fixed stub plan independent of the kit schema —
rejected because it would not be schema-valid for an arbitrary kit catalog; the issue-driven fill over
the kit's own schema is general and golden-snapshot friendly. (c) Mocking the real model client —
rejected as heavier and not deterministic across kits; the offline provider touches no model at all.

**Determinism + isolation (NFR-013).** Synthesis is pure + seeded (same turn ⇒ same plan), bounded by a
finite `DEFAULT_OFFLINE_FILL_ATTEMPTS` budget (floor of 1 honoring the repair knob), and side-effect-free
(no model / network / credential / filesystem — proven by `test/offline.test.ts`, which stubs `ai`'s
call surface to THROW if reached, and it is never reached on the offline path).

**As-built sites.** `src/offline.ts` (`OfflineAgent`, `synthesizeOfflinePlan`, `fillFromIssues`,
`OFFLINE_NOTICE`, `OFFLINE_PROVENANCE_SOURCE`, `DEFAULT_OFFLINE_FILL_ATTEMPTS`), `src/maybe-offline.ts`
(`MaybeOfflineAgent`, `AgentMode`, `MaybeOfflineDeps`), `src/plugin.ts` (`maybeOfflineDepsFromContext`,
the `provides` impl), `src/output.ts` (additive `meta.offline`). See spec FR-024…FR-027 / NFR-013.

---

## Summary of open items routed to Governance

| # | Open item | Source | Status / as-built provisional |
|---|---|---|---|
| C1 | Shipped default provider/model string vs BYO gateway credential before first synthesis | D4 / D10 / spec Clarification 1 | PARTIALLY RESOLVED in code. The "first synthesis with no credential" half is answered by the creds-free OFFLINE provider: no credential ⇒ the deterministic `OfflineAgent` renders a schema-valid dev/offline Output (FR-024…FR-027), so a fresh checkout works end-to-end (forcing `mode:"online"` / `EVER_AGENT_OFFLINE=0` restores fail-loud). The narrower question — whether a shipped default *production model* is mandated for the credentialed path — remains OPEN. Provisional: `plugin.ts` `defaultAgentBlock()` pins `anthropic/claude-sonnet-4-5` + denying secret (TODO C1). |
| C2 | Bounded repair policy — max attempts before reject | D3 / spec Clarification 2 | OPEN. Provisional: `config.ts` `DEFAULT_REPAIR_POLICY = { maxAttempts: 2, onExhaustion: "reject" }` (TODO C2). |
| C3 | Required `agent.generate` trace metrics for MVP (cost only, or + tokens/latency) | D6 / spec Clarification 3 | OPEN. As-built: `cost.usd` required; `prompt/output/total/cache.read.tokens` recorded additively when reported (TODO C3). |
| C4 | Exact AI Gateway npm package/entry specifier | D4 | **RESOLVED.** The Gateway entry lives in `ai` itself (`gateway` / `createGateway`); there is NO `@ai-sdk/gateway` dependency. Credential env var `AI_GATEWAY_API_KEY`; host `ai-gateway.vercel.sh`. |

---

## As-built reconciliation (this section was added to keep research aligned with the shipped code)

The implementation shipped in `packages/plugins/provider-ai-sdk` and is GREEN (14 suites, including the
NEW `offline` suite). Reconciliations versus the Phase-0 decisions above (all additive; no decision
reversed):

- **D2/D4 — Gateway specifier resolved (C4).** As above: the Gateway is reached through `ai`; the
  earlier `@ai-sdk/gateway` package name (still named in some plan prose) is NOT a dependency. The
  failover chain is `modelChain(config)` = `[primary, ...fallbacks]` deduped; `withFailover` raises
  `gateway-exhausted` on full exhaustion and short-circuits with `aborted` on an `AbortSignal`.
- **D1/D5 — Contract surface.** The shipped core `AgentProvider` is `generate(p: Prompt, o?: GenOpts):
  Promise<Output>` / `stream(p, o?): AsyncIterable<Delta>` (not `generate(req: GenerateRequest)`). The
  rich per-turn inputs ride through the structured `Prompt` + `GenOpts.providerOptions` and are
  normalized to an internal `AgentTurn` (`request.ts`). Streaming yields core `Delta`s.
- **027-agentic-primitives runner.** The plan→act→observe loop ALSO executes 027's optional render-time
  primitives — Skills (3-level progressive disclosure), Memory (Anthropic memory-tool interface,
  `unstorage`-backed), and Tools (three sources) — bounded by `stopWhen` and shaped by `prepareStep`,
  with every access clearing the §58 gate (016). New `unstorage` dependency; new files `request.ts`,
  `memory-tool.ts`, `skills-loader.ts`. The primitives' CONTRACT is owned by 027; this is the runner.
- **Observability without an OTel hard dep.** The `agent.generate` subtree records against a structural
  `SpanSink` the host backs; there is no `@opentelemetry/api` dependency (keeps it runtime-agnostic).
- **Creds-free OFFLINE provider.** `offline.ts` (`OfflineAgent`) + `maybe-offline.ts`
  (`MaybeOfflineAgent`) ADD a deterministic, credential-free realization of the SAME `AgentProvider`
  contract. The default `provides` (`plugin.ts`) now constructs `MaybeOfflineAgent`, which probes the
  credential ONCE (memoized) and delegates to the real `AiSdkAgent` (present, UNCHANGED) or the
  `OfflineAgent` (absent). The offline plan is synthesized by an issue-driven fill over the kit
  `outputSchema` and run through the SAME `validateOrRepair` boundary (schema-valid or reject), labelled
  `meta.offline = true` + an offline provenance notice; it touches no model/network/credential.
  Selection is overridable via the `mode` boot option + `EVER_AGENT_OFFLINE` env (both default AUTO).
  Strictly additive; a credentialed deployment is byte-identical to before. The test suite count rose to
  14 (the NEW `offline` suite). (FR-024…FR-027, NFR-013.)
- **Additive hardening seams.** Host-overridable repair-prompt framing (`frameRepairPrompt`);
  stable-vs-`@deprecated experimental_*` v6 accessor fallback; memory path-traversal hardening;
  grounding/skill delimiter-forgery neutralization; blank-credential → ABSENT; secret-value-in-config
  rejection; non-finite repair-bound / stop-count clamping.

## Known gaps / follow-ups (recorded per docs-only rule — NO code changed here)

- **(027/003/012) Cache keying of a tool-using (non-pure) render** is unresolved (TODO in
  `tool-loop.ts`): whether tool outputs fold into `dataVersion`, the render is uncacheable, or it is
  cached per tool-result hash. Owned by 003/012; routed to Governance. Not a defect in this adapter.
- **(027) Degraded-render behavior when the trajectory budget is exhausted before a complete `Output`**
  is unresolved (TODO in `tool-loop.ts`): cheaper tier vs. best-valid-partial. Today `validateOrRepair`
  rejects an incomplete/invalid plan so an invalid structure is never emitted (Principle 3). Owned by
  027/003; routed to Governance.
- **(027/Governance) `.ever/memory/` commit/scope policy** is unresolved (TODO in `memory-tool.ts`):
  committed vs `.gitignore`d, and per-route/site/tenant scope; privacy of committing model-written
  memory. Owned by 027; does not change this adapter's wiring.
- **No real-gateway integration test.** All tests mock `ai` (no network/LLM/FS). A live-gateway smoke
  test (behind a real `AI_GATEWAY_API_KEY`) is a follow-up; the conformance suite (§16) is the
  cross-runtime authority. Not a defect; a coverage gap.
