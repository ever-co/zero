# Implementation Plan: Ever Zero client SDK

**Spec**: ./spec.md · **Repo**: ever

> Scope: a new, additive foundation package **`@ever-zero/client`** — a small, dependency-light,
> fully-typed TypeScript client that drives a *running* Ever Zero deployment by base URL +
> credential-by-name: sessions, turns, streaming, and typed responses negotiated across the
> four bi-modal surfaces (`html`/`markdown`/`json`/`mcp`). It is a **consumption** surface
> over the surfaces a deployment already serves — the REST/JSON projection (`@ever-zero/proto-rest`,
> 009), the Markdown/`llms.txt` projection (`@ever-zero/llms-txt`, 009/018), and the MCP server
> (`@ever-zero/proto-mcp`, 009/025) — and it consumes (never redefines) the `Output`/`Delta`/audience
> shapes from `@ever-zero/core` (002/018) and the error/honesty discipline of the policy gate (016).
> **Out of scope:** any server-side seam — the richer runtime seam (`AgentRuntimeRef`), `MaterializationProviderRef`, `ProjectLayoutRef`, and the inbound
> `ChannelProviderRef`; framework UI bindings; `0` CLI verbs; multi-language ports (P12-deferred).
> the design (ship the client SDK now). Everything traces to the design (seams / bi-modal projection / client-SDK workstream)
> and the Constitution; nothing is invented.

## Technical Context

| Concern | Choice | WHY |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24**, pure ESM (`"type": "module"`, NodeNext, explicit `.js` import specifiers) | Constitution Principle 12 (TS first; one spec across languages). Matches the repo substrate (root `tsconfig.base.json`, ES2023/NodeNext, ESM everywhere). The single spec a later Python/Rust port mirrors without forking (NFR-002). |
| Transport | **Platform `fetch` + WHATWG streams only** (no HTTP-client dependency) | FR-016 / NFR-007: usable from Node ≥ 24 and browser/edge with zero heavyweight runtime dep; OSS-only, transport-only. Keeps `@ever-zero/client` install-light for embedding. |
| Surface targeted | The surfaces a deployment **already** mounts: REST/JSON (`@ever-zero/proto-rest`), Markdown/`llms.txt` (`@ever-zero/llms-txt`), MCP (`@ever-zero/proto-mcp`) over stable URLs | FR-013 / CON-002: no new server-side seam; the SDK is a client of existing projections (Principle 7, Principle 11). Endpoints/format pinned in Phase 0 against the 009/025 served contracts. |
| Audience model | A `'html' \| 'markdown' \| 'json' \| 'mcp'` union, one per turn, deployment default when omitted | FR-005 / NFR-001: the four bi-modal projections of the one `Output` plan (Principle 7). The SDK negotiates; it never invents a fifth representation. |
| Result typing | `TurnResult` discriminated by `audience`; the `json` payload is the structured plan as **inert untrusted data** | FR-006/FR-011 / NFR-004: same kind of plan the deployment projects to any consumer; never executed, never presented as gate-cleared (Principle 6). |
| Streaming | Async-iterable of typed `StreamEvent`s terminating in exactly one terminal event; `AbortSignal` cancellation; distinct abort termination | FR-008/FR-009/FR-015: the consuming mirror of `@ever-zero/core`'s `Delta` (`partial`/`tool-call`/`final`) + `GenOpts.signal` abort discipline — **consumed, not redefined**. |
| Errors | A typed `EverClientError` with a stable machine-readable `kind` + the deployment's reported reason | FR-010/FR-012 / NFR-003: surfaces the deployment's actual answer/error; never an opaque transport error or fabricated success (Principle 5). |
| Auth | Credential **by name** (`AuthDescriptor { secretName, scheme? }`); resolved at request time; never stored raw in client config | FR-002 / NFR-005: secrets by name, least privilege (Principle 9). The secrets-resolution mechanism itself is the auth seam's job — consumed, not implemented. |
| Dependency posture | `@ever-zero/core` for **types only**; **no** model SDK, agent framework, or AI gateway | CON-001 / NFR-002/NFR-005: a thin consumption client, not an agent framework; no vendor edge; Ever Zero stays out of agent-orchestration scope (Principle 12). |
| Schema/validation | Boundary validation of inbound payloads via the repo's Standard-Schema posture (the `@ever-zero/core` `Output`/audience shapes as types) | NFR-003/NFR-004: validate untrusted inbound data at the SDK boundary before handing typed values to the caller; no Ever Zero-only schema invented (Principle 7). |
| Testing | **Vitest** — contract tests over the public surface (`createClient`/session/turn/stream/error/Audience), a deterministic in-memory fake deployment (per-audience), stream-ordering + distinct-abort, typed-error mapping, and a no-vendor-dependency guard. **Creds-free, no network, no model key.** | Repo standard (vitest everywhere; CLAUDE.md "tests must never require live credentials"). The fake deployment makes the four-audience contract and stream/abort assertions deterministic offline. |
| Performance & constraints | Zero heavyweight deps; lazy per-request credential resolution; streaming back-pressure via native async iteration; the package declares its host(s) + named secret under least privilege | FR-016 / NFR-005/NFR-007: install-light, OSS-only, secrets-by-name; no commercial default endpoint. |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace) — imported as **types only**: the `Output`/`PlanNode`/`Delta` shapes and the `Untrusted<>` brand the SDK mirrors on the consuming side, plus the audience vocabulary, so the SDK's `TurnResult`/`StreamEvent` stay structurally aligned with what the deployment serves and never fork the contract (Principle 7/12; 002/004/018).
- Platform `fetch` + WHATWG `ReadableStream`/`TextDecoderStream` (no package) — the only transport; keeps the client usable in Node ≥ 24, browsers, and edge runtimes with no heavyweight runtime dependency (FR-016; NFR-007).
- The repo's shared TS config (`@ever-zero/typescript-config` / root `tsconfig.base.json`) — strict ESM/NodeNext build settings, consistent with every package.
- A Standard-Schema-compatible validator (already in the stack via `@standard-schema/spec`, used by `@ever-zero/core`) — to validate untrusted inbound payloads at the SDK boundary (NFR-003/NFR-004). No new schema vendor is introduced.

