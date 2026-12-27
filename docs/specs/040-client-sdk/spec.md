# Feature Specification: Ever Zero client SDK

**Feature Key**: `040-client-sdk` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Constitution**: Principle 7 (one source, every audience — bi-modal HTML for humans; Markdown/JSON/MCP for agents), Principle 12 (TypeScript first; one spec across languages; Ever Zero does not take on agent-orchestration scope it cannot ground).

## Summary

An Ever Zero deployment already speaks to two audiences over stable URLs: **HTML for humans** and **Markdown / JSON / MCP for agents** (Principle 7), all projected from the one structured `Output` plan the Agent produces per request. What is missing is a **first-party, typed TypeScript client** that an external consumer — another service, a frontend, a CI job, an agent — can install to drive a running Ever Zero deployment without hand-rolling an HTTP client against each surface.

This feature specifies the **Ever Zero client SDK** (`@ever-zero/client`): a small, dependency-light TypeScript package that connects to an Ever Zero deployment by base URL and credential-by-name, opens **sessions**, sends **turns**, **streams** incremental results, and returns **typed responses** negotiated across the four bi-modal surfaces (HTML, Markdown, JSON, MCP). It is a *consumption* surface only — it reads what an Ever Zero deployment already serves; it never re-implements routing, grounding, generation, the cache, or the policy gate, and it carries no model SDK, agent framework, or vendor edge. The SDK is the canonical way to embed an Ever Zero deployment as a dependency: one client, every audience, one TypeScript spec other languages can later mirror without forking the contract (Principle 12).

The SDK is **additive** — it ships as a new `@ever-zero/client` package alongside the existing foundation packages and the protocol plugins; nothing existing is removed or changed. It speaks the surfaces those plugins already mount (the REST/JSON projection, the Markdown/`llms.txt` projection, and the MCP server), so adding the client does not require a new server-side seam.

## User Scenarios & Testing

### Primary user story

As a developer integrating an Ever Zero deployment into another TypeScript program (a backend service, a frontend app, a CI task, or an autonomous agent), I want to `import { createClient } from '@ever-zero/client'`, point it at my deployment's base URL with a credential referenced by name, open a session, send a turn, and receive a typed response — choosing whether I want the human-facing HTML, the agent-facing Markdown, the structured JSON plan, or an MCP-shaped result — and optionally stream the response incrementally — **without writing any HTTP plumbing, parsing logic, or surface-specific glue, and without the SDK ever pulling in a model SDK or an agent framework.**

### Acceptance Scenarios

1. **Given** a base URL for a reachable Ever Zero deployment and a credential supplied by name, **When** `createClient({ baseUrl, auth })` is called, **Then** it returns a typed `EverClient` bound to that deployment, the credential is read from the named source and attached to outbound requests, and the secret value never appears in the client's configuration object (Principle 9).

2. **Given** a `EverClient`, **When** `client.session()` (or `client.session({ id })` to resume) is called, **Then** it returns a `EverSession` handle carrying a stable session id, and a subsequent `session({ id })` with the same id addresses the same conversation rather than starting a new one.

3. **Given** a `EverSession`, **When** `session.turn({ intent })` is called with no explicit audience, **Then** the SDK requests the default audience and resolves to a typed `TurnResult` whose `audience` field reports which surface answered.

4. **Given** a `EverSession`, **When** `session.turn({ intent, audience: 'json' })` is called, **Then** the result carries the structured plan (the typed JSON projection of the `Output` IR) under a typed accessor, and the value is the same kind of plan the deployment would project to any other JSON consumer for that intent (the bi-modal contract holds — Principle 7).

5. **Given** a `EverSession`, **When** `session.turn({ intent, audience: 'markdown' })` and then `audience: 'html'` are called for the same intent, **Then** both succeed and the Markdown (agent) surface and the HTML (human) surface are recognizably derived from the same underlying plan — they do not diverge into separately authored artifacts.

6. **Given** a `EverSession`, **When** `session.stream({ intent })` is iterated, **Then** the SDK yields incremental typed events in order and terminates in exactly one terminal event carrying the complete typed result equivalent in kind to the non-streaming `turn` for the same input; an aborted stream (via the supplied `AbortSignal`) terminates distinctly and never emits a terminal event the caller could mistake for normal completion.

7. **Given** a turn requested with `audience: 'mcp'`, **When** the deployment exposes an MCP surface, **Then** the SDK returns the MCP-shaped result through the same typed `TurnResult` shape (the MCP projection is one audience among the four, not a separate client).

