# `@ever-zero/provider-ai-sdk`

> **The default `AgentProvider`, backed by the Vercel AI SDK v6 (+ AI Gateway, hosted-first) — the
> model is one config field of the Agent, never the contract** (spec `007-provider-ai-sdk`,
> FR-001/FR-014; agentic primitives executed per `027-agentic-primitives`).
> License: Apache-2.0. Private/`restricted` publish.

This package is the **only** place `ai` (the Vercel AI SDK) is imported — `@ever-zero/core` carries no
vendor edge (NFR-009, Constitution Principle 8), and no AI SDK / Gateway type crosses the public
`AgentProvider` signature. The default export is the `definePlugin(...)` value: it `provides` the
`AgentProviderRef` token, so this plugin wins as the default Agent with **zero `ever.yml` wiring**
for resolution (FR-001) and is replaced by selecting another provider by token — never by editing
core or this plugin (FR-010, NFR-004).

## What ships here (IMPLEMENTED)

### 1. The real Agent — `AiSdkAgent`

Implements the vendor-free core contract `generate(p, o?) → Promise<Output>` /
`stream(p, o?) → AsyncIterable<Delta>` (owned by `@ever-zero/core`, 002) by composing: gateway routing +
ordered failover (`resolveGateway` / `withFailover` / `modelChain`, FR-008), the supported
structured-output path (`Output.object`, never the deprecated object-generation entry — FR-013), the
bounded `validateOrRepair` boundary (invalid output is repaired or **rejected**, never passed
through — FR-005), partial-object streaming (FR-011/FR-017), the `agent.generate` trace subtree with
routed model + `cost.usd` (FR-012), and data-not-instructions safety framing (FR-015). Aborts
cancel — the failover chain short-circuits instead of burning every hop (FR-023).

`cost.usd` is the turn's spend **at cost** (Ever One meters it with no markup, R110/R124), summed over
every billed call — each tool-loop step (`result.steps[]`) and each repair re-prompt — as each
provider reports a call's price (`src/cost.ts`): the AI Gateway's `providerMetadata.gateway.cost`
(on a BYOK call, which the gateway charges 0, the larger of `cost` and `marketCost`), or OpenRouter's usage accounting in
the SDK's `usage.raw` (`usage.cost`, plus `cost_details.upstream_inference_cost` when `is_byok`). A
provider that reports no price (Anthropic direct, a local server) reads `0`; nothing is invented. The
OpenAI-compatible client takes an additive `extraBody` option (fields merged into every request body)
— the OpenRouter provider uses it to turn usage accounting on.

Where the `agent.generate` span goes: to the host's tracer when it passes `startSpan`. Without one, it
goes as OTLP/JSON to the collector the environment names (`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` as is,
or `OTEL_EXPORTER_OTLP_ENDPOINT` + `/v1/traces`, with `OTEL_EXPORTER_OTLP_(TRACES_)HEADERS`; off with
`OTEL_SDK_DISABLED=true`, an `OTEL_TRACES_EXPORTER` without `otlp`, or the `grpc` protocol; a
collector named but switched off is warned about once), else nowhere. A hosted console (Ever One) sets that variable and meters each span's
`cost.usd` from it. The export (`src/otlp-span.ts`) is batched off the request path with `unref`'d
timers and a bounded queue, retries a failing collector a few times, and on exit gives each queued
batch one attempt within 3 s; requests go through `node:http(s)`, whose abort also ends a connection
still being made, so an unreachable collector holds an exit for at most a send already in flight (5 s)
plus that budget. It takes
no OpenTelemetry dependency. Without a host tracer the span is a root span of its own trace (not nested
under a request trace), and an error's message is capped at 256 characters; no prompt or response text
is exported.

### 2. The creds-free OFFLINE provider + the selector

What makes the whole framework **demoable creds-free**: the kernel-bound Agent is
`MaybeOfflineAgent`, which probes the gateway credential **once** (memoized; the request path never
re-decides, §75.3) — the same by-name `SecretHandle` resolution the real path uses, then the ambient
`AI_GATEWAY_API_KEY` env — and delegates (FR-025):

- **credential present** → the real AI SDK path (`AiSdkAgent`), **unchanged** — a credentialed
  deployment is byte-identical to before (FR-026);
- **credential absent** → the deterministic `OfflineAgent`, which synthesizes a **schema-valid**,
  clearly labelled DEV/OFFLINE `Output` — *never* a real inference, never production (FR-024).

