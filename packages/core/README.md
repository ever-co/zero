# `@ever-zero/core`

> **The vendor-free foundation: the three seam contracts (Agent / Grounding / optional Decode),
> the structured `Output` plan shape, `SourceRef`, the `Untrusted<T>` brand, the Standard-Schema
> description layer, and the data-repo conventions. The primitive is the **Agent**, not a bare
> model** (Constitution Principle 2). Spec: `docs/specs/002-core-contracts/` (the agentic primitives
> re-exported here are owned by `docs/specs/027-agentic-primitives/`; the policy seam realizes the
> `docs/specs/016-policy-gate/` §58 gate and the `docs/specs/026-client-execution-tier/` placement axis).
> License: Apache-2.0. Private/`restricted` publish.

This package is **interface-only by mandate** (FR-016): it imports **no** model SDK, agent
framework, retrieval engine, decode engine, or sandbox runtime — only adapters *outside* the core
may. Its single runtime dependency is `@standard-schema/spec` (itself type-only; the core even
re-declares a structurally compatible subset so `src/` carries zero runtime imports from it), plus
`@ever-zero/plugin` as a **peer** for the token factory. Every other workspace package — kernel,
runtime, every plugin, the CLI — depends on these types.

## What ships here

### 1. The three seam contracts

- **`AgentProvider`** — the request-rendering seam: `generate()` and `stream()`, nothing more.
  The **model is one swappable `GenOpts` field** (`ModelRef`), never the handler (FR-001/FR-005).
  v2 adds the render Agent's three **optional, gated** agentic primitives as `GenOpts` fields —
  `skills?` / `memory?` / `tools?` / `stopWhen?` (FR-022, §16b) — so `generate()`/`stream()` may
  run a **bounded** tool loop (default budget `stepCountIs(20)`), with every primitive access
  cleared by the §58 gate. The surface stays exactly two methods.
- **`GroundingProvider`** — retrieval as a **separate seam**: `retrieve(query, filters?)` plus
  optional `embed` (the `canEmbed` guard). RAG stays **out** of the Agent contract (FR-008); an
  empty retrieval resolves to a well-formed empty array, **never a fabricated fact** (Principle 5).
- **`DecodeBackend`** — the **optional** lower seam local Agent adapters wrap: `complete` (raw)
  and `constrain` (grammar-constrained decode, structurally valid **by construction** —
  Principle 3). Hosted/gateway adapters use it not at all; the request pipeline never calls it
  directly.

#### Try the same request with two agents

Pass the resolved providers to one caller. Retrieval belongs to the grounding provider.
The model and seed travel with the generation options. The caller can change either
without changing how it retrieves facts or checks the returned plan.

```ts
import { isPlanNode, isSchemaSuccess, makeOutput, validate } from "@ever-zero/core";
import type { AgentProvider, GroundingProvider } from "@ever-zero/core";

async function probe(agent: AgentProvider, grounding: GroundingProvider) {
  const refs = await grounding.retrieve("conformance");
  if (refs.length === 0) return undefined;
  const output = await agent.generate(
    { intent: { kind: "probe" }, grounding: refs },
    { model: "test/probe", seed: 42 },
  );
  const checked = await validate(output.schema, output.plan);
  if (!isSchemaSuccess(checked) || !isPlanNode(checked.value)) {
    throw new Error("Invalid plan");
  }
  return makeOutput({ plan: checked.value, schema: output.schema });
}
```

The [swap test](test/swappability.test.ts) compares the UTF-8 bytes of the serialized
arguments received by the hosted and local fakes. Their requests must match. Their
plans must keep their distinct labels. This checks the caller at the provider boundary.
The kernel selects providers and the runtime owns caching.

A local adapter can construct a grammar with `grammarFromSchema` and use
`DecodeBackend.constrain` to restrict the tokens it emits. A hosted adapter can use
the provider's structured output mode without registering a decoder. Both return
an `Output`. The [contract tests](test/contracts.test.ts) cover both the constrained
token stream and the Agent interface with no decoder. Schema validation checks
structure. The plan and retrieved facts still carry the untrusted brand.

Run these checks from the workspace root with the workspace dependencies built.

```sh
pnpm --filter @ever-zero/core test contracts swappability
pnpm --filter @ever-zero/core test edge-and-boundary improvements
```

The [dependency check](test/edge-and-boundary.test.ts) scans imports under `src/`.
The package declares `@standard-schema/spec` for type compatibility. Core mirrors
the interface locally and loads no validator from it.

