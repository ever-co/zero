# Data Model: Runtime Provider seam (`AgentRuntimeRef`)

**Spec**: ./spec.md · **Contracts**: ./contracts/runtime-provider.ts ·
./contracts/runtime-provider.schema.json

> Scope: the entities, types, and `ever.yml` config shapes this feature introduces for the
> native runtime seam `AgentRuntimeRef`/`RuntimeProviderRef` (canonical token `ever.runtime`,
> type `RuntimeProvider`). All types are illustrative and native-phrased (no product names).
> Reused, already-real types (`AgentProvider`, `Output`, `Prompt`, `Untrusted<T>`,
> `ProviderRef<T>`) are listed only where a new type composes with them; they are NOT introduced
> here. This feature **mints the seam only** — the generation engine, sandbox-host selection, and
> native channels are sibling features (CON-002) and do not appear in this model.

---

## 1. Entity overview

| Entity | Kind | Introduced by 035? | Purpose | Defined in |
|---|---|---|---|---|
| `RuntimeProvider` (`AgentRuntime`) | interface | yes | the PRIMARY runtime seam: lifecycle + `requestFacet()` + optional sessions/channels/schedules + capabilities | contracts/runtime-provider.ts |
| `RuntimeHandle` | interface | yes | a booted engine handle; `kind` discriminates the integration mechanism | contracts/runtime-provider.ts |
| `RuntimeCtx` | interface | yes | boot-time context (merged options, by-name secret accessor, trace sink) | contracts/runtime-provider.ts |
| `RuntimeCapabilities` | interface | yes | honest provides/not-provided descriptor (request always; rest optional) | contracts/runtime-provider.ts |
| `CapabilityState` | union | yes | one facet's honest state: `{provided:true,...}` or `{provided:false,...}` | contracts/runtime-provider.ts |
| `SessionFacet` / `Session` | interface | yes | optional durable conversations (`open`/`resume`/`close`, `durable: boolean`) | contracts/runtime-provider.ts |
| `ChannelFacet` / `ChannelDescriptor` | interface | yes | optional inbound messaging a runtime exposes/bridges | contracts/runtime-provider.ts |
| `ScheduleFacet` / `ScheduleDescriptor` | interface | yes | optional time-triggered work | contracts/runtime-provider.ts |
| `RequiredArtifactsManifest` / `RequiredArtifact` | interface | yes | a code-shaped runtime's artifact declaration (hand-off only) | contracts/runtime-provider.ts |
| `RuntimeArtifactStatus` | union | yes | typed `satisfied` / `pending` / `not-applicable` status | contracts/runtime-provider.ts |
| `RuntimeSelection` | interface | yes | the `ever.yml` `runtime:` token + optional options block | contracts/runtime-provider.ts |
| `RuntimeNeeds` / `FsGrant` | interface | yes | least-privilege resource declaration (network/secrets/filesystem) | contracts/runtime-provider.ts |
| `AgentRuntimeRef` / `RuntimeProviderRef` | token | yes | the phantom-typed provider token (`ever.runtime`) | contracts/runtime-provider.ts |
| `AgentProvider` | interface | no (reused) | the request-path FACET (`generate`/`stream`), obtained via `requestFacet()` | core/src/agent/agent-provider.ts |
| `Output = Untrusted<OutputPayload>` | type | no (reused) | the gated result the facet returns | core/src/agent/output.ts |

---

## 2. `RuntimeProvider` — the primary seam

The central entity (FR-001). It owns a lifecycle, yields the request-path facet, and may expose
optional, honest facets. The request-path facet IS the existing `AgentProvider` — for the native
runtime, `requestFacet()` returns the default `AgentProvider` (007) unchanged (the load-bearing
invariant; FR-002, NFR-001).

| Member | Signature (illustrative) | Required? | Maps to | Notes |
|---|---|---|---|---|
| `capabilities` | `RuntimeCapabilities` | yes | FR-013 | honest record of what this runtime provides |
| `boot` | `(ctx: RuntimeCtx) => Promise<RuntimeHandle>` | yes | FR-009 | start/connect engine at boot/`server:setup` |
| `attach` | `(h: RuntimeHandle) => Promise<void>` | yes | FR-006, FR-007, FR-009 | wire optional facets onto the handle |
| `teardown` | `(h: RuntimeHandle) => Promise<void>` | yes | FR-009, NFR-008 | idempotent; safe to call once |
| `requestFacet` | `(h: RuntimeHandle) => AgentProvider` | yes | FR-002, FR-003 | the per-turn `generate`/`stream` capability; native returns 007 unchanged |
| `sessions` | `SessionFacet` | optional | FR-005 | present iff `capabilities.sessions.provided` |
| `channels` | `ChannelFacet` | optional | FR-006 | present iff `capabilities.channels.provided` |
| `schedules` | `ScheduleFacet` | optional | FR-007 | present iff `capabilities.schedules.provided` |
| `requiredArtifacts` | `(target) => RequiredArtifactsManifest` | optional | FR-008, CON-002 | a code-shaped runtime's manifest (hand-off only) |

