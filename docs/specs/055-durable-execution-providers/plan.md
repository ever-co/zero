# Implementation Plan: Pluggable durable execution (`DurableExecutionProviderRef`)

**Spec**: ./spec.md · **Repo**: ever

> Scope: mint the new **durable-execution seam** `DurableExecutionProviderRef`
> (`defineToken<DurableExecutionProvider>('ever.durable-execution')`) — the vendor-agnostic
> `DurableExecutionProvider` / `DurableJobSpec` / `DurableJobHandle` / `DurableChannel` contract in
> `@ever-zero/core`, the selection-token re-export in `@ever-zero/plugin`, the resolve-once-at-boot path in
> `@ever-zero/kernel`, and the **creds-free local `process` runner** bound as the always-present default — plus the OSS opt-in **Rivet** provider
> (`@ever-zero/plugin-runner-rivet`) and the documented Temporal / Trigger.dev / AgentOS-session mappings.
> **Delta**: one new token + contract + kernel resolution + the `process` default + the Rivet plugin;
> the platform `ConsoleRunner` becomes one `kind:'console'` provider behind the ref (ADDITIVE).
> **Integration points**: 001-plugin-kernel (token/selection/lifecycle/`needs`), the hosted console
> (the de-facto `ConsoleRunner` seam this generalizes), 031-remote-watch-deploy (re-bake = a
> `kind:'rebake'` durable job), 035-runtime-provider (ORTHOGONAL — `AgentRuntimeRef`; a hosted
> 035 session/schedule rides 055 as `kind:'task'`), 048-ui-surface-contributions (the status page
> surface), 016-policy-gate (output stays `Untrusted` until §58). **Out of scope**: the platform's
> per-deployment backend UI / relay service / `mayAttach` (the hosted platform), the 035 facets, the
> server-sandbox seam internals (026), the 031 re-bake body, and a full `@ever-zero/plugin-runner-temporal`
> (designed-for, not built). Every claim traces to a design § / the platform `ConsoleRunner` precedent
> / a Constitution principle; nothing invented. Genuine gaps are `[NEEDS CLARIFICATION]` (spec
> Clarifications).

## Technical Context

