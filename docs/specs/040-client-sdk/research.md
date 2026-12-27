# Phase 0 Research — Ever Zero client SDK

**Feature**: `040-client-sdk` · **Plan**: ./plan.md · **Spec**: ./spec.md

All decisions trace to the design (the runtime + bi-modal
projection seams), the existing bi-modal surfaces shipped in `009-interface-protocols`
(REST + OpenAPI at `/api`, MCP) and `018-output-modes` (site/app/mobile), the per-turn shapes
of `007-provider-ai-sdk` (`Prompt`/`GenOpts`/`Output`/`Delta`), and the 12-principle
Constitution. The design directs that the client SDK ship now. Nothing here is
invented; genuine gaps are marked `[NEEDS CLARIFICATION]`. This is a **native** Ever Zero feature
described in generic terms — no external product is named.

---

## D1 — The SDK is a thin, transport-only CLIENT of a deployment's stable public surfaces

**Decision.** The Ever Zero client SDK is a small TypeScript package that **consumes a running Ever Zero
deployment over its existing public surfaces** — it addresses the deployment's stable,
crawlable URLs and asks for a chosen audience projection. It **renders, grounds, and generates
nothing locally**: it carries no model, no render kit, and no kernel. Its job is to address the
deployment, request an `audience`, and surface typed responses/streams + provenance.

**Rationale.** Ever Zero already projects one source to every audience by construction — HTML for
humans; Markdown/JSON/MCP for agents — behind stable URLs (Constitution Principle 7, Principle
11; on bi-modal projection). The render/ground/generate pipeline lives in
`@ever-zero/runtime` and the agent provider; duplicating any of it in a client would violate the
single-source discipline and re-introduce a model/kit edge into what must be a transport. A
client's only legitimate scope is to **speak the surfaces the deployment already exposes**.
Satisfies FR-001, FR-002, NFR-001.

**Alternatives considered.** A "fat" SDK that can render or ground locally for offline use —
rejected: it would fork the render kit and the grounding seam out of the runtime, breaking
"one source, every audience" (Principle 7) and the cache-first pipeline (Principle 4). A
codegen'd per-route client (a generated method per page) — rejected for the MVP: it couples the
client build to a specific data version and is heavier than addressing stable URLs directly;
the OpenAPI document a deployment already publishes (009) remains available to anyone who wants
generated typings as an additive layer.

---

## D2 — Audience is a first-class request parameter (the bi-modal contract, made explicit)

**Decision.** Every request carries an **`audience`** — `"html" | "markdown" | "json" | "mcp"`
— and **all audiences address the same stable URL**. The deployment, not the SDK, renders the
chosen projection. `"json"` returns the typed structured projection; `"markdown"` the
agent-readable Markdown projection; `"html"` the inert human projection; `"mcp"` the Model
Context Protocol projection.

**Rationale.** Bi-modal output is the load-bearing Ever Zero property (Principle 7): the same
addressable resource yields HTML for people and Markdown/JSON/MCP for agents. `009-interface-
protocols` ships the REST/JSON + OpenAPI surface at `/api` and the MCP surface; `018-output-
modes` defines the human render modes; the Markdown/`llms-txt` projection is the agent-readable
audience. Making `audience` an explicit, typed parameter on one method is the smallest faithful
client of that contract and keeps URLs stable across audiences (Principle 11). Satisfies FR-002,
FR-003.

**Alternatives considered.** A separate method per audience (`fetchHtml`/`fetchJson`/…) —
rejected: it multiplies the surface and obscures that the URL is shared; one method + an
`audience` parameter expresses "same URL, chosen projection" directly. Inferring audience from a
file extension on the path — rejected: it leaks a URL convention into the client and is less
explicit than a typed enum. The exact wire mechanism the default transport uses to select an
audience (an `Accept`-style negotiation header vs. a `?audience=` query projection) is
`[NEEDS CLARIFICATION]` and is the transport's concern, not the public surface's.

---

## D3 — A structured response stays branded `Untrusted<T>` until the consumer clears the gate

**Decision.** A structured (`"json"`) response is returned as the branded core `Output`
(`Untrusted<{ plan; schema }>`); raw `"html"`/`"markdown"` text is returned as
`Untrusted<string>`. The SDK **marks** every response untrusted and **never auto-trusts,
auto-executes, or auto-embeds** it. Clearing the policy gate is the consumer's explicit step.

