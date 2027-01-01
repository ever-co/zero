# `@ever-zero/runtime`

> **The request lifecycle: route → ground → constrain → project at the cheapest tier, with the
> 3 → 1 promotion loop and the two-layer (exact + semantic) cache.** It owns **ordering and
> tier/cache logic only** — every capability arrives as a provider the kernel resolved **once at
> boot**; this package never picks a vendor. Specs: `docs/specs/003-runtime-lifecycle/` (the pipeline,
> tiers, cache) and `docs/specs/012-traffic-prerender/` (TPR — demand as data); it also hosts the
> serve-side halves of `026`–`032` (placement, agentic render, demand harvest, self-healing
> codegen, instant home, data-repo watch, personalization cohorts). License: Apache-2.0.
> Private/`restricted` publish.

## Negotiated document routes

Use [`createDocumentApplication`](../../docs/specs/058-portable-web/documents.md) for a complete
table of static and parameterized paths. Its `resolve` method returns typed parameters.
Private matches need an explicit host grant. Nested kit layouts apply at projection and
`exportStatic` builds the tier-zero HTML, JSON and Markdown tables for concrete public paths.

An application host can opt individual paths into the [web contract](../../docs/specs/058-portable-web/spec.md).

```ts
const runtime = createRuntime(providers, {
  webRoutes: { "/jobs": "public", "/inbox": "private" },
});
const response = await runtime.handle(new Request("https://site.test/jobs", {
  headers: { accept: "application/json" },
}));
```

The same route serves HTML, JSON and Markdown. POST and unsupported representations are
rejected before grounding. HEAD has no body. A request with cookies, authorization or an
authenticated cohort session always takes the isolated path. This skips cache lookups, shared
generation, plan writes, trace persistence and promotion. Other paths retain their existing behavior.

**Private controls cache use only.** Check authorization before calling the runtime. Configure
all aliases of a private path and keep tenant and credential data out of URLs. If a separate
proxy serves a route, enforce its access and cache policy there too.

## Server actions

Bind a separate POST endpoint with [`createServerAction`](../../docs/specs/058-portable-web/actions.md).
The host supplies session checks, CSRF verification, a Standard Schema, audit, business logic
and view invalidation. The handler requires explicit grants and a scoped idempotency key.
Use `createMemoryActionLedger` for one process only. Share a durable `ActionLedger` and
deduplicate business writes across replicas.

For a [private chat action](../../docs/specs/059-agent-operations/application.md), bind
`createConversationAction` to an authorized session. The actor and current grant are checked on
every request, including replay. Scope the binding to the conversation and rotate it on change.
The host records accepted receipts. A browser receives the status and completed text only.

## Turn delivery

Use [`createTurnConsumer`](../../docs/specs/058-portable-web/turn-stream.md) to check a normalized
stream against the tenant, session, turn and delivery you authorized. `push` exposes only
progress. `finish` returns the outcome once the delivery has settled. Validate a completed
value before projection. A cancelled, paused, failed or mismatched delivery cannot release
its candidate.

## The fixed pipeline

Every request flows through one ordered `Stage` chain (`STAGE_ORDER`, asserted in tests):

```
ingress → resolve → ground → cache → generate → validate → project → persist
```

The cache stage sits **before** generate — **cache-first; inference is the exception**
(Constitution Principle 4). `resolve` normalizes the URL to a typed `Intent` plus a
deterministic replay seed (`intentFromUrl`, `deriveSeed`); `ground` stamps the content-hash
`dataVersion` (`computeDataVersion`) so the cache key is truth-keyed, never time-keyed;
`validate` enforces the render-kit schema (`DEFAULT_RENDER_KIT_SCHEMA`) so what reaches
`project` is structurally valid by construction (Principle 3). `createRuntime` assembles the
chain over the `ResolvedProviders` the kernel hands it (§75.3) and returns a `Runtime` with
`handle(req)` (no `AgentProvider` call occurs on a cache hit) and `warm(manifest)`
(`WarmResult`). Concurrency discipline is built in: `SingleFlight` collapses
duplicate misses, `teeForStreamAndFill` streams to the client while filling the cache, and
`offload` keeps heavy work off the hot path.