Every offline plan is stamped `meta.offline = true` with an offline provenance marker
(`source: "ever:offline-provider"`, `ref:` the human-readable `OFFLINE_NOTICE`) so a host can surface
"dev/offline, NOT production" (FR-027). Synthesis is pure + seeded: `synthesizeOfflinePlan` seeds a
real minimal RenderPlan (a Hero with copy derived from the turn intent), then the issue-driven
`fillFromIssues` loop fills exactly the fields the schema reports missing/invalid through the
**same** `validateOrRepair` boundary the real path uses, bounded by `DEFAULT_OFFLINE_FILL_ATTEMPTS`
(NFR-013). The offline path touches no AI SDK / network / credential; its span records
`gateway.provider = "offline"` and `cost.usd = 0`. A blank/whitespace-only credential counts as
**absent** (`resolveGatewayKey`, NFR-012) — never sent as an empty Bearer token.

**Forcing the selection** (both default to AUTO): the `mode: "auto" | "online" | "offline"` boot
option (`MaybeOfflineDeps` / `AgentBootContext`), or — when `mode` is unset/`"auto"` — the
`EVER_AGENT_OFFLINE` env var (`1`/`true`/`yes`/`on` ⇒ force offline; `0`/`false`/`no`/`off` ⇒ force
online). Forcing **online** with no credential restores the prior fail-loud behavior.

### 3. Render-time agentic primitives — the runner (contract owned by 027)

When the optional `GenOpts` fields are set, `generate()`/`stream()` run a **budgeted** multi-step
tool loop over the functional AI SDK 6 `generateText`/`streamText` + `stopWhen`/`prepareStep` API
(the same loop ai@6's `ToolLoopAgent` class wraps — the functional form keeps vendor types internal,
Principle 8). Default budget `stepCountIs(20)` (`DEFAULT_MAX_STEPS`); a `ToolDef` without `execute`
is a stop signal. Three loaders live here:

- **Skills** (`skills-loader.ts`) — three-level **progressive disclosure**: level 1 (Discovery) puts
  only `name` + `description` in the prompt (`skillMetadata` / `frameSkillsForPrompt`); level 2
  (Activation) loads the full SKILL.md body on match (`activateSkill`); level 3 (Execution) opens
  bundled resources on demand (`openBundled`) — a script's source never enters model context.
- **Memory** (`memory-tool.ts`) — the Anthropic memory-tool interface backed by a swappable
  `unstorage` driver (`unstorageMemoryStore` / `fsMemoryStore` at `MEMORY_ROOT` = `.ever/memory/`),
  exposed via `buildMemoryTools`; model-supplied paths are traversal-hardened (NFR-011).
- **Tools** (`tool-loop.ts`) — `buildToolSet` / `buildAgenticToolSet` join tools to the loop;
  results are fed back **as data** (FR-015).

Every tool/skill/memory access clears the **§58 policy-before-execution gate** (owned by
016-policy-gate) first; a denial **degrades** — an attributable denial is returned as inert data,
never a bypass, never a crash (FR-019). The `OfflineAgent` runs the same gated
call → execute → feed-result loop deterministically, so the creds-free path exercises the gate too.

## Selection in `ever.yml` (declarative, secrets by name)

No `agent:` block is required for resolution; the block configures the Agent (the model is a
**field**, FR-007):

```yaml
agent:
  provider: provider-ai-sdk        # the default; swap the Agent by token, never by code edit
  model: { vendor: anthropic, name: claude-sonnet-4-5 }
  routing:
    fallbacks:
      - { vendor: openai, name: gpt-5 }   # ordered failover (FR-008)
  secretRef: AI_GATEWAY_API_KEY    # a NAME, never a value (FR-009, NFR-005, Principle 9)
```

`parseAgentConfig` rejects a `secretRef` that looks like an inlined secret value (whitespace, a
`sk-`/`gsk_`-style prefix, an over-long token) — a secret value in `ever.yml` fails loud. The
manifest declares least-privilege `needs`: `{ net: ["ai-gateway.vercel.sh"], secrets:
["AI_GATEWAY_API_KEY"] }` (`needsFor` / `declaredNeeds`; `GATEWAY_HOST`).

## Public API surface (named exports, `src/index.ts`)

- **Plugin/boot** — `default` (the `definePlugin` value), `plugin`, `agentProvider`,
  `agentDepsFromContext`, `maybeOfflineDepsFromContext`, `declaredNeeds`, `PLUGIN_NAME`,
  `GATEWAY_HOST`, `AgentProviderRef`, `VERSION` (+ `AgentBootContext`).