### 2. The structured `Output` plan shape

The single sanctioned final result of generation: a typed `PlanNode` tree plus the
`StandardSchema` it was validated against — **never free-form markup** (FR-004). `Output` is
abstract here (described against Standard Schema, not bound to the concrete json-render catalog —
that is feature 004 behind `RenderEngineRef`), and it is **`Untrusted<>` by construction**:
probabilistic *planning* is allowed, probabilistic *final output* is not. `Delta` carries the
stream's `partial`/`final` events; both `generate` and `stream` converge on the same `Output`.

### 3. `Untrusted<T>` + `SourceRef` — trust and provenance

`Untrusted<T>` brands model output and grounding data so the runtime **cannot accidentally treat
them as trusted** (NFR-007). The brand is compile-time only — `unwrap` is the **single explicit
trust boundary**, and enforcement belongs to the policy gate, not this type. `SourceRef` is a
provenance-carrying *pointer* to a grounding source (with `Json` / `Vector` payload types), so
output can always say where a fact came from (Principle 5).

### 4. The Standard-Schema description layer

A minimal, structurally compatible mirror of the published spec: the same field definitions
describe the Agent's `Output` **and** feed validation, and the validator (Zod by default — Valibot
and ArkType also expose `~standard`) is **replaceable without touching `AgentProvider`**. Ships
`validate` / `validateSync`, the success/failure guards, and `getSchemaVendor`.

### 5. Capability tokens (seam sockets)

`AgentProviderRef`, `GroundingProviderRef`, `DecodeBackendRef` — defined via `@ever-zero/plugin`'s
`defineToken` and pointed at the interfaces above (FR-023), so the runtime references each seam
**by typed token, never by vendor identity**: exactly one Agent, exactly one Grounding, at most
one Decode wins per environment (FR-014).

### 6. Data-repo conventions

The `datarepo:` URI scheme (`dataRepoUri` / `parseDataRepoUri` / `isDataRepoUri`),
`normalizeRepoPath`, `DataVersion`, `DataRepoRef`, and `dataRepoProvenance` — the vendor-free
conventions tying every grounded fact to the reproducible repo state it was read at
(**facts, never code** — Principle 1; the version feeds the deterministic cache key).

For example, `dataRepoUri({ path: "facts/hours.md", dataVersion: "v2" })` produces
`datarepo:facts/hours.md@v2`. Use `makeSourceRef` to attach the URI, version and a
stable ID to a retrieved fact. Check an unknown payload with `isSourceRefPayload`
before constructing the reference. For adapters that can embed text, `canEmbed`
narrows the provider before calling `embed`. A provider that only implements
`retrieve` remains valid.

### 7. Agentic primitives (027, §16b) + the policy seam (016 / 026)

The concrete Skills / Memory / Tool-calling types (`SkillRef` / `SkillManifest` / `MemoryStore` /
`ToolSet` / `ToolDef` / `StopCondition`, …) with real helpers: `validateSkillManifest`,
`stepCountIs`, `renderCacheKey`, `highestAffordableTier`, the memory-path helpers, and the MCP
protocol-revision pin. The policy seam ships the **real default §58 `PolicyGate`**
(`createDefaultPolicyGate` — creds-free deterministic static analysis: banned patterns,
module/host extraction, SRI manifest) and the **real default bounded server sandbox**
(`createDefaultServerSandbox` / `runBounded` — `node:vm` + hard timeout + capability guard), plus
the client-execution **placement axis** types (`PlacementDecision`, `ExecutionPlacement`,
`PLACEMENT_FLOOR`, …): the gate decides *whether* output runs, placement decides *where*. The open
`ServerSandboxBackend` union names the swappable server backends (`node:vm` the LOCKED OSS
default; `quickjs-wasm`/`ses`/`isolated-vm`/`e2b`/`agentos` OSS opt-ins — `agentos` added by 054;
`vercel-sandbox` the commercial opt-in flagged by `isCommercialOptInBackend`), and the
`SandboxProvider` factory seam is what the 054 `ever.sandbox` token selects at boot.

### 8. The materialization seam (037 — the generation layer)