This feature deliberately does **not** depend on: any model vendor or AI gateway (it is a consumption client, not an Agent — Principle 2/12); any agent framework (no orchestration scope — Principle 12); the policy-gate implementation (it never executes a plan — Principle 6); or a server-side runtime/protocol package as a *runtime* dependency (it speaks their served HTTP surfaces over stable URLs — FR-013).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **NA (supportive)** | The SDK is a published library, not part of a site's data repo. It puts no code into anyone's data repo and reads only what a deployment serves; it strengthens the facts-never-code model by letting consumers embed a deployment without authoring app code. |
| 2 | Agent is the request handler | **PASS (boundary)** | The SDK is a *client* of a deployment whose Agent already handles requests; it carries no model and runs no generation. It exposes sessions/turns/streaming as the consuming side of the Agent's request path — it does not become or replace the handler (Principle 12 scope). FR-004, NFR-002. |
| 3 | Probabilistic planning, deterministic output | **PASS** | The SDK returns the deterministic, already-projected `Output` for an intent and never re-plans; for the same input it deterministically negotiates the same audience and surfaces the same kind of result. Its own tests are deterministic over a fake deployment (no model). FR-006, NFR-001. |
| 4 | Cache-first | **PASS (boundary)** | The SDK never bypasses the deployment's cache-first pipeline — it requests over the public surface, so cache hits happen server-side as normal; it MAY surface a deployment-reported cache-hit flag but adds no client cache that could serve stale or diverging results. FR-013, NFR-006. |
| 5 | No hallucinated facts — grounded | **PASS** | The SDK surfaces the deployment's actual answer or its actual typed error and never fabricates a success, an empty result, or a silent fallback to another surface; a missing audience/capability is reported honestly. FR-010, FR-012, NFR-003. |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | Everything returned is inert untrusted data; the SDK never executes a returned plan/script/instruction, never simulates or bypasses the policy gate, and introduces no iframe. Clearing-to-run stays the deployment's job. FR-011, NFR-004. |
| 7 | One source, every audience | **PASS** | The SDK's whole purpose: negotiate the four bi-modal projections (`html`/`markdown`/`json`/`mcp`) of the *same* underlying plan, and keep the human and agent surfaces from drifting into separately authored artifacts. No fifth, SDK-only representation. FR-005, FR-006, FR-007, NFR-001. |
| 8 | Everything swappable except the fixed substrate | **PASS (boundary)** | The SDK adds no provider/seam to swap and hard-wires no vendor: transport is the platform `fetch`, auth is by-name (the secrets seam stays swappable), and the surfaces it consumes are the deployment's swappable protocol plugins. It depends on `@ever-zero/core` types only — no vendor edge enters the client. CON-001, NFR-005. |
| 9 | Plugins install at runtime, least privilege, secrets by name | **PASS** | The package declares the network host(s) it reaches and the credential it needs **by name** under least privilege; it never stores or serializes a raw secret and embeds no default third-party endpoint. FR-002, NFR-005. |
| 10 | Self-improvement = reviewable, reversible commits | **NA** | The SDK does not self-improve or write back to a data repo; it is a read/drive client. Any consumer-side eval/telemetry is out of scope and owned elsewhere (013). |
| 11 | Stable, crawlable URLs | **PASS** | The SDK addresses a deployment through its stable, addressable URL space and depends on no private/unstable internal route; a turn against a stable URL stays valid across deployments of the same site. FR-013, NFR-006. |
| 12 | TypeScript first; one spec across languages | **PASS** | Ships a single fully-typed TS surface (`contracts/client-sdk.ts`) a later port mirrors without forking; explicitly stays out of agent-orchestration scope (no planning loop / tool execution / multi-agent coordination in the client). FR-014, NFR-002. |