`AgentRuntime` is a type alias of `RuntimeProvider`. A plugin may provide either a bound instance
or a factory `(ctx) => RuntimeProvider`, resolved by the kernel.

---

## 3. `RuntimeHandle` — the booted-engine discriminant

`kind` is the generic discriminant for the integration mechanism (no product names; FR-009).

| Field | Type | Set when | Meaning |
|---|---|---|---|
| `kind` | `'in-process' \| 'service' \| 'loader'` | always | the integration mechanism |
| `baseUrl` | `string` (optional) | `kind === 'service'` | the base URL the host drives |

| `kind` value | Engine shape (generic) | `baseUrl`? |
|---|---|---|
| `in-process` | runs inside this Node process | no |
| `service` | a separate HTTP service driven over a URL | yes |
| `loader` | assembles one prompt from files, calls a model in-process | no |

---

## 4. `RuntimeCtx` — boot-time context

Passed to `boot`. Carries merged runtime options + a by-name secret accessor (P9), so a value
never appears in `ever.yml`.

| Field | Type | Source | Notes |
|---|---|---|---|
| `options` | `Record<string, unknown>` | the `runtime:` options block (deep-merged) | runtime-scoped; runtime validates its own keys (FR-016) |
| `secret(name)` | `(name: string) => string \| undefined` | secrets provider via env | P9: by NAME; blank = absent (NFR-002); never echoed |
| `trace` | `SpanSink` (optional) | kernel observability | the runtime contributes structural spans (FR-012) |

---

## 5. `RuntimeCapabilities` — the honest descriptor (FR-013)

Request-path is always provided; the other three facets are optional and report provided /
not-provided honestly. Validated by `$defs.runtimeCapabilities` in the schema.

| Field | Type | Notes |
|---|---|---|
| `request` | `true` (const) | every runtime exposes the request-path facet |
| `sessions` | `CapabilityState` | durable conversations |
| `channels` | `CapabilityState` | inbound messaging |
| `schedules` | `CapabilityState` | time-triggered work |

`CapabilityState` (union):

| Variant | Shape | Meaning |
|---|---|---|
| provided | `{ provided: true; detail?: Record<string,unknown> }` | the facet is available, with optional detail |
| not provided | `{ provided: false; reason?: string }` | typed "not provided" — never faked, never undefined |

> **Honest-seams rule.** An unsupported facet (e.g. channels on a request-only runtime) MUST
> surface as `{ provided: false }`, not a thrown error or a silent no-op (FR-013; edge case
> "unsupported capability"). The native runtime today reports `sessions/channels/schedules` all
> `{ provided: false }`.

---

## 6. Session / channel / schedule facets (optional)

### 6.1 `SessionFacet` / `Session` (FR-005)

| Type | Member/Field | Signature/Type | Notes |
|---|---|---|---|
| `SessionFacet` | `openSession` | `(h, id?) => Promise<Session>` | open or create a session |
| `SessionFacet` | `resumeSession` | `(h, id) => Promise<Session>` | resume a durable session |
| `SessionFacet` | `closeSession` | `(s) => Promise<void>` | end the session |
| `Session` | `id` | `string` | session identity |
| `Session` | `durable` | `boolean` | declared durability (survives restarts) |
| `Session` | `facet` | `AgentProvider` | per-turn `generate`/`stream` rides inside the session |

Resume-token semantics, idempotency of interrupted work, and session ownership/ACL are the
runtime's concern, not the seam's (NFR-008; CL-2). The seam only requires the `durable`
declaration + create/resume/close handles.

### 6.2 `ChannelFacet` / `ChannelDescriptor` (FR-006)

