# Data Model: Runtime provider — Eve (`@ever-zero/plugin-runtime-eve`)

**Spec**: ./spec.md · **Contracts**: ./contracts/plugin-runtime-eve.ts ·
./contracts/plugin-runtime-eve.schema.json

> Scope: the entities, types, and `ever.yml` config shapes the OPT-IN integration plugin
> `@ever-zero/plugin-runtime-eve` introduces to integrate the external OSS framework **Eve**
> (Vercel's Apache-2.0 durable-agent framework) as an Ever Zero runtime. This is an integration
> feature, so it names the product, framed strictly as integration. All
> plugin-side types are **proposed** (the package does not exist in the Ever Zero repo today). Reused
> Ever Zero seam types (`AgentProvider`, `AgentRuntime`, `Output`, `Prompt`, `Delta`, `Untrusted<T>`,
> `ProviderRef<T>`) and the 037 materialization types are listed only where a new type composes
> with them; they are NOT introduced here. Eve-side names (`eve/client`, `/eve/v1`, `eve build`/
> `eve start`/`eve info`, `EVE_BASE_URL`) are Eve's public surface, consumed never copied.

---

## 1. Entity overview

| Entity | Kind | Introduced by 043? | Purpose | Defined in |
|---|---|---|---|---|
| `EvePluginConfig` | interface | yes | the merged `runtime.eve` options block (mode, sandbox, commit, version) | contracts/plugin-runtime-eve.ts |
| `EveRunMode` | union | yes | `subprocess` (default) / `attach` / `remote` (FR-008) | contracts/plugin-runtime-eve.ts |
| `EveSandboxBackend` | union | yes | OSS `just-bash` (default) / `docker` / `microsandbox` / `vercel` (opt-in) | contracts/plugin-runtime-eve.ts |
| `EveServiceConfig` | interface | yes | how the supervisor reaches Eve (mode, dirs, secret names) | contracts/plugin-runtime-eve.ts |
| `EveServiceSupervisor` | interface | yes | owns the Eve service lifetime (supervise / attach) | contracts/plugin-runtime-eve.ts |
| `EveAgentProvider` | interface | yes | v1: the exact `AgentProvider` over a running Eve service | contracts/plugin-runtime-eve.ts |
| `EveRuntime` | interface | yes | v2: the `AgentRuntime` (boot/attach/dispose + sessions/channels/schedules) | contracts/plugin-runtime-eve.ts |
| `EveRuntimeHandle` | interface | yes | the booted handle; `kind` fixed to `'service'` with a `baseUrl` | contracts/plugin-runtime-eve.ts |
| `EveMaterializationTarget` | interface | yes | the Eve target registered against `MaterializationProviderRef` (037) | contracts/plugin-runtime-eve.ts |
| `EveBuildOutputShape` | union | yes | honors `eve build`'s environment-conditional output | contracts/plugin-runtime-eve.ts |
| `EveCapabilityManifest` | interface | yes | the least-privilege envelope this plugin declares (P9) | contracts/plugin-runtime-eve.ts |
| `EveSelfHostProvisioning` | interface | yes | the substrate `eve start` needs in subprocess mode | contracts/plugin-runtime-eve.ts |
| `AgentProvider` / `AgentRuntime` | interface | no (reused) | the 002/035 seam this plugin PROVIDES | core/src/agent/agent-provider.ts; 035 |
| `Output = Untrusted<OutputPayload>` | type | no (reused) | the gated result every Eve turn maps to | core/src/agent/output.ts |
| `MaterializationTarget` / `ArtifactManifest` | interface | no (reused) | the 037 contract this plugin REGISTERS against | 037 contracts |

---

## 2. Selection + run-mode (the plugin's `ever.yml`-facing config)

The whole user-facing switch is one token plus an optional `runtime.eve` block. Validated by
`contracts/plugin-runtime-eve.schema.json`.

| `ever.yml` path | Type | Default | Maps to | Notes |
|---|---|---|---|---|
| `providers.agent` | string token | — (native runtime) | FR-001 | `@ever-zero/plugin-runtime-eve` / `ever-plugin-runtime-eve` / `eve`; omit → native default (Eve never default) |
| `runtime.eve.mode` | `subprocess` \| `attach` \| `remote` | `subprocess` | FR-002, FR-008 | implicit `attach` when `EVE_BASE_URL` present |
| `runtime.eve.sandbox` | `just-bash` \| `docker` \| `microsandbox` \| `vercel` | `just-bash` | FR-010 | OSS default; `vercel` opt-in only |
| `runtime.eve.commit_generated` | boolean | `false` | FR-014 | cache-only by default; commit is a marked artifact (037 owns the pipeline) |
| `runtime.eve.eveVersion` | string | — (pinned by the plugin) | FR-016 | pre-1.0; pin, never float |
| `runtime.eve.codegen.outDir` | string | `ever.output/`-class dir | FR-014 | gitignored build cache; never under `.ever/` |
| `secrets.<name>` | string (ENV_VAR_NAME) | — | FR-009 | name → env var; values never in `ever.yml` |

### 2.1 `EveRunMode` — the three modes

| Value | Who runs Eve | `eve/client` target | Build step | Self-host substrate | Best for |
|---|---|---|---|---|---|
| `subprocess` (default) | the plugin (`eve build` + `eve start` child) | `127.0.0.1:<port>/eve/v1` | plugin runs `eve build` | plugin provisions (§7) | local dev, single-tenant self-host |
| `attach` | external operator / hosted tier | `EVE_BASE_URL` + `/eve/v1` | already built upstream | provisioned upstream | hosted multi-tenant, shared Eve |
| `remote` | external operator (explicit alias of attach) | `EVE_BASE_URL` + `/eve/v1` | already built upstream | provisioned upstream | a deliberately-named remote |

The `run` path is **identical** across modes (`eve/client` `ClientSession` over `/eve/v1`); only
`boot`/`attach`/`dispose` differ (FR-002; research Decision 6).

---

## 3. The integration mechanism — `EveServiceSupervisor`

The single owner of process + filesystem side effects (matching the manifest, §6).

| Member | Signature (illustrative) | Mode | Notes |
|---|---|---|---|
| `baseUrl` | `string` | both | the live `/eve/v1` origin (incl. `EVE_ROUTE_PREFIX` = `/eve/v1`) |
| `startOrAttach` | `() => Promise<void>` | both | supervise (`eve build` + `eve start`, wait `/eve/v1` health) or attach (probe `EVE_BASE_URL`) |
| `authHeaders` | `() => Record<string,string>` | both | `Authorization: Bearer <token>`; token VALUE resolved BY NAME (P9) |
| `stop` | `() => Promise<void>` | subprocess only | stops ONLY a child we spawned; an attached service is left running |

`EveServiceConfig` carries `mode`, `projectDir` (subprocess: the materialized `agent/` location),
`baseUrlSecretName` (attach: default `EVE_BASE_URL`), `routeTokenName`, `modelKeyName`, and the
by-name `resolveSecret(name)` accessor (FR-002, FR-009; Appendix E.4).

---

## 4. v1 — `EveAgentProvider` (the exact `AgentProvider` over a running Eve service)

`generate` is defined via `stream` so there is ONE translation path; both return
`Output = Untrusted<OutputPayload>` (the same brand the native provider produces). Invoked
**only on cache miss** (FR-003).

### 4.1 Inbound mapping — Ever Zero `Prompt`/`GenOpts` → an Eve session turn

| Ever Zero input | Eve `/eve/v1` action (via `eve/client`) | Note |
|---|---|---|
| `Prompt` (string) | session create or follow-up with the text as the turn message | `Client` / `ClientSession` |
| `StructuredPrompt.intent` | the turn message body | the ask |
| `StructuredPrompt.grounding` | turn context (grounded facts assembled by `GroundingProviderRef`) | grounding stays Ever Zero-side; never executed (P5) |
| `GenOpts.signal` | abort the in-flight turn | `AbortSignal` |
| `GenOpts.seed` / `maxTokens` / `providerOptions` | per-turn options where Eve exposes them | best-effort |
| `GenOpts.skills` / `tools` / `memory` | resolved at **materialization** (Eve slots), not per call | see §5 |

### 4.2 Outbound mapping — Eve NDJSON events → Ever Zero `Delta` / `Output`

| Eve NDJSON event (class) | Ever Zero `Delta` | Mapping |
|---|---|---|
| incremental output / partial token events | `{ kind: "partial"; patch }` | stream the partial plan patch |
| tool-call begin events (incl. built-in `bash`/`read_file`/…) | `{ kind: "tool-call"; name }` | surface the tool name (observational; P12) |
| turn-complete / final-plan event | `{ kind: "final"; output }` | the final plan → `Output` |
| step checkpoints, telemetry, housekeeping | (not emitted) | internal to Eve durability |

The final plan is wrapped into `OutputPayload { plan; schema }` and **born `Untrusted`** — never
executed, rendered, or trusted until it clears the policy gate. The per-turn `outputSchema`
constrains the Eve result so it can populate `OutputPayload.schema` (FR-006).

---

## 5. v2 — `EveRuntime` (additive over v1)

`run`/`stream` are the exact shapes of v1 `generate`/`stream` (strict subset). The SAME plugin
provides both registrations; `generate` delegates into `run`. Nothing in v1 is removed (FR-017).

| Member | Signature (illustrative) | Required? | Maps to | Notes |
|---|---|---|---|---|
| `boot` | `(ctx: RuntimeCtx) => Promise<EveRuntimeHandle>` | yes | FR-002 | subprocess: materialize → `eve build` → spawn `eve start`; attach: connect URL |
| `attach` | `(h: EveRuntimeHandle) => Promise<void>` | yes | FR-005 | wire Eve channels + schedules (bridged seams) |
| `run` | `(p, o?) => Promise<Output>` | yes | FR-003 | one render request → one Eve turn; result `Untrusted` |
| `stream` | `(p, o?) => AsyncIterable<Delta>` | yes | FR-003 | identical to v1 `stream` |
| `dispose` | `(h: EveRuntimeHandle) => Promise<void>` | yes | FR-002 | subprocess: stop the child; attach/remote: no-op |
| `sessions` | `SessionStore` | optional | FR-004 | Eve's durable conversations (survive restarts; span days) |
| `channels` | `readonly ChannelBinding[]` | optional | FR-005 | Eve's 8 channels, bridged via `ChannelProviderRef` (feeds 038) |
| `schedules` | `readonly ScheduleBinding[]` | optional | FR-006 | Eve's schedules as cron/scheduled turns |

`EveRuntimeHandle` fixes `kind: 'service'` with a populated `baseUrl` (the local origin or
`EVE_BASE_URL`) — cleanly separating Eve from in-process/loader guests (FR-002).

---

## 6. `EveCapabilityManifest` — the least-privilege envelope (P9)

Declared by the plugin, enforced by the kernel at `resolve`. Allow-list, not deny-list.

| Field | Type | Default | Scope / enforcement |
|---|---|---|---|
| `network` | `readonly string[]` | `[]` (deny-all) | model endpoint + selected MCP/OpenAPI hosts + ONLY enabled channel platforms (+ remote Eve in attach); never a blanket allow |
| `secrets` | `readonly string[]` | `[]` | by NAME: model key, `EVE_BASE_URL` (attach), `EVE_ROUTE_AUTH_*`, `CHANNEL_*`; each MUST be in `ever.yml` `secrets:` |
| `filesystem` | `readonly FsGrant[]` | repo read-only | write only the build cache (`.workflow-data` + the materialized `agent/`); NEVER the data repo |
| `sandbox` | `SandboxBackendRef` | Ever Zero `ServerSandbox` (`node:vm`) OR `runtime.eve.sandbox` | the declared backend is the only execution boundary |

Secrets are resolved by name, never inlined in `ever.yml`, and — critically — **never enter the
sandbox**: Eve's model never sees secrets, and built-in `bash`/file tools run in the app runtime
and proxy into the sandbox (FR-009).

---

## 7. `EveSelfHostProvisioning` — the substrate `eve start` needs (subprocess mode only)

In `attach`/`remote` mode these are the upstream operator's responsibility, not Ever Zero's.

| Requirement | Field | What Eve needs | Plugin provisioning (subprocess) |
|---|---|---|---|
| Durable workflow store | `workflowStoreDir` | SDK local world persists runs to disk | a writable, gitignored `.workflow-data` dir |
| Sandbox backend | `sandbox` | a real sandbox for `bash`/file tools | OSS `just-bash` (default) / `docker` / `microsandbox`; `vercel` opt-in only |
| Model credential | `modelKeyName` | the model provider key | `AI_GATEWAY_API_KEY` or a provider key, BY NAME (P9) |
| Route-auth secrets | `routeAuthSecretNames` | channel-layer `AuthFn` secret(s) | BY NAME (P9) |
| Schedules (only) | `schedulesEnabled` | cron firing on self-host | Nitro's scheduled-task runner (native — Ever Zero substrate is Nitro) |

`EveBuildOutputShape` records that `eve build` output is environment-conditional: `.eve/` always
(framework artifacts), `.output/` for default self-host (served by `eve start`), `.vercel/output`
when `VERCEL` is set (incl. Cron entries for schedules). All are build artifacts (P1), never facts
(FR-010..012; §5.4).

---

## 8. The Eve materialization target (registered against 037)

Eve's compiler expects a directory of code, so the plugin registers `EveMaterializationTarget`;
the 037 engine produces the artifacts. The plugin owns only the manifest + the `eve info`
validator slot, never a generator (FR-005..007; research Decisions 4–5).

| Eve artifact (path) | `define*` (Eve public import) | Generated from facts | 037 strategy |
|---|---|---|---|
| `agent/agent.ts` | `defineAgent` from `eve` | `ever.yml` model/runtime + assembled identity | deterministic |
| `agent/instructions.md` | `defineInstructions` (or flat md) | assembled instructions (+ recognized SOUL/RULES) | deterministic (prose) |
| `agent/tools/<n>.ts` | `defineTool` from `eve/tools` | `tools/<n>.yaml` or a tool learned in `0` chat | **AI-codegen** (typed TS) |
| `agent/channels/<n>.ts` | `defineChannel` from `eve/channels` | declared channels (root-only; opt-in) | deterministic (factory wiring) |
| `agent/connections/<n>.ts` | `defineMcpClientConnection` / `defineOpenAPIConnection` | declared MCP/OpenAPI connections | deterministic (config wiring) |
| `agent/schedules/<n>.ts` | `defineSchedule` from `eve/schedules` | `ever.yml schedule:` (root-only; opt-in) | deterministic |
| `agent/skills/<n>/SKILL.md` | `defineSkill` from `eve/skills` | `.ever/skills/<n>/SKILL.md` | **verbatim copy** (zero-translation) |

Materialization specifics Eve imposes: only `skills/` and `sandbox/workspace/**` reach the
runtime workspace (so `SKILL.md` is copied in; no `lib/` is emitted — Ever Zero has no repo code);
`channels/` and `schedules/` are **root-only** (never under `agent/subagents/<id>/`). Identity is
**path-derived** (no `name`/`id` fields), so the materializer never synthesizes identifiers.

---

## 9. State, lifecycle, and invariants

### 9.1 Lifecycle of the bound Eve plugin (across kernel phases)

| Phase | What the plugin does | Why |
|---|---|---|
| `load` | package loaded (if installed) — contributes nothing | inert until selected |
| `config` | deep-merge folds the `runtime.eve` block | provider config |
| `select` | kernel reads `providers.agent`; `apply` predicate fires | the opt-in gate |
| `resolve` | the Eve impl wins `AgentProviderRef` (singleton); manifest applied (P9) | one impl per ref |
| `server:setup` | (v2 `boot`/`attach`) materialize + `eve build` + spawn `eve start`, or attach to `EVE_BASE_URL`; health-check `/eve/v1` | service is a process |
| `[boot complete]` | bindings frozen; the service handle held by the singleton | resolved once |
| serving | `generate`/`run` drive one Eve turn — **only on cache miss** | cache-first (P4) |
| `teardown` | (v2 `dispose`) stop the supervised child / close the client | clean shutdown |

```
select -> resolve -> boot(+materialize+eve build+eve start | attach) -> attach -> [boot complete]
        -> serving -> (teardown) dispose
                |
   one render request -> one Eve turn via eve/client, ONLY on cache miss (P4)
```

### 9.2 Invariants (validation rules)

| # | Invariant | Enforced by |
|---|---|---|
| INV-1 | every Eve turn result is born `Untrusted<Output>`; must clear the policy gate before project/execute | `Untrusted<T>` brand (core/src/agent/output.ts); P6 |
| INV-2 | Eve is driven ONLY through `eve/client` / `/eve/v1` — never hand-rolled, vendored, or via internals | the official-SDK + modularity rules; LOAD-BEARING INVARIANT |
| INV-3 | the `agent/` tree is a 037 build artifact, never a fact; cached outside `.ever/`; committed only if marked | 037 pipeline; P1 / FR-013 |
| INV-4 | one Ever Zero render request maps to exactly one Eve turn (cache-first) | runtime/src/handle.ts (`if (!ctx.hit)`); P4 / FR-007 |
| INV-5 | the plugin is INERT unless `ever.yml` selects its token (opt-in only; never a default) | `apply` predicate; FR-015 / OSS-only |
| INV-6 | every secret name the manifest needs appears in `ever.yml` `secrets:`; values never inlined; never enter the sandbox | resolve-phase cross-check; P9 / FR-009 |
| INV-7 | OSS sandbox default (`just-bash`); the commercial `vercel` backend only when explicitly selected | `runtime.eve.sandbox`; FR-010 / NFR-004 |
| INV-8 | a supervised child is owned (boot/dispose); an attached service is NEVER stopped | `EveServiceSupervisor.stop`; FR-002 |
| INV-9 | the eval-gate validator is `eve info` via Eve's public CLI — never reimplemented | 037 L2 slot; FR-006 / NFR-005 |
| INV-10 | a v1 `AgentProvider` is a strict subset of a v2 `AgentRuntime` (no removal) | identical `run`/`generate` shapes; FR-017 |

---

## 10. Relationships to neighbouring features (no overlap)

| Related feature | Relationship | Boundary |
|---|---|---|
| `035-runtime-provider` (`AgentRuntimeRef`) | this plugin PROVIDES the seam (`kind: 'service'`) | 035 mints the seam; 043 is the first guest impl |
| `037-generation-layer` (`MaterializationProviderRef`) | this plugin REGISTERS the Eve target | 037 owns the pipeline/cache/eval-gate; 043 supplies the manifest + `eve info` slot |
| `038-channels` (`ChannelProviderRef`) | this plugin bridges Eve's 8 channels inbound | 038 builds native channels; 043 registers the bridge (feeds Phase 4) |
| `036-agent-layout-recognition` (`ProjectLayoutRef`) | recognizes Eve's `agent/` tree as a layout | always-on core; 043 relies on the resolved layout, never moves files |
| `AgentProviderRef` / policy gate (existing) | the v1 facet / the trust boundary | reused as built; 043 maps every result to `Untrusted<Output>` |

(Neighbouring feature numbers are proposed; the exact integers are assigned at authoring time.)