- **Agents** — `AiSdkAgent` (+ `AgentDeps`), `defaultRepairPrompt`; `MaybeOfflineAgent`
  (+ `MaybeOfflineDeps`, `AgentMode`); `OfflineAgent` (+ `OfflineAgentDeps`),
  `synthesizeOfflinePlan`, `fillFromIssues`, `OFFLINE_NOTICE`, `OFFLINE_PROVENANCE_SOURCE`,
  `DEFAULT_OFFLINE_FILL_ATTEMPTS`.
- **Config/secrets** — `parseAgentConfig`, `AgentConfigSchema`, `modelChain`, `modelFieldToString`,
  `DEFAULT_REPAIR_POLICY`, `PROVIDER_ID`, `needsFor`, `resolveGatewayKey`, `assertNoInlineSecret`
  (+ `AgentConfig`, `ModelField`, `GatewayRouting`, `RepairPolicy`, `RawAgentConfig`,
  `SecretHandle`, `AgentNeeds`).
- **Gateway** — `resolveGateway`, `withFailover`, `AgentError`, `isAbortError` (+ `ResolvedGateway`,
  `AgentErrorCode`).
- **Output/validate** — `outputSpecFor`, `makeStructuredOutput`, `validateOrRepair`, `validateOnce`,
  `ISSUE_SUMMARY_LIMIT` (+ `StructuredOutput`, `ValidateOutcome`, `ValidationIssue`, `ValidateEvents`).
- **Tool loop / memory / skills** — `buildToolSet`, `buildAgenticToolSet`, `stopAfter`,
  `toAiStopWhen`, `toAiPrepareStep`, `DEFAULT_MAX_STEPS`; `unstorageMemoryStore`, `fsMemoryStore`,
  `defaultMemoryStore`, `resolveMemoryStore`, `buildMemoryTools`, `MEMORY_ROOT`,
  `DEFAULT_MEMORY_DRIVER`, `MEMORY_TOOL_NAMES`; `skillMetadata`, `frameSkillsForPrompt`,
  `activateSkill`, `openBundled` (+ their types).
- **Stream/trace/safety/request** — `partialChunk`, `loopEventToChunk`, `chunkToDelta`,
  `toCoreOutput`; `startAgentSpan`, `NOOP_SPAN`; `frameGroundingAsData`, `frameToolResultAsData`,
  `collectProvenance`; `toAgentTurn`, `turnModelString` (+ their types, e.g. `StreamChunk`,
  `SpanSink`, `Provenance`, `AgentTurn`).

## Honest seams (TODO-gated, never silently faked)

- **`TODO(C1)`** — whether a built-in default provider/model ships (the `model` in
  `defaultAgentBlock` is provisional, not mandated); **`TODO(C2)`** — the bounded-repair
  `maxAttempts` default (`DEFAULT_REPAIR_POLICY`) is provisional. Both routed to Governance.
- **`TODO(T031)`** — the kernel threading the granted secret handle + parsed config through
  `PluginContext` at boot; until then the factory reads an augmented context and falls back to a
  denying secret (a real call then surfaces a clear secret/config error).
- **`TODO(027/Governance)`** — committed vs `.gitignore`d (and per-route/site/tenant scope) of
  `.ever/memory/`; **`TODO(027/003/012)`** — cache keying of a tool-using (non-pure) render.

## Boundaries (by design, not gaps)

- The `AgentProvider` **contract** is `@ever-zero/core` (002); the primitives' **contract** (Skills /
  Memory / Tools / budget) is 027 — this package is the **runner**; the §58 gate is 016.
- The curated skills/extension **catalog data** + `installSkill` live in `@ever-zero/catalog` (027); the
  `0 add` verb UX is `apps/cli` (005). The skill **bodies** this loader opens come from
  `SkillRef.loadBody()` — the registry fetch that populates installed skills is the catalog/CLI seam.
- Future sibling providers (`provider-ai-langchain`, `provider-ai-claude`, `provider-ai-open-ai`)
  replace this one **by token** — no core edit (§34).

## Develop

```bash
pnpm build       # tsc -p tsconfig.json        → dist/
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run                  (test/*.test.ts)
pnpm test:watch  # vitest
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin`, `ai` (`^6.0.34`), `unstorage` (`^1.16.0`), `zod`
(`^4.0.0`). Spec: `docs/specs/007-provider-ai-sdk/` (FR-016+ document the as-built seams; FR-024…FR-027 +
NFR-013 are the offline provider).

## License

[Apache-2.0](../../../LICENSE).