**Violations / gates:** none. The four `NA`/boundary rows are honest scope statements, not waived requirements: Principle 1 and 10 do not apply to a consumption library that touches no data repo; Principles 2/4/8 are marked **PASS (boundary)** because the SDK sits on the consuming side of those server-side concerns and is constrained never to subvert them (no client handler, no client cache that diverges, no vendor edge). The genuine open questions (capability probe, unknown-session behavior, mid-turn stream resume, credential resolution timing, audience-validation, session concurrency, and the exact served endpoints) are `[NEEDS CLARIFICATION]` items routed to Phase 0 / Governance — clarifications, not constitutional conflicts. See Complexity & Risks.

## Project Structure

Real paths this feature creates/touches in the `ever` monorepo. The SDK is a **new foundation package** under `packages/` (peer to `@ever-zero/core`/`@ever-zero/runtime`), additive: no existing package, plugin, or app is modified to ship it. It imports `@ever-zero/core` **types only** and speaks the HTTP surfaces the protocol plugins already mount.

```
packages/
  client/                                  # NEW — @ever-zero/client (the consumption SDK; CON-001)
    package.json                           #   name "@ever-zero/client", type module, ESM, Node>=24,
                                           #     publishConfig.access "restricted"; dep: @ever-zero/core (types only);
                                           #     scripts build/typecheck/test (uniform with the repo)
    tsconfig.json                          #   extends the workspace base; rootDir src; composite
    README.md                              #   role + public surface + creds-free quickstart (every pkg has a README)
    src/
      index.ts                             #   the SOLE public barrel — re-exports exactly the contract surface (FR-014)
      client.ts                            #   createClient(...) + EverClient (baseUrl, auth-by-name, defaults, session factory) — FR-001/002/003
      session.ts                           #   EverSession (stable id, new/resume, turn(), stream()) — FR-003/004
      turn.ts                              #   turn() request → TurnResult; audience negotiation + default — FR-004/005/006
      stream.ts                            #   stream() async-iterable of StreamEvent; one terminal event; AbortSignal abort — FR-008/009/015
      audience.ts                          #   the Audience union + per-audience payload typing (html/markdown/json/mcp) — FR-005, NFR-001
      result.ts                            #   TurnResult / StreamEvent types; json payload as inert Untrusted<> plan — FR-006/011, NFR-004
      errors.ts                            #   EverClientError + the stable `kind` taxonomy; transport→typed mapping — FR-010/012, NFR-003
      auth.ts                              #   AuthDescriptor (secretName, scheme?) + by-name resolution hook — FR-002, NFR-005
      transport.ts                         #   the fetch/stream transport (platform fetch + WHATWG streams; per-call options/timeout) — FR-013/015/016, NFR-006/007
      validate.ts                          #   boundary validation of inbound payloads (Standard-Schema posture; inert) — NFR-003/004
    test/
      public-surface.test.ts               #   asserts index.ts exports EXACTLY the contract surface, nothing more — FR-014
      create-client.test.ts                #   createClient binds baseUrl + resolves credential by name; no raw secret in config — FR-001/002, NFR-005
      session.test.ts                      #   new vs resume-by-id addresses the same conversation — FR-003
      turn-audience.test.ts                #   per-audience turn (html/markdown/json/mcp) + default; same-plan bi-modal check — FR-005/006/007, NFR-001
      stream.test.ts                       #   ordered events, exactly one terminal event, distinct abort via AbortSignal — FR-008/009/015
      errors.test.ts                       #   structured deployment errors → typed kind; missing audience → honest error; no fabricated success — FR-010/012, NFR-003
      inert-untrusted.test.ts              #   returned json plan is inert Untrusted<> and never executed by the SDK — FR-011, NFR-004
      no-vendor.test.ts                    #   guard: no model SDK / agent framework / AI gateway in the dependency graph — NFR-002/005, P12
      fakes/
        fake-deployment.ts                 #   deterministic in-memory four-audience deployment (creds-free; no network/model)

docs/specs/040-client-sdk/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    client-sdk.ts                          # THE public client surface (FR-014) — illustrative TS: createClient, EverClient,
                                           #   EverSession, Turn options, TurnResult, StreamEvent, Audience, EverClientError, AuthDescriptor
    client-sdk.schema.json                 # JSON Schema for the wire-facing turn request/result + error envelope the SDK validates (NFR-003/004)
```

