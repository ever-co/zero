# Research: Runtime provider — Flue (`@ever-zero/plugin-runtime-flue`)

**Spec**: ./spec.md · **Repo**: ever

> Phase 0 research for feature `044-plugin-runtime-flue`. Each decision is stated as
> **Decision / Rationale / Alternatives considered**. This is an **integration** feature: an
> OPT-IN plugin that integrates **Flue** — the Astro team's open-source, **Apache-2.0**
> *agent-harness framework* (`withastro/flue`, `@flue/runtime`, built on `pi-ai`) — as an Ever Zero
> runtime behind `AgentRuntimeRef` (feature 035), driven by the generation layer (feature
> 037). Because this IS the Flue-integration plugin, naming Flue and its public packages is
> intended (the `@ever-zero/deploy-vercel` precedent); the native seams it sits on stay generically
> phrased in 035/037. Flue is presented throughout as an **external OSS project Ever Zero
> integrates via its public surface** — never vendored, never forked, never a default. Design
> refs: the design (runtime
> seams; generation layer; per-primitive model). Constitution Principles
> 1, 2, 3, 4, 6, 8, 9, 10, 12. Anything not yet in the repos is marked **(proposed)**.

## 1. Integrate Flue as an opt-in runtime behind the existing seam — never a default

**Decision.** Ship `@ever-zero/plugin-runtime-flue` (proposed) as a standalone, **opt-in** plugin
that provides the Flue runtime behind `AgentRuntimeRef` / `RuntimeProviderRef` (feature 035),
with `AgentProvider` (`generate`/`stream`) as its v1 request-path facet. It binds **only**
when its token is selected in `ever.yml` (`providers.agent: flue`) **and** the plugin is
installed — exactly one runtime wins per environment, resolved once at boot by `@ever-zero/kernel`.
The native Ever Zero runtime stays the default; nothing about a plain project changes.

**Rationale.** Flue is Apache-2.0 and OSS-friendly, but the OSS-only-defaults rule is about
*defaults*, not licenses: Ever Zero must not force a third-party dependency (or its `pi-ai`
substrate, or a model credential) on a project that did not ask for it. Selection-by-token
keeps Flue "just a plugin" (Principle 8 names "the agent framework" as swappable), resolved
under the kernel's least-privilege lifecycle (Principle 9). This is the same shape every
existing provider plugin uses, so it is additive — a new package beside the others, nothing
removed (`improve additively`).

**Alternatives considered.**
- *Make Flue (or pi-ai) a default/optional-builtin engine.* Rejected — violates OSS-only
  defaults and code-never-required; the default must run with no model key, no network, no
  foreign dependency.
- *Fold Flue support into the default `provider-ai-sdk` plugin.* Rejected — Flue does **not**
  use the AI SDK (it is built on `@earendil-works/pi-ai`), and one plugin per runtime keeps
  capability manifests and dependencies cleanly separated.
- *Vendor/fork the relevant Flue code into an Ever Zero package.* Rejected outright — modularity-
  first forbids copying a runtime's code; Ever Zero consumes Flue only through its published
  packages (`@flue/runtime`, `@flue/cli`, `@flue/sdk`).

## 2. The unit is a TS module, so integration is *materialization*, not service-supervision

**Decision.** Treat a Flue agent as what it is: **a TypeScript module** authored with
`createAgent(() => ({ model, tools, skills, sandbox, instructions }))` from `@flue/runtime`.
The integration is therefore **data → Flue-code transpile** via the generation layer
(feature 037): register a `MaterializationTarget` (`id: "runtime:flue"`, proposed) whose
manifest is `agents/<name>.ts` (one per agent, default export, optional `route`),
`tools/<name>.ts` (typed TS), and `skills/<name>/SKILL.md` (copied verbatim). Then **run the
materialized module in-process** by importing `@flue/runtime`.