The vendor-free **contract** for the keystone generation/materialization layer: the one seam a
code-shaped guest runtime or export target materializes a code-free repo of facts through.
`MaterializationProvider` exposes `requiredArtifacts(target, ctx)` → an `ArtifactManifest` and
`materialize(facts, target)` → **`Untrusted<MaterializedArtifact[]>`** (born untrusted), plus a
`cacheKey(target, dataVersion, seed)`; `MaterializationTarget` is the registered target's pure
`declareManifest(ctx)` + the step-4 `validate?` hook (the runtime's own validator via its public
surface). The `ArtifactDescriptor` work-list unit carries the output `path`, `kind`, a-priori
`GeneratorHint` (`deterministic` | `ai` | `copy`), and the **exact** `FactRef` subset it depends on;
the layered `EvalGate` / `EvalVerdict` (`typecheck` → `runtime-validate` → `golden`) clears
**nothing** by itself — the policy gate clears the `Untrusted` brand — and the `Provenance` record
(target, strategy, source facts, `seed`/`dataVersion`, model if AI, per-layer gate verdict, status)
is what `0 why <artifact>` reads. Built over the **real** core primitives (`Untrusted`,
`AgentProvider`/`GenOpts`, `StandardSchema`); imports **no** guest runtime, model SDK, or vendor
(CON-001). The token `MaterializationProviderRef` lives in `@ever-zero/plugin`; the engine in
`@ever-zero/runtime` (`src/materialize/`). This is **distinct** from the 035 `RequiredArtifactsManifest`
hand-off — both coexist; a guest bridges them later (additive).

### 9. The native instruction layer (041)

Instruction assembly normalizes Windows and classic Mac line endings to LF before
rendering and hashing. Changing the checkout's line endings leaves the prompt and
its content hash unchanged. Markdown spacing within each block is preserved.

The **always-on, IO-free instruction layer** (`@ever-zero/core/instructions`, also re-exported from the
root barrel) recognizes a fixed family of **declarative Markdown** instruction files, routes the
unified sectioned `AGENTS.md`, and folds the recognized inputs into ONE byte-stable
`InstructionPreamble`. It is a **pure transform** — no token, no kernel seam, no plugin (it is
native behavior, CON-001). It **consumes the 036 `ProjectLayoutRef`** for *where* files live and
**feeds the existing `Prompt`/`AgentProvider` path** for *who* consumes them: the preamble text is
the **instruction portion** of the prompt, a **distinct surface from grounded data** (Principle 5).

**Recognized roles + aliases** (the conventional filenames are *recognized aliases only* — they are
**never** attributed to any product, NFR-007). Each role names a generic PURPOSE:

| Role | Recognized alias | Slot |
| ---- | ---------------- | ---- |
| `identity` — persona / voice / values | `SOUL.md` | 1 |
| `rules` — hard constraints | `RULES.md` | 2 (a 2nd+ rules file → **3, inherited**) |
| `duties` — role + segregation-of-duties *text* | `DUTIES.md` | 4 |
| `fallback` — the unified sectioned `AGENTS.md` agent sections | `AGENTS.md` | 5 |
| `framing` — task framing / output format / tone | `PROMPT.md` | 6 |
| `instructions` — native input **and the canonical writable sink** | `.ever/instructions.md` | 7 |

A site MAY widen the aliases via `ever.yml`; the built-ins are always recognized. Only declarative
Markdown is admitted — a code-shaped artifact (`*.ts`) is **never** an instruction (**facts, never
code**; Principle 1).

**Unified sectioned `AGENTS.md`.** ONE `AGENTS.md` serves both repo/tooling and served-agent
audiences via sections. `parseAgentsDocument` routes each section by precedence
**fenced-marker (`<!-- ever:agent -->` … `<!-- /ever:agent -->`, highest) › recognized-heading
(case-insensitive) › default `tooling`** (conservative — an unrecognized heading stays tooling),
recording `routedBy` provenance + a per-section `as` role. Agent-routed sections feed slot 5.

**Fixed slot order + sink-wins.** `assembleInstructionLayer` folds the inputs in the fixed order
**1 identity → 2 rules → 3 inherited-rules → 4 duties → 5 AGENTS.md agent sections → 6 framing →
7 sink** by deterministic ordered concatenation — **never a model call** (Principle 3). The
canonical writable sink (`.ever/instructions.md`, slot 7) is assembled **last** and **wins on
conflict** (`TEACHING_TARGET`: teaching writes ONLY the sink, never round-trips into an authored
file — Principle 10). A whitespace-only body is treated as **absent**. The `contentHash` is a stable
FNV-1a hash over the ordered parts, so identical inputs yield a **byte-identical** preamble + hash
(Principle 4) — locked by a golden test.