Notes:
- `packages/client/` is a **foundation** package (peer to `@ever-zero/core`/`@ever-zero/runtime`/`@ever-zero/kernel`/`@ever-zero/plugin`), NOT a `packages/plugins/*` plugin — it provides no `ProviderRef` and registers no `ExtensionPoint`. It is a consumption library, so it deliberately sits outside the plugin mechanism (Principle 8 boundary).
- The SDK imports `@ever-zero/core` **types only** (the `Output`/`Delta`/`Untrusted<>`/audience shapes). It does **not** import `@ever-zero/runtime`, `@ever-zero/kernel`, or any protocol plugin as a runtime dependency — it speaks those plugins' *served HTTP surfaces* over stable URLs (FR-013), so the dependency edge is the wire, not the package graph.
- The contract `contracts/client-sdk.ts` is the **public client surface** named in the feature scope; per the repo convention that "spec contracts are vendored, not imported" (CLAUDE.md), the package's own public types live in `src/` and are kept byte-aligned with the contract — when the contract changes, both the spec contract and the `src/` surface change together.
- No existing file is edited to ship the SDK. A thin `0` CLI affordance that *uses* the SDK, frontend framework bindings, and the platform/hosted-console consuming it are **separate, later, additive** workstreams — listed in tasks Phase E only as follow-up stubs, not implemented here.

## Phase 0 — Research → `research.md`

Decisions to lock before design (each written **Decision / Rationale / Alternatives considered**, citing Part / Constitution principle; genuine gaps marked `[NEEDS CLARIFICATION]`):

