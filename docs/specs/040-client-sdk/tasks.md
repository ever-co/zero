# Tasks: Ever Zero client SDK

**Plan**: ./plan.md · **Spec**: ./spec.md · **Contracts**: ./contracts/

> Scope: a new, additive foundation package **`@ever-zero/client`** — a small, dependency-light,
> fully-typed TypeScript client that drives a *running* Ever Zero deployment by base URL +
> credential-by-name: sessions, turns, streaming, and typed responses negotiated across the
> four bi-modal surfaces (`html`/`markdown`/`json`/`mcp`). It **consumes** the surfaces a
> deployment already serves (REST/JSON `@ever-zero/proto-rest` 009, Markdown/`llms.txt`
> `@ever-zero/llms-txt` 009/018, MCP `@ever-zero/proto-mcp` 009/025) and the `Output`/`Delta`/audience
> shapes of `@ever-zero/core` (002/018) — it redefines none of them and adds no server-side seam.
> the design. Out of scope: `AgentRuntimeRef`/materialization/`ProjectLayoutRef`/
> `ChannelProviderRef`, UI bindings, `0` CLI verbs, multi-language ports.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can
> run in parallel (different files, no shared state); every task names the concrete file
> path it touches. Order is dependency-aware: Setup → Tests-first (TDD, written to fail) →
> Core → Integration → Polish.
> **TDD rule:** every test file is authored to FAIL before its implementation begins.
> The four bi-modal surfaces and the `Output`/`Delta`/audience shapes are **consumed as
> imported types / served HTTP**; this feature does not define them (Out of Scope). Genuine
> open questions ride explicit `// TODO(Qn)` markers (Q1 capability probe, Q2 unknown-session,
> Q3 mid-turn resume, Q4 credential-resolution timing, Q5 audience validation, Q6 session
> concurrency, Q7 served endpoints/format), never invented semantics.

---

## Phase A — Setup

- **T001** Create the package manifest at `packages/client/package.json` — name `@ever-zero/client`,
  `"type": "module"`, `exports` → `./src/index.ts`, scripts `build` (`tsc -p tsconfig.json`) /
  `typecheck` (`tsc --noEmit`) / `test` (`vitest run`), dependency `@ever-zero/core` (types only),
  devDeps `vitest` + the shared `@ever-zero/typescript-config`, and `publishConfig.access: "restricted"`
  (every `@ever-zero/*` package is private) (CON-001, NFR-005).

- **T002** [P] Add the TS config at `packages/client/tsconfig.json` extending the workspace base
  (`tsconfig.base.json`), `rootDir: src`, `composite: true`, pure ESM/NodeNext (CON-001, P12).

- **T003** [P] Scaffold the SOLE public barrel at `packages/client/src/index.ts` re-exporting
  ONLY the contract surface (`createClient`, `EverClient`, `EverSession`, `TurnOptions`,
  `TurnResult`, `StreamEvent`, `Audience`, `EverClientError`, `EverErrorKind`, `AuthDescriptor`)
  as empty stubs/`type` placeholders for now (FR-014).

- **T004** [P] Write the authoritative contract `docs/specs/040-client-sdk/contracts/client-sdk.ts`
  — the illustrative TypeScript public client surface with the `/** … */` header (Feature, Constitution P7/P12, a `LOAD-BEARING INVARIANT:` line),
  marked "Illustrative TypeScript, not an implementation." (FR-014; spec Key Entities).

- **T005** [P] Write `docs/specs/040-client-sdk/contracts/client-sdk.schema.json`
  (`$schema` draft/2020-12, `$id` `https://zero.ever.co/schemas/040/client-sdk.schema.json`) for the
  wire-facing turn request, turn-result envelope, and error envelope the SDK validates; field
  descriptions cite FR-006/010/011; closing `"$comment"` ties to Principles 5/6/7 (NFR-003/004).

- **T006** [P] Author the deterministic, creds-free fake deployment at
  `packages/client/test/fakes/fake-deployment.ts` — an in-memory four-audience responder
  (`html`/`markdown`/`json`/`mcp`) backed by a fixed plan per intent, a fake session store, a
  scripted incremental stream, and scripted structured errors; **no network, no model key** (repo
  standard; powers all Phase B assertions deterministically).

---

## Phase B — Tests first (TDD, written to FAIL)

- **T007** [P] Write `packages/client/test/public-surface.test.ts` — asserts `src/index.ts`
  exports EXACTLY the contract surface and nothing more, matched against
  `contracts/client-sdk.ts` (FR-014). Must fail.

- **T008** [P] Write `packages/client/test/create-client.test.ts` — asserts `createClient({ baseUrl,
  auth })` returns a typed `EverClient`, resolves the credential by name from the named source, and
  that the raw secret value appears in NO field of the returned client config (FR-001, FR-002,
  NFR-005); mark the resolution-timing branch `// TODO(Q4)`. Must fail.