**Precedence + logging + de-dup.** When one role has multiple sources, `applyInstructionPrecedence`
keeps the highest tier (`config > dotever > detected > default`, mirroring 036) and **logs the
chosen source**. When the SAME constraint appears in both a dedicated file and an `AGENTS.md`
section, it is de-duplicated **once, dedicated-file-first**, and the merge is **logged**. Logging
rides the existing kernel `ObservabilityPoint` via a pure data-event callback (no new seam,
CON-001).

**Boundaries (audited, T033).** The layer adds no pipeline code (003), enforces no duty/SoD/risk
tier (compliance lives elsewhere — `duties` here is just a recognized text slot), bakes in no
vendor/plugin, and stays IO-free (no `node:fs`/`node:path` in `src/instructions/`).

### 10. The governance seam (039 — risk tiers)

The vendor-free **core types** for the native risk-tier governance ENGINE — always-on, no plugin
needed (default tier `standard`). A declarative `compliance:` block's `risk_tier`
(`low` < `standard` < `high` < `critical`) resolves once at boot into a coordinated, monotonic
**`GovernancePosture`** (permission-mode default + gate disposition + audit-mandated + tool-scope +
kill-switch) via the fixed **`TIER_POSTURE`** mapping. `GateDisposition` is the closed
`allow-by-default | ask | deny-by-default` union with **no `no-gate` member** — the absolute floor
(the policy gate always exists, never bypassable) is unrepresentable by construction (NFR-001).
`assertTierMonotone` proves a higher tier is never laxer on **any** axis (incl. the permission-mode
default), and **`assertGovernanceFloorInvariant`** composes monotonicity + the absolute floor +
self-improvement invariance into one pure, framework-agnostic regression gate the 017 eval harness
runs (no coupling to the runtime engine). The engine **SELECTS-and-TIGHTENS** the existing controls
(the 016/027 gate, the 006
five-mode model, the per-sub-agent tool scope) — it never forks them. The swappable
**`GovernanceProvider`** seam, the **`GovernedCapability`/`GovernanceEvent`/`AuditSink`** audit
record, and the **`KillSwitch`** control round out the surface. Compliance **frameworks** (named
regulators) are deferred to 047 and reached only via the opaque `frameworks` pass-through. Exposed
both on the flat entry and the dedicated **`@ever-zero/core/governance`** subpath. Pure types + member
lists + pure functions; no IO, no vendor (Constitution Principle 8; additive — CON-001).

The **declarative `compliance:` block** lives on the IO-free on-ramp contract (`@ever-zero/core/onramp`):
**`CompliancePolicy`** (`{ risk_tier?, kill_switch?, audit?, frameworks? }`), **`KillSwitchConfig`**
(re-exported as `ComplianceKillSwitchConfig` from `@ever-zero/core/onramp`), **`AuditConfig`**, and the
VENDORED `compliance:` JSON-Schema (**`complianceConfigSchema`** / **`complianceConfigSchemaJson`** —
the spec copy is authoritative). `frameworks` is an OPAQUE pass-through (typed `unknown`) reserved for
047 and never interpreted here; `kill_switch.transport_secret` / `audit.transport_secret` are
secrets-by-NAME (FR-020, Principle 9). The seam token **`GovernanceProviderRef`**
(`@ever-zero/core:governance`) is minted in `tokens.ts` (a cosmetic `ever.governance` mirror lives in
`@ever-zero/plugin`) — but the engine is ALWAYS-ON (the kernel binds a default; the token is not a
winner-take-all selection). The kernel resolve/floor-guard and the runtime apply-posture/audit layers
land in later units.

Operator-facing guide: [`docs/operating/risk-tiers.md`](../../docs/operating/risk-tiers.md) — how to
declare `risk_tier`, what each tier maps to, how to read a `GovernanceEvent`, and how to engage the
kill-switch (native phrasing; frameworks point to 047).

### 11. The inbound-channel seam (038 — the return leg)

