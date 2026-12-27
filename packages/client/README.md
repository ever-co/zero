# `@ever-zero/client`

> **A thin, transport-only TypeScript CLIENT of a running Ever Zero deployment's STABLE bi-modal
> surfaces** (`html` for humans; `markdown`/`json`/`mcp` for agents). It addresses the deployment's
> existing, stable, crawlable URLs (Principle 11), asks for a chosen `audience` projection
> (Principle 7), and surfaces typed responses + provenance (Principle 5) — it **renders, grounds and
> generates NOTHING locally** (the LOAD-BEARING INVARIANT). It imports `@ever-zero/core` as **types only**
> (`Output`/`Delta`/`Untrusted`) and carries no model, no kit, no kernel. Spec:
> `docs/specs/040-client-sdk/`. License: Apache-2.0. Private/`restricted` publish.

## Authoritative surface (vendored contract)

The public surface is the **vendored, authoritative contract** at
`docs/specs/040-client-sdk/contracts/client-sdk.ts` — that docs/specs copy is authoritative; this
package re-states the SAME surface with real implementations in `src/`, and the two move together
when the contract changes. Do **not** import the docs/specs file at runtime (it is illustrative TS).

**RECONCILIATION (FR-014):** the contract surface — `createEverClient(config)` → `EverClient`
(`fetch`/`stream`/`session`/`info`); `EverSession.send`/`stream`/`close`; `EverResponse<T>` +
`Provenance`; the locally-minted `ClientTransportRef`; credential-by-name via `authTokenRef` —
**supersedes** the older vocabulary still present in `spec.md`/`plan.md`/`tasks.md` (`createClient`,
`session.turn()`, `TurnResult`, `StreamEvent`, `EverErrorKind`, `AuthDescriptor`). Mapping:
`createClient`→`createEverClient`, `turn()`→`send()`, `TurnResult`→`EverResponse`, `StreamEvent`→core
`Delta`, `EverErrorKind`→`EverClientError.code`, `AuthDescriptor`→`authTokenRef`.

## Public surface

The sole barrel `src/index.ts` re-exports exactly the enumerated surface
(`createEverClient` · `EverClient` · `EverSession` · `EverResponse` · `Provenance` · `Audience` ·
`ClientTransport` · `EverClientError` · `DeploymentInfo`), pinned by `test/public-surface.test.ts`:

- **Factory:** `createEverClient(config: EverClientConfig): EverClient`.
- **Token:** `ClientTransportRef` — the swappable transport seam (Principle 8), minted **locally**
  via `@ever-zero/plugin`'s `defineToken` with id `ever.client.transport`. It is a **client-internal**
  seam resolved by the client per instance, **never** registered with or resolved by the kernel.
- **Types:** `EverClient`, `EverSession`, `EverClientConfig`, `EverResponse`, `Provenance`,
  `TurnOptions`, `ResourceRef`, `DeploymentInfo`, `Audience`, `EverClientError`, `ClientTransport`,
  `TransportRequest`, `TransportResponse`, `TransportEvent`.

## Network host + named secret (least privilege)

- **Declared network host:** the SDK speaks to exactly ONE origin — the `baseUrl` you pass to
  `createEverClient` (e.g. `http://localhost:3000`). It contacts no other host; it has no telemetry,
  no analytics, and no model/gateway endpoint of its own.
- **Named secret (Principle 9):** a credential is referenced **by name** via `authTokenRef` (e.g.
  `"EVER_API_TOKEN"`), resolved from the host environment at request time (lazy, `TODO(Q4)`). A
  literal secret **value** is rejected at construct. The resolved secret is never stored on the
  public config, never serialized into a `EverResponse`/`EverClientError`, and never logged. Omit
  `authTokenRef` entirely for an open, creds-free deployment.

## Creds-free quickstart

```ts
import { createEverClient } from "@ever-zero/client";

// 1. Construct against a deployment — no secret needed for an open/creds-free deployment.
const client = createEverClient({ baseUrl: "http://localhost:3000" });

// 2. Fetch one stable resource as a chosen audience projection (default audience: "json").
const res = await client.fetch({ path: "/careers" }, { audience: "json" });
//   res.data is branded Untrusted (P6) — clear the policy gate before trusting it.
//   res.provenance carries the deployment's reported model/dataVersion/seed (P5).

// 3. The SAME plan, every audience (bi-modal, NFR-001) — never a fifth SDK-only shape.
const human = await client.fetch({ path: "/careers" }, { audience: "html" });
const agent = await client.fetch({ path: "/careers" }, { audience: "markdown" });

// 4. A durable, multi-turn session referenced by id (the deployment owns the conversation).
const session = await client.session();
const turn = await session.send("show me remote roles", { audience: "json" });

// 5. Stream a turn as ordered core Deltas, ending in exactly one terminal `final`.
for await (const delta of session.stream("and in Europe?", { audience: "json" })) {
  if (delta.kind === "final") { /* delta.output is the branded, inert Output */ }
}

// 6. Cancel in-flight work — an aborted turn rejects with code "aborted", never a fabricated final.
const ctrl = new AbortController();
const p = client.fetch({ path: "/careers" }, { audience: "json", signal: ctrl.signal });
ctrl.abort();

// 7. Typed failures only — a 404 surfaces a EverClientError { code: "not-found", status: 404 }.
try { await client.fetch({ path: "/nope" }); }
catch (err) { /* err is a typed EverClientError, never an opaque transport error (P5) */ }
```

