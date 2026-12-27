---
title: Client SDK
sidebar_position: 53
description: "The Ever Zero client SDK (@ever-zero/client): a thin, typed, transport-only TypeScript client for consuming a Zero deployment over its stable bi-modal surfaces (HTML/Markdown/JSON/MCP) — sessions, turns, streaming, and provenance."
---

# Client SDK

The **Ever Zero client SDK** (`@ever-zero/client`) is the first-party, typed TypeScript way to **consume a running Zero deployment** from another program — a backend service, a frontend, a CI job, a test, or another agent. You construct one client against a deployment's base URL, address its **stable, crawlable URLs**, ask for whichever **audience** projection you need, and receive **typed responses** (and streams) with **provenance** — without hand-rolling an HTTP client, parsing logic, or surface-specific glue, and without pulling in any model SDK, agent framework, or AI gateway.

The SDK is specified in spec `docs/specs/040-client-sdk/` (ship the client SDK now). The authoritative public surface is the contract `docs/specs/040-client-sdk/contracts/client-sdk.ts`; its runtime-validated configuration schema is `docs/specs/040-client-sdk/contracts/client-sdk.schema.json`.

:::note Status
The `@ever-zero/client` package is **shipped** — spec `040-client-sdk` is marked **Implemented** in `docs/specs/README.md`, and the package publishes as `@ever-zero/client@0.1.2` with the exact `createEverClient` / `fetch` / `stream` / `session` / `info` surface described below. Where shapes are owned by other packages (notably `@ever-zero/core`), they are **referenced, not redefined** here.
:::

## What it is — and what it is deliberately not

A Zero deployment already answers **two audiences over one stable URL**: HTML for people, and Markdown / JSON / MCP for agents (**Principle 7** — one source, every audience). All four are projections of the **same** structured `Output` plan the Agent produces per request. The client SDK is the canonical way to drive that deployment as a dependency.

It is a **consumption surface only**. The SDK is *additive* and *transport-only*: it speaks the surfaces a deployment already serves and never re-implements routing, grounding, generation, the cache, or the policy gate.

| The SDK **does** | The SDK **never** does |
|---|---|
| Address a deployment's stable URLs and request a chosen `audience` projection | Render, ground, or generate anything locally |
| Open / resume durable sessions and send turns | Hold session state of its own beyond the session **id** |
| Stream a turn as the core `Delta` union (parse-and-heal) | Buffer a whole stream into one response |
| Brand structured responses `Untrusted<T>` and carry provenance | Execute a returned plan, or present it as already gate-cleared |
| Surface typed errors with a stable `code` | Mask a deployment's real reason behind an opaque transport error, or fabricate a success |
| Resolve a credential **by name** from the environment | Accept, store, or serialize a raw secret value |
| Carry only platform `fetch`/streaming primitives | Depend on a model SDK, agent framework, or AI gateway |

This boundary is the **load-bearing invariant** of the feature: the SDK is a thin client of a deployment that already does the work; it is not an agent framework and takes on no agent-orchestration scope (**Principle 12**). A structured response stays branded `Untrusted<T>` until the **consumer** clears the policy gate (**Principle 6**) — the SDK marks, it never silently trusts. (Spec 040 §"Out of Scope"; contract `client-sdk.ts` header.)

## Install and import

`@ever-zero/client` ships as a foundation package under `packages/`, peer to `@ever-zero/core` and `@ever-zero/runtime`: ESM (`"type": "module"`), Node ≥ 24, `publishConfig.access: "restricted"` like every `@ever-zero/*` package. It depends on `@ever-zero/core` for **types only** (the `Output` / `Delta` / `Untrusted<T>` shapes it consumes) and on no model SDK, agent framework, or AI gateway (spec 040 CON-001).

```ts
import { createEverClient } from "@ever-zero/client";
```

## Quick start (creds-free against a local deployment)

Serve a data repo locally in one terminal — with no `AI_GATEWAY_API_KEY`, the deployment's offline provider answers deterministically, so the whole walkthrough runs with **no secret**:

