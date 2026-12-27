# Data Model — Ever Zero client SDK

**Feature**: `040-client-sdk` · **Plan**: ./plan.md · **Spec**: ./spec.md

The entities below are the public surface of the Ever Zero client SDK — a thin, transport-only
consumer of an Ever Zero deployment's stable bi-modal surfaces (Principle 7/11). Types are
illustrative TypeScript; the authoritative contracts live in `./contracts/` (`client-sdk.ts`
for the surface, `client-sdk.schema.json` for the runtime-validated config). The branded wire
types (`Output`, `Delta`, `Untrusted<T>`) are owned by `@ever-zero/core` and are **referenced, not
redefined**. Every field traces to a spec requirement and a Constitution principle; nothing is
invented. This is a **native** feature in generic terms — no external product is named.

---

## Entity overview & relationships

```
EverClientConfig ──creates──> EverClient                     [createEverClient(config)]
   │  authTokenRef = NAME of a credential (Principle 9)       transport seam (Principle 8)
   │
EverClient
   ├─ fetch(ResourceRef, {audience}) ──> EverResponse<T>      one-shot; same URL, chosen audience
   ├─ stream(ResourceRef, {audience}) ──> AsyncIterable<Delta>  parse-and-heal (core Delta)
   ├─ session({resume?}) ──────────────> EverSession          durable, runtime-owned, by id
   └─ info() ──────────────────────────> DeploymentInfo       advertised audiences (never faked)

ResourceRef (stable URL + query)  ──addresses──> the SAME deployment URL across every Audience
Audience ∈ { html, markdown, json, mcp }    [the bi-modal contract, Principle 7]

EverResponse.data : Output (json)  |  Untrusted<string> (html/markdown)   ── Untrusted until gated (P6)
EverResponse.provenance : { model, dataVersion, seed, cacheHit, sources } ── grounded (P5)

EverSession (id)
   ├─ send(input, TurnOptions) ──> EverResponse              typed + provenance
   ├─ stream(input, TurnOptions) ─> AsyncIterable<Delta>      resumable via startIndex
   └─ close()                                                 releases the handle, NOT server state

ClientTransport (seam, P8)  ── request | open ──> the wire; default = HTTP against stable URLs
EverClientError ∈ { transport, unauthorized, not-found, audience-unsupported, aborted, malformed }
```

Boundary summary (the LOAD-BEARING INVARIANT):

| Concern | Owned by | NOT in the SDK |
|---|---|---|
| Render / ground / generate | the deployment (`@ever-zero/runtime` + agent) | the SDK renders/grounds nothing locally (D1) |
| Kit / schema / model | the deployment | no kit, no model, no kernel in the client (D1) |
| Session lifecycle / durability | the runtime | the SDK holds only the session **id** (D5) |
| Policy gate (trust/execute) | the consumer | the SDK only **brands** `Untrusted` (D3, P6) |
| Wire transport | swappable seam (default HTTP) | no hard-coded vendor wire (D7, P8) |

---

## Audience & ResourceRef

The bi-modal contract made explicit: one stable URL, a chosen projection (FR-002, FR-003,
Principle 7/11).

```ts
type Audience = 'html' | 'markdown' | 'json' | 'mcp';

interface ResourceRef {
  path: string;                                   // stable, crawlable, e.g. '/careers' or '/api/jobs'
  query?: Readonly<Record<string, string | number | boolean>>;  // validated by the deployment
}
```

| Audience | Projection | Consuming side | Principle |
|---|---|---|---|
| `html` | inert human HTML | render, but **never** embed in an iframe | P6, P7 |
| `markdown` | agent-readable Markdown / `llms-txt` | read as text (treated as data) | P5, P7 |
| `json` | typed structured projection (the UI plan / data) | branded `Output`, gate before trust | P3, P6, P7 |
| `mcp` | Model Context Protocol (tools/resources/prompts) | an MCP client consumes it | P7 |

**Validation.**
- A request MUST address a **stable** path; the deployment validates `query` and **rejects**
  non-conforming requests (it never answers with unvalidated output) (FR-003, Principle 5/11).
- Every audience addresses the **same** URL — the SDK changes the projection, never the address
  (FR-002, Principle 11).
- Requesting an audience the deployment does not project surfaces a typed
  `audience-unsupported` error (never a fabricated response) (FR-010, Principle 5). `info()`
  advertises the supported audiences so a consumer can avoid the miss (FR-003).

---

## EverClientConfig (the runtime-validated config)

The `createEverClient(config)` argument — equally a declarative `client:` block in `ever.yml`.
Authoritative schema: `./contracts/client-sdk.schema.json` (FR-001, FR-005, FR-008).

```ts
interface EverClientConfig {
  baseUrl: string;                  // running deployment origin; creds-free default = local 0 dev
  authTokenRef?: string;            // NAME of a credential, resolved from env (Principle 9)
  defaultAudience?: Audience;       // default 'json'
  headers?: Readonly<Record<string, string>>;  // NON-secret static headers
  transport?: ClientTransport;      // swap the wire seam (Principle 8); omitted ⇒ HTTP default
}
```

| Field | Required | Default | Rule (FR / Principle) |
|---|---|---|---|
| `baseUrl` | yes | — | a URI; the creds-free default is a local `0 dev` origin (FR-008) |
| `authTokenRef` | no | — | a **name** matching `^[A-Za-z_][A-Za-z0-9_]*$`; a literal secret value is **rejected** (FR-005, P9) |
| `defaultAudience` | no | `json` | one of the four audiences (FR-002) |
| `headers` | no | — | non-secret only; secrets go through `authTokenRef` (FR-005, P9) |
| `transport` | no | HTTP | a swappable seam token (FR-006, P8) |
| `timeoutMs` (schema) | no | `30000` | positive integer; on exhaustion → typed `transport` error (FR-007, P5) |