8. **Given** an Ever Zero deployment that returns a structured error (e.g. the policy gate refused, the intent did not resolve, or the credential was rejected), **When** a turn is sent, **Then** the SDK surfaces a typed `EverClientError` carrying a stable, machine-readable `kind` and the deployment's reported reason — it never throws an opaque transport error in place of the deployment's actual reason, and it never fabricates a success.

9. **Given** any turn that returns a structured plan, **When** the SDK hands that plan back to the caller, **Then** it is delivered as inert, untrusted data (a description to inspect/render downstream), never executed by the SDK and never presented as already-cleared-to-run — the policy gate stays the deployment's responsibility (Principle 6).

10. **Given** the SDK installed in a consumer project, **When** the consumer inspects the package, **Then** the package declares its required network host(s) and the credential it needs **by name** under least privilege, and it has no dependency on any model SDK, agent framework, or AI gateway (Principle 9; Principle 12 scope boundary).

11. **Given** a deployment that does not expose a requested audience (e.g. the MCP surface is not mounted), **When** a turn requests that audience, **Then** the SDK reports the absence honestly as a typed `EverClientError` (a capability-not-available kind) rather than silently degrading to a different surface or fabricating an empty result.

### Edge Cases

- A consumer requests `audience: 'mcp'` against a deployment that mounts only the REST/JSON and Markdown surfaces. The SDK must report the missing surface honestly rather than silently substitute another. [NEEDS CLARIFICATION: whether the SDK should offer an explicit capability-probe call (e.g. `client.capabilities()`) so a consumer can discover which audiences a deployment exposes before sending a turn, or only surface the absence per-turn as an error.]
- A session id supplied to `session({ id })` is unknown to the deployment (expired, never existed, or owned by another tenant). [NEEDS CLARIFICATION: required behavior — typed not-found error, transparent new-session creation, or deployment-defined — and whether the SDK distinguishes "unknown" from "forbidden" given that route auth does not by itself enforce session ownership.]
- A stream connection drops mid-turn after some incremental events but before the terminal event. [NEEDS CLARIFICATION: whether the SDK exposes a resumable replay handle (resume-from-offset) for a durable event stream, or surfaces a typed interrupted-stream error and leaves resumption to the caller — the underlying durability of mid-turn streams is a deployment/runtime property, not an SDK guarantee.]
- The named credential is absent from the consumer's environment at client construction. [NEEDS CLARIFICATION: fail-fast at `createClient` vs. fail at first authenticated request, and whether an unauthenticated client is permitted for a deployment that serves public, crawlable surfaces without auth.]
- A turn is sent with an `audience` value the SDK's type union does not include (e.g. via untyped JS). [NEEDS CLARIFICATION: validation/error behavior for an unrecognized audience value at the SDK boundary.]
- Two concurrent turns are issued on the same `EverSession`. [NEEDS CLARIFICATION: whether the SDK serializes turns within one session, allows concurrency, or leaves ordering to the deployment — and the resulting guarantee on session-scoped state.]

## Requirements

### Functional Requirements

- **FR-001**: The SDK MUST expose a factory (`createClient`) that, given a deployment **base URL** and an **authentication descriptor that references a credential by name**, returns a typed `EverClient` bound to that deployment. (Principle 9.)

- **FR-002**: The SDK MUST resolve the credential from the named source and attach it to outbound requests, and MUST NOT require, accept, or store a raw secret value inside the client configuration object that a consumer would commit (Principle 9).

- **FR-003**: The SDK MUST model a **session** as a first-class handle (`EverSession`) carrying a stable session id, MUST support opening a new session, and MUST support resuming an existing session by id (sessions/turns).

- **FR-004**: The SDK MUST model a **turn** as a single request within a session (`session.turn(...)`) that takes a resolved **intent** (and optional per-turn options) and resolves to a typed `TurnResult` (sessions/turns).

- **FR-005**: The SDK MUST support **audience negotiation** across the four bi-modal surfaces — **`html`** (human), **`markdown`** (agent prose), **`json`** (the structured plan), and **`mcp`** (the MCP-shaped projection) — selectable per turn, with a deployment-default audience when none is given (Principle 7).

- **FR-006**: For the `json` audience, the SDK MUST return the structured plan (the typed JSON projection of the `Output` IR) under a typed accessor; the returned plan MUST be the same kind of artifact the deployment projects to any other consumer for that intent (one source, every audience — Principle 7).