```bash
0 dev               # serve the data repo at http://localhost:3000 (creds-free; offline provider)
```

Then open a client and address a stable URL:

```ts
import { createEverClient } from "@ever-zero/client";

const ever = createEverClient({
  baseUrl: "http://localhost:3000",   // the running deployment (creds-free local default)
  defaultAudience: "json",            // typed structured projection by default
});

// one stable URL, three projections — the SDK changes the audience, never the address:
const human = await ever.fetch({ path: "/careers" }, { audience: "html" });     // inert HTML
const agent = await ever.fetch({ path: "/careers" }, { audience: "markdown" }); // agent Markdown
const data  = await ever.fetch({ path: "/api/jobs", query: { team: "eng" } });  // typed JSON (default)
```

The full creds-free walkthrough — fetch, stream, durable session, capability discovery, and an in-process test transport — is in `docs/specs/040-client-sdk/quickstart.md`.

## The public surface

The SDK's public surface is a **small, explicitly enumerated** set of named exports — nothing beyond it is public (spec 040 FR-014; **Principle 12**). The complete typed contract is `docs/specs/040-client-sdk/contracts/client-sdk.ts`; the summary below is grounded in it.

| Export | Kind | Role |
|---|---|---|
| `createEverClient(config)` | factory | The one named entry point; returns a `EverClient` bound to a deployment. |
| `EverClient` | interface | The handle to one deployment: `fetch`, `stream`, `session`, `info`. |
| `EverClientConfig` | interface | The declarative, transport-only config (credential **by name**). |
| `EverSession` | interface | A durable, runtime-owned conversation referenced by `id`: `send`, `stream`, `close`. |
| `ResourceRef` | interface | How a stable URL is addressed: `{ path, query? }`. |
| `Audience` | type | The bi-modal selector: `'html' | 'markdown' | 'json' | 'mcp'`. |
| `EverResponse<T>` | interface | A typed response: negotiated `audience`, `data`, `provenance`, `status`. |
| `Provenance` | interface | Grounding/provenance metadata that rides along with a response. |
| `TurnOptions` | interface | Per-turn knobs: `audience`, `seed`, `signal`, `startIndex`. |
| `DeploymentInfo` | interface | What the deployment advertises: `audiences`, `mcp`, `healthy`. |
| `ClientTransport` | interface | The swappable wire seam (`request` / `open`). |
| `ClientTransportRef` | token | The phantom-typed seam token for the transport (**Principle 8**). |
| `EverClientError` | interface | A typed failure with a stable `code` (never swallowed). |

> The spec's prose vocabulary (§"Key Entities") refers to a turn's result as a `TurnResult` and to a streamed unit as a `StreamEvent`; in the authoritative contract these are realized as `EverResponse` (the typed result of `fetch`/`send`) and the core `Delta` union (the unit yielded by `stream`). The contract surface is the binding one.

### `createEverClient(config)` and `EverClient`

`createEverClient` is the single factory. The returned `EverClient` exposes exactly four methods; every one addresses a **stable URL** and asks for a chosen `audience` — it renders and grounds nothing locally.

```ts
export interface EverClient {
  // Fetch one stable resource as a chosen audience projection (one-shot; no session).
  fetch<T = Output>(
    resource: ResourceRef,
    opts?: { audience?: Audience; signal?: AbortSignal },
  ): Promise<EverResponse<T>>;

  // Stream one stable resource's structured projection as incremental Delta events.
  stream(
    resource: ResourceRef,
    opts?: { audience?: Audience; seed?: number; signal?: AbortSignal },
  ): AsyncIterable<Delta>;

  // Open (or resume, given an id) a durable session for multi-turn interaction.
  session(opts?: { resume?: string; audience?: Audience }): Promise<EverSession>;

  // Liveness/identity probe — what the deployment advertises about itself.
  info(): Promise<DeploymentInfo>;
}
```

### Configuration — credentials by name

