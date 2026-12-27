# Research: Runtime provider — Eve (`@ever-zero/plugin-runtime-eve`)

**Spec**: ./spec.md · **Repo**: ever · **Phase**: 0 — Research

> Scope: the decisions behind the OPT-IN integration plugin `@ever-zero/plugin-runtime-eve`, which
> integrates the external OSS framework **Eve** (Vercel's Apache-2.0 durable-agent framework)
> as an Ever Zero runtime behind the 035 runtime seam. Ever Zero materializes Eve's project from facts
> (037 generation layer) and runs Eve via its **public surface only** — the `eve` / `eve/client`
> package and the `/eve/v1` protocol — never vendoring or forking Eve. Eve is opt-in; the native
> Ever Zero runtime stays the default. This is an **integration** feature, so it names the product
> (framed strictly as integration); every decision cites the design, the Eve facts, and the Constitution principle it rests on.

---

## Decision 1 — Integrate Eve as one opt-in plugin behind the runtime seam; never a default

**Decision.** Ship Eve support as a single, separate package `@ever-zero/plugin-runtime-eve` that
PROVIDES the 035 runtime seam (`AgentProviderRef` v1 → `AgentRuntimeRef` v2). It is **opt-in
only**, selected by token in `ever.yml` `providers.agent`; merely installing it is inert. The
native Ever Zero runtime remains the default.

**Rationale.** OSS-only defaults is a binding rule: every Ever Zero default must be fully OSS,
and Eve — a **Vercel-ecosystem framework** — can only ever be an explicit opt-in. Eve's own license is
Apache-2.0, which is OSS-friendly, but a permissive license is *necessary, not sufficient*: a
dep is still a dep, and enabling the plugin pulls Eve + Nitro + the `ai` (AI SDK v7) peer into
the project, so it must be selected, never assumed. Constitution P8 names "the agent framework"
as a swappable interface outright, so a guest runtime delivered as a plugin is constitutionally
anticipated.

**Alternatives considered.**
- *Make Eve a default or auto-select it when installed.* Rejected outright by the OSS-only rule
  and the explicit-opt-in rule — an installed-but-unselected plugin must stay dormant.
- *Fold Eve support into the core.* Rejected: it would couple `@ever-zero/core` to a vendor
  framework and violate modularity (NFR-005); the seam exists precisely so guests live in their
  own packages.

---

## Decision 2 — Drive Eve as a SERVICE (supervise / attach), because it has no in-process API

**Decision.** Treat Eve as a **running HTTP service**: in the default `subprocess` mode the
plugin runs `eve build` + `eve start` and supervises the child Nitro process; in `attach`/
`remote` mode it connects to an already-running Eve at `EVE_BASE_URL` and supervises nothing.
A host never loads or compiles an Eve agent in-process.

**Rationale.** This is fixed by Eve's own public API surface: **there is NO public in-process
Node API to load + compile + run an Eve agent** — its public barrel exports only `defineAgent`
and `defineRemoteAgent`; the compiler, discovery, harness, and runtime are framework internals
(§A.7). A host can
only invoke a *running* Eve agent over HTTP. This is the precise inverse of an in-process
harness: Ever Zero has **no choice** but to supervise/attach a service. The Platform already
supervises a long-lived foreign child today (the hosted `0` console spawns `0 ui` via a
swappable `SessionCommand` + injected `spawn`), so the
plugin reuses that proven shape — a swappable command + an injected spawner — keeping it unit-
testable and letting the hosted tier substitute its own process manager.

**Alternatives considered.**
- *Import an Eve runtime module and call it in-process (as a harness-style guest would).*
  Impossible — no such public API exists (`§A.7`). Reaching into Eve internals to fake one is
  forbidden by the modularity-first rule (Decision 3).
- *Always attach to a remote Eve, never supervise.* Rejected as the default: it would push Eve's
  full self-host substrate onto every operator. Attach is offered as the opt-in for hosted/
  shared deployments (Decision 6), not the baseline.

---

## Decision 3 — Drive Eve EXCLUSIVELY through `eve/client` / `/eve/v1`; never hand-roll or vendor

**Decision.** All communication with the Eve service goes through the official typed client
**`eve/client`** (`Client` / `ClientSession` / `ClientError`) speaking the stable `/eve/v1`
protocol. The plugin never opens raw `/eve/v1` sockets, never reimplements the NDJSON event
stream, never vendors or forks Eve source, and never imports an Eve internal. The materialized
agent uses only the public `eve` package (`defineAgent`, `defineTool`, `defineSkill`, …).

**Rationale.** Two binding rules make this non-negotiable: the official-SDK rule
("use `eve` / `eve/client`, do not hand-roll an HTTP
client for Eve's protocol") and the modularity-first rule (public surfaces only,
never vendor runtime code; reimplement ideas natively, never copy). This is what keeps the litmus test true — *Ever Zero integrates Eve via an optional
plugin*. `/eve/v1` is documented in the contracts only to explain
*what the client speaks*, not as a surface Ever Zero codes against.

**Alternatives considered.**
- *Hand-roll a thin HTTP client for `/eve/v1` to avoid the `eve/client` dependency.* Rejected by
  the official-SDK rule; it also re-creates the ~30-event NDJSON protocol Ever Zero would then have to
  track across Eve's pre-1.0 breaking changes.
- *Vendor a subset of Eve's runtime to run agents directly.* Forbidden by modularity-first; it
  would also make the data repo's runtime Eve-derived rather than Eve-integrated.

---

## Decision 4 — Materialize Eve's `agent/` tree from facts via the 037 engine (reused unchanged)

**Decision.** Because Eve's compiler expects a **directory of code** (`agent/*.ts`) and an Ever Zero
data repo holds none (P1), the plugin registers an **Eve `MaterializationTarget`** against the
037 `MaterializationProviderRef`. It declares the Eve required-artifacts manifest; the 037
engine produces the artifacts using its existing six-step pipeline — **deterministic templating**
for `agent.ts` / `instructions.md` / `channels/*.ts` / `connections/*.ts` / `schedules/*.ts`,
**constrained AI generation** for `tools/*.ts` from a `tools/<n>.yaml` or a tool learned in the
`0` chat, and **verbatim copy** for `skills/<n>/SKILL.md`. The plugin owns only the *manifest*
and the *validator slot*, never a second generator.

**Rationale.** The generation/materialization layer is the keystone designed exactly for this:
"even a code-shaped runtime is just an opt-in plugin" holds without violating facts-never-code
(037 spec; applied to Eve). Reusing the
Phase-2 pipeline unchanged means only the *target manifest* and the *run mechanism* are new —
the materializer, eval-gate, cache key, `Untrusted` + gate, and optional commit are all reused.
Eve's identity is **path-derived** (no `name`/`id` fields on `define*`), so the materializer
never synthesizes identifiers — it places files at the right paths and the names fall out of the
layout, making deterministic templating cleaner.

**Alternatives considered.**
- *Require the user to author the `agent/` tree by hand.* Rejected by the HARD RULE — code is
  never *required* in the data repo; the creds-free, code-free path is the default. The user
  MAY bring code (an imported `agent/`), in which case the engine fills only the gaps.
- *Build an Eve-specific code generator inside the plugin.* Rejected: it would duplicate the 037
  engine and split the deterministic-vs-AI discipline; the plugin is a *registrant*, not a new
  pipeline (037 invariant 4).

---

## Decision 5 — The eval-gate validator for the Eve target is `eve info`

**Decision.** In the 037 eval-gate's runtime-validator slot (L2), the Eve target invokes Eve's
own **`eve info`** through its public CLI. The gate is: **typecheck (always) + `eve info`
(always) + an optional golden eval (before `commit`)**, in cheapest-first order. The generated
`.ts` is born `Untrusted` and stays so until it clears the policy gate.

**Rationale.** `eve info` exercises Eve's own discovery + compile over the materialized tree, so
a tree that passes it is one `eve build` will accept — catching a bad AI-codegen'd `tools/<n>.ts`
**before any service is started** (the Eve analogue of
the Flue plugin's `flue` build validator). Invoking the runtime's own validator through its
public surface (never reimplementing its validity rules) is exactly the 037 L2 contract
(037 FR-009; NFR-007).

**Alternatives considered.**
- *Trust typecheck alone.* Rejected: a typed module can still violate Eve's discovery/compile
  expectations; the runtime's own validator is mandatory in the 037 gate.
- *Reimplement Eve's compile checks inside Ever Zero.* Rejected by modularity-first and the 037 L2
  rule — the validator is owned by Eve and run through its CLI, never copied.

---

## Decision 6 — Topology: `subprocess` default, `attach` (`EVE_BASE_URL`) for hosted/remote

**Decision.** Default to `subprocess` (self-contained: `eve build` + `eve start`, drive the
local origin). When `EVE_BASE_URL` is set (a by-name secret, P9), switch implicitly to `attach`
— connect `eve/client` to that origin and supervise nothing. The `run` path is **identical** in
both modes (`eve/client` `ClientSession` over `/eve/v1`); only `boot`/`attach`/`dispose` differ.

**Rationale.** The design fixes this topology. Subprocess is the self-contained default for local dev and single-tenant self-host;
attach lets the hosted tier run and scale Eve independently of Ever Zero, with Ever Zero as a pure client.
This is exactly Eve's documented framework-mount pattern for non-Vercel hosts
(`EVE_*_PRODUCTION_ORIGIN`, `EVE_ROUTE_PREFIX` = `/eve/v1`, reverse-proxy `/eve/v1/*`) — with Ever Zero as the integrator. Keeping `run` identical
across modes keeps the hot path runtime-agnostic.

**Alternatives considered.**
- *A single supervised-only topology.* Rejected: a shared/hosted Eve cannot be supervised by
  every Ever Zero process; attach is required for multi-tenant hosting.
- *An explicit `mode:` with no implicit attach.* Kept available, but presence of `EVE_BASE_URL`
  implies attach so the common hosted case needs no extra key.

---

## Decision 7 — Provision the self-host substrate with OSS defaults (subprocess mode only)

**Decision.** In `subprocess` mode, provision the four things `eve start` needs: (1) a durable
workflow store — a writable gitignored **`.workflow-data`** dir (the SDK local world); (2) an
**OSS sandbox backend** (`just-bash` default; `docker`/`microsandbox` opt-in; `vercel` opt-in
only); (3) a **model credential** by name (`AI_GATEWAY_API_KEY` or a provider key); (4)
**route-auth secrets** by name. Schedules additionally need **Nitro's scheduled-task runner**
(native — Ever Zero's substrate *is* Nitro). In `attach`/`remote` mode all four are the upstream
operator's responsibility.

**Rationale.** A bare HTTP host is not enough for self-host — Eve's durability **is** the
Workflow DevKit, and its "world" is eve-owned and not a public API yet, so self-host uses the
SDK local world that persists to `.workflow-data` (§A.7). Eve's `defaultBackend()` auto-picks **Vercel → Docker →
microsandbox → just-bash**; Vercel Sandbox is commercial, so the OSS-only rule forbids it as a
default — the plugin pins an OSS backend and exposes `vercel()` as an explicit opt-in
(`§A.5`). Cron on self-host needs Nitro's scheduled-task runner — the *same* gap
Ever Zero has natively (`0 schedule` writes config but execution is `TODO(infra)`) and the *same* fix,
native because the substrate is Nitro v3/h3 (`§C`) — so the two are one shared
piece of infra.

**Alternatives considered.**
- *Default the sandbox to Eve's `defaultBackend()`.* Rejected: it auto-picks the commercial
  Vercel Sandbox first, violating OSS-only defaults.
- *Swap Eve's Workflow "world" for a custom backend.* Rejected: the world swap is not a public
  API yet (`§A.2`); the plugin uses the local-world disk for self-host and lets the hosted tier
  own the world choice.

---

## Decision 8 — Map one render request to one Eve TURN; reserve durability for channels/schedules

**Decision.** An Ever Zero render that misses the cache maps to exactly **one Eve turn** inside a
`ClientSession`, cache-first — not a whole durable session. Eve's durable, multi-turn, and
parked work (HITL `ask_question`, interactive OAuth, long subagents) belongs to the **channel**
and **schedule** paths, never the render path.

**Rationale.** Eve nests durability as session → turn → step; conflating a page render with a
durable session would provision a workflow store, checkpoint per step, and carry parking
machinery the web path never uses — defeating cache-first serving (P4) and dragging the Workflow
DevKit onto the hot path. Ever Zero's two-layer cache is the durability for the web path; most renders
never start a turn at all. Two handles keep the layers straight: `continuationToken` (channel-
owned resume) vs `sessionId`/`runId` (runtime-owned).

**Alternatives considered.**
- *Model every render as a durable Eve session.* Rejected: needless durable infrastructure on
  the hot path; contradicts cache-first (P4).
- *Expose Eve's full session lifecycle through v1 `generate`/`stream`.* Rejected: the request-
  shaped facet can't hold it; sessions are a v2 `AgentRuntimeRef` concern (Decision 9).

---

## Decision 9 — Ship v1 on `AgentProviderRef`; evolve to `AgentRuntimeRef` v2, purely additively

**Decision.** v1 attaches at the real, shipped **`AgentProviderRef`** with zero core change (the
impl drives the running Eve agent on cache miss and maps the result to `Output`). v2 then
provides the proposed **`AgentRuntimeRef`** from the *same plugin* — `boot`/`attach`/`dispose`
move the service lifecycle onto the seam, and `sessions`/`channels`/`schedules` expose Eve's
durable surfaces. `generate` delegates into `run`; nothing in v1 is removed.

**Rationale.** `run`/`stream` are the same shapes as `generate`/`stream`, so a v1 provider is a
strict subset of a v2 runtime — enrichment, never rewrite (035 LOAD-BEARING INVARIANT). The `agent-provider.ts` header already blesses this exact
adapter shape ("LangGraph, Mastra, LlamaIndex, and direct vendor SDKs each implement this SAME
contract … across hosted / local / in-browser backends"). Eve is the **strongest** case for the richer seam: it is the only guest with no in-process
API (so it *must* boot/attach a service) and ships the largest channel set (8) plus first-class
schedules. Shipping v1 first is the fastest path to "a data repo runs on
Eve"; v2 is where Eve stops fighting the seam — the never-remove rule made concrete.

**Alternatives considered.**
- *Wait for `AgentRuntimeRef` before shipping any Eve support.* Rejected: v1 ships end-to-end on
  the real seam today; deferring would delay the integration for no gain.
- *Replace `AgentProviderRef` with a new runtime-only seam.* Rejected: it would break every
  existing provider and the strict-subset property (FR-017).

---

## Decision 10 — Pin the Eve version and drive only stable surfaces (pre-1.0 posture)

**Decision.** Pin the Eve package version (`runtime.eve.eveVersion`); drive only stable surfaces
(`eve/client`, `/eve/v1`, the documented `define*` slots); avoid `experimental` fields in
materialized output; and treat an Eve upgrade as a deliberate, re-tested step — never an
automatic float.

**Rationale.** Eve is **0.11.7** (pre-1.0 public beta) with an explicit posture: "prefer
breaking changes; no legacy fallback logic," and `experimental` fields "can change/disappear any
release". Pinning + stable-
surfaces-only is how the integration stays correct across Eve's churn. Eve's only runtime
`dependency` is `nitro` and its only mandatory peer is `ai` (AI SDK v7) — so enabling the plugin
pulls a known, bounded dependency set, which is exactly why it must remain opt-in (`§A.8`).

**Alternatives considered.**
- *Float to Eve's latest.* Rejected: pre-1.0 breaking changes would silently break materialized
  output and the protocol the client speaks.
- *Use `experimental` fields for richer features.* Rejected: they can vanish any release; the
  plugin stays on documented, stable slots.

---

## Decision 11 — Ever Zero owns the multi-tenant ACL; Eve authenticates the route, Ever Zero authorizes the resource

**Decision.** When the plugin bridges Eve's channels, **Ever Zero owns the multi-tenant ACL** that
binds a `sessionId`/`continuationToken` to its owner and refuses cross-tenant resume. Eve's
route auth (the channel-layer `AuthFn` walk) authenticates the *route*; Ever Zero authorizes the
*resource*. Secrets are by name (P9), never enter the sandbox, and the model never sees them.

**Rationale.** Eve route auth fails closed (401 if all skip) but **does NOT enforce session
ownership — multi-tenant ACLs are the integrator's responsibility**. When Ever Zero bridges Eve, **Ever Zero is the integrator**,
so the ownership ACL is Ever Zero's obligation. This preserves Eve's two-trust-context security model
intact — app runtime (trusted: secrets, Node code) vs sandbox (isolated: no secrets, no path
back) — which aligns with Ever Zero's own `ServerSandbox` boundary; the plugin must weaken neither
(`§A.3`).

**Alternatives considered.**
- *Rely on Eve's route auth for tenant isolation.* Rejected: it explicitly does not enforce
  session ownership; cross-tenant resume would be possible without an Ever Zero-owned ACL.
- *Pass secrets into the sandbox for convenience.* Rejected: Eve's model must never see secrets;
  built-in `bash`/file tools run in the app runtime and proxy into the sandbox (`§A.3`).

---

## Open questions resolved into the spec

- **Run mechanism (in-process vs service).** Resolved (Decisions 2–3): Eve has no in-process API,
  so supervise/attach a service driven only through `eve/client`. Captured as FR-002/FR-003.
- **Where run-mode lives.** Resolved (Decision 6): plugin config `runtime.eve.mode`, generic in
  the 035 seam, with implicit attach on `EVE_BASE_URL`. Captured as FR-008.
- **Code in the data repo.** Resolved (Decision 4): the `agent/` tree is a 037 build artifact;
  code is never required. Captured as FR-005/FR-013, CON-002.
- **Sandbox default.** Resolved (Decision 7): OSS `just-bash` default; `vercel` opt-in only.
  Captured as FR-010/NFR-004.

Items deferred by design (not gaps): the exact NDJSON-event → `Delta` map, the `outputSchema`
shaping per turn, the health/readiness poll cadence, the precise `agent/` template strings, and
the channel-bridge mechanics are implementation depth for the plan (they reuse 037 + the 035
seam and Eve's public surface, all fixed here).