**Degradation (050 FR-028).** When an answer is served below its normal path the response lists how
in `x-ever-degraded` (comma-separated): `safe-template` (validate fell back), `claims-stripped`
(ungrounded claims removed), `heal-fallback` (the Tier-3 heal loop gave up), `skeleton` (the route is
still building), `offline-agent` (the creds-free offline provider answered). Persist decides the kinds
once (`degradationKinds`), keeps them on the cached plan so a later hit reports them too, and puts
them on every structural-trace span as `ever.degraded`. A clean render sends no header.

## Tiers and the 3 → 1 promotion loop

`selectTier` serves at the cheapest tier that can answer (`RenderTier`):

- **Tier 0 — prebake** (`selectPrebakeTargets`): the committed hot head of the traffic curve.
  `assertCommittedOnly` enforces that warm reads the **committed** `.ever/traffic/` artifact —
  a production DB at warm time throws `WarmReachedDbError` (Principle 4: builds reproducible
  from the repo alone).
- **Tier 1 — cached** (`serveCached`): a prior projection straight from the cache.
- **Tier 2 — template-fill** (`templateFill`): a distilled template filled with grounded data,
  no synthesis.
- **Tier 3 — synthesis** (`synthesize`): full generation — the exception you earn your way
  down to, wrapped by the bounded self-healing loop (`synthesizeWithHeal`,
  `createHealController`, the real IR→TSX lowering `lowerPlanToTsx`) so a failed compile
  re-prompts within budget and falls back safely, never ships broken output.

The **`PromotionEngine`** watches per-route demand and pushes hot routes *up* the cheap chain
along the legal edges in `PROMOTIONS` (`isLegalPromotion`): recurring Tier-3 synthesis is
distilled (`distill`, `DistillTracker`) into a Tier-2 `DistilledTemplate` and ultimately
promoted to Tier-1/Tier-0. `TrafficRecorder` records demand per route and `rollup` writes the
versioned, schema-validated `TrafficArtifact` back to the data repo under `.ever/traffic/` —
**demand is auditable Git history**, and a bad prebake set is a revert, not an outage
(spec `012-traffic-prerender`).

When warming from a committed file, pass a plain path or a local `file://` URL.
URL escapes are decoded once, so spaces, Unicode and literal percent signs in names
work across platforms. Plain paths are used verbatim.

## The two-layer cache

`TwoLayerCache` probes **L1 exact** then **L2 semantic** (similarity over embedded intents,
gated by `DEFAULT_SEMANTIC_THRESHOLD` and the same `dataVersion`) before any model is touched.
`cacheKey` is the composite key, hashed **stable and order-independent** over
`{ route, resolvedIntent, audience, visitorClass, dataVersion, modelVersion, kitVersion }` —
versioning data, model, and kit makes invalidation correct-by-construction; `invalidate`
operates on `dataTag` / `routeTag` tag families. `namespaceFor` + `assertSharedSafe` + `hasPii`
keep personalized entries out of the shared namespace (cohort buckets only, never raw
identity — spec `032`). `CachePolicySchema` / `PolicyResolver` resolve per-route policy;
`UnstorageCacheProvider` / `createDefaultCache` ship the default unstorage-backed provider.

## The demand harvest (serve-time half of spec `028`)

The runtime owns the **serve-time** unmet-demand harvest (`src/demand/`): the four
`UNMET_SIGNALS` — `routeMiss`, `searchNoResult`, `agentAbsentResource`, `lowFaithfulness` —
are spooled by `DemandSpool` / `DemandHarvester` (`harvest`), PII-scrubbed
(`INTENT_SCRUB_PATTERNS`, `normalizeIntent`), and land in the committed
**`.ever/demand/` ledger** (`.ever/demand/ledger.json` via `FsEverStore` / `nodeFsEverStore`;
`InMemoryEverStore` for tests). The **offline** rollup → cluster → propose pipeline that
consumes the ledger lives in `@ever-zero/plugin-self-building`, not here — the runtime emits the
signal, the plugin synthesizes routes.

## The materialization engine (spec `037`, `src/materialize/`)