**Rationale.** This is the load-bearing fact about Flue: the authored unit is
a module, not a running service, so the cleanest integration is to *produce that module from
facts* and execute it, reusing Ever Zero's render discipline (route→ground→constrain→project +
cache + eval-gate + promotion) that feature 037 already generalizes to code output. It also
contrasts cleanly with a service-supervision runtime: there is no foreign HTTP server to spawn
and proxy in the default path — Ever Zero imports the runtime library directly. The Flue plugin design
proposes exactly this (transpile, then run in-process), and the model holds.

**Alternatives considered.**
- *Supervise a running Flue HTTP service and drive it over the wire (the Eve-style mechanism).*
  Rejected as the **default** — Flue exposes an in-process library (`@flue/runtime`), so
  supervising a service would add a needless process boundary and proxy for the common case.
  It remains available as an opt-in `deploy`/`sdk` mode (Decision 4), since Flue *also* serves
  over HTTP (Hono) and ships `@flue/sdk`.
- *Hand-write the Flue project and commit it as the source of truth.* Rejected — that makes the
  data repo a codebase (violates Principle 1); generated `.ts` is a build artifact, never a
  fact (Decision 7).

## 3. Reuse the generation layer's split — deterministic for most, AI-codegen only for tool bodies; skills copied verbatim

**Decision.** Drive every artifact through feature 037's per-artifact rule, with these
Flue-specific bindings:
- **`agents/<name>.ts`** (`agent-entry`): the `createAgent(() => ({...}))` skeleton —
  `model`, `instructions`, the `tools`/`skills` import-and-spread wiring, `sandbox: local()`
  (or the Ever Zero-sandbox bridge, Decision 6), and an optional `export const route` — is
  **deterministic** templating from `ever.yml` + the resolved instructions view (a 1:1 map).
- **`tools/<name>.ts`** (`tool-module`): a declarative tool fact (`tools/<n>.yaml`) or a
  `0`-chat-**learned** tool has a deterministic typed *signature* but no fixed *body*, so the
  body is **constrained AI generation** (`AgentProviderRef.generate` with a TS-typed
  `outputSchema`), pinned by seed, eval-gated, cached. A user-brought `tools/<n>.ts` is used
  verbatim (`copy`).
- **`skills/<name>/SKILL.md`** (`skill-copy`): Flue imports skills as **Agent-Skills
  `SKILL.md`** (`import x from '../skills/x/SKILL.md' with { type: 'skill' }`) — the *same*
  format Ever Zero uses — so skills are **copied byte-for-byte**, zero translation.
- **MCP servers, sandbox selection, schedules**: **deterministic** transcription from facts.

**Rationale.** Most of a Flue materialization is transcription (a model string → the `model`
field, an instructions blob → the `instructions` string, an MCP fact → an MCP entry) and must
never spend a model call. The only genuine code synthesis is a tool *body*, which is exactly
the generation layer's hard case. Skills are a free win precisely because Flue adopted the
same Agent-Skills standard. Reusing 037's modes (plus `copy`) means Ever Zero does
not grow a second codegen engine and inherits `Untrusted`/gate, the cache key, and provenance
for free.

**Alternatives considered.**
- *AI-generate the whole agent module.* Rejected — wasteful and non-reproducible; the
  `createAgent` skeleton is a total 1:1 map from facts.
- *Translate/regenerate skills per runtime.* Rejected — the `SKILL.md` format is identical, so
  copying is cheaper and cannot introduce a translation error.
- *Emit JS instead of typed TS for tools.* Rejected — Flue tools are typed TS modules; the
  L1 typecheck gate and Flue's own build expect TS.

## 4. Run in-process by default; `run` / `deploy` / `sdk` modes via plugin config

**Decision.** Expose a per-runtime **`mode`** under `runtime.flue.mode` (feature 035's
generic run-mode key), with three values:
- **`in-process`** (DEFAULT) — import the materialized agent via `@flue/runtime` and run it in
  this Node process; cleanest match to "transpile, then run."