- **T009** [P] Write `packages/client/test/session.test.ts` — asserts `client.session()` returns a
  `EverSession` with a stable id and that `client.session({ id })` with the same id addresses the
  same conversation (not a new one); mark the unknown/forbidden-session branch `// TODO(Q2)` and the
  intra-session concurrency branch `// TODO(Q6)` (FR-003). Must fail.

- **T010** [P] Write `packages/client/test/turn-audience.test.ts` — asserts `session.turn({ intent })`
  resolves the deployment-default audience and reports it; asserts `audience: 'json'` returns the
  structured plan under a typed accessor; asserts `audience: 'markdown'` then `'html'` for the same
  intent are both derived from the same underlying plan (bi-modal); mark an unrecognized-audience
  branch `// TODO(Q5)` (FR-004, FR-005, FR-006, FR-007, NFR-001). Must fail.

- **T011** [P] Write `packages/client/test/stream.test.ts` — asserts `session.stream({ intent })`
  yields ordered typed events and TERMINATES in exactly one terminal event whose payload is
  equivalent in kind to `turn(...)` for the same input, and that an `AbortSignal` abort terminates
  distinctly without emitting a terminal event the caller could mistake for completion; mark the
  mid-turn-resume branch `// TODO(Q3)` (FR-008, FR-009, FR-015). Must fail.

- **T012** [P] Write `packages/client/test/errors.test.ts` — asserts a deployment's structured error
  maps to a `EverClientError` with a stable `kind` (`auth-rejected`/`gate-refused`/
  `intent-unresolved`/`audience-unavailable`/`not-found`/`aborted`/`transport`) carrying the
  deployment's reported reason; asserts a missing audience surfaces a typed `audience-unavailable`
  error (no silent degrade, no fabricated success); mark the capability-probe branch `// TODO(Q1)`
  (FR-010, FR-012, NFR-003). Must fail.

- **T013** [P] Write `packages/client/test/inert-untrusted.test.ts` — asserts the `json`-audience
  payload is delivered as inert `Untrusted<>` data the SDK never executes and never marks as
  gate-cleared (FR-011, NFR-004). Must fail.

- **T014** [P] Write `packages/client/test/no-vendor.test.ts` — guard asserting the `@ever-zero/client`
  dependency graph contains NO model SDK, agent framework, or AI gateway, and imports `@ever-zero/core`
  as types only (NFR-002, NFR-005; Principle 12). Must fail.

---

## Phase C — Core implementation

- **T015** Implement the audience model at `packages/client/src/audience.ts` — the
  `Audience = 'html' | 'markdown' | 'json' | 'mcp'` union and per-audience payload typing; no fifth
  representation (FR-005, NFR-001). Makes the audience-typing parts of T010 compile.

- **T016** Implement the result/event types at `packages/client/src/result.ts` — `TurnResult`
  (discriminated by `audience`; `json` payload as inert `Untrusted<>` plan) and `StreamEvent` (the
  consuming mirror of `Delta` `partial`/`tool-call`/`final`), importing the `Output`/`Untrusted<>`
  shapes from `@ever-zero/core` as types (FR-006, FR-008, FR-011, NFR-004). Helps T010/T011/T013 pass.

- **T017** Implement the error taxonomy at `packages/client/src/errors.ts` — `EverClientError` +
  the stable `EverErrorKind` union and the transport→typed mapping; never an opaque transport error
  in place of the deployment's reason (FR-010, FR-012, NFR-003). Makes T012 pass.

- **T018** Implement credential-by-name at `packages/client/src/auth.ts` — `AuthDescriptor`
  (`secretName`, optional `scheme`) and the request-time by-name resolution hook; never stores or
  serializes a raw secret (FR-002, NFR-005); resolution-timing branch `// TODO(Q4)`. Makes the
  secret-hygiene parts of T008 pass.

- **T019** Implement the transport at `packages/client/src/transport.ts` — the platform
  `fetch` + WHATWG-stream layer (per-call headers/timeout, `AbortSignal` wiring, stable-URL
  addressing); no HTTP-client dependency (FR-013, FR-015, FR-016, NFR-006, NFR-007).

- **T020** Implement boundary validation at `packages/client/src/validate.ts` — validate inbound
  turn-result/error payloads against the wire schema (Standard-Schema posture) and hand back typed,
  inert values; reject malformed payloads as a typed error rather than trusting them
  (NFR-003, NFR-004).

- **T021** Implement the turn path at `packages/client/src/turn.ts` — `turn(options)` →
  `TurnResult`: audience negotiation + deployment default, transport call, boundary-validate, typed
  result; unrecognized-audience branch `// TODO(Q5)` (FR-004, FR-005, FR-006, FR-007). Makes T010 pass.

- **T022** Implement the stream path at `packages/client/src/stream.ts` — `stream(options)` as a
  typed async-iterable producing ordered events ending in exactly one terminal event, with distinct
  abort on the supplied `AbortSignal`; mid-turn-resume branch `// TODO(Q3)` (FR-008, FR-009, FR-015).
  Makes T011 pass.