The keystone of runtime plurality: the engine behind `@ever-zero/core`'s `MaterializationProvider`
contract (token `MaterializationProviderRef`, minted in `@ever-zero/plugin`). It is **the same
route → ground → constrain → project discipline this package already runs for the web, pointed at
code instead of HTML** — so it reuses the cache, the grounding seam, and the constrained-decode
Agent rather than growing a second code generator. It compiles a **code-free** repo of declarative
facts into a selected code-shaped runtime's required artifacts **on demand**, and is **opt-in**:
`isNativeSelection(runtime)` short-circuits the whole engine on the default native path (FR-023), so
the hot render path is untouched.

`materialize(runtime, layout, opts, deps)` is the top-level driver — a six-step, cache-first
pipeline per artifact: **select target / read manifest → gather facts (`gatherFacts`, stamping the
per-artifact `dataVersion` content hash) → generate → eval-gate → cache → materialize / commit**,
with `regenerateArtifact` closing the loop per-artifact. Step 3 splits three ways: `copySkill`
(Agent-Skills `SKILL.md`, byte-for-byte), `generateDeterministic` (a 1:1 fact→form map, **no model
call**), and `generateAi` (constrained AI generation through the consumed `AgentProvider`, pinned by
`(target, dataVersion, seed)`). Every artifact is born `Untrusted` and clears **both** the layered
eval-gate (`runEvalGate`: `typecheck` → `runtime-validate` → `golden`, cheapest-first, fail-fast)
**and** the consumed policy gate before it may run/cache/commit; `materializeArtifactGated` is the
never-silently-materialize recovery (bounded AI retry → gated deterministic skeleton →
`NoViableArtifactError`). The cache is keyed on `(target, dataVersion, seed[, artifactPath])`
(`materializeCacheKey`, same canonical-hash convention as `../cache/key.ts`); a hit skips generate
and eval-gate. `writeMaterialized` writes to a gitignored build cache (`DEFAULT_MATERIALIZE_OUTPUT_DIR`
= `.ever-build`, configurable) by default — refusing `.ever/` and refusing to overwrite a no-banner
user file — or, with `commit: true`, additionally into the tree as a marked `@ever-generated`
artifact. `recordProvenance` writes the `Provenance` record `0 why <artifact>` reads, and
`assertInvariants` enforces the four invariants in dev/test. Imports **no** vendor — only `@ever-zero/core`,
sibling modules, `node:crypto`, and `zod` (the already-present structural validator). The full
creds-free walkthrough is **[`src/materialize/README.md`](./src/materialize/README.md)**.

## Inbound channels (spec `038`, `src/channels/`)

The runtime-side half of the native **inbound-channel seam** (`@ever-zero/core`'s `ChannelProviderRef` /
the `ChannelKindPoint` contribution point). Ever Zero renders and projects **outward** today; this adds
the missing **return leg** as a swappable seam. The `src/channels/` tree houses the concrete
`ChannelBridge` (threads a **gate-cleared** `Untrusted<InboundMessage>` through the **unchanged**
`route → ground → constrain → project` pipeline via the active runtime's agent facet — no second
renderer, no cache re-key), the policy **gate-before-handle** wrapper (`gate-inbound.ts`), the
ordered **FAIL-CLOSED** auth walk (`auth-walk.ts`), an absent-safe observability seam
(`observe.ts`), and three **GENERIC** transport kinds under `kinds/` — **`http`** (the zero-config
OSS default, no per-product plugin or creds), **`webhook`** (`chat-webhook`: HMAC + replay
**verify-before-normalize**), and **`scheduled`** (consumes the existing cadence; does not redefine
the schedule verb). The kinds are framework-**agnostic** over a structural `req: unknown` — **no h3 /
Nitro / messaging SDK dependency**, native-generic (no product name). The default single-winner
`ChannelProvider` (`createDefaultChannelProvider`) `register`s the enabled kinds and `accept`s one
delivery end-to-end in the load-bearing order **receive → authenticate (fail-closed) → verify →
normalize → (brand `Untrusted` + clear the gate) → `bridge.handle` → reply**; a 401, a false verify,
or a gate deny yields **no handle** (the bridge is never reached). **Strictly additive + opt-in:**
with no `channel:` selection nothing mounts and the project behaves exactly as today. The concrete
bridge, the three kinds, the auth walk, the gate-inbound wrapper, the default provider, and the
read-only `0 channels list/inspect` verb (`apps/cli`) are all built.