The vendor-free **contract** for the native inbound seam: Ever Zero renders and projects **outward**
today; this adds the missing **return leg** as a swappable seam. `ChannelProviderRef` is the
single-winner provider token (one `ChannelProvider` wins per environment, selected in `ever.yml`,
resolved once at boot); channel **kinds** accumulate via `@ever-zero/plugin`'s `ChannelKindPoint`. Any
inbound delivery is normalized to a transport-neutral **`InboundMessage`**
(`{ channel, sender, conversation, parts, raw, receivedAt }`, with `MessagePart` = text/data/ref and
`ConversationRef` the per-turn correlation handle — **distinct** from a 035 durable-session id). A
normalized payload is born **`Untrusted<InboundMessage>`**: it is **data, not a prompt** (P5) and can
be unwrapped for the bridge **only after the policy-before-execution gate clears it** (P6) — encoded
in `ChannelGuards` (`assertAuthDeclared` / `assertFailClosed` / `assertGated`). Auth is an ordered,
**fail-closed** `AuthStrategy` walk yielding `ChannelAuthResult` (all-skip / any-reject / empty ⇒
`{ ok: false, status: 401 }`, never open; secrets by **NAME** only). The least-privilege
`ChannelManifest` (inbound routes / network hosts / secret **names**) is read at resolve. The three
shipped `ChannelKindName`s are **GENERIC transport shapes** — `http` | `chat-webhook` | `scheduled` —
where `verify` runs **before** `normalize`; the `ChannelBridge` threads a gate-cleared message into the
**unchanged** 003 pipeline so the **same Agent** answers into the **same structured `Output`** (no
second renderer). Built over the **real** core primitives (`Untrusted`, `Output`); imports **no**
messaging product, guest runtime, gate impl, or durable backend — the bridge/kinds live in
`@ever-zero/runtime`, the gate stays in 016 (a build-failing `no-product-named` guard + a core `no-vendor`
guard enforce the boundary). The token lives in `../tokens.ts`; the contract in `src/channels/`. With
**no `channel:` selection nothing mounts** and the project behaves exactly as today (additive, opt-in).

### 12. The Domains seam (052 — add existing, verify ownership, attach)

The vendor-free contract for the **Domains** capability: a user ADDS an **existing** FQDN they
already control, proves ownership by publishing a DNS record (TXT/CNAME) to **their own** DNS, and
attaches the verified name to projects — **metadata only** (the edge/routing leg is out of scope).
`DomainsProvider` (`add`/`list`/`verify`/`attach`/`detach`/`remove` — **no**
register/purchase/transfer, add-existing-only **by construction**, FR-017) is selected by
`@ever-zero/plugin`'s `DomainsProviderRef` (token `ever.domains` = `DOMAINS_PROVIDER_TOKEN_ID`),
ORTHOGONAL to `DeployTarget` (ownership ≠ host-packaging). The verify leg sits behind the
injectable **`DnsResolver`** seam (`resolveTxt`/`resolveCname`; default `nodeDnsResolver()` over
`node:dns/promises`, a fake in tests): `verified` requires a **real** resolver match of the issued
challenge (`checkChallenge` — never fabricated, Principle 5) and a resolver FAULT
(`DnsResolutionFault`) is surfaced **distinctly** from a clean no-record (FR-014).
`normalizeDomainName` canonicalizes (lowercase, IDN → punycode; wildcards/IP literals rejected with
the typed `DomainOperationError` `invalid-name`). **`createLocalDomainsProvider`** is the
creds-free OSS reference impl (in-memory, optional JSON-file persistence, an optional
`DomainAttachmentMirror` seam for registry mirroring, plus the sync `listSnapshot()` the dashboard's
synchronous render path reads) — `@ever-zero/plugin-ui` binds it as the FR-018 default. Contract in
`src/domains/` (vendored from `docs/specs/052-domains/contracts/`).