The config is declarative and transport-only. A credential is referenced **by name** (resolved from the host environment), never inlined as a value (**Principle 9**). A literal-looking secret in `authTokenRef` is **rejected** by the config schema.

```ts
export interface EverClientConfig {
  readonly baseUrl: string;             // running deployment origin; creds-free default = local `0 dev`
  readonly authTokenRef?: string;       // NAME of a credential, resolved from env; never a value (P9)
  readonly defaultAudience?: Audience;  // default 'json'
  readonly headers?: Readonly<Record<string, string>>;  // NON-secret static headers only
  readonly transport?: ClientTransport; // swap the wire seam (P8); omitted ⇒ HTTP default
}
```

| Field | Required | Default | Rule |
|---|---|---|---|
| `baseUrl` | yes | — | A URI; the creds-free default is a local `0 dev` origin. |
| `authTokenRef` | no | — | A credential **name** matching `^[A-Za-z_][A-Za-z0-9_]*$`; a literal secret is rejected (FR-005, **P9**). |
| `defaultAudience` | no | `json` | One of the four audiences. |
| `headers` | no | — | Non-secret only; secrets go through `authTokenRef`. |
| `transport` | no | HTTP | A swappable seam (FR-006, **P8**). |
| `timeoutMs` (schema) | no | `30000` | Positive integer; on exhaustion → a typed `transport` error, never a fabricated response. |

The same configuration is equally expressible as a declarative `client:` block in `ever.yml` (validated by `client-sdk.schema.json`):

```yaml
# ever.yml — the client block is declarative; the credential is a NAME, never a value (Principle 9)
client:
  baseUrl: https://example.sites.example
  defaultAudience: json
  authTokenRef: EVER_API_TOKEN     # the NAME of an env credential; a literal token here is rejected
  timeoutMs: 15000
```

## Audiences — one stable URL, every projection

`Audience` makes the bi-modal contract explicit (**Principle 7**). Every audience addresses the **same** stable URL (**Principle 11**); the **deployment**, not the SDK, renders the chosen projection, and all four are projections of the *same* underlying plan for a given intent (spec 040 NFR-001).

| Audience | Projection | On the consuming side |
|---|---|---|
| `html` | The human projection — inert HTML | Render, but **never** embed it in an iframe (**Principle 6**). |
| `markdown` | The agent-readable Markdown / `llms.txt` surface | Read as text (treated as data). |
| `json` | The typed structured projection (the UI plan / data) | Branded core `Output`; clear the policy gate before trusting it. |
| `mcp` | The Model Context Protocol projection (tools/resources/prompts) | Consumed by an MCP client. |

The default audience is `json` (the typed agent surface) when a call omits one. Requesting an audience the deployment does not project surfaces a typed `audience-unsupported` error — never a fabricated response and never a silent fallback to a different surface (spec 040 FR-012; **Principle 5**).

## Responses and provenance