Runtime channel exports (from `src/channels/index.ts`): `createChannelBridge`, `createHttpKind`,
`createWebhookKind`, `verifyWebhookSignature`, `createScheduledKind`, `synthesizeScheduledMessage`,
`runAuthWalk`, `assertAuthDeclared`, `gateInbound`, `makeChannelGuards`, `makeChannelEmit`,
`emitChannelStep`, `createDefaultChannelProvider`, `GENERIC_CHANNEL_KIND_NAMES`.

### Walkthrough (from the spec quickstart)

All declared in `ever.yml` (no code in the data repo); the `http` path runs **offline / creds-free**.

1. **No-channel baseline** — with no `providers.channel` selection and no `channels:` block, the
   inbound seam costs **nothing**: no route mounts, no auth runs, no gate is consulted, and the
   project projects outward exactly as today (channels are additive — `optional-zero-cost.test.ts`).
2. **Select a provider + the generic `http` kind** — `providers.channel: "@ever-zero/channel-default"`
   (one provider wins per environment) plus a `channels:` block with a `kind: "http"` route. The
   `http` kind is the **zero-config OSS default** (no third-party credentials). `0 channels list`
   prints the single resolved provider + each enabled kind with its route/methods/auth summary.
3. **Send a message** → `receive → authenticate (fail-closed) → verify → normalize →
   (brand `Untrusted` + clear the gate) → handle → reply`. The body becomes a transport-neutral
   `InboundMessage`; it is **`Untrusted<InboundMessage>`** and clears the **policy-before-execution
   gate before handle** (its content is **data, not a prompt**, P5/P6); the `ChannelBridge` runs
   **one turn** through the **unchanged** `route → ground → constrain → project` pipeline — the same
   renderer that serves pages, **no second renderer**; the reply is the **same structured `Output`**.
4. **A signed `chat-webhook` kind** — async, fast-ack, **verify-before-normalize**: an `hmac`
   strategy over a secret **NAME** (resolved by the secrets provider, never a literal) checks the
   signature + replay window; a missing/invalid/stale signature is rejected **before** the bridge and
   the auth walk **fails closed (401)** — no turn.
5. **A `scheduled` kind** — a cadence tick becomes an inbound turn with a `scheduled` sender, sharing
   the **same bridge**; it **consumes** the existing `0 schedule` cadence and does not redefine the
   verb or own cron infra (durable delivery/overlap semantics are owned by 035).

**No product is a built-in.** The three kinds are GENERIC transport shapes
(`http` | `chat-webhook` | `scheduled`); per-product channels and guest-runtime bridges arrive only
as their own **opt-in plugin packages** contributing a `ChannelKindPoint` behind this same seam — the
core/plugin/runtime channel surface **never names a messaging product** (a build-failing guard,
`no-product-named.test.ts`, enforces this over the whole surface including JSDoc).

## Public API surface (selected, all real)