1. **Served endpoints & wire format.** Pin the exact session/turn/streaming endpoints and payload shapes the SDK targets against the *already-served* contracts of `@ever-zero/proto-rest` (009), `@ever-zero/llms-txt` (009/018), and `@ever-zero/proto-mcp` (009/025) — the SDK must not assume a route a deployment does not expose. Decision: consume the served surfaces; record any gap (e.g. no session endpoint on a given surface) as a `[NEEDS CLARIFICATION]` rather than inventing a route.
2. **Audience negotiation mechanism.** How the SDK selects `html`/`markdown`/`json`/`mcp` over those surfaces (content negotiation header vs. surface-specific path vs. parameter) and what the deployment default is. Decision: negotiate, never invent a fifth representation (Principle 7; NFR-001).
3. **Streaming transport.** Map the deployment's incremental stream (the served projection of the `Delta` `partial`/`tool-call`/`final` sequence) onto a typed async-iterable terminating in exactly one terminal event, with distinct abort. Decision: consume the `Delta` discipline; do not redefine it (FR-008/009).
4. **Session model on the wire.** How a session id is created/resumed across the served surfaces and what "resume" guarantees; the unknown/forbidden-session and concurrency questions. `[NEEDS CLARIFICATION]` for unknown-session behavior and intra-session concurrency.
5. **Credential-by-name resolution.** When/where the named credential resolves (fail-fast at `createClient` vs. lazy at first request), the descriptor shape, and that no raw secret is ever stored/serialized (Principle 9). `[NEEDS CLARIFICATION]` for resolution timing and unauthenticated-client allowance.
6. **Error taxonomy.** The stable `kind` set (`auth-rejected`/`gate-refused`/`intent-unresolved`/`audience-unavailable`/`not-found`/`aborted`/`transport`) and how each maps from a deployment's structured error vs. a transport failure — never an opaque error standing in for the real reason (Principle 5).
7. **Capability discovery.** Whether to ship `client.capabilities()` (probe which audiences/surfaces a deployment mounts) or only surface absence per-turn. `[NEEDS CLARIFICATION]`.
8. **Mid-turn stream durability.** Whether to expose a resume-from-offset replay handle for a dropped stream or surface a typed interrupted-stream error (durability is a deployment property). `[NEEDS CLARIFICATION]`.
9. **Runtime portability & deps.** Confirm platform `fetch` + WHATWG streams suffice on Node ≥ 24 + browser/edge with zero heavyweight runtime dep; confirm OSS-only, transport-only posture (no commercial default endpoint) (FR-016; NFR-007).

## Phase 1 — Design

- **`data-model.md`** — the entities of the spec as TS-ish interfaces: `EverClient` + `ClientOptions` (`baseUrl`, `auth`, defaults), `EverSession` (id, new/resume), `TurnOptions` (`intent`, `audience?`, `signal?`, request options), `Audience` union + per-audience payload typing, `TurnResult` (discriminated by `audience`; `json` payload as inert `Untrusted<>` plan), `StreamEvent` (the consuming mirror of `Delta`), `EverClientError` + the `kind` taxonomy, and `AuthDescriptor` — plus validation rules (boundary-validate inbound payloads; secrets by name; returned plans inert; exactly-one-terminal-event; honest absence).
- **`contracts/`**:
  - `client-sdk.ts` — the authoritative, illustrative TypeScript **public client surface** (FR-014): `createClient`, `EverClient`, `EverSession`, `TurnOptions`/`TurnResult`, `StreamEvent`, the `Audience` union, `EverClientError`/`EverErrorKind`, `AuthDescriptor`. Opens with the `/** … */` header (Feature, Constitution, a `LOAD-BEARING INVARIANT:` line) and is marked "Illustrative TypeScript, not an implementation."
  - `client-sdk.schema.json` — JSON Schema (`draft/2020-12`, `$id` under `https://zero.ever.co/schemas/040/`) for the wire-facing turn request, turn result envelope, and the error envelope the SDK validates at the boundary; descriptions cite FR-xxx; closing `"$comment"` ties to Principles 5/6/7.
- **`quickstart.md`** — a creds-free walkthrough: install `@ever-zero/client`; `createClient({ baseUrl, auth: { secretName: 'EVER_DEPLOY_TOKEN' } })`; open a session; `turn({ intent })` and read the default audience; request `audience: 'json'` and inspect the inert plan; request `audience: 'markdown'` then `'html'` and see the same plan behind both; `stream({ intent })` and consume incremental events to the one terminal event; cancel a stream with an `AbortSignal`; handle a typed `EverClientError`; show the package's declared host + named secret (least privilege). Exercised against the deterministic fake deployment so it runs offline.