**Rationale.** The core's `Output` is `Untrusted<OutputPayload>` precisely so nothing is
executed without the policy gate (Constitution Principle 6; `007-provider-ai-sdk` /
`002-core-contracts`). A client that unwrapped the brand on the consumer's behalf would defeat
the gate at the network boundary — exactly where untrusted bytes arrive. Carrying the brand
through the SDK keeps the "sandboxed execution; no iframes ever; policy gate before anything
executes" guarantee intact end to end. Satisfies FR-004, NFR-002.

**Alternatives considered.** Returning already-validated plain objects for ergonomics —
rejected: it strips the `Untrusted` brand and the gate (Principle 6). Validating against the
kit schema inside the SDK — rejected: the kit/schema is the deployment's, not the client's
(D1); the SDK surfaces the response + its provenance and leaves validation/gating to the
consumer's policy.

---

## D4 — Output carries provenance; failures are typed; nothing is ever fabricated

**Decision.** Every response carries a **`provenance`** record (model / data-version / seed /
cache-hit / sources where the deployment reports them), and every failure surfaces as a typed
`EverClientError` (`transport` | `unauthorized` | `not-found` | `audience-unsupported` |
`aborted` | `malformed`). The SDK **never returns a fabricated, empty, or placeholder response**
on failure.