| Area | Named exports (from `src/index.ts`) |
| ---- | ----------------------------------- |
| Runtime | `createRuntime`, `Runtime`, `RuntimeConfig`, `RenderResult`, `WarmResult`, `routeKeyFamily` |
| Pipeline | `STAGE_ORDER`, `Stage`, `PipelineContext`, `initialContext`, `isResolved`, `isCacheHit`, `degradationKinds` (050 FR-028) |
| Providers | `ResolvedProviders`, `AgentProvider`, `GroundingProvider`, `CacheProvider`, `RenderEngine`, `Transformer`, `collectAgentStream`, `hasSemanticLayer` |
| Cache | `cacheKey`, `canonicalizeKey`, `TwoLayerCache`, `CachePolicySchema`, `PolicyResolver`, `invalidate`, `namespaceFor`, `assertSharedSafe`, `UnstorageCacheProvider`, `createDefaultCache` |
| Tiers | `RenderTier`, `selectTier`, `PromotionEngine`, `PROMOTIONS`, `isLegalPromotion`, `distill`, `synthesize`, `templateFill`, `serveCached`, `selectPrebakeTargets`, `assertCommittedOnly` |
| Audience | `classifyRequester`, `deriveAudience`, `deriveVisitorClass`, `AUDIENCES`, `intentFromUrl`, `deriveSeed`, `computeDataVersion` |
| Concurrency | `SingleFlight`, `teeForStreamAndFill`, `offload` |
| Links | `ManifestResolver`, `enforceLinkIntegrity` |
| Traffic & trace | `TrafficRecorder`, `rollup`, `TrafficArtifactSchema`, `buildTrace`, `requestFromTrace`, `replayDrift`, `NoopTelemetry`, `withSpan` |
| Demand | `DemandSpool`, `DemandHarvester`, `harvest`, `routeMiss`, `searchNoResult`, `agentAbsentResource`, `lowFaithfulness`, `FsEverStore` |
| Budget | `evaluateBudget`, `InMemorySpendMeter`, `makeMaxTierResolver` (the denial-of-wallet backstop) |
| Hooks | `createRuntimeHooks`, `RuntimeHooks`, `DemandSignal` (the per-route TPR signal) |
| Feature halves | `decidePlacement` (026), `ToolLoop` / `runAgenticRender` (027), `synthesizeWithHeal` / `lowerPlanToTsx` (029), `runInstantHomeTurn` / `LocalDurableDriver` (030), `RuntimeWatcher` / `Reconciler` / `WatchProvisioner` (031), `ModelRouter` |
| Materialize (037) | `materialize`, `isNativeSelection`, `isValidManifest`, `gatherFacts`, `dataVersionFor`, `decideStrategy`, `generateDeterministic`, `generateAi`, `copySkill`, `buildProvenance`, `runEvalGate`, `materializeArtifactGated`, `NoViableArtifactError`, `adaptRuntimeValidator`, `materializeCacheKey`, `probeMaterializeCache`, `putMaterializeCache`, `writeMaterialized`, `isGeneratedArtifact`, `gitattributesEntry`, `WriteUnderEverError`, `OverwriteUserFileError`, `DEFAULT_MATERIALIZE_OUTPUT_DIR`, `GENERATED_BANNER`, `recordProvenance`, `assertInvariants`, `InvariantViolation`, `MATERIALIZE_STATE_KEY`, `regenerateArtifact`, `parseMaterializeConfig`, `makeEmit` (see [`src/materialize/README.md`](./src/materialize/README.md)) |
| Errors | `RuntimeError`, `ValidationFailedError`, `ManifestMissError`, `BudgetExceededError`, `WarmReachedDbError`, `isRuntimeError` |
| Durable `process` runner (055) | `createProcessDurableProvider`, `childProcessSpawner`, `ProcessSpawner`, `ProcessJobCommand`, `SpawnedProcess`, `ProcessDurableProviderOptions` — the creds-free local DEFAULT behind `DurableExecutionProviderRef`: command-carrying jobs spawn a REAL local child process over the injectable spawner port (child_process pipes; a PTY host swaps in), command-less jobs ride @ever-zero/core's in-memory floor; channels are in-process pipes (`publishUrl` undefined). The CLI kernel-bridge injects it via `KernelOptions.durableProvider`; `ever.yml` `runner: <id>` selects an opt-in `@ever-zero/plugin-runner-*` backend instead |

## Boundaries (by design, not gaps)

- **Providers are resolved by the kernel, once at boot** — this package reaches every
  capability through `ResolvedProviders` and **never imports a vendor** (Principle 8: the core
  owns interfaces, plugins own choices). The contracts come from `@ever-zero/core`; the registry
  from `@ever-zero/kernel`. Runtime deps are only `@ever-zero/core`, `@ever-zero/kernel`,
  `@standard-schema/spec`, `hookable`, `unstorage`, `zod`.