**Durable execution (055-durable-execution-providers, `src/durable/`)** — the swappable durable
JOB/COMPUTE HOST seam: **`DurableExecutionProvider`** (`runner` + honest `kinds` +
`start`/`status`/`attach`/`end`), the generalized **`DurableJobSpec`**
(`kind: 'console' | 'rebake' | 'task' | …`, content-free `payload`, the by-reference
`DurableDataRepoRef`), the content-free **`DurableJobHandle`**, and the transport-agnostic
**`DurableChannel`** — a bidirectional byte/event pipe (`send`/`onMessage`/`onClose` +
`DurableMessage` bytes|event), **never a relay URL** (a hosted publish leg rides only the OPTIONAL
`publishUrl`; the local default omits it). The selection TOKEN (`DurableExecutionProviderRef`,
`'ever.durable-execution'` = `DURABLE_EXECUTION_TOKEN_ID`) is minted in `@ever-zero/plugin`; selected by
`ever.yml` `runner: <id>`. **`DEFAULT_DURABLE_RUNNER` = `'process'`** is the creds-free default and
NEVER opt-in (`isOptInDurableRunner` — every other token is opt-in, product-neutral);
**`createInProcessDurablePipe`/`createInProcessDurableProvider`** are the zero-credential in-memory
floor the kernel binds when nothing else wins; `durableRunnerStatusOf` projects the value-free
`DurableRunnerStatus` (048 page model — never a secret). Typed failures:
`UnsupportedDurableJobKindError` (kind honesty) + `DurableNotProvisionedError` (blank credential ⇒
ABSENT). ORTHOGONAL to the 035 runtime seam (a hosted session/schedule rides as `kind:'task'`);
SIBLING of the server-sandbox seam (026). Contract vendored from
`docs/specs/055-durable-execution-providers/contracts/durable-execution-seam.ts`; the core file is
product-name-free (opt-in backends live in `@ever-zero/plugin-runner-*`).

## Public API surface (named exports, by seam)