**Rationale.** Ever Zero output is grounded and provenance-bearing — "no hallucinated facts"
(Principle 5); the runtime already attaches model/version/seed/cache-hit provenance to a render
(mirrored in `034-cli-ops-verbs`' `RenderTrace`). A client that dropped
provenance would discard exactly the audit signal Principle 5 requires; one that swallowed an
error into a default value would manufacture an ungrounded "fact." Surfacing provenance + typed
errors keeps the boundary honest. Satisfies FR-009, FR-010, NFR-003.

**Alternatives considered.** Throwing strings / generic `Error`s — rejected: callers (CI,
agents) need a stable, machine-readable code to branch on. Returning `null` on a miss —
rejected: indistinguishable from a real empty result and erases the failure (Principle 5).

---

## D5 — Durable sessions are runtime-owned handles the SDK references by id

**Decision.** Multi-turn interaction is modeled as a **`EverSession`** the SDK holds **by id**.
The session is **runtime-owned and durable** (it survives across calls and is resumable); the
SDK stores no session state of its own beyond the id and **does not orchestrate the turn** — it
sends a message and surfaces the typed response/stream. A session is opened with `session()` and
resumed with `session({ resume: id })`.

**Rationale.** Durable, resumable conversation is a runtime concern, not a client concern: the
runtime owns the session lifecycle, checkpoints, and replay (the durable-
console model echoed in `034-cli-ops-verbs`). Ever Zero must not "take on agent-orchestration scope
it cannot ground" (Principle 12) — so the client references a session, it does not drive a
turn loop. Holding only the id keeps the client stateless and lets any transport (HTTP, relay,
in-process) back the same handle. Satisfies FR-011, FR-012.

**Alternatives considered.** A client that keeps the full conversation buffer and replays it
each turn — rejected: it duplicates runtime-owned durable state and drifts from the server's
authoritative session (and would re-implement orchestration, Principle 12). No sessions at all
(one-shot only) — rejected: the design ships a usable consumer surface, and multi-turn teaching/use is
a core flow; one-shot `fetch`/`stream` remain available for the stateless case.

---

## D6 — Streaming is yielded as the core `Delta`; the consumer parse-and-heals

**Decision.** `stream(...)` returns `AsyncIterable<Delta>` using the **core `Delta` union**
(`partial` | `tool-call` | `final`). The default transport lowers its wire events to `Delta`s;
the consumer parse-and-heals partials and treats a `final.output` as the branded `Output`
(still `Untrusted`, per D3). Durable streams are resumable via a `startIndex` (idempotent
replay).

**Rationale.** The agent provider already defines streaming as `AsyncIterable<Delta>`
(`007-provider-ai-sdk` / `002-core-contracts`); reusing that union means the client's stream is
the same shape consumers already handle on the server side — one spec across the boundary
(Principle 12). Resumable replay by index matches the durable-session model (D5). Satisfies
FR-013, NFR-004.

**Alternatives considered.** A bespoke client chunk type — rejected: it forks the streaming
contract the core owns (Principle 12). Buffering the whole stream and returning a single
response — rejected: defeats the point of streaming and the parse-and-heal projection the agent
surface is built for.

---

## D7 — The wire transport is a swappable seam behind a token (default: HTTP)

**Decision.** All higher methods delegate to a low-level **`ClientTransport`** seam selected by
a token (`ClientTransportRef`). The **default is plain HTTP(S)** against the deployment's stable
URLs; a host MAY swap in an in-process transport (for tests) or a relay transport **without
changing call sites**.

**Rationale.** "Everything is a swappable plugin except the fixed substrate" (Principle 8) — the
transport is exactly such a seam, minted with the same `defineToken<T>(id)` precedent the core
uses for provider refs. A swappable transport makes the SDK testable creds-free (an in-process
fake), embeddable behind a relay, and free of any single-vendor wire assumption. Satisfies
FR-006, NFR-005.

**Alternatives considered.** Hard-coding `fetch` — rejected: it bakes a transport into the
substrate and blocks in-process testing/relay embedding (Principle 8). Exposing the transport as
the primary surface — rejected: most consumers want the high-level `fetch`/`stream`/`session`;
the transport is the seam underneath, documented but not the headline.

---

## D8 — Credentials by name; the creds-free local deployment is the default target

**Decision.** A credential is configured as **`authTokenRef`** — the **name** of an environment
credential the host resolves — never an inlined value; the schema rejects a literal-looking
secret. The **creds-free default** targets a local `0 dev` deployment, so the SDK (and its
tests) run end to end with **no secret**. An open deployment needs no credential at all.

**Rationale.** "Secrets MUST be referenced by name … never stored" (Principle 9); the same
by-name discipline governs `ever.yml` and the ops verbs (`007`, `034`). A creds-free default is
the standing OSS-only-defaults rule: the default path requires no commercial credential and runs
offline-friendly (constraints; the framework's creds-free-by-design posture).
Satisfies FR-005, FR-008, NFR-001.

**Alternatives considered.** Accepting an inline token for convenience — rejected outright by
Principle 9 (and guarded by the schema). Requiring a token even for local dev — rejected: it
breaks the creds-free default and the "exercise it with no secret" test story.

---

## D9 — One typed surface, TypeScript-first, additive to the framework

**Decision.** The SDK ships as a single typed entry point — `createEverClient(config)` returning
a `EverClient` — authored TypeScript-first, with the wire shapes specified once so other
languages can follow the same contract later. It is **purely additive**: it adds a consumer
package and removes/changes nothing in the existing seams or surfaces.

**Rationale.** "TypeScript first; one spec across languages" (Principle 12) and "improve
additively, never remove" (constraints). A single factory + interface keeps the
public surface minimal and discoverable; specifying the wire contract once (this feature's
contracts) is what lets a future non-TS client conform without forking the spec. Satisfies
FR-001, CON-002.

**Alternatives considered.** Multiple entry points / a class hierarchy — rejected: a factory +
interface is the smallest faithful surface and matches the core's `define*`/factory idiom.
Shipping language ports now — rejected: Principle 12 defers other languages; the contract is
authored so they remain possible without re-speccing.

---

## Open items routed to Governance

- **[NEEDS CLARIFICATION] Audience selection mechanism on the wire.** Whether the default HTTP
  transport selects an audience via an `Accept`-style content negotiation header or an explicit
  `?audience=` query projection (a transport detail; the public `audience` enum is settled — D2).
- **[NEEDS CLARIFICATION] Session resume handle shape.** Whether a resumable session is
  addressed purely by a server `id` or also by a separate continuation/resume handle distinct
  from the runtime id (affects `session({ resume })` + stream `startIndex` semantics — D5/D6).
- **[NEEDS CLARIFICATION] Generated typings layer.** Whether to ship an additive codegen step
  off the deployment's published OpenAPI document (009) for per-resource typings, or keep the
  MVP at stable-URL addressing only (D1).
- **[NEEDS CLARIFICATION] Package boundary.** Whether the client SDK ships as its own package
  (e.g. `@ever-zero/client`) or as a sub-path export of an existing foundation package — a packaging
  decision (CON-001) deferred to the plan.