- The Agent itself (model calls, constrained decoding) is `@ever-zero/provider-ai-sdk` (spec `007`);
  the render kit and its policy gate are `@ever-zero/kit-html` (spec `016`); the offline demand
  synthesis pipeline is `@ever-zero/plugin-self-building` (spec `028`). The runtime owns the
  **ordering** between them — the Agent is the handler, the runtime is the discipline around
  it (Principle 2).
- The **materialization engine** (`src/materialize/`, spec `037`) owns the seam's *engine* — the
  six-step pipeline, the deterministic-vs-AI split, the cache/commit/regenerate policy, and the
  provenance record — and **consumes, never re-implements**: the `MaterializationProvider` contract
  + `Untrusted` (`@ever-zero/core`), the policy gate (the security feature), the `AgentProvider` the AI
  path calls, the grounding + cache machinery, the layout resolver, and each target's own validator
  (invoked through its public surface only). Each guest runtime / export target **registers** a
  `MaterializationTarget` from its own opt-in plugin; this engine never vendors a guest runtime.
- **Memory root from the layout seam (036, additive + behavior-neutral)** — the memory store
  owns where the bytes live; the always-on `ProjectLayout` (`@ever-zero/core`, spec `036`) only
  supplies a per-concept *location*. `memoryRootFromLayout` / `memoryRootsFromLayout` /
  `memoryBackendFromLayout` read the `memory` binding and hand the store its root, with
  `DEFAULT_MEMORY_DATA_ROOT` (`.ever/memory/`) as the unchanged fallback. A `.ever/`-convention
  repo (or no layout) is **byte-identical** to the legacy default; only a non-`.ever/` override or
  a dual root changes behavior. Type-only consumer of `ProjectLayout` — no IO, no new dependency.
  - `dataRepoMemoryOptionsForLayout(layout, base?)` threads the chosen root into the
    `data-repo`-mode `DataRepoMemoryOptions` (preserving siteId / gate / author / seams).
  - `resolveSkillsRoots(layout?)` returns **every** recognized skills root (`.ever/skills/`-first;
    skills is a UNION concept, so a dual `.ever/skills/` + `skills/` repo surfaces both), and
    `resolveInstructionsPaths(layout?)` returns the precedence-chosen instruction source path(s)
    (e.g. `.ever/instructions.md`, or `SOUL.md` for the repo-root convention). Both fall back to the
    `.ever/` default with no layout / no binding — byte-identical to today. The seam supplies
    *locations* only; it re-implements no consumer and names no external runtime (CON-002).