| Area | Exports |
| ---- | ------- |
| Untrusted | `Untrusted`, `brandUntrusted`, `unwrap`, `isUntrusted`, `mapUntrusted` |
| Domains (052) | `DomainsProvider`, `Domain`, `DomainVerificationChallenge`, `DomainVerificationStatus`, `DnsResolver`, `nodeDnsResolver`, `normalizeDomainName`, `checkChallenge`, `createLocalDomainsProvider`, `hasDomainsSnapshot`, `DomainOperationError`, `DnsResolutionFault`, `DOMAINS_PROVIDER_TOKEN_ID` |
| Standard Schema | `StandardSchema`, `StandardSchemaV1`, `StandardSchemaIssue`, `StandardSchemaResult`, `InferInput`, `InferOutput`, `validate`, `validateSync`, `isSchemaSuccess`, `isSchemaFailure`, `isStandardSchema`, `getSchemaVendor` |
| Agent seam | `AgentProvider`, `Prompt`, `StructuredPrompt`, `GenOpts`, `ModelRef`, `StructuredModelRef`, `parseModelRef`, `modelRefToString`, `isModelRef`, `isStructuredModelRef` |
| Output | `Output`, `OutputPayload`, `Delta`, `PlanNode`, `makeOutput`, `partial`, `final`, `isFinal`, `isPartial`, `isDelta`, `isPlanNode`, `isOutputPayload` |
| Grounding seam | `GroundingProvider`, `canEmbed`, `SourceRef`, `SourceRefPayload`, `Json`, `Vector`, `makeSourceRef`, `isVector`, `isSourceRefPayload` |
| Decode seam | `DecodeBackend`, `Grammar`, `Token`, `GrammarCarrier`, `JsonSchema`, `grammarFromSchema`, `grammarFromJsonSchema`, `jsonSchemaToGbnf`, `gbnfOf`, `isJsonSchema` |
| Tokens | `AgentProviderRef`, `GroundingProviderRef`, `DecodeBackendRef`, `AgentRuntimeRef`/`RuntimeProviderRef` (035), `ProjectLayoutRef` (036), `GovernanceProviderRef` (039), `ChannelProviderRef` (038), `ProviderRef` (type re-export) |
| Project layout seam (036) | `ProjectLayoutRef` (always-on native resolver), `Convention`, `Concept`, `LayoutBinding`, `ProjectLayout`, `LayoutResolver`, `LayoutResolution`, `LayoutOverrides`, `LayoutValue`, `LayoutLocation`, `LayoutEntry`, `LayoutDecision`, `ChosenTier`, `LayoutBindingEvent`, `DetectResult`, `DetectOptions`, `LayoutResolverCapability`, `LayoutFsReader`, `LayoutFsStat`, `LAYOUT_CONVENTIONS`, `LAYOUT_CONCEPTS`, `LAYOUT_LOCATION_SOURCES`, `UNION_CONCEPTS`, `isUnionConcept`, `layoutResolverCapability`, `DOTEVER_ROOT`, `conceptPath`, `conceptDefaultPath`, `inferConvention`, `createLayoutResolver`, `applyPrecedence`, `mergeUnion`, `decideConcept`, `bindingEvent`, `assembleProjectLayout`, `normalizeOverride`, `splitAgentsMd`, `assemblyOrder`, `LayoutScan`, `AgentsMdSplit`, `layoutSchema`, `layoutSchemaJson` |
| Instruction layer (041) | `InstructionRole`, `RecognizedAlias`, `AssemblySlot`, `InstructionScope`, `InstructionFile`, `SectionRoute`, `SectionRoutedBy`, `AgentsSection`, `AgentsDocument`, `AgentsDocumentParser`, `AssemblyInputs`, `PreamblePart`, `InstructionPreamble`, `InstructionAssembler`, `RecognizeOptions`, `PrecedenceCandidate`, `PrecedenceInputs`, `PrecedenceResult`, `InstructionPrecedenceEvent`, `SourceChosenEvent`, `DedupEvent`, `BUILTIN_ALIASES`, `ROLE_SLOT`, `CANONICAL_SINK_ROLE`, `AGENT_SECTION_HEADINGS`, `AGENT_FENCE_OPEN`, `AGENT_FENCE_CLOSE`, `TEACHING_TARGET`, `recognizeInstructions`, `parseAgentsDocument`, `createAgentsDocumentParser`, `applyInstructionPrecedence`, `assembleInstructionLayer`, `isAgentSection`, `compareBySlot`, `roleForAlias`, `stableHash` (also at the `@ever-zero/core/instructions` subpath). Always-on native: recognizes the generic instruction-file family + routes the unified sectioned `AGENTS.md` with fenced-marker › recognized-heading › default precedence + resolves multi-source precedence and de-dups a constraint shared by a dedicated file and an `AGENTS.md` section (dedicated-file-first, logged) + folds them into one byte-stable `InstructionPreamble` in fixed slot order (1 identity → 2 rules → 3 inherited → 4 duties → 5 `AGENTS.md` agent sections → 6 framing → 7 sink-wins); consumes the 036 `ProjectLayoutRef` for *where* files live, feeds the existing `Prompt`/`AgentProvider` path (the preamble text is the instruction portion, distinct from grounding). The vendored contract spec copy (`src/instructions/contract.ts`) is authoritative. |
| Inbound-channel seam (038) | `ChannelProviderRef` (single-winner provider token), `ChannelProvider`, `ChannelBridge`, `ChannelKind`, `ChannelKindName`, `HttpMethod`, `ChannelManifest`, `SecretName`, `ChannelReply`, `InboundMessage`, `MessagePart`, `ConversationRef`, `UntrustedInboundMessage`, `ChannelGuards`, `AuthStrategy`, `AuthOutcome`, `ChannelAuthResult`, `ChannelPrincipal` — transport-neutral inbound seam (native-generic; no messaging product named); KINDS contribute via `@ever-zero/plugin`'s `ChannelKindPoint` |
| Data repo | `DataVersion`, `DataRepoRef`, `DATA_REPO_URI_SCHEME`, `DATA_REPO_URI_PREFIX`, `isDataRepoUri`, `dataRepoUri`, `parseDataRepoUri`, `normalizeRepoPath`, `dataRepoProvenance` |
| Agentic (027) | `SkillRef`, `SkillManifest`, `validateSkillManifest`, `isValidSkillName`, `MemoryStore`, `MemoryBackend`, `memoryKeyPath`, `ToolDef`, `ToolSet`, `ToolLoop`, `StopCondition`, `stepCountIs`, `hasToolCall`, `resolveStopCondition`, `toolIoDigest`, `renderCacheKey`, `highestAffordableTier`, `PolicyGateHook`, `ALLOW_ALL_GATE`, `deny`, `isAllowed`, … |
| Policy (016/026) | `PolicyGate`, `GateResult`, `isGatePass`, `isGateReject`, `createDefaultPolicyGate`, `analyzeSource`, `buildSriManifest`, `computeSri`, `makeSri`, `makeHost`, `DEFAULT_BANNED_RULES`, `PlacementDecision`, `ExecutionPlacement`, `PLACEMENT_FLOOR`, `isClientPlacement`, `createDefaultServerSandbox`, `runBounded`, `isBoundedSandboxAvailable`, … |
| Materialize (037) | `MaterializationProvider`, `MaterializationTarget`, `isMaterializationProvider`, `TargetRef`, `GeneratorHint`, `ArtifactKind`, `FactRef`, `FactSource`, `ArtifactDescriptor`, `ArtifactManifest`, `isArtifactDescriptor`, `FactEntry`, `FactBundle`, `factBundleKey`, `MaterializedArtifact`, `BuiltArtifact`, `MaterializeKey`, `ComputeDataVersion`, `ValidationReport`, `MissingFactError`, `EvalGate`, `EvalVerdict`, `EvalPass`, `EvalReject`, `EvalLayer`, `EvalOpts`, `isEvalPass`, `isEvalReject`, `Provenance`, `ValidatorResult`, `FidelityMap`, `isProvenance`, `ResolvedTool`, `MaterializeGenOpts`, `GenerateTypedTool`, `ResolvedLayoutView`, `TargetContext`, `MaterializeConfig`, `MaterializeEvalConfig`, `RuntimeCodegenConfig`, `GenerationEverConfig` |
| Governance (039) | `RiskTier`, `RISK_TIER_ORDER`, `DEFAULT_RISK_TIER`, `isRiskTier`, `compareRiskTier`, `GateDisposition`, `GATE_DISPOSITIONS`, `PermissionModeDefault`, `PERMISSION_MODE_STRICTNESS_ORDER`, `GovernancePosture`, `TIER_POSTURE`, `assertTierMonotone`, `GovernanceProvider`, `GovernanceContext`, `GovernedCapability`, `GovernanceEvent`, `AuditSink`, `KillSwitch`, `KillSwitchConfig` (also on `@ever-zero/core/governance`), `GovernanceProviderRef` (token) |
| Compliance config (039) | on `@ever-zero/core/onramp`: `CompliancePolicy`, `KillSwitchConfig` (re-exported as `ComplianceKillSwitchConfig`), `AuditConfig`, `complianceConfigSchema`, `complianceConfigSchemaJson` |
| Misc | `VERSION` |