- **`deploy`** — build/deploy the materialized Flue project with the `flue` CLI (`@flue/cli`)
  to one of Flue's targets (Node, Cloudflare Workers, GitHub Actions, GitLab CI/CD, Daytona,
  Render); Ever Zero records the deploy, never fabricates a URL (Decision 9).
- **`sdk`** — drive an already-deployed Flue agent as a client via `@flue/sdk` (a `service`-
  kind handle with a `baseUrl`).

**Rationale.** It is too simple to describe Flue as "in-process, NOT an HTTP service";
Flue is *authored* in-process **and** servable/deployable (Hono
`route`, `@flue/cli` deploy targets, `@flue/sdk`). Ever Zero picks the in-process default because it
is the cleanest and creds-free-testable, and exposes the other two as opt-in config so hosted/remote use is reachable without changing the integration mechanism. The
three values map exactly onto the three `RuntimeHandle.kind`s feature 035 already defines
(`in-process` / `service`; `deploy` produces a `service` handle once a URL exists).

**Alternatives considered.**
- *In-process only.* Rejected — drops Flue's real deploy/SDK surface and the hosted story
  (the run mode is configurable).
- *Default to deploy.* Rejected — needs credentials and a network; violates the creds-free
  default and the OSS-only-defaults posture.

## 5. Use only Flue's published packages — `@flue/runtime`, `@flue/cli`, `@flue/sdk` — never internals

**Decision.** Consume Flue strictly through its **public packages and CLI**: `@flue/runtime`
(`createAgent`, `AgentRouteHandler`, `local` from `@flue/runtime/node`) to run in-process; the
`flue` binary (`@flue/cli`) to build/validate/deploy; `@flue/sdk` to consume a deployed agent.
The L2 eval-gate validator (Decision 8) invokes Flue's **own** `flue build` through that CLI —
Ever Zero never reimplements Flue's validity rules and never imports a Flue private subpath.

**Rationale.** Modularity-first / official-SDK rule: integrate at the documented surface so the
integration tracks Flue's releases instead of its internals, and so Flue's own toolchain
remains the authority on a valid Flue project. Flue's package boundaries are explicit
(`@flue/runtime` exports `.`, `./node`, `./routing`, `./tool`, etc.; `@flue/cli` ships the
`flue` bin) — staying on them keeps the plugin robust to Flue's pre-1.0 churn.

**Alternatives considered.**
- *Reach into `@flue/runtime/internal` for a faster path.* Rejected — internal subpaths are
  unstable and off-contract; pre-1.0 Flue "prefers breaking changes."
- *Reimplement `flue build` validation in Ever Zero for speed.* Rejected — vendors Flue's logic;
  the real upstream validator is ground truth (feature 037 Decision 7).

## 6. Sandbox is an `ever.yml` choice — Ever Zero `ServerSandbox` (node:vm) default, Flue's `local()` opt-in

**Decision.** Default the execution sandbox to Ever Zero's own `ServerSandbox` (`node:vm`) and
expose `runtime.flue.sandbox: ever | runtime` (feature 035). When `runtime` is chosen, the
generated `agents/<name>.ts` wires Flue's sandbox (`local()` from `@flue/runtime/node`, or
Flue's remote/container backends, including its pure-JS `just-bash`). Egress stays
least-privilege (`deny` default; `allow-list` from the capability manifest).

**Rationale.** The design: the sandbox host is an `ever.yml` choice, defaulting to Ever Zero's
fully-OSS `node:vm`. This keeps the creds-free, OSS default intact while letting a project opt
into Flue's richer sandbox when it wants Flue's execution semantics. The `sandbox-module`
artifact is deterministic (Decision 3), so switching hosts is a config flip, not a code rewrite.

**Alternatives considered.**
- *Always use Flue's sandbox.* Rejected — could engage a non-default/heavier backend without
  the operator asking; the default must be Ever Zero's bounded `node:vm`.
- *Always force Ever Zero's sandbox even in deploy mode.* Rejected — a deployed Flue project runs in
  Flue's environment; the choice must be available.