A non-streaming call (`fetch`, or a session's `send`) resolves to a `EverResponse`. For `audience: 'json'`, `data` is the **branded core `Output`** (`Untrusted<{ plan, schema }>`, owned by `@ever-zero/core`); for `html` / `markdown`, `data` is `Untrusted<string>` (inert projected text). The SDK **never unwraps the brand** — the consumer clears the policy gate before trusting, executing, or embedding it (**Principle 6**). `provenance` accompanies every response the deployment reports it for, and the SDK never drops it (**Principle 5**).

```ts
export interface EverResponse<T = Output> {
  readonly audience: Audience;
  readonly resource: ResourceRef;
  readonly data: T extends Output ? Output : Untrusted<T>;  // Untrusted until the consumer gates it (P6)
  readonly provenance: Provenance;
  readonly status: number;
}

export interface Provenance {
  readonly model?: string;
  readonly dataVersion?: string;
  readonly seed?: number;
  readonly cacheHit?: boolean;
  readonly sources?: readonly string[];   // what the response was grounded in (P5)
}
```

## Sessions and turns

A **session** is a durable, **runtime-owned** conversation the SDK references **by id** — it survives across calls and can be resumed; the SDK holds no conversation buffer of its own (spec 040 FR-003; **Principle 12**). A **turn** is a single request within a session. `close()` releases the local handle only — it does **not** delete the server's durable session state.

```ts
export interface EverSession {
  readonly id: string;
  send(input: string, opts?: TurnOptions): Promise<EverResponse>;
  stream(input: string, opts?: TurnOptions): AsyncIterable<Delta>;
  close(): Promise<void>;   // releases the local handle, NOT server state
}

export interface TurnOptions {
  readonly audience?: Audience;   // projection for this turn (defaults to session/client default)
  readonly seed?: number;         // deterministic reproduction knob (Principle 3)
  readonly signal?: AbortSignal;  // cancel an in-flight turn/stream
  readonly startIndex?: number;   // resume a durable stream from an index (idempotent replay)
}
```

```ts
const session = await ever.session();                   // open a durable session
await session.send("show me remote roles");
await session.send("only the senior ones");             // the runtime owns continuity

const resumed = await ever.session({ resume: session.id });  // resume later by id
await session.close();                                   // releases the local handle only
```

## Streaming — the core `Delta` union

Both `client.stream(...)` and `session.stream(...)` yield the **core `Delta` union** — the same shape the server side uses (consumed here, not redefined). The consumer **parse-and-heals** `partial` patches as they arrive; the single terminal `final` event carries the branded `Output`, which stays `Untrusted` until gated. The SDK forwards `Delta`s as they arrive and does not buffer the whole turn (spec 040 FR-008, NFR-004).

```ts
// Referenced from @ever-zero/core:
//   type Delta =
//     | { kind: "partial"; patch: unknown }
//     | { kind: "tool-call"; name: string }
//     | { kind: "final"; output: Output };   // Output stays Untrusted (P6)

for await (const delta of ever.stream({ path: "/careers" }, { audience: "json", seed: 7 })) {
  if (delta.kind === "partial") applyPatch(delta.patch);     // parse-and-heal the partial
  if (delta.kind === "final")  gateThenRender(delta.output); // final.output is Untrusted (P6)
}
```

A stream cancelled via the supplied `AbortSignal` terminates **distinctly** and never yields a terminal event the caller could mistake for normal completion (spec 040 FR-009).

## Capability discovery

`info()` returns what the deployment **actually** advertises, so a consumer never requests an absent surface (**Principle 5** — never assume a capability that isn't there). It is honest by construction: the reported `audiences` and `mcp` flag reflect what the deployment truly projects, never a fabricated claim.

```ts
export interface DeploymentInfo {
  readonly baseUrl: string;
  readonly audiences: readonly Audience[];  // audiences the deployment truly projects (never faked, P5)
  readonly mcp: boolean;                    // exposes the MCP surface?
  readonly healthy: boolean;
}
```

```ts
const info = await ever.info();
if (info.mcp) {
  const mcp = await ever.fetch({ path: "/mcp" }, { audience: "mcp" });   // MCP projection
}
```

## Errors — typed, never swallowed

The SDK never fabricates a response on failure (**Principle 5**). A transport, validation, authentication, or capability failure surfaces as a typed `EverClientError` with a stable `code` — it never replaces the deployment's real reason with an opaque transport error and never returns a silent empty/placeholder result (spec 040 FR-010).

```ts
export interface EverClientError {
  readonly code: string;   // 'transport' | 'unauthorized' | 'not-found' | 'audience-unsupported' | 'aborted' | 'malformed'
  readonly message: string;
  readonly status?: number;
}
```

| `code` | Meaning |
|---|---|
| `transport` | A wire/network/timeout failure reaching the deployment. |
| `unauthorized` | The credential was missing or rejected. |
| `not-found` | The addressed stable resource/session was not found. |
| `audience-unsupported` | The deployment does not project the requested audience. |
| `aborted` | The caller cancelled the turn/stream via its `AbortSignal`. |
| `malformed` | The wire payload could not be lowered to the typed result. |

## The swappable transport

Exactly **one** transport backs a client instance, selected by the `ClientTransportRef` token (**Principle 8**); swapping it does **not** change call sites. The **default is HTTP** against the deployment's stable URLs — it maps `(resource, audience)` to a stable URL plus an audience selector and attaches the **by-name** credential resolved from the environment (**Principle 9**), never an inlined value. A host MAY substitute an **in-process** transport (for creds-free, no-network tests) or a **relay** transport as a drop-in.

```ts
export interface ClientTransport {
  request(req: TransportRequest): Promise<TransportResponse>;
  open(req: TransportRequest): AsyncIterable<TransportEvent>;
}
```

```ts
import { createEverClient, type ClientTransport } from "@ever-zero/client";

const inProcess: ClientTransport = {
  async request(req) {
    return { status: 200, headers: {}, body: fixtureFor(req.path, req.audience) };
  },
  async *open(req) {
    yield { kind: "final", value: fixtureFor(req.path, req.audience) };
  },
};

const ever = createEverClient({ baseUrl: "http://localhost", transport: inProcess });
const data = await ever.fetch({ path: "/careers" });   // same call site; no network, no creds
```

## Principles the SDK upholds

Every behaviour above traces to a Constitution principle and a spec 040 requirement:

- **Principle 5 (no fabricated facts):** responses carry provenance; failures and missing capabilities surface as typed errors, never a silent fallback or fabricated success.
- **Principle 6 (sandboxed / inert):** structured responses are branded `Untrusted<T>`; the SDK never executes a returned plan and never simulates the policy gate — clearing-to-run stays the deployment's job (and HTML is never embedded in an iframe).
- **Principle 7 (one source, every audience):** the four audiences are projections of the *same* plan for one intent; the SDK negotiates a projection, it never invents a fifth representation.
- **Principle 8 (everything swappable):** the wire transport sits behind a token and is swappable without touching call sites.
- **Principle 9 (secrets by name):** the credential is referenced by name and resolved from the environment; a raw value is rejected and never serialized into anything the SDK returns or logs.
- **Principle 11 (stable, crawlable URLs):** the SDK addresses a deployment through its stable, addressable URL space; a turn against a stable URL stays valid across deployments of the same site.
- **Principle 12 (TypeScript first; one spec):** a single, fully-typed surface that a later language port could mirror without forking the contract; the SDK is a thin consumption client, not an agent-orchestration framework.

## Boundaries (by design, not gaps)

The SDK deliberately does **not** add any server-side seam, and it consumes — never redefines — surfaces owned elsewhere (spec 040 §"Out of Scope", CON-002):

- The `Output` / `Delta` stream shape, the audience concept, and the JSON IR are owned by `@ever-zero/core` and consumed here.
- The served REST/JSON, Markdown / `llms.txt`, and MCP **server** surfaces are owned by the protocol features and their plugins; the SDK is their client and requires no new server-side seam to function.
- The **policy gate** (what clears a plan to run) stays the deployment's responsibility; the SDK only brands `Untrusted`.
- The richer server-side runtime seam (`AgentRuntimeRef`, spec 035, shipped) and the inbound channel seam (`ChannelProviderRef`, spec 038, shipped) are out of scope here — the SDK is the *client* of a deployment, not a runtime provider; it consumes any audience/surface those seams expose additively, without forking the contract.
- Frontend framework bindings (React/Vue/Svelte hooks) and any UI components are a possible later additive layer on top of this SDK, not part of the core client surface.
- Multi-language ports (Python/Rust) are deferred (**Principle 12**); this feature ships the single TypeScript spec they would later mirror.

## See also

- Spec dir: `docs/specs/040-client-sdk/` — `spec.md` (requirements + acceptance scenarios), `data-model.md` (entities), `quickstart.md` (creds-free walkthrough), `contracts/client-sdk.ts` (the authoritative public surface), `contracts/client-sdk.schema.json` (the config schema).