- **Risk-tier governance (039, `src/governance/`, native + always-on)** — the runtime side of the
  native risk-tier governance ENGINE. It **applies** the `GovernancePosture` the kernel resolved
  ONCE at boot over the EXISTING controls — it **selects-and-tightens, never forks** (CON-001 — no
  vendor; the seam contract + the fixed `TIER_POSTURE` mapping live in `@ever-zero/core/governance`):
  - `applyPosture(posture, { gate })` selects the EXISTING gate's **disposition** over `clearGate`
    (`allow-by-default` / `ask` / `deny-by-default`) and surfaces the permission-mode **default** +
    the scope/audit/kill-switch flags. The **absolute floor** is preserved: every disposition still
    runs the wrapped gate, a gate that THROWS is a DENY (fail-closed, NFR-002), and even `low` with
    no wrapped gate yields a real gate — no posture removes the gate's existence (NFR-001).
  - `enforceToolScope(posture, agent, requested)` tightens the EXISTING scope semantics
    (`agentMayUse` / the `isToolInScope` alias — the registry's real helper name) at `high`/`critical`
    to least privilege (only the agent's declared tools); `low`/`standard` pass through unchanged.
  - `createAuditor(posture, { sink })` + `clearGateAudited(gate, access, auditor)` emit a
    `GovernanceEvent` for every gate decision (allow AND deny) / tool / skill / memory write through
    the swappable `AuditSink` (`InMemoryAuditSink` is the creds-free default) at `high`/`critical`;
    audit is **off the path** at `low`/`standard` (NFR-007); a missing/erroring **mandated** sink
    **fails closed** (`MandatedAuditError` / a propagated write failure, NFR-002).
  - `createKillSwitch({ applied, sink })` flips the **active gate** to the EXISTING `denyAllGate` for
    the env (no NEW access clears), audited, **with no redeploy** (`activeGate()` is read live);
    `resume` restores the tier disposition (critical only).

  The runtime carries the IO + the in-memory default sink; `@ever-zero/core/governance` stays IO-free.
  The permission-mode default is surfaced on `AppliedPosture.permissionModeDefault` (a per-session
  change is bounded stricter-only) **without modifying** the five-mode `modes.ts`. Native, generic
  phrasing — NO product/regulator names; compliance **frameworks** are deferred to `047`, reached
  only via the opaque `frameworks` pass-through behind the seam.

## Develop

```bash
pnpm build       # tsc -p tsconfig.json → dist/ (the published entry)
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run
```

Design refs (in-source): §7, §8, §10, §11, §13.1, §15, §55, §75.3 of the design doc. Specs:
`docs/specs/003-runtime-lifecycle/`, `docs/specs/012-traffic-prerender/`,
`docs/specs/037-generation-layer/` (the materialization engine, `src/materialize/`).

## License

[Apache-2.0](../../LICENSE).

### Surviving an action worker restart

Use `await createSqliteActionLedger({ filename })` for one protected database shared by local workers. Both `createConversationAction` and `createServerAction` accept it. Authenticate every retry. A crash during a mutation leaves a reservation for explicit reconciliation. A failed cache invalidation is separately retryable. See [retention and reconciliation](../../docs/specs/059-agent-operations/durable-ledger.md).

### Redacted conversation spans

Call `traceConversation(controls, telemetry)` when binding a private conversation. The decorator projects shared capabilities, fixed operation names and status. Inspection records cumulative usage when available. It never forwards the caller, prompt, receipt, answer or exception to the exporter. Keep the original session for lifecycle operations. See [telemetry and upgrades](../../docs/specs/059-agent-operations/telemetry.md).

### Public site files

A document application exposes `await app.exportStaticFiles(paths)`. Stage its file table with the chosen deployment provider. [Public site files](../../docs/specs/058-portable-web/static-files.md) describes the shared TypeScript and Rust contract.

[Private progress](../../docs/specs/059-agent-operations/progress.md) passes through `traceConversation` without exporting cursors, previews, tool activity or receipts.

The SQLite action ledger supports [shared receipts with Rust](../../docs/specs/059-agent-operations/portable-receipts.md). On a single host, use one database, matching retention and the same trusted action and conversation bindings.

Use `transferConversation(input, host)` to deliver a [reviewed reply excerpt](../../docs/specs/059-agent-operations/transfer.md) to a separately authorized session. The host resolves both bindings and journals destination receipts.

For full HTML documents, pass `site` to `createDocumentApplication`. The [site contract](../../docs/specs/058-portable-web/site.md) covers titles, descriptions, local aliases and fallback pages. Body cancellation propagates to the fragment stream.

Use `createConversationEndpoint` for [private browser conversations](../../docs/specs/067-conversation-clients/guide.md). In addition to the message action, the host mounts separately authorized read, cancel and response handlers. A private admission chain keeps recovery scoped to one operation.

Enable [private file input](../../docs/specs/058-portable-web/uploads.md) on a conversation action with `uploads`. Set an explicit byte ceiling, media types and content verifier. The reader needs both the action and its `.upload` grant. Keep the existing JSON route for text alone.

Use [conditional publication](../../docs/specs/058-portable-web/page-cache.md) for a public route. `openPublicPage` serves an entire HTML, JSON and Markdown revision from a memory, SQLite or host-supplied store. Call `refresh` from a publisher with a consistent source snapshot. Keep authenticated and preview requests on the dynamic handler.

Use [conversation evaluations](../../docs/specs/059-agent-operations/evaluations.md) with `sessionEvaluationTarget` on a dedicated test runtime. The optional `@ever-zero/runtime/evaluations` entry exposes the case runner, content checks and JSON and JUnit projections without loading a service SDK.

Use the optional [site navigation and progressive response](../../docs/specs/058-portable-web/progressive.md) to return a validated article followed by delayed read-only sections. Only the base page is eligible for static export.