| Type | Member/Field | Type | Notes |
|---|---|---|---|
| `ChannelFacet` | `list()` | `() => readonly ChannelDescriptor[]` | the channels this runtime exposes |
| `ChannelDescriptor` | `name` | `string` | channel identifier (generic, e.g. `'webhook'`) |
| `ChannelDescriptor` | `verbs` | `readonly InboundVerb[]` | inbound verbs accepted |

`InboundVerb`: `'GET' \| 'POST' \| 'PUT' \| 'PATCH' \| 'DELETE' \| 'WS'`. Channels bridge onto
Ever Zero's native channel seam where it exists; until then a runtime may serve them through this facet
(CL-4). The native runtime exposes none today.

### 6.3 `ScheduleFacet` / `ScheduleDescriptor` (FR-007)

| Type | Member/Field | Type | Notes |
|---|---|---|---|
| `ScheduleFacet` | `list()` | `() => readonly ScheduleDescriptor[]` | the schedules this runtime exposes |
| `ScheduleDescriptor` | `name` | `string` | schedule identifier |
| `ScheduleDescriptor` | `cron` | `string` | cron expression or named cadence |

---

## 7. Materialization hand-off (FR-008, CON-002) — no generation here

A code-shaped runtime declares what it needs; the materialization layer (sibling feature)
produces it. This feature defines ONLY the hand-off shapes and a typed pending status.

### 7.1 `RequiredArtifactsManifest` / `RequiredArtifact`

| Type | Field | Type | Notes |
|---|---|---|---|
| `RequiredArtifactsManifest` | `target` | `ArtifactTarget` | the target these artifacts are for |
| `RequiredArtifactsManifest` | `artifacts` | `readonly RequiredArtifact[]` | what must be produced |
| `RequiredArtifact` | `path` | `string` | where the runtime expects it |
| `RequiredArtifact` | `kind` | `'agent' \| 'tool' \| 'channel' \| 'export'` | artifact category |

### 7.2 `RuntimeArtifactStatus` (typed status)

| Variant | Shape | Meaning |
|---|---|---|
| satisfied | `{ state: 'satisfied' }` | the materialization layer produced what is needed |
| pending | `{ state: 'pending'; target; missing: string[] }` | materialization not enabled — which artifacts, which target |
| not-applicable | `{ state: 'not-applicable' }` | a facts-shaped runtime needs no code |

> **P1 holds.** A code-shaped runtime never forces code into the data repo: when materialization
> is off, the seam reports `pending` (it does NOT fabricate artifacts), and any generated artifact
> is a build artifact, never a fact (FR-008; edge case "needs code but materialization off").

---

## 8. Runtime selection + least-privilege config

### 8.1 `RuntimeSelection` (FR-016)

The declarative `ever.yml` `runtime:` shape, validated by the schema. Reaches the kernel through
the existing declarative-selection waterfall — the kernel never opens `ever.yml` itself.

| Field | Type | Notes |
|---|---|---|
| `token` | `string` | matched as `@ever-zero/plugin-runtime-<x>` / `ever-plugin-runtime-<x>` / `<x>` |
| `options` | `Record<string, unknown>` (optional) | runtime-scoped options threaded at boot |

### 8.2 `RuntimeNeeds` / `FsGrant` (FR-011, P9)

Declared by a runtime plugin; the kernel grants only these (allow-list, default empty).

| Field | Type | Default | Enforcement |
|---|---|---|---|
| `network` | `readonly string[]` | `[]` (deny-all) | egress outside the list is denied |
| `secrets` | `readonly string[]` | `[]` | each NAME resolved by name; must be in `ever.yml` `secrets:` |
| `filesystem` | `readonly FsGrant[]` | repo read-only | writes outside an `rw` grant are rejected |

`FsGrant` = `{ path: string; mode: 'ro' \| 'rw' }`.

---

## 9. Config shapes added to `ever.yml`

Validated by `contracts/runtime-provider.schema.json`. All keys optional; omit `runtime:` and the
native runtime resolves (the OSS default, FR-010).

| `ever.yml` path | Type | Default | Maps to | Notes |
|---|---|---|---|---|
| `runtime` (string form) | string (token) | — (native runtime) | FR-001, FR-016 | shorthand: token only; winner-take-all per ref |
| `runtime` (object form) | `{ token, options? }` | — | FR-016 | token + optional runtime-scoped options |
| `runtime.options.*` | object | `{}` | FR-016 | runtime-defined; the seam mandates no keys |
| `secrets.<name>` | string (`ENV_VAR_NAME`) | — | FR-011 | name → env var name; values never in `ever.yml` |