## 7. Generated Flue TS is a build artifact (P1 holds); `Untrusted` until both gates clear

**Decision.** Everything the plugin generates (`agents/*.ts`, `tools/*.ts`) is a **build
artifact**, not a fact: it lives in the gitignored build cache (`runtime.codegen.outDir`,
default `.ever-build/`) by default, born `Untrusted<T>`, and is run/cached-as-good/committed
only after **both** the eval gate (Decision 8) and the policy gate (`core/src/policy/gate.ts`)
clear it. `commit: true` (feature 037) opts into writing it as a clearly-marked, reviewable
generated artifact (a header banner + `linguist-generated` + a manifest entry), never the
source of truth; it is regenerated when its source facts change. A user-brought file is never
overwritten.

**Rationale.** This is Principle 1 applied to an integration that needs code: the data repo
stays facts-only, the Flue `.ts` is the analogue of rendered HTML in `ever.output/`, and
Principle 6's trust law (`Untrusted` until the gate) is inherited from the generation layer
verbatim. Committing is the *stronger* promise, so it earns the *stronger* gate (golden eval)
and the marker discipline (Principle 10). This is the intent ("generated TS
= build artifact; Untrusted + gate").

**Alternatives considered.**
- *Commit the generated Flue project by default.* Rejected — defeats facts-never-code-by-
  default and OSS-only posture; commit is a deliberate opt-in.
- *Skip the policy gate for deterministic artifacts.* Rejected — the gate is over the
  *artifact*, not the *method*; gathered facts may carry injected instructions (Principle 5),
  so the deterministic agent-entry is gated exactly like an AI-generated tool body.

## 8. Eval-gate L2 = Flue's own `flue build`; cache key `(target, dataVersion, seed)`

**Decision.** Reuse feature 037's layered gate: **L1 typecheck** (always) → **L2 Flue's own
validator** = `flue build` via `@flue/cli` (always) → **L3 golden eval** (required before
`commit: true`, raised by risk tier). Cache materialized artifacts on the existing
`CacheProviderRef` keyed by `(target="runtime:flue", dataVersion, seed)`; a hit skips both
generate and gate; an edit to one tool's YAML regenerates only that one module.

**Rationale.** Flue's `flue build` (Vite-based, `@flue/cli`) is the authoritative verdict on
whether a `createAgent` module and its tools form a valid Flue project — structural rules tsc
cannot express (skill import assertions, tool spreads, route shape). Cheapest-deterministic-
first makes the gate fail fast and feed the most precise error back to the bounded retry. The
cache makes AI tool-body generation a once-per-`dataVersion` cost, identical economics to a
page rendered once and served from cache (Principle 4).

**Alternatives considered.**
- *Typecheck only.* Rejected — a well-typed module can still fail `flue build`'s discovery.
- *No seed in the key.* Rejected — the AI tool-body path is non-reproducible and uncacheable
  without a pinned seed; the seed is what makes "generated code = build artifact"
  operationally true.

## 9. Honest seams — creds-free generation + in-process run; deploy/SDK env-gated, no fabricated URL

**Decision.** Draw a hard line between what runs creds-free and what is environment-gated.
**Creds-free (always green in tests):** the whole materialization (gather → deterministic
generate → copy skills → typecheck), and the in-process run via `@flue/runtime` using Ever Zero's
creds-free offline decode for the AI tool-body path. **Env-gated:** a live model credential for
real AI codegen / live model calls; `deploy` mode (needs the `flue` CLI's target credentials);
`sdk` mode (needs a deployed agent's base URL). When unprovisioned, the plugin returns a typed
`pending` status (naming the missing key) and **never fabricates a deploy URL or a model
result**.

**Rationale.** This mirrors the `@ever-zero/deploy-vercel` / `@ever-zero/plugin-sandbox-vercel` precedent: emit
the real artifact creds-free, gate the privileged leg, report `pending` rather than fake.
Crawlable/stable-URL honesty (Principle 11) means a `provisioned` URL is reported only from a
real post-deploy value. It also keeps the COMPLETENESS-PROGRAM bar reachable: a fresh checkout
proves the integration's behavior with no credentials, and the live legs are `skipIf`-gated.

**Alternatives considered.**
- *Require a model key to run any test.* Rejected — tests must never require live credentials;
  the offline decode path proves the typed-tool boundary creds-free.
- *Return a guessed `*.flue`/deploy host when unprovisioned.* Rejected outright — fabricating a
  URL violates the honesty rule and Principle 11.

## 10. pi-ai substrate + Node floor — note them, do not leak them into the default

**Decision.** Record two upstream facts and contain them behind the plugin boundary: Flue is
built on **`@earendil-works/pi-agent-core` + `@earendil-works/pi-ai`** (not the Vercel AI SDK;
model strings like `anthropic/claude-sonnet-4-6` route via pi-ai, with HTTP via **Hono**), and
Flue requires **Node >= 22.19.0**. Both live inside `@ever-zero/plugin-runtime-flue`'s dependency
closure; neither changes Ever Zero's defaults (Ever Zero/Eve target Node >= 24, which satisfies Flue's
floor) and neither is engaged unless Flue is selected.

**Rationale.** Surfacing the substrate prevents a wrong assumption that selecting Flue routes
through the AI SDK / AI Gateway; it routes through pi-ai. Stating the Node floor avoids a
silent runtime mismatch. Containing both behind the plugin upholds modularity-first: a project
that does not select Flue never pulls pi-ai, Hono, or Flue's Node constraint.

**Alternatives considered.**
- *Assume Flue uses the AI SDK (as a casual reading of #66 might).* Rejected — factually wrong; pi-ai is the substrate
  but not surfaced as an Ever Zero default.
- *Raise Ever Zero's own Node floor to match.* Rejected — unnecessary (Ever Zero already exceeds it) and
  would couple the core to a guest runtime's requirement.

## 11. Flue's Channels + MCP become reachable when selected — bridge, do not require

**Decision.** When Flue is selected, surface its **Channels** (Slack/Teams/Discord/GitHub) as
`ChannelBinding`s and its **MCP** (`@modelcontextprotocol/sdk`) connections through the runtime
seam (feature 035 `channels`, bridged via the `ChannelProviderRef` of feature 038); durable
execution and subagents likewise become reachable. None of this is required to run an agent —
it is additive capability that lights up only with Flue enabled.

**Rationale.** Ever Zero has no native inbound channels yet (the biggest gap); a selected Flue
runtime helps fill it, the same way an Eve runtime would, by exposing the guest's channels
through the native channel seam rather than re-implementing them. This keeps the integration a
superset host: Ever Zero wraps Flue in web rendering, grounding, tiers, and deploy while reusing
Flue's inbound transports.

**Alternatives considered.**
- *Ignore Flue's channels and expose only `generate`/`stream`.* Rejected — wastes a real
  capability and the chance to narrow Ever Zero's inbound gap.
- *Re-implement Slack/Teams/etc. natively before integrating Flue's.* Rejected for this
  feature — out of scope; bridging the guest's channels is the additive, lower-risk path
  (native channels are feature 038's job).

## Open clarifications (carried to spec.md)

- [NEEDS CLARIFICATION: the exact `runtime.flue.mode` default name — `in-process` is proposed;
  confirm against the shipped run-mode enum in feature 035.]
- [NEEDS CLARIFICATION: whether v1 ships only `in-process` + `sdk` and defers `deploy` to a
  follow-up, or all three modes at once (wants the config; phasing is open).]
- [NEEDS CLARIFICATION: the precise set of Flue Channels to bridge in v1 vs defer — confirm the
  shipped channel set against `flueframework.com` docs before wiring.]
- [NEEDS CLARIFICATION: whether to pin a specific `@flue/runtime` beta (`1.0.0-beta.2`) or
  track a range, given Flue's pre-1.0 "prefer breaking changes" posture.]