(See `src/index.ts` for the complete, authoritative list — the agentic and policy groups export
more type aliases than the table shows.)

## How other packages consume it

- **`@ever-zero/kernel`** resolves the three tokens at boot — exactly once; the request path never
  re-resolves.
- **`@ever-zero/runtime`** orders the pipeline (`route → ground → constrain → project`) against these
  interfaces, validating `Output` and honoring the `Untrusted<>` brand.
- **`@ever-zero/provider-ai-sdk`** implements `AgentProvider` (and executes the bounded tool loop the
  `GenOpts` fields describe); grounding/decode adapters implement their seams the same way.
- **`@ever-zero/kit-html`** lowers the abstract `PlanNode` plan; the `proto-*` plugins project the same
  validated `Output` to REST / MCP / MCP-Apps / GraphQL surfaces.
- **`@ever-zero/catalog`** asserts every catalog row through `validateSkillManifest`, so a malformed
  level-1 skill manifest can never ship.
- **`@ever-zero/runtime`** (`src/materialize/`) is the **engine** behind the `MaterializationProvider`
  contract: it gathers facts, generates (deterministic / AI / copy), eval-gates, caches by
  `(target, dataVersion, seed)`, and writes — consuming these shapes, never redefining them.
  `@ever-zero/plugin` mints the `MaterializationProviderRef` token at this interface; `@ever-zero/kernel`
  resolves it once at boot; `apps/cli`'s `0 why <artifact>` reads the `Provenance` record.

## Boundaries (by design, not gaps)

- **No vendor code, ever** (FR-016): the AI SDK adapter is 007 (`@ever-zero/provider-ai-sdk`), vector
  DBs are grounding adapters, XGrammar-class engines are decode adapters.
- The **concrete render catalog / IR lowering** is 004 (`@ever-zero/kit-html` behind
  `RenderEngineRef`) — `PlanNode` stays catalog-agnostic here.
- The **token factory** (`defineToken`) and extension-point machinery are 001 (`@ever-zero/plugin`);
  this package owns only the three token *instances*.
- **Request ordering, tiers, and the cache** are 003 (`@ever-zero/runtime`); core carries no
  tier/cache logic beyond the deterministic key helpers.
- The **curated skills/extension catalogs** are `@ever-zero/catalog` (027); core owns the types and
  validators only.

## Develop

```bash
pnpm build       # tsc -p tsconfig.json        → dist/
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run                  (test/*.test.ts)
pnpm test:watch  # vitest
```

Runtime dep: `@standard-schema/spec` (`^1.0.0`). Peer: `@ever-zero/plugin` (`workspace:*`).

---

Design refs: §12, §16, §16b, §30, §34, §58, §58.2, §9.4, §72.2, §75.3, Appendix E.3.
Spec: `docs/specs/002-core-contracts/`.

## License

[Apache-2.0](../../LICENSE).