| Concern | Choice | WHY |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24, pure ESM** | Matches the monorepo (`tsconfig.base.json`, NodeNext, `"type":"module"`); one TS runtime, no contract fork (Principle 12). |
| Seam location | **`@ever-zero/core` (contract + capability type), selection token MINTED in `@ever-zero/plugin`, resolve in `@ever-zero/kernel`** | Mirrors `AgentProviderRef`/`AgentRuntimeRef`/`DeployTargetRef`: the capability TYPE lives in `@ever-zero/core`, the selection TOKEN is minted (single source of truth) in `@ever-zero/plugin/src/tokens.ts` (`@ever-zero/core` may re-export the type, never the token), `@ever-zero/kernel` resolves once at boot. CON-001; Principle 8. |
| Token | **`defineToken<DurableExecutionProvider>('ever.durable-execution')`**, name `DurableExecutionProviderRef` | Same minting helper + namespace as every existing ref (`plugin/src/tokens.ts`). FR-001. |
| The de-facto seam to lift | **The platform `ConsoleRunner`** | Its own header: "the framework MUST NOT assume Trigger.dev; swappable; the same console MUST run locally as a plain process." This feature lifts the GENERALIZED version into the framework (FR-003/FR-012). |
| Generalization | **`DurableJobSpec.kind: 'console'\|'rebake'\|'task'\|(string&{})`** | A durable seam must serve the console, the 031 re-bakes, and future tasks — not just the console. FR-002. |
| Channel shape | **A byte/event pipe `DurableChannel` (`send`/`onMessage`/`onClose`), NOT a relay URL** | The core must stay transport-agnostic: local default = in-process pipe; hosted = relay binding via the OPTIONAL `publishUrl`. The platform `relayUrl` is one binding, never a core field. FR-007; NFR-001. |
| Default resolution | **The creds-free local `process` runner is the default when no `runner:` is selected** | OSS-only-defaults + the existing local console default: `0 ui` runs durable jobs in-process with ZERO credentials. FR-006; NFR-005. |
| Selection | **`ever.yml` `runner:` token (+ optional non-secret options), via the declarative-selection waterfall** | One more `providers` entry — declarative, never `ever.config.ts`; secrets by name. FR-010; Principle 1/9. |
| Lifecycle | **Resolve once at boot (kernel `resolve` phase); the request path never re-decides** | `phases.ts` order; the durable job is the EXCEPTION path (re-bake/console), never the request hot path. FR-005; NFR-008; Principle 4. |
| Relation to 035 | **ORTHOGONAL — do NOT duplicate 035** | 035 = HOW the agent runs (`AgentRuntimeRef` + sessions/schedules facets); 055 = WHICH backend hosts durable jobs. A hosted 035 session/schedule rides 055 as `kind:'task'`. FR-009. |
| Relation to the sandbox seam | **SIBLING — `ServerSandbox`/`SandboxProvider`/`ServerSandboxBackend` NOT redefined** | A sandbox bounds ONE cleared run; a durable provider hosts a LONG-LIVED job. A provider MAY run its body inside a sandbox. NFR-002. |
| Integration backends | **Rivet (OSS opt-in, new plugin), Temporal (designed-for), Trigger.dev (existing hosted default behind the ref), AgentOS-session (dual-use note)** | Named ONLY in their own scoped sections (the `git-github`/`deploy-vercel`/`plugin-runtime-eve` precedent). FR-008. |
| Secrets | **By name, least privilege, via the secrets provider** | Each provider plugin declares `needs { net, secrets }` (endpoint host + by-name tokens); blank ⇒ ABSENT. FR-011; NFR-006; Principle 9. |
| Output trust | **Job output stays `Untrusted<…>` until the §58 gate clears it; the channel never executes bytes** | Reuses `@ever-zero/core`'s `Untrusted<T>` + 016's gate; no trusted path, no iframe. FR-011; Principle 6. |
| UI status surface | **Contributed via 048's `UiSurfacePoint`; resolves via `PageContext.resolve(DurableExecutionProviderRef)`** | The active runner is a deployment-level selection; the framework offers a value-free read-only status page; the platform owns the deployment selection UI. FR-013; 048 FR-032. |
| Testing | **Vitest** — contract tests for the seam, a fake durable provider, the creds-free `process` default, the channel byte/event round-trip, the missing-runner fail-loud, the `Untrusted` invariant, and the Rivet manifest/actor-mapping; REAL kernel boot (no kernel mocks) | Vite-native runner; the COMPLETENESS-PROGRAM bar is REAL-tested + e2e. A fake provider exercises swap without a real backend. |
| Storage | **None of its own** | The seam persists nothing; durable state is a provider's concern. NFR-008. |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace) — home of the new `DurableExecutionProvider` contract + the capability type, alongside `AgentRuntime`/`AgentProvider` and the `Untrusted<T>` brand the seam reuses; vendor-agnostic (NFR-001/NFR-005).
- `@ever-zero/plugin` (workspace) — `definePlugin`, `defineToken`, the `needs`/manifest surface; MINTS and exports the `ever.durable-execution` selection token (its single source of truth, matching `ever.agent`/`ever.runtime`). 001-plugin-kernel.
- `@ever-zero/kernel` (workspace) — the resolve-once-at-boot path + lifecycle phases binding the winning provider; the declarative-selection waterfall the `runner:` token rides; least-privilege `needs`. 001-plugin-kernel.
- `@ever-zero/plugin-runner-rivet` (workspace, NEW) — the OSS opt-in Rivet provider (its own package; named-integration file). PROVIDES the seam; never depended on by the core (NFR-005).