- **FR-007**: The SDK MUST preserve the bi-modal contract on the consuming side: the human surface (`html`) and the agent surfaces (`markdown`/`json`/`mcp`) for one intent MUST be derived from the same underlying plan and MUST NOT be presented by the SDK as independently authored artifacts (Principle 7).

- **FR-008**: The SDK MUST support **streaming** a turn (`session.stream(...)`) as an ordered async sequence of typed incremental events that TERMINATES in exactly one terminal event whose payload is equivalent in kind to the non-streaming `turn` result for the same input (streaming; mirrors the `Output`/`Delta` stream discipline of `ever-co/zero`'s `AgentProvider.stream`, consumed here, not redefined).

- **FR-009**: On stream abort (a caller-supplied `AbortSignal`), the SDK MUST terminate the stream distinctly and MUST NOT yield a terminal event the caller could mistake for normal completion (mirrors the abort discipline of the `Delta` stream contract — consumed, not redefined).

- **FR-010**: The SDK MUST surface an Ever Zero deployment's **structured errors** as a typed `EverClientError` carrying a stable, machine-readable `kind` and the deployment's reported reason (e.g. gate-refused, intent-unresolved, auth-rejected, audience-unavailable, not-found); it MUST NOT replace the deployment's reason with an opaque transport error and MUST NOT fabricate a success (Principle 5 — honest, never fabricated).

- **FR-011**: The SDK MUST deliver any returned structured plan as **inert, untrusted data** for the caller to inspect/render downstream; the SDK MUST NOT execute the plan and MUST NOT present it as already cleared by a policy gate (the policy gate stays the deployment's responsibility — Principle 6).

- **FR-012**: The SDK MUST report the absence of a requested capability/audience **honestly** (a typed error) rather than silently degrading to a different surface or fabricating an empty result (Principle 5; bi-modal honesty).

- **FR-013**: The SDK MUST speak the surfaces an Ever Zero deployment **already** serves (the REST/JSON projection, the Markdown/`llms.txt` projection, and the MCP server) over stable, addressable URLs; it MUST NOT require a new server-side seam to be added for the SDK to function, and it MUST keep working when the deployment is reached by its stable public URL (Principle 11).

- **FR-014**: The SDK's public surface MUST be a small, explicitly enumerated set of named exports (`createClient`, `EverClient`, `EverSession`, `TurnResult`, `EverClientError`, the `Audience` union, and their option/result types) — the **public client surface** is the contract `contracts/client-sdk.ts`; nothing beyond it is public (Principle 12 — one TypeScript spec).

- **FR-015**: The SDK MUST allow per-call **cancellation** via a standard `AbortSignal` on both `turn` and `stream`, and per-call request options (e.g. extra headers, timeout) that do not alter the deployment's behavior, only the transport (mirrors `GenOpts.signal` semantics, consumed not redefined).

- **FR-016**: The SDK MUST be usable from the runtimes an Ever Zero consumer realistically targets — at minimum a modern Node runtime and a browser/edge fetch environment — using only the platform `fetch`/streaming primitives, so that embedding the SDK adds no heavyweight runtime dependency (Principle 12; OSS-only-defaults — no commercial transport dependency).

### Non-Functional Requirements & Constraints

- **NFR-001 (One source, every audience — Principle 7)**: The four audiences (`html`/`markdown`/`json`/`mcp`) the SDK negotiates MUST all be projections of the *same* underlying plan for a given intent; the SDK MUST NOT introduce a fifth, SDK-only representation that diverges from what the deployment serves, and MUST NOT let the human and agent surfaces drift into separately authored artifacts.

- **NFR-002 (TypeScript first; one spec across languages — Principle 12)**: The contract MUST ship as a single, fully-typed TypeScript surface that a later language port can mirror without forking the contract; the SDK MUST NOT take on agent-orchestration scope (planning loops, tool execution, multi-agent coordination) — it is a thin, typed *consumption* client for a deployment that already does that work, not an agent framework.

- **NFR-003 (No fabricated facts / honest seams — Principle 5)**: The SDK MUST surface the deployment's actual answer or its actual error; a transport/credential/capability failure MUST be reported as such (typed `kind`), never masked as a generated result, an empty success, or a silent fallback to another surface.

- **NFR-004 (Sandboxed / inert by construction — Principle 6)**: Anything the SDK returns from a deployment MUST be treated as untrusted/inert by the SDK — the SDK never executes returned plans, scripts, or instructions, and never bypasses or simulates the policy gate; clearing-to-run remains exclusively the deployment's job.

- **NFR-005 (Least privilege; secrets by name — Principle 9)**: The package MUST declare the network host(s) it reaches and the credential it needs **by name** under least privilege; the SDK MUST NOT embed default endpoints to third-party services and MUST NOT serialize a resolved secret into any object it returns or logs.

- **NFR-006 (Stable, crawlable URLs — Principle 11)**: The SDK MUST address a deployment through its stable, addressable URL space and MUST NOT depend on private/unstable internal routes; a turn against a stable URL MUST remain valid across deployments of the same site.

- **NFR-007 (OSS-only defaults — §9 constraints)**: The SDK and its defaults MUST be fully OSS and transport-only; it MUST NOT make any commercial service, gateway, or hosted backend a default or a hard dependency. Any optional integration (e.g. a hosted relay) is opt-in and behind configuration, never the default path.

- **CON-001 (Packaging)**: Ships as a new workspace package **`@ever-zero/client`** under `packages/` (a foundation library, peer to `@ever-zero/core`/`@ever-zero/runtime`), `"type": "module"`, ESM, Node ≥ 24, built with the repo's shared TS config; `publishConfig.access: "restricted"` like every `@ever-zero/*` package. It depends on `@ever-zero/core` for **types only** (the `Output`/audience/error shapes it consumes) and on no model SDK, agent framework, or AI gateway. It is purely additive — no existing package, plugin, or app is modified to ship it (a thin opt-in CLI affordance and platform usage are tracked separately).

- **CON-002 (Relationship to existing features)**: This feature **consumes**, and does not redefine, surfaces and contracts owned elsewhere: the `Output`/`Delta` stream shape and the audience concept (`@ever-zero/core`, features 002/018); the served REST/JSON projection (`@ever-zero/proto-rest`, feature 009), the Markdown/`llms.txt` projection (`@ever-zero/llms-txt`, features 009/018), and the MCP server projection (`@ever-zero/proto-mcp`, features 009/025); the policy gate (feature 016) which the SDK never bypasses; and the deployment/runtime that mounts those surfaces (feature 003/010). The richer server-side runtime seam (`AgentRuntimeRef`) and the inbound `ChannelProviderRef` are **out of scope** here — the SDK is the *client* of a deployment, not a runtime provider; when those land, the SDK consumes any new audience/surface additively without a contract fork.

### Key Entities

- **EverClient**: The typed handle to one Ever Zero deployment, created by `createClient({ baseUrl, auth, ... })`. Owns the base URL, the credential-by-name resolution, and default per-request options; the factory for sessions. Carries no secret value in its public config.
- **EverSession**: A first-class session handle carrying a stable session id; the unit a turn belongs to. Created new or resumed by id. The SDK-side mirror of the deployment's durable conversation (sessions → turns).
- **Turn**: A single request within a session — a resolved **intent** plus optional per-turn options (audience, signal, request options). Resolves to a `TurnResult` (non-streaming) or an event sequence (streaming).
- **Audience**: The bi-modal surface selector — the union `'html' | 'markdown' | 'json' | 'mcp'` — one per turn, with a deployment default. The SDK negotiates it; it does not invent surfaces (Principle 7).
- **TurnResult**: The typed result of a turn: the negotiated `audience`, the payload for that audience (HTML/Markdown string, the structured JSON plan, or the MCP-shaped result), and metadata (e.g. session id, whether it was a cache hit if the deployment reports it). The structured-plan payload is delivered as inert untrusted data.
- **StreamEvent**: The incremental unit of a streamed turn — an ordered sequence terminating in exactly one terminal event carrying the complete result (the consuming mirror of the `Delta` `partial`/`tool-call`/`final` discipline; consumed, not redefined).
- **EverClientError**: The typed error the SDK throws/returns, carrying a stable machine-readable `kind` (e.g. `auth-rejected`, `gate-refused`, `intent-unresolved`, `audience-unavailable`, `not-found`, `aborted`, `transport`) plus the deployment's reported reason — never an opaque transport error standing in for the real reason.
- **AuthDescriptor**: The credential-by-name descriptor (`{ secretName }` and/or a scheme) the client resolves at request time; never a committed raw secret (Principle 9).

## Out of Scope

- Any **server-side** seam: the SDK adds no runtime provider, protocol contribution, render kit, or kernel change. The richer runtime seam (`AgentRuntimeRef`/`RuntimeProviderRef`), the materialization layer (`MaterializationProviderRef`), the `ProjectLayoutRef`, and the inbound `ChannelProviderRef` are all out of scope — owned by their own specs; the SDK consumes their surfaces additively when present.
- Defining the `Output` / `Delta` stream shape, the audience/bi-modal projection itself, or the JSON IR — owned by `@ever-zero/core` and features 002/004/018; consumed here.
- Defining or mounting the REST/JSON, Markdown/`llms.txt`, or MCP **server** surfaces — owned by the protocol features (009/025) and their plugins; the SDK is their client.
- The **policy gate** and what clears a plan to run — owned by feature 016; the SDK never executes a plan and never simulates the gate.
- **Authentication provider** internals and the secrets-resolution mechanism — owned by the auth/secrets seams (Principle 9 machinery); the SDK only references a credential by name and attaches it.
- Frontend **framework bindings** (React/Vue/Svelte hooks) and any UI components — a possible later additive layer on top of this SDK, not part of the core client surface.
- The **`0` CLI** verbs and the agentic console — the SDK is a library; whether a `0` verb or the hosted console consumes it is tracked separately.
- Multi-language ports (Python/Rust) — deferred by Principle 12; this feature ships the single TypeScript spec they would later mirror without forking it.

## Review & Acceptance Checklist

- [ ] Every requirement traces to the design or a named Constitution principle (no invented section numbers).
- [ ] Spec is WHAT/WHY only — no stack names, transport library choices, code, or wire-format mechanics in the requirements.
- [ ] The four bi-modal audiences (`html`/`markdown`/`json`/`mcp`) and per-turn negotiation with a deployment default are covered (Principle 7).
- [ ] Sessions, turns, and streaming (terminating in exactly one terminal event; distinct abort) are captured as testable requirements.
- [ ] "The SDK consumes only surfaces the deployment already serves; no new server-side seam required" is captured (additive; CON-001/CON-002).
- [ ] Secrets-by-name / least-privilege and "no model SDK, agent framework, or AI gateway dependency" are required (Principles 9, 12).
- [ ] Returned plans are inert/untrusted and never executed or presented as gate-cleared by the SDK (Principle 6).
- [ ] Honest seams: missing audience/capability and structured errors surface as typed errors, never silent degrade or fabricated success (Principle 5).
- [ ] Stable/crawlable URL addressing is required (Principle 11).
- [ ] Acceptance scenarios are numbered and testable (Given/When/Then).
- [ ] All genuine gaps are marked `[NEEDS CLARIFICATION]` rather than guessed.

## Clarifications

- [NEEDS CLARIFICATION: Whether the SDK exposes an explicit capability-probe (`client.capabilities()`) for a consumer to discover which audiences/surfaces a deployment mounts before sending a turn, or only surfaces absence per-turn as a typed error.]
- [NEEDS CLARIFICATION: Behavior when a resumed session id is unknown to the deployment (typed not-found vs. transparent new session vs. deployment-defined), and whether the SDK distinguishes "unknown" from "forbidden" given route auth does not by itself enforce session ownership.]
- [NEEDS CLARIFICATION: Whether the SDK exposes a resumable replay handle (resume-from-offset) for a dropped mid-turn stream, or surfaces a typed interrupted-stream error and leaves resumption to the caller (mid-turn stream durability is a deployment/runtime property, not an SDK guarantee).]
- [NEEDS CLARIFICATION: Whether the named credential is resolved fail-fast at `createClient` or lazily at first authenticated request, and whether an unauthenticated client is permitted against a deployment that serves public crawlable surfaces.]
- [NEEDS CLARIFICATION: Validation/error behavior for an unrecognized `audience` value supplied at the SDK boundary (e.g. from untyped JS).]
- [NEEDS CLARIFICATION: Concurrency semantics for two turns issued on the same `EverSession` — serialize, allow, or defer to the deployment — and the resulting session-scoped-state guarantee.]
- [NEEDS CLARIFICATION: The exact wire endpoints/format the SDK targets for sessions/turns/streaming across the existing REST/JSON, Markdown, and MCP surfaces — to be pinned against the served protocol contracts (009/025) in research.md, since the SDK must not assume a route the deployment does not expose.]