To run the SAME walkthrough fully **offline** (no network, no secret), swap in the in-process
transport over the deterministic fake deployment (`test/fakes/fake-deployment.ts`, Principle 8) — see
`test/e2e-roundtrip.test.ts`.

## Served-surface conformance (FR-013, CON-002)

The SDK is a thin CLIENT of a deployment's already-served bi-modal surfaces; it assumes no route or
response shape a serving plugin does not expose. `test/served-surface-conformance.test.ts` drives the
transport against fixtures shaped like the served responses of `@ever-zero/proto-rest` (the `json`
Output projection), `@ever-zero/llms-txt` (the `markdown` document), and `@ever-zero/proto-mcp` (the
`{ resources, tools, prompts }` projection), and asserts the SDK lowers each into a typed
`EverResponse`/`Delta` while issuing only the routes those plugins serve. The EXACT served
route/format mapping is owned by the serving plugins and is recorded as `TODO(Q7)` until they land in
the same tree (then the fixtures become the live served responses).

## Constitution alignment

- **P5** — every response carries `Provenance`; a failure surfaces a typed `EverClientError`, never a
  fabricated/empty result.
- **P6** — response `data` is branded `Untrusted` until the consumer clears the policy gate; the SDK
  marks, it never silently trusts.
- **P7 / NFR-001** — the four audiences are projections of the SAME underlying plan for an intent;
  the SDK introduces no fifth, SDK-only representation.
- **P8** — the wire transport is swappable behind `ClientTransportRef` (HTTP default; in-process for
  tests; relay).
- **P9** — credentials are referenced **by name** (`authTokenRef`); a literal secret value is
  rejected; the resolved secret is never stored on the public config, serialized, or logged.
- **P11** — every method addresses a stable, crawlable URL.
- **P12** — one typed surface; the named entry point is `createEverClient`.

## Dependency posture

`dependencies`: `@ever-zero/core` (**types only**), `@ever-zero/plugin` (for `defineToken`),
`@standard-schema/spec`. **No** `@ever-zero/runtime`, **no** `@ever-zero/kernel`, **no** model SDK / agent
framework / AI gateway.

## Module map (`src/`)

- `index.ts` — the sole public barrel: it re-states EXACTLY the contract surface — the contract types
  (re-exported from the layout modules below) + the runtime values `createEverClient` (`./client.ts`)
  and `ClientTransportRef` (`./transport.ts`). Nothing else leaks (`test/public-surface.test.ts`).
- `audience.ts` — the bi-modal `Audience` union + `ResourceRef` addressing (P7/P11), plus the
  `AUDIENCES`/`isAudience` helpers. No fifth representation (NFR-001).
- `result.ts` — the `EverResponse<T>` envelope + `Provenance` (P5/P6).
- `errors.ts` — the typed `EverClientError`, its constructor, and the stable status→code mapper
  `codeForStatus` (P5 — a failure is always a typed code, never an opaque transport error). Also
  exposed as the `@ever-zero/client/internal-errors` subpath for the mapper's unit test.
- `client.ts` — `createEverClient`: wires transport (P8) + by-name credential resolution (P9) + the
  audience-projection request paths (P7/P11). Rejects a literal secret value at construct (P9).
- `transport.ts` — the default platform-`fetch` transport (no HTTP-client dep, NFR-006) + the single
  `ClientTransportRef` mint.
- `turn.ts` — the one-shot `fetch`/`send` path → `EverResponse`; non-200 → typed `EverClientError`
  (P5, via `errors.codeForStatus`); 200 body branded `Untrusted` (P6) + provenance lifted from the wire.
- `stream.ts` — lowers wire `TransportEvent`s to ordered core `Delta`s ending in exactly one `final`;
  an `AbortSignal` abort terminates distinctly (`code: "aborted"`), never a fabricated `final`.
- `session.ts` — durable sessions referenced by id (new vs. resume-by-id, never forks).
- `auth.ts` — lazy, request-time credential resolution **by name** from the environment (P9).
- `validate.ts` — the trust-boundary helpers: the credential-name guard (P9) + `Untrusted` branding
  (P6). `@ever-zero/core` is **types only**, so branding/Delta construction is applied inline (the brand's
  runtime form is the identity), keeping the dependency edge type-only (NFR-002, verified by
  `test/no-vendor.test.ts`).

## Tests (creds-free, offline-deterministic)