## Complexity & Risks

- **Coupling to served wire shapes.** The SDK depends on the *served* surfaces of 009/025, which are themselves still maturing. Risk: pinning a route/format that changes. Mitigation: consume only documented served surfaces, validate inbound payloads at the boundary (`validate.ts`), and record any missing route as `[NEEDS CLARIFICATION]` rather than inventing one (FR-013; research.md decision 1).
- **Audience parity drift.** Risk: the SDK accidentally introduces an SDK-only representation that diverges from what the deployment serves. Mitigation: NFR-001 forbids a fifth representation; the `turn-audience` test asserts the human and agent surfaces for one intent derive from the same plan.
- **Stream determinism & abort.** Risk: conflating a dropped/aborted stream with normal completion. Mitigation: the contract requires exactly one terminal event and a distinct abort termination (FR-008/009); the `stream` test asserts both over the fake deployment; mid-turn resume is an explicit `[NEEDS CLARIFICATION]` (durability is a deployment property, not an SDK promise).
- **Secret hygiene.** Risk: a raw secret leaking into a returned/logged object. Mitigation: by-name descriptor only, resolved at request time, never serialized (FR-002, NFR-005); a test asserts no secret value appears in the client config or any returned object.
- **Scope creep into orchestration.** Risk: the SDK growing planning loops / tool execution / multi-agent coordination and violating Principle 12. Mitigation: NFR-002 fixes it as a thin consumption client; the public surface is exactly the contract (FR-014) and the `no-vendor` test guards against an agent-framework dependency.
- **Honest capability reporting.** [NEEDS CLARIFICATION] Whether to ship an explicit capability probe vs. per-turn absence errors (research.md decision 7) — a UX choice, not a constitutional one; either way absence is reported honestly (FR-012, Principle 5).
- **Session semantics.** [NEEDS CLARIFICATION] Unknown/forbidden-session behavior and intra-session concurrency (research.md decision 4) are deployment-defined questions the SDK must reflect, not invent; routed to Governance.
- **Cross-feature ownership.** The SDK consumes contracts owned by 002/004/018 (core/audience/IR), 009/025 (served surfaces), and 016 (gate). Mitigation: this plan names each boundary (CON-002), imports core interface **types only**, and never bypasses the gate.

## Progress

- [ ] Spec drafted
- [ ] Plan reviewed
- [ ] Phase 0 research complete (`research.md`) — 9 decisions with rationale + alternatives; served endpoints/format pinned against 009/025 or marked `[NEEDS CLARIFICATION]`
- [ ] Constitution Check passed (Principles 5, 6, 7, 9, 11, 12 explicitly honored; no vendor baked in; the four NA/boundary rows justified)
- [ ] Phase 1 design complete (`data-model.md`, `contracts/client-sdk.ts`, `contracts/client-sdk.schema.json`, `quickstart.md`)
- [ ] Public surface equals the contract exactly (`src/index.ts` ↔ `contracts/client-sdk.ts`); no export beyond it (FR-014)
- [ ] Four-audience negotiation proven against the fake deployment; human/agent surfaces shown to derive from the same plan (FR-005/006/007, NFR-001)
- [ ] Streaming yields ordered events ending in exactly one terminal event; abort terminates distinctly (FR-008/009/015)
- [ ] Structured deployment errors map to a typed `kind`; missing audience reported honestly; no fabricated success (FR-010/012, NFR-003)
- [ ] Returned `json` plan is inert `Untrusted<>` and never executed by the SDK (FR-011, NFR-004)
- [ ] Secrets by name, least privilege; no raw secret in any config/returned object; package declares host + named secret (FR-002, NFR-005)
- [ ] No model SDK / agent framework / AI gateway in the dependency graph (NFR-002/005; `no-vendor` guard green)
- [ ] Creds-free, no-network, no-model-key test suite green (repo standard); package builds + typechecks under the shared TS config