The seam deliberately does **not** depend on: any provider plugin from the core (the core never depends on a runner), the platform relay/`mayAttach` (the hosted platform), 035's facets, the server-sandbox internals, or the 031 re-bake body — those are other features (Out of Scope).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | `runner:` selection + non-secret options are declarative `ever.yml`, never `ever.config.ts` (FR-010). The data repo is read BY REFERENCE (`DurableJobSpec.dataRepo`), never copied into the host or written back (NFR-003). The seam is package code, never committed to a data repo. |
| 2 | Agent is the request handler | **PASS** | The durable backend hosts long-lived JOBS (the console, re-bakes); it is a swappable FIELD, not the request handler. The Agent stays the handler (035's `AgentProvider` facet); 055 never becomes a build-time codegen step (FR-009). |
| 3 | Probabilistic planning, deterministic output | **NA** | The seam introduces no generation/projection path; determinism is owned by the request-path facet (007) the job may invoke. |
| 4 | Cache-first: inference is the exception | **PASS (boundary)** | The durable job is the EXCEPTION path — re-bake jobs and the console run on this backend, NOT the request hot path; the seam adds no default-path inference and owns no cache (NFR-008; FR-002). |
| 5 | No hallucinated facts — everything grounded | **PASS (boundary)** | Grounding is a separate contract; a job that renders consumes it via the request-path facet. The seam's `kinds` honesty mirrors the anti-fabrication spirit: an unsupported job kind is reported, never faked (FR-002). |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | Job output stays `Untrusted<…>` until the §58 gate clears it; the channel is a byte/event pipe that NEVER executes received bytes and is never an iframe (FR-011). A provider MAY run its body inside a `ServerSandbox` (sibling seam). |
| 7 | One source, every audience | **NA** | Bi-modal lowering is the RenderEngine's job; the durable seam is audience-agnostic. |
| 8 | Everything swappable except the fixed substrate | **PASS** | The durable backend is a token-selected plugin, not part of the fixed substrate. The core defines `DurableExecutionProviderRef` + ships the creds-free `process` default; selecting Rivet/Temporal/Trigger.dev replaces it with no core/plugin edit (FR-005/FR-006; NFR-005). The platform `ConsoleRunner` becomes one provider (additive). |
| 9 | Plugins install at runtime, never build-wired | **PASS** | Providers load + resolve through the kernel by token at boot, never build-wired (NFR-004). Each declares least-privilege `needs` (endpoint host + named secrets); secrets resolved by name, never in `ever.yml`; blank ⇒ absent (FR-011; NFR-006). |
| 10 | Self-improvement = reviewable, reversible commits | **PASS (boundary)** | Selecting/swapping/configuring a backend lands as a reviewable, reversible `ever.yml` diff (NFR-008). The re-bake / self-improvement loop itself is owned by 031/013; this seam only hosts the job. |
| 11 | Stable, crawlable URLs | **NA** | A routing/projection concern; the durable seam introduces no URL behavior. |
| 12 | TypeScript first; one spec across languages | **PASS** | Ships in the single TS runtime; the contract is expressed once in `@ever-zero/core` (NFR-001). It MUST NOT take on agent-orchestration scope (Principle 12) — the seam is a swap point + lifecycle for hosting jobs, not an orchestration engine. |

**Violations / gates:** none. The six open items (missing-runner fail-vs-fallback, bootstrap-token chaining, re-attach/fan-out, idle/teardown, the AgentOS-session dual-use, the empty-state copy) are clarifications, not constitutional conflicts — see Complexity & Risks and the spec's Clarifications block.

## Project Structure

Real paths this feature adds/touches in the `ever` monorepo. The seam is **core** (CON-001): the contract + capability type in `@ever-zero/core`, the selection re-export in `@ever-zero/plugin`, the resolution + `process` default in `@ever-zero/kernel`/`@ever-zero/runtime`, and the Rivet provider in its own package. The platform `ConsoleRunner` adoption is a PLATFORM-repo change (Out of Scope here) shown only for context.

```
packages/
  core/
    src/
      durable/
        durable-execution.ts         # [+] DurableExecutionProvider contract: start/status/attach/end,
                                      #     DurableJobSpec/Handle, kinds (FR-001/FR-003/FR-004)
        durable-channel.ts           # [+] DurableChannel (byte/event pipe; send/onMessage/onClose;
                                      #     optional publishUrl) + DurableMessage (FR-007/NFR-001)
        durable-status.ts            # [+] DurableRunnerStatus (value-free; for the 048 page) (FR-013)
      tokens.ts                      # [~] capability type export; (selection token minted in @ever-zero/plugin)
      index.ts                       # [~] re-export the durable contract + types (additive surface)
    test/
      durable-contract.test.ts       # [+] a value satisfies DurableExecutionProvider; no vendor leak (FR-001/FR-003)
      durable-channel.test.ts        # [+] byte/event round-trip; in-process pipe; publishUrl undefined by default (FR-007/NFR-001)
      durable-untrusted.test.ts      # [+] job output stays Untrusted; channel never executes bytes (FR-011/P6)

  plugin/
    src/
      tokens.ts                      # [~] mint DurableExecutionProviderRef = defineToken<…>('ever.durable-execution')
                                      #     ALONGSIDE AgentRuntimeRef/DeployTargetRef (additive — FR-001/FR-012)
    test/
      durable-token.test.ts          # [+] selection token resolves; phantom-typed; additive to existing tokens

  kernel/
    src/
      lifecycle/
        resolve-durable.ts           # [+] resolve DurableExecutionProviderRef ONCE at boot; creds-free
                                      #     `process` default when unset; fail loud on selected-but-missing (FR-001/FR-005/FR-006/FR-014)
      registry/
        durable-registry.ts          # [+] hold the single winning provider; expose start/status/attach/end
    test/
      durable-resolve.test.ts        # [+] process default w/ no selection; fake provider wins when selected;
                                      #     one-winner; missing ⇒ fail loud; resolved once (FR-005/FR-006/FR-014)
      durable-needs.test.ts          # [+] least-privilege needs granted; secret by name; blank ⇒ absent (FR-011/NFR-006)

  runtime/
    src/
      durable/
        process-runner.ts            # [+] the creds-free local `process` DurableExecutionProvider
                                      #     in-process job + pipe (FR-006/NFR-001)
    test/
      process-runner.test.ts         # [+] start/status/attach/end in-process; attach pipe; zero creds; rebake/console/task kinds

  plugins/
    runner-rivet/                    # [+] @ever-zero/plugin-runner-rivet — OSS opt-in (Apache-2.0)
      src/
        plugin.ts                    # definePlugin provides[DurableExecutionProviderRef] = rivetProvider; needs{net,secrets}
        rivet-provider.ts            # the Rivet DurableExecutionProvider: actor getOrCreate/connect → start/attach
        rivet-channel.ts             # adaptRivetConnectionToChannel: Rivet WS stream → DurableChannel
      test/
        rivet-manifest.test.ts       # provides ['ever.durable-execution']; selectionKey 'runner'/'rivet'; needs by name
        rivet-mapping.test.ts        # start/status/attach/end ↔ getOrCreate+connect/state/WS/terminate (with a fake RivetKit)

    ui/                              # [~] (optional) the "Durable runner" status page contributed via 048's UiSurfacePoint
      src/durable-status-page.ts     #     DashboardPage tier:'cached'; resolves DurableExecutionProviderRef via ctx.resolve (FR-013)

docs/specs/055-durable-execution-providers/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    durable-execution-seam.ts        # [+] the core seam (token + spec/handle/channel/provider + process default + 035 note)
    runner-rivet.ts                  # [+] the Rivet provider integration contract (manifest + actor→job mapping)

# ── PLATFORM-REPO context (Out of Scope here — shown for the consume-not-fork picture) ──
# (hosted platform) ConsoleRunner  # adopts DurableExecutionProvider (kind:'console')
# (hosted platform)       # the per-deployment backend selection UI
```

> **Legend:** `[+]` new file, `[~]` additive edit to an existing file (nothing removed — FR-012).
> The `process` default MAY instead be registered by the default plugin set inside `@ever-zero/runtime`
> (a Phase-1 placement decision) — either way it is the always-present creds-free default.

Notes:
- `@ever-zero/core` carries the contract but **no** provider edge (NFR-005); it MUST NOT depend on the Rivet plugin or any backend.
- The `DurableChannel` is transport-agnostic — the hosted platform's `relayUrl` binds at the platform adapter via the optional `publishUrl`; the core never holds a relay URL (NFR-001).
- The §58 policy gate (016) is consumed, not re-implemented: job output stays `Untrusted<…>` (FR-011).
- 035's facets are referenced, never duplicated (FR-009); the server-sandbox seam (026) is a sibling, untouched (NFR-002).

## Phase 0 — Research → `research.md`

Each entry written as **Decision / Rationale / Alternatives considered**, citing the platform `ConsoleRunner` precedent / a design § / the Constitution.

1. **Lift the platform `ConsoleRunner` into the framework as `DurableExecutionProviderRef`, generalized beyond the console.** (Decision: yes — the platform seam's own header says the framework MUST NOT assume the backend. Rationale: the framework needs the swap point so re-bakes + future tasks share one backend selection. Alternatives: leave it platform-only — rejected, the framework re-bake jobs have no seam; a console-only framework ref — rejected, under-general.)
2. **The channel is a byte/event pipe, NOT a relay URL.** (Decision: `DurableChannel{send/onMessage/onClose}` + optional `publishUrl`. Rationale: transport-agnostic core; local = in-process pipe, hosted = relay binding. Alternatives: put `relayUrl` in the core like the hosted platform's `AttachedChannel` — rejected, couples the core to a transport.)
3. **The creds-free local `process` runner is the default; Rivet/Temporal/Trigger.dev are opt-in.** (Decision: lift `runner-process` as the default winner. Rationale: OSS-only-defaults + the existing local console default — `0 ui` must run jobs with zero creds. Alternatives: requiring a backend selection — rejected, breaks the zero-config promise.)
4. **055 is orthogonal to 035; a hosted 035 session/schedule rides 055 as `kind:'task'`.** (Decision: do not duplicate 035's facets. Rationale: 035 = which runtime, 055 = which host; conflating them double-owns sessions. Alternatives: fold durable-execution into 035's session facet — rejected, a console/re-bake is not an agent session.)
5. **Rivet maps onto its actor model; Temporal onto durable workflows; Trigger.dev is the existing hosted default.** (Decision: document each mapping; build only Rivet now. Rationale: prove the seam fits ≥3 real backends + the local default. Alternatives: build all — rejected, scope; design-only for Temporal keeps the contract honest.)
6. **Even OSS Rivet is OPT-IN, never auto-selected.** (Decision: Rivet is in `OPT_IN_DURABLE_RUNNERS` despite Apache-2.0. Rationale: a distributed orchestrator needs a user-provisioned backend; default-selection ≠ licensing. Alternatives: auto-select Rivet when installed — rejected, surprises the zero-config default.)
7. **Job output stays `Untrusted` until §58.** (Decision: reuse the `Untrusted<T>` brand + 016's gate; the channel never executes bytes. Rationale: Principle 6 boundary. Alternatives: trusting a job's output — rejected.)
8. **Selected-but-missing runner fails loud (working decision).** (Decision: typed selection error naming the missing plugin; no silent `process` fallback. Rationale: masking a misconfiguration is worse than a clear failure. Alternatives: silent fallback / opt-in flag — routed to Governance.)
9. **The AgentOS-session host (054) is a dual-use note, not the primary durable orchestrator.** (Decision: document AgentOS as a possible in-process execution-host variant (`kinds:['console']`), leave a `runner-agentos-session` to 054. Rationale: it is sandboxed-session hosting, not durable distributed orchestration. Alternatives: model AgentOS as a first-class durable provider here — rejected, mis-scopes 054.)

## Phase 1 — Design

- **`data-model.md`** — the entities the seam introduces as TS-ish interfaces with validation rules: `DurableExecutionProvider` (`runner`, `kinds`, `start`/`status`/`attach`/`end`), `DurableJobSpec` (`kind` generalized, `ref`, content-free `payload`, by-reference `dataRepo`), `DurableJobHandle` (content-free bookkeeping), `DurableChannel` (byte/event pipe + optional `publishUrl`) + `DurableMessage`, `DurableRunnerStatus` (the 048 page model), `DurableRunnerSelection` (the `ever.yml runner:` block), and the documented Temporal / Trigger.dev / AgentOS-session provider mappings. Invariants: exactly one wins; `process` is the creds-free default; output stays `Untrusted`; secrets by name; resolved once at boot; the channel is never a relay URL except the optional `publishUrl`.
- **`contracts/`**:
  - `durable-execution-seam.ts` — the core seam (token + spec/handle/channel/provider + the `process` default constants + the `RELATION TO 035` / server-sandbox notes). Vendor-neutral; `INVARIANTS` block.
  - `runner-rivet.ts` — the Rivet provider integration contract (the `ever` manifest, the actor→job mapping, the WS-stream→channel adapter). The ONE file naming Rivet.
- **`quickstart.md`** — how a dev exercises the seam once built (creds-free where possible): (1) `0 ui` with no `runner:` → the `process` default hosts the console in-process with zero creds; (2) start a `rebake`/`task` job on the same default; (3) attach + round-trip bytes/events over the in-process channel; (4) add `runner: rivet` for an illustrative/fake provider and watch it win at boot; (5) point `runner:` at a missing plugin → fail-loud; (6) read the value-free `DurableRunnerStatus` on the 048 page.

## Complexity & Risks

- **Lifting the platform seam must not change the console's observable behavior.** Mitigation: the platform `ConsoleRunner` becomes a `kind:'console'` provider whose `start/status/attach/end` map 1:1; a parity test asserts the hosted platform's process runner and the framework's `process` default share the same channel semantics (FR-012; NFR-002).
- **Channel transport-agnosticism vs. the platform relay.** The biggest risk is leaking `relayUrl` into the core. Mitigation: the core `DurableChannel` holds NO relay URL except the OPTIONAL `publishUrl`; the platform binds `relayUrl` at its adapter; `durable-channel.test.ts` asserts the local default's `publishUrl` is `undefined` (FR-007; NFR-001; I3).
- **One-winner determinism + missing-runner behavior.** Mitigation: `resolve-durable.ts` enforces exactly one winner and fails loud on a missing token (working decision); covered by `durable-resolve.test.ts` (FR-014; CL-1).
- **Orthogonality with 035 is easy to blur.** Mitigation: 055 declares NO `sessions`/`schedules` facets; a hosted 035 session/schedule rides 055 only as `kind:'task'`; a test asserts no facet duplication (FR-009; I8).
- **Durable ≠ request-scoped.** A job that ends because a request timed out is the platform's NFR-001 defect lifted. Mitigation: handles report `running` across request boundaries; `ended` requires an explicit `end` or a real terminal state (NFR-007; I6).
- **Secrets by name + creds-free default.** Mitigation: the `process` default needs zero creds; provider plugins declare `needs.secrets` by name; blank ⇒ absent (FR-011; NFR-006).
- **Six open clarifications (genuine gaps), routed to Governance:** missing-runner fail-vs-fallback, bootstrap-token chaining, re-attach/fan-out, idle/teardown, the AgentOS-session dual-use, the empty-state copy. None is a constitutional conflict.

## Progress

> **Reconciled (docs-truthfulness pass).** The seam + `process` default + Rivet + Temporal providers +
> the `runner:` boot selection shipped and are REAL-tested (kernel boot not mocked). Status advanced to
> *Implemented* in spec.md + the specs README. **TWO honest deferrals** (recorded in tasks.md and
> `packages/kernel/src/registry/durable-registry.ts`): (1) the **in-repo OSS consumer** — no OSS caller
> yet drives `start`/`attach`/`end` through `ResolvedRuntime.durable`; the `0 ui` console keeps its own
> PTY spawner and 031 re-bake does not yet enqueue a `kind:'rebake'` job, so `runner: rivet|temporal`
> resolves a winner but changes nothing observable until the hosted platform's wrap (the real first consumer)
> lands; (2) the **"Durable runner" 048 status page** (T019/T033) — a `MAY` (FR-013) — was not built, so
> acceptance #12 has no coverage. A few planned unit tests (T009/T010/T013/T014/T018) were folded into
> the shipped suites rather than created as standalone files (see tasks.md).

- [x] Spec drafted
- [x] All FR/NFR/CON traced to a design § / the platform `ConsoleRunner` precedent / a Constitution principle
- [x] Phase 0 research complete (`research.md`) — 9 decisions with rationale + alternatives
- [x] Constitution Check passed (Principles 1, 4, 6, 8, 9 explicitly honored; 2 where touched; no unjustified violation)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] `DurableExecutionProviderRef` minted as a one-winner-per-ref token, additive to the existing token set (FR-001/FR-012) — `packages/plugin/src/tokens.ts`; `packages/plugin/test/durable-token.test.ts`
- [x] The creds-free `process` runner is the zero-config default; Rivet/Temporal/Trigger.dev opt-in, resolved once at boot (FR-005/FR-006; NFR-005) — `packages/runtime/src/durable/process-runner.ts` + `packages/kernel/src/lifecycle/resolve-durable.ts`; `durable-resolve.test.ts`
- [x] `DurableJobSpec.kind` generalized; providers advertise `kinds` honestly; unsupported kind ⇒ typed `UnsupportedDurableJobKindError` in `DurableRegistry` (FR-002)
- [x] `DurableChannel` is a byte/event pipe, not a relay URL; the platform `relayUrl` binds via the optional `publishUrl` (FR-007; NFR-001) — `packages/core/src/durable/durable-channel.ts`; `durable-channel.test.ts`
- [x] 055 orthogonal to 035 — a hosted session/schedule rides 055 as `kind:'task'`; no facet duplication (FR-009) — holds by construction (no session/schedule members); a direct type-level assertion (T018) is DEFERRED
- [x] Job output stays `Untrusted` until §58; channel never executes bytes; no iframe (FR-011; Principle 6) — channel carries bytes verbatim (a direct FR-011 test, T009, is DEFERRED into `durable-channel.test.ts`)
- [x] Rivet provider: manifest `provides ['ever.durable-execution']` + `selectionKey 'runner'`; needs by name; actor→job mapping (FR-007/FR-008) — `@ever-zero/plugin-runner-rivet`; `rivet-manifest.test.ts` + `rivet-mapping.test.ts`. Temporal provider likewise (`@ever-zero/plugin-runner-temporal`; `temporal-manifest`/`temporal-mapping`.test.ts)
- [ ] **DEFERRED:** the "Durable runner" status page (048 `UiSurfacePoint`) — a `MAY` (FR-013) — was not built; `DurableRunnerStatus`/`DURABLE_STATUS_EMPTY_TEXT` + `DurableRegistry.runnerStatus()` shipped but have no page consumer (acceptance #12 uncovered)
- [x] Secrets by name, least privilege; none in `ever.yml`; blank ⇒ absent (FR-011; NFR-006) — asserted in the Rivet/Temporal manifest + mapping tests (a dedicated kernel-grant test, T013, is DEFERRED)
- [x] Six `[NEEDS CLARIFICATION]` items recorded at their decision sites and routed to Governance
- [x] Plan reviewed
- [ ] **DEFERRED:** the in-repo OSS consumer of the seam (`0 ui` console / 031 re-bake through `ResolvedRuntime.durable`) — the first real caller is the hosted platform's wrap