**Validation.**
- `authTokenRef` MUST be a credential **name**, never a value — the schema rejects an
  inlined/literal-looking secret (FR-005, Principle 9), mirroring the by-name discipline of the
  `ever.yml` `agent:`/ops surfaces.
- The config is **declarative** and transport-only — it selects nothing that renders or grounds
  (FR-001, D1). The creds-free default makes the first call work with **no secret** (FR-008).

---

## EverResponse & Provenance

The typed, provenance-bearing result of a one-shot or per-turn request (FR-004, FR-009).

```ts
interface EverResponse<T = Output> {
  audience: Audience;
  resource: ResourceRef;
  data: T extends Output ? Output : Untrusted<T>;  // Untrusted until the consumer gates it (P6)
  provenance: Provenance;
  status: number;                                   // wire status the transport observed
}

interface Provenance {
  model?: string;
  dataVersion?: string;
  seed?: number;
  cacheHit?: boolean;
  sources?: readonly string[];                      // what the response was grounded in (P5)
}
```

**Validation.**
- For `audience: 'json'`, `data` is the **branded core `Output`** (`Untrusted<{plan,schema}>`);
  for `html`/`markdown`, `data` is `Untrusted<string>`. The SDK **never unwraps the brand** — the
  consumer clears the policy gate before trusting/executing/embedding it (FR-004, NFR-002,
  Principle 6).
- `provenance` accompanies **every** response where the deployment reports it; the SDK never
  drops it and never asserts an ungrounded claim (FR-009, NFR-003, Principle 5).

---

## EverSession & TurnOptions

A durable, runtime-owned conversation the SDK references **by id** (FR-011, FR-012, Principle
12 — the SDK references, it does not orchestrate).

```ts
interface EverSession {
  id: string;
  send(input: string, opts?: TurnOptions): Promise<EverResponse>;
  stream(input: string, opts?: TurnOptions): AsyncIterable<Delta>;
  close(): Promise<void>;            // releases the client handle, NOT the server's session state
}

interface TurnOptions {
  audience?: Audience;               // projection for this turn (defaults to session/client default)
  seed?: number;                     // deterministic reproduction knob (Principle 3)
  signal?: AbortSignal;              // cancel an in-flight turn/stream
  startIndex?: number;               // resume a durable stream from an index (idempotent replay)
}
```

**Validation.**
- A session is **runtime-owned**: the SDK stores only `id` and resumes via `session({ resume })`
  — it does NOT keep or replay the conversation buffer (FR-011, Principle 12).
- `close()` releases the local handle only; it MUST NOT delete server-side durable state
  (FR-012).
- `startIndex` MUST yield an **idempotent** replay of a durable stream (FR-013, D6).

---

## Streaming — the core `Delta`

`stream(...)` yields the **core `Delta` union** so the boundary uses the same shape as the
server side (FR-013, NFR-004, Principle 12).

```ts
// Referenced from @ever-zero/core (007-provider-ai-sdk / 002-core-contracts):
//   type Delta =
//     | { kind: 'partial'; patch: unknown }
//     | { kind: 'tool-call'; name: string }
//     | { kind: 'final'; output: Output };   // Output stays Untrusted (P6)
```

**Validation.**
- The consumer **parse-and-heals** `partial` patches; a `final.output` is the branded `Output`
  and stays `Untrusted` until gated (FR-004, FR-013, Principle 6).
- The SDK MUST NOT buffer the whole stream into a single response — it forwards `Delta`s as they
  arrive (NFR-004).

---

## ClientTransport (the swappable seam) & DeploymentInfo

The low-level wire seam every higher method delegates to (FR-006, Principle 8), plus the
deployment's self-description.

```ts
const ClientTransportRef: ProviderRef<ClientTransport> = defineToken('ever.client.transport');

interface ClientTransport {
  request(req: TransportRequest): Promise<TransportResponse>;
  open(req: TransportRequest): AsyncIterable<TransportEvent>;
}

interface DeploymentInfo {
  baseUrl: string;
  audiences: readonly Audience[];   // what the deployment actually projects (never fabricated, P5)
  mcp: boolean;                     // exposes the MCP surface (009)?
  healthy: boolean;
}
```

| Transport role | Method | Note |
|---|---|---|
| one-shot / per-turn request | `request` | maps `(resource, audience)` → stable URL + audience selector |
| streamed turn / resource | `open` | yields `TransportEvent`s the client lowers to `Delta` |

**Validation.**
- Exactly **one** transport backs a client instance, selected by token; swapping it MUST NOT
  change call sites (FR-006, Principle 8). The default is HTTP against the deployment's stable
  URLs; an in-process transport (tests) or a relay transport is a drop-in.
- The default HTTP transport attaches the **by-name** credential resolved from the environment
  (FR-005, Principle 9) — it never reads an inlined value.
- `info()` reports only audiences the deployment truly projects, so a consumer never requests an
  absent surface (FR-003, FR-010, Principle 5).

---

## EverClientError (typed failures, never swallowed)

```ts
interface EverClientError {
  code: string;     // 'transport' | 'unauthorized' | 'not-found' | 'audience-unsupported' | 'aborted' | 'malformed'
  message: string;
  status?: number;
}
```

**Validation.**
- A transport/validation/auth failure MUST surface as a typed `EverClientError` with a stable
  `code` — the SDK **never** returns a fabricated, empty, or placeholder response on failure
  (FR-010, NFR-003, Principle 5). `aborted` is the code for a consumer-cancelled `signal`.