- **T023** Implement the session at `packages/client/src/session.ts` — `EverSession` (stable id,
  new vs. resume-by-id) wiring `turn`/`stream`; unknown/forbidden-session `// TODO(Q2)`,
  intra-session concurrency `// TODO(Q6)` (FR-003, FR-004, FR-008). Makes T009 pass.

- **T024** Implement the client + factory at `packages/client/src/client.ts` — `createClient(options)`
  → `EverClient` (base URL, auth-by-name, default per-request options, session factory); no raw
  secret in the public config object (FR-001, FR-002, FR-003, NFR-005). Makes T008 pass.

- **T025** Finalize the public barrel at `packages/client/src/index.ts` — re-export EXACTLY the
  contract surface (the T015–T024 exports), nothing more (FR-014). Makes T007 pass.

---

## Phase D — Integration

- **T026** Add `@ever-zero/client` to the pnpm workspace recognition by placing it under the existing
  `packages/*` glob (no root edit needed beyond confirming `packages/client/` resolves) and confirm
  Turborepo `build`/`typecheck`/`test` pick it up via `^build` ordering against `@ever-zero/core`
  (CON-001; repo build model). Wire the package into the root build only if a new filter is required.

- **T027** [P] End-to-end SDK round-trip over the fake deployment at
  `packages/client/test/e2e-roundtrip.test.ts` — `createClient` → `session()` → `turn` across ALL
  four audiences → `stream` to the one terminal event → typed error path, all creds-free and offline,
  asserting the same plan underlies every audience for one intent (FR-005/006/007/008/010, NFR-001).
  Must fail before Phase C completes, pass after.

- **T028** [P] Conformance test that the SDK consumes the SERVED surface shapes (009/025) without a
  server-side change at `packages/client/test/served-surface-conformance.test.ts` — drive the
  transport against fixtures shaped like the `@ever-zero/proto-rest` / `@ever-zero/llms-txt` / `@ever-zero/proto-mcp`
  served responses and assert no SDK code assumes a route those plugins do not expose; record any gap
  as `// TODO(Q7)` (FR-013, CON-002). Must fail before, pass after.

- **T029** Author `packages/client/README.md` — the package role, the enumerated public surface
  (`createClient` · `EverClient` · `EverSession` · `TurnResult` · `StreamEvent` · `Audience` ·
  `EverClientError` · `AuthDescriptor`), the declared network host + named secret (least privilege),
  and a creds-free quickstart; License Apache-2.0; private/`restricted` publish (every package has a README;
  FR-014, NFR-005).

---

## Phase E — Polish

- **T030** [P] Write `docs/specs/040-client-sdk/data-model.md` — the SDK entities as TS-ish
  interfaces (`EverClient`/`ClientOptions`, `EverSession`, `TurnOptions`, `Audience`, `TurnResult`,
  `StreamEvent`, `EverClientError`/`EverErrorKind`, `AuthDescriptor`) + validation rules
  (boundary-validate, secrets-by-name, inert returns, exactly-one-terminal-event, honest absence),
  referencing the contracts.

- **T031** [P] Write `docs/specs/040-client-sdk/research.md` — the 9 Phase-0 decisions, each
  **Decision / Rationale / Alternatives considered**, citing the design / Constitution
  principle; the genuine gaps marked `[NEEDS CLARIFICATION]` (Q1–Q7).

- **T032** [P] Write `docs/specs/040-client-sdk/quickstart.md` — the creds-free walkthrough
  (install → `createClient` with `auth: { secretName }` → session → `turn` default + per-audience →
  same-plan-behind-audiences → `stream` + `AbortSignal` cancel → typed `EverClientError` → declared
  host + named secret), exercised against the fake deployment so it runs offline.

- **T033** [P] Edge-case coverage stubs for the open clarifications at
  `packages/client/test/clarifications.todo.test.ts` — one `test.todo` per `[NEEDS CLARIFICATION]`
  (Q1 capability probe, Q2 unknown/forbidden session, Q3 mid-turn stream resume, Q4 credential
  resolution timing, Q5 audience validation, Q6 session concurrency, Q7 served endpoints/format) so
  each gate stays visible in CI until resolved.

- **T034** [P] Secret-hygiene regression guard at `packages/client/test/secret-hygiene.test.ts` —
  assert no resolved secret value appears in the client config, any `TurnResult`, any
  `EverClientError`, or any value the SDK logs (FR-002, NFR-005).

- **T035** [P] Quickstart verification pass — execute every step in
  `docs/specs/040-client-sdk/quickstart.md` against the built package over the fake deployment and
  record results inline as a checklist (Scenarios 1–11, NFR-001), flagging any step blocked by
  Q1–Q7.

- **T036** [P] Follow-up stubs for the additive consuming layers (NOT implemented here) noted in the
  plan: a thin `0` CLI affordance that uses the SDK (`apps/cli/`), frontend framework bindings
  (a future `@ever-zero/client-react`-style package), and platform/hosted-console consumption — recorded
  as `// TODO` follow-up markers in `packages/client/README.md` so the additive boundary is explicit. No existing file is modified.