### 9.1 Native default (the OSS baseline — needs none of the above)

```yaml
# ever.yml — native Ever Zero runtime; `runtime:` omitted -> native runtime resolves.
brand:
  voice: concise, candid
```

### 9.2 Selected runtime, shorthand (illustrative; generic token `acme`)

```yaml
# ever.yml — token-only selection.
runtime: acme
```

### 9.3 Selected runtime with options + a named secret (P9)

```yaml
# ever.yml — object form with a runtime-scoped options block; secret by NAME.
runtime:
  token: acme
  options:
    mode: in-process          # runtime-defined option; the seam mandates nothing
secrets:
  anthropic: ANTHROPIC_API_KEY   # NAME only; value lives in the host secret store
```

---

## 10. State, lifecycle, and invariants

### 10.1 Lifecycle states of the active runtime

| State | Entered at phase | Transition |
|---|---|---|
| selected | `select` (reads the `runtime:` token) | → resolved |
| resolved | `resolve` (once at boot; native default if no token; conflict/missing ⇒ clear error) | → booted |
| booted | boot/`server:setup` (`boot` returns a `RuntimeHandle`) | → attached |
| attached | post-boot (`attach` wires optional facets) | → serving |
| serving | after boot completes (frozen) | request path obtains `requestFacet()`; reached on cache miss |
| torn down | `teardown` (idempotent) | terminal |

```
select -> resolve(once) -> boot -> attach -> [serving] -> teardown
                                                |
                                  request pipeline calls requestFacet();
                                  the facet (generate/stream) runs the turn
```

### 10.2 Invariants (validation rules)

| # | Invariant | Enforced by |
|---|---|---|
| INV-1 | exactly one runtime wins per environment (winner-take-all per ref) | `ProviderRef<T>` single-impl resolution; FR-010 |
| INV-2 | the native runtime is the DEFAULT when no `runtime:` is selected | kernel resolve; FR-010, NFR-004 |
| INV-3 | the runtime is resolved ONCE at boot; the request path never re-decides it | kernel/src/lifecycle/phases.ts; FR-009, §75.3 |
| INV-4 | `requestFacet()` returns an `AgentProvider`; for native it is 007 unchanged (byte-identical hot path) | FR-002, FR-003, NFR-001 |
| INV-5 | render `Output` stays `Untrusted` until the §58 gate clears it | `Untrusted<T>` brand (core/src/agent/output.ts); FR-014, P6 |
| INV-6 | capabilities are honest — unsupported facet ⇒ typed "not provided" | `RuntimeCapabilities`; FR-013 |
| INV-7 | a selected-but-missing runtime fails loud; no silent fallback to native | kernel resolve; FR-004, CL-3 |
| INV-8 | secrets are by name, least privilege; blank = absent; none in `ever.yml` | `RuntimeNeeds` + secrets map; FR-011, NFR-002 |
| INV-9 | a code-shaped runtime reports `pending` rather than forcing code into the repo | `RuntimeArtifactStatus`; FR-008, P1 |
| INV-10 | additive — no existing seam/token removed; v1 `AgentProvider`-only plugins still work | FR-015 |

---

## 11. Relationships to neighbouring features (no overlap)

| Related feature | Relationship | Boundary |
|---|---|---|
| `002-core-contracts` / `007-provider-ai-sdk` (`AgentProvider`) | the request-path FACET of a runtime | 035 re-frames it as a facet via `requestFacet()`; the contract + default adapter are unchanged |
| `001-plugin-kernel` | token minting, selection, lifecycle, least-privilege `needs` | 035 mints `ever.runtime`; the kernel resolves it once at boot |
| `003-runtime-lifecycle` | the consumption point (`route → ground → constrain → project`) | obtains `requestFacet()` from the active runtime; does not know which runtime produced it |
| `016-policy-gate` | clears `Untrusted` output | 035 keeps output `Untrusted`; the gate is owned by 016 |
| materialization (`MaterializationProviderRef`, sibling) | produces a code-shaped runtime's artifacts | 035 defines only the manifest + pending status; generation/cache/eval-gate are the sibling's |
| `ProjectLayoutRef` (sibling) | resolves where facts live | 035 consumes a resolved layout; it does not own layout detection |
| `ChannelProviderRef` (sibling) | native inbound messaging | 035 lets a runtime expose/bridge channels; native channels are the sibling's |

(Sibling feature numbers are proposed; the exact integers are assigned at authoring time.)