All tests run offline against a deterministic in-memory four-audience fake deployment
(`test/fakes/fake-deployment.ts`) plus an in-process `ClientTransport` substituted via the swappable
seam — **no network, no model key, no secret**. Coverage: `public-surface` (FR-014), `create-client`
(FR-001/FR-005/NFR-005), `session` (FR-011/FR-012), `turn-audience` (FR-002/FR-004/NFR-001), `stream`
(FR-006/FR-009/FR-015), `errors` (FR-010/FR-012/NFR-003), `inert-untrusted` (FR-004/NFR-004),
`module-layout` (the plan.md U4 file layout + the typed status→code mapper), `no-vendor` (NFR-002),
`e2e-roundtrip` (the whole surface end-to-end: createEverClient → session → fetch/send across all
four audiences → stream → typed error path; FR-005/006/007/008/010, NFR-001), and
`served-surface-conformance` (the SDK consumes the served shapes without assuming an absent route;
FR-013, CON-002).

> Open research items, marked in-code: `TODO(Q1)` capability negotiation via `info()`, `TODO(Q2)`
> unknown/forbidden session, `TODO(Q3)` mid-turn resume durability, `TODO(Q4)` credential-resolution
> timing (default lazy-at-request), `TODO(Q5)` client-side unrecognized-audience pre-flight,
> `TODO(Q6)` intra-session concurrency, `TODO(Q7)` the exact served route/format mapping (pinned once
> the serving plugins land in-tree). Each rides a `test.todo` in `test/clarifications.todo.test.ts`
> so it stays visible in CI until Governance resolves it.

The Phase-E polish suite adds: `clarifications.todo` (one `test.todo` per open Q1–Q7) and
`secret-hygiene` (the resolved credential value never appears in the client config/object graph, any
`EverResponse`, any `EverClientError`, or anything written to the console — FR-002, NFR-005, P9).

## Quickstart verification — Scenarios 1–11 + NFR-001 (T035)

The `docs/specs/040-client-sdk/quickstart.md` walkthrough is executed against the BUILT package over
the deterministic, creds-free fake deployment (`test/fakes/fake-deployment.ts` via the swappable
in-process transport, P8) — no network, no model key, no secret. Result of the verification pass
(every step is covered by a passing test; status confirmed by `pnpm -F @ever-zero/client test`):

| # | Quickstart scenario | Covered by | Status |
|---|---|---|---|
| 1 | Open a client creds-free (default) | `create-client` · `e2e-roundtrip` | ✅ pass |
| 2 | A literal secret in `authTokenRef` is rejected (by-name, P9) | `create-client` · `secret-hygiene` | ✅ pass |
| 3 | One stable URL, four audiences — same URL, chosen projection | `turn-audience` · `e2e-roundtrip` | ✅ pass |
| 4 | Structured response is branded `Untrusted`, never auto-trusted (P6) | `inert-untrusted` | ✅ pass |
| 5 | Provenance rides along on every response (P5) | `turn-audience` · `e2e-roundtrip` | ✅ pass |
| 6 | Stream a turn — ordered core `Delta`s, exactly one terminal `final` | `stream` · `e2e-roundtrip` | ✅ pass |
| 7 | `AbortSignal` cancel terminates distinctly (`aborted`), no fake final | `stream` | ✅ pass |
| 8 | Durable session, referenced by id; resume-by-id never forks | `session` · `e2e-roundtrip` | ✅ pass |
| 9 | `info()` advertises the projected audiences (capability probe) | `e2e-roundtrip` | ✅ pass · refine `TODO(Q1)` |
| 10 | A missing/typed failure surfaces a typed `EverClientError` (P5) | `errors` · `e2e-roundtrip` | ✅ pass |
| 11 | Swap the transport in-process — same call sites (P8) | every test (in-process transport) | ✅ pass |
| — | **NFR-001** — the four audiences project the SAME plan for one intent | `turn-audience` · `e2e-roundtrip` | ✅ pass |

Steps blocked only on an open research item are flagged inline above with their `TODO(Qn)`; none
blocks the creds-free walkthrough — the exact wire audience-selector and served route mapping are
`TODO(Q5)`/`TODO(Q7)`, pinned once the serving plugins land in-tree, and do not change the public
surface a consumer calls.

## Follow-up — additive consuming layers (NOT built here, T036)

`@ever-zero/client` is the dependency-light transport foundation; the layers below CONSUME it additively
and are deliberately out of scope for this package (no existing file is modified to add them):

<!-- TODO(follow-up): a thin `0` CLI affordance in `apps/cli/` that drives @ever-zero/client to fetch a
     deployment surface / run a session from the terminal. -->
<!-- TODO(follow-up): a future `@ever-zero/client-react`-style bindings package (hooks/components over
     @ever-zero/client's fetch/stream/session) — a separate package, never folded into this transport core. -->
<!-- TODO(follow-up): platform / hosted-console consumption of @ever-zero/client for remote deployments
     (durable sessions over a relay transport via the swappable `ClientTransportRef` seam). -->

- A thin `0` CLI affordance (`apps/cli/`) that uses the SDK to fetch a surface / run a session.
- Frontend framework bindings — a future `@ever-zero/client-react`-style package over `fetch`/`stream`/
  `session`.
- Platform / hosted-console consumption (durable sessions over a relay transport, swapped in behind
  `ClientTransportRef`).
