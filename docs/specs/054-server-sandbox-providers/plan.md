# Implementation Plan: Pluggable Server-Sandbox Providers (ever.yml-selectable + UI/SaaS-exposable; +AgentOS backend)

**Spec**: ./spec.md · **Repo**: ever

> Scope: formalize the EXISTING `@ever-zero/core` server-sandbox seam (`policy/sandbox.ts`:
> `ServerSandbox` / `SandboxProvider` / `ServerSandboxBackend` / `SandboxLimits` /
> `DEFAULT_SERVER_SANDBOX_BACKEND` / `COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS` /
> `isCommercialOptInBackend`; the `node:vm` default in `sandbox-default.ts`) as a first-class,
> ever.yml-selectable, UI/SaaS-exposable capability — STRICTLY ADDITIVELY. Add a
> `SandboxProviderRef = defineToken<SandboxProvider>('ever.sandbox')` token (`@ever-zero/plugin`),
> resolved once at boot (winner > placement default > `createDefaultSandboxProvider()`) via an `ever.yml`
> `sandbox:` selection key, mirroring the 051 `secrets.provider:` / `git:` precedent. ADD `'agentos'` to
> the `ServerSandboxBackend` union as an OSS opt-in (NOT in the commercial list; `node:vm` stays the
> locked default) and ship `@ever-zero/plugin-sandbox-agentos` (an in-process AgentOS-kernel `SandboxProvider`).
> CONTRIBUTE a "Sandbox" `DashboardPage` through 048's `UiSurfacePoint` (resolving `SandboxProviderRef`
> via `PageContext.resolve`; active backend `node:vm` by default; `table.emptyText` honest empty state),
> and make the sandbox enumerable through 053. OUT of scope: the platform per-project column / managed
> provisioning (the hosted platform), the client sandbox (026), the §58 gate
> internals, and durable-execution orchestration. Everything traces to the real source + the
> sandbox-vercel precedent; genuine gaps marked `[NEEDS CLARIFICATION]`.

## Technical Context

| Concern | Choice | WHY |
|---|---|---|
| Provider token | **`SandboxProviderRef = defineToken<SandboxProvider>('ever.sandbox')`** added in `packages/plugin/src/tokens.ts` | The seam has a `SandboxProvider` FACTORY (`policy/sandbox.ts` L179) but NO `ever.sandbox` ref — selection is implicit via the placement resolver. Mint it IDENTICALLY to `AuthProviderRef` (tokens.ts L183) / `SecretsProviderRef` (051) — the proven `git: <provider>` one-winner-per-ref precedent; Constitution Principle 8. |
| Boot resolution | **Winner > placement-resolved default > `createDefaultSandboxProvider()`, resolved once at boot** | Mirrors `lifecycle/resolve-runtime.ts` / 051's `resolve-secrets.ts`. The OSS `node:vm` `createDefaultSandboxProvider()` (`sandbox-default.ts` L272) is the floor; the existing per-backend tokens (`ever.sandbox.vercel`) keep resolving alongside. FR-002/FR-004; Principle 4/9 (resolve once, request path never re-resolves). |
| Union widening | **Add `'agentos'` to `ServerSandboxBackend`** (`policy/sandbox.ts` L74) as an OSS opt-in | The union is OPEN (`(string & {})`) so the addition is additive and does NOT widen the default. AgentOS = Apache-2.0 → NOT added to `COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS` (L101); `DEFAULT_SERVER_SANDBOX_BACKEND` stays `'node:vm'` (L92). FR-007; OSS-only-defaults (NFR-003). |
| AgentOS provider | **`@ever-zero/plugin-sandbox-agentos` — a `SandboxProvider` over the in-process AgentOS VM kernel** | Follows the `@ever-zero/plugin-sandbox-vercel` shape EXACTLY (`index.ts` `definePlugin({ provides:[{ ref, impl }] })`; `host.ts` `createVercelServerSandbox`): IMPLEMENTS the `@ever-zero/core` seam, does NOT redefine it; lazy SDK load; throws `SandboxNotProvisionedError` when unprovisioned. `run(cleared,{egressAllow,hardTimeoutMs,limits})` → `vm.createSession()` + `vm.exec()` in the kernel; egress → outbound allowlist; limits → kernel limits; breach → `terminated`. FR-008/9/10. |
| Egress mapping | **`egressAllow → AgentOS outbound allowlist (deny-by-default; empty = deny-all)`** | Mirrors the vercel host's `toNetworkPolicy` (fail-closed). Appendix F / §58.2 egress firewall. FR-009; NFR-001. |
| Limit mapping | **`hardTimeoutMs` + `SandboxLimits.{timeoutMs,memoryMb,cpuMs,maxOutputBytes}` → AgentOS resource limits; honor what the kernel supports, ignore the rest** | The existing `SandboxLimits` contract rule (`sandbox.ts` L48-57): a backend honors as many as its substrate supports and reports a breach as `terminated`. The AgentOS microVM kernel honors more than the in-process `node:vm` (memory/cpu). FR-009/FR-010; NFR-009. |
| Not-provisioned | **Reuse the EXISTING `SandboxNotProvisionedError`** (`sandbox-default.ts` L68) | The seam already has the typed-pending error the vercel host throws; the AgentOS host throws the SAME error when its SDK/host is absent, so the caller degrades to `node:vm`. FR-003; never a faked run (Principle 6). |
| UI exposure | **A "Sandbox" `DashboardPage` CONTRIBUTED through 048's `UiSurfacePoint` → `DashboardPageRegistry` (after built-ins, `nav { group:'Project', label:'Sandbox' }`), data via `PageContext.resolve(SandboxProviderRef)` / `PageDataResolver`** | 048 FR-003/004/010: the page is contributed (not just an IR builder) so `0 ui` ROUTES + SHOWS it and `GET /_ever/api/v1/pages` lists it (FR-014). It resolves ITS provider (not `ctx.data`) and renders the active backend (`node:vm` default) or the `table.emptyText` honest empty state when the ref is unbound (FR-015/FR-016). Kinds: ONLY the 048-added `nav`/`table`/`key-value` + base; the managed token is by-name + masked (048 FR-014). FR-014/15/16/18. |
| 053 enumeration | **The sandbox manifest declares `category 'sandbox'`, `kind 'provider'`, `selectionKey 'sandbox'`, `provides ['ever.sandbox']`, least-privilege `needs`** | The sandbox IS a plugin → 053's plugin-management surface enumerates it from the static manifest (§73.2). Self-hosted in-process mode = no `net`/`secrets`; managed = net + a by-name token. FR-017; NFR-007. |
| Config format | **`ever.yml` `sandbox: <id>` + non-secret host config** (declarative YAML) | Principle 1: declarative, non-executable; only the provider NAME + non-secret config (managed AgentOS host), never values/code. NFR-006. |
| SaaS wrap | **the hosted platform CONSUMES (never forks) this surface** | The platform adds the org/all-projects layer with address-only Postgres (`Project.sandboxProvider`), mirroring 051's platform secrets column + the `dataRepoProvider` precedent. OUT of scope here (boundary explicit). |
| Testing | **Vitest** (token + boot resolution, union/commercial-flag, the AgentOS host with an injected fake kernel API, the contributed page + resolve/empty-state) | Repo-wide vitest; creds-free (inject a fake `vm` API like the vercel host injects `options.api`), no live AgentOS host (CLAUDE.md "tests must never require live credentials"). |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (`policy/sandbox.ts` + `policy/sandbox-default.ts`) — the seam this feature EXTENDS: the `'agentos'` union member lands here; `SandboxProvider`/`ServerSandbox`/`SandboxLimits`/`SandboxNotProvisionedError`/`createDefaultSandboxProvider` are reused.
- `@ever-zero/plugin` (the `defineToken`/`ProviderRef` machinery) — to mint `SandboxProviderRef` alongside the other refs (tokens.ts).
- **feature 048** (`@ever-zero/plugin-ui` `UiSurfacePoint` / `DashboardPage` / `DashboardPageRegistry` / `PageContext.resolve` / `PageDataResolver` + the five added node kinds) — the "Sandbox" page is CONTRIBUTED through this surface; the page resolves `SandboxProviderRef` via `ctx.resolve`. The node kinds are reused verbatim — this feature invents no kind.
- **feature 053** (the plugin-management enumerator + `category`/`kind`/`selectionKey` manifest fields) — the surface the sandbox plugin is enumerated through.
- The AgentOS SDK (`@rivet-dev/agentos-core`, Apache-2.0) — an OPT-IN dep IN the `@ever-zero/plugin-sandbox-agentos` package ONLY (never the core), loaded lazily on the first provisioned run (mirroring the vercel host's lazy `@vercel/sandbox` import).

**The feature deliberately does NOT depend on:** the hosted platform, Postgres/Prisma, any commercial sandbox SDK in the core, or a durable-execution runner (Rivet/Temporal/Trigger.dev) in the core. The core (`@ever-zero/core`, `@ever-zero/plugin`) gains the `'agentos'` union member + the `ever.sandbox` token; the AgentOS SDK lives only in the opt-in backend plugin (Principle 8).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | NFR-006: only the `sandbox:` selection + non-secret host config in `ever.yml`; selecting a backend introduces no code. The cleared code the sandbox runs is generated/cached OUTSIDE the repo and gate-cleared first. |
| 2 | Agent is the request handler | **NA** | This is a config/boot + execution-host seam (which sandbox executes the server tier), not a request-render handler; it neither adds nor removes a handler. |
| 3 | Probabilistic planning, deterministic output | **NA** | No model output / render projection; sandbox selection + execution is deterministic by construction. |
| 4 | Cache-first; inference is the exception | **PASS (scoped)** | NFR-008: the active provider is resolved ONCE at boot (the request path never re-resolves); the AgentOS SDK loads lazily on the first provisioned run — no per-request re-selection. |
| 5 | No hallucinated facts — everything grounded | **PASS** | A breach is reported as `terminated` (reported, never trusted, §58.2); an unprovisioned backend surfaces the typed `SandboxNotProvisionedError`, never a faked `{ ok: true }` (FR-003, NFR-009). |
| 6 | Sandboxed execution — no iframes | **PASS** | The CORE of the feature: every `run` takes ONLY a `GatePass` (gate-before-execution); the AgentOS kernel is deny-by-default fs/net/process with no ambient authority (Appendix F); server-side execution, no iframe (NFR-001). |
| 7 | One source, every audience — bi-modal | **PASS (scoped)** | The "Sandbox" page is CONTRIBUTED through 048's `UiSurfacePoint` and inherits the bi-modal projection from 048 (one `view(route)` → HTML + the `/_ever/api/v1` JSON); it degrades to the `table.emptyText` honest empty state for an unbound ref (FR-014/FR-016). |
| 8 | Everything swappable except the fixed substrate | **PASS** | `SandboxProviderRef` makes the active server-sandbox provider a one-winner-per-ref socket exactly like `GitProviderRef`/`SecretsProviderRef`; switching is an `ever.yml` change + a plugin, never a core edit; the per-backend tokens remain valid (NFR-004). |
| 9 | Plugins install at runtime; secrets by name | **PASS** | `@ever-zero/plugin-sandbox-agentos` is `0 add`-installable with its own least-privilege `needs` (none for self-hosted in-process; net + a by-name token for managed). NFR-002: the managed token is by-name + masked; no value in `ever.yml`/manifest/page/logs. |
| 10 | Self-improvement = reviewable commits | **NA** | The self-improvement loop is untouched; the only Git writes are the `ever.yml` `sandbox:` selection diffs. |
| 11 | Stable, crawlable URLs | **NA** | No public URL space; the "Sandbox" page is a local/authenticated dashboard tool (feature 048 scope). |
| 12 | TypeScript first; one spec across languages | **PASS** | All deliverables are TypeScript in the Apache-2.0 framework repo; no contract fork. |

**Violations / gates:** No principle is violated. The single watched item is Principle 6 (the in-process `node:vm` default is a SOFT isolate, not a microVM security boundary — already documented in `sandbox-default.ts` L24-28; AgentOS provides a stronger kernel boundary as the opt-in). Six genuine `[NEEDS CLARIFICATION]` items (Risks) are open questions, not conflicts.

## Project Structure

Real paths this feature creates/edits in the `ever` monorepo (the AgentOS backend package follows the `packages/plugins/sandbox-vercel` shape verified in the grounding).

```
packages/core/src/policy/
  sandbox.ts                         # EDIT (additive): add 'agentos' to the ServerSandboxBackend union (L74)
                                     #   as an OSS opt-in — NOT added to COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS;
                                     #   DEFAULT_SERVER_SANDBOX_BACKEND stays 'node:vm'. The ServerSandbox /
                                     #   SandboxProvider / SandboxLimits shapes are UNCHANGED (reused).
  sandbox-default.ts                 # (unchanged) — createDefaultSandboxProvider() stays the OSS node:vm floor.

packages/plugin/src/
  tokens.ts                          # EDIT (additive): add SandboxProviderRef = defineToken<SandboxProvider>('ever.sandbox')
                                     #   beside AuthProviderRef (L183), minted identically. SandboxProvider TYPE
                                     #   imported (type-only) from @ever-zero/core.

packages/kernel/src/lifecycle/
  resolve-sandbox.ts                 # NEW: resolve the SandboxProviderRef winner > placement-resolved default >
                                     #   createDefaultSandboxProvider() (mirrors resolve-runtime.ts / 051 resolve-secrets.ts);
                                     #   produce the typed missing-plugin selection error (FR-006).
packages/kernel/src/
  kernel.ts                          # EDIT (additive): consult resolve-sandbox at boot to bind the active SandboxProvider;
                                     #   the placement/policy resolver consumes the resolved provider (no removal).

packages/plugins/sandbox-agentos/    # NEW — the AgentOS OSS opt-in backend (in-process VM kernel)
  package.json                       #   ever: { provides:['ever.sandbox'], category:'sandbox', kind:'provider',
                                     #     selectionKey:'sandbox', needs:{ /* self-hosted: {} ; managed: net+secrets */ } };
                                     #     optionalDependency @rivet-dev/agentos-core (loaded lazily)
  src/index.ts                       #   definePlugin({ provides:[{ ref: SandboxProviderRef, impl }] }) + the per-backend
                                     #     ServerSandboxAgentosRef ('ever.sandbox.agentos') mirroring sandbox-vercel
  src/host.ts                        #   createAgentosSandboxProvider() / createAgentosServerSandbox() — backend 'agentos';
                                     #     run(cleared,{egressAllow,hardTimeoutMs,limits}) → vm.createSession()+vm.exec();
                                     #     throws SandboxNotProvisionedError when the SDK/host is absent; setup()/teardown()
                                     #     warm/dispose the kernel
  src/network-policy.ts              #   toAgentosAllowlist(egressAllow) — deny-by-default; empty = deny-all (mirrors vercel)
  src/limits.ts                      #   toAgentosLimits(hardTimeoutMs, limits) — map onto kernel resource limits
  src/manifest.ts                    #   the static SandboxBackendDescriptor (selectionId 'agentos', commercial:false, modes)

packages/plugins/ui/src/render/
  sandbox-page.ts                    # NEW: build the "Sandbox" DashboardPage — active backend + available-backend table
                                     #   (ONLY 048-added nav/table/key-value + base kinds; managed token by-name + masked).
                                     #   tier:'cached'; route + nav { group:'Project', label:'Sandbox' };
                                     #   project(ctx) reads ctx.resolve(SandboxProviderRef) (048 PageDataResolver):
                                     #   resolved provider → active backend (node:vm default); unbound → table.emptyText.
packages/plugins/ui/src/
  index.ts                           # EDIT (additive): register(reg) contributes the sandbox page via 048's
                                     #   UiSurfacePoint — reg.add(UiSurfacePoint, { plugin, pages:[sandboxPage] })
                                     #   AFTER the built-ins, so 0 ui routes+shows it and /pages lists it (FR-014)

docs/specs/054-server-sandbox-providers/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    sandbox-provider-seam.ts         # SandboxProviderRef + the 'sandbox:' selection + not-provisioned/degrade; RE-STATES
                                     #   the EXISTING ServerSandbox/SandboxProvider/ServerSandboxBackend/SandboxLimits as
                                     #   the grounding it extends (vendor-neutral; names no backend in the core seam).
    sandbox-agentos.ts               # the AgentOS provider integration contract — run/limits/egress → kernel + manifest
                                     #   (the ONE file where naming AgentOS is permitted).

# NOT created here (separate repo / feature — boundary explicit):
#   platform Project.sandboxProvider column + managed provisioning  — the hosted platform, OUT OF SCOPE
#   the client sandbox (ClientSandbox, Worker→QuickJS/SES)          — feature 026, OUT OF SCOPE
#   the §58 policy gate internals + the placement-tier resolver     — gate/placement specs, OUT OF SCOPE
#   durable-execution orchestration (Rivet/Temporal/Trigger.dev)    — separate concern, OUT OF SCOPE
```

## Phase 0 — Research → `research.md`

Decisions to lock before design (all grounded in the real source + the sandbox-vercel precedent):

1. **Token + boot resolution** — `SandboxProviderRef` id `'ever.sandbox'`; the fallback chain (winner > placement default > `createDefaultSandboxProvider()`) and where it hooks (a new `resolve-sandbox.ts` mirroring `resolve-runtime.ts`); how the existing per-backend tokens (`ever.sandbox.vercel`) coexist. (FR-002/FR-004.)
2. **Union widening + commercial flag** — add `'agentos'` to `ServerSandboxBackend`; NOT to `COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS`; `DEFAULT_SERVER_SANDBOX_BACKEND` stays `'node:vm'`. (FR-007, NFR-003.)
3. **The AgentOS provider** — the `SandboxProvider`/`ServerSandbox` shape over the in-process kernel (`vm.createSession()` + `vm.exec()`); the lazy SDK load + the `definePlugin` work-free entry; the typed-pending `SandboxNotProvisionedError`; `setup()`/`teardown()` warm/dispose. (FR-008/FR-010.)
4. **Egress + limit mapping** — `egressAllow → outbound allowlist` (deny-by-default, empty=deny-all); `hardTimeoutMs`/`SandboxLimits → kernel limits` (honor-what-the-substrate-supports, breach→`terminated`). (FR-009/FR-010, NFR-009.)
5. **Self-hosted vs managed modes** — the default self-hosted in-process (creds-free, net-free) mode vs managed (net + a by-name token); the `needs` difference + the manifest descriptor. (FR-017, NFR-002/NFR-003.)
6. **UI exposure** — the "Sandbox" page CONTRIBUTED via 048's `UiSurfacePoint` after the built-ins with `nav { group:'Project', label:'Sandbox' }`, resolving `SandboxProviderRef` via `PageContext.resolve` and degrading to `table.emptyText`; uses ONLY 048-added + base kinds. (FR-014/15/16/18.)
7. **053 enumeration + the SaaS boundary** — the `category`/`kind`/`selectionKey` manifest fields; the hosted platform's wrap consuming (never forking) this surface. (FR-017; Out of Scope.)
8. **Degrade-vs-honest-error policy** — the shipped default (degrade to `node:vm` AND surface the typed error) behind a seam; the missing-plugin boot error. (FR-003/FR-006 clarifications.)

Each entry written as **Decision / Rationale / Alternatives considered**.

## Phase 1 — Design

- **`data-model.md`** — the entities: `SandboxProviderRef`, the reused `SandboxProvider`/`ServerSandbox`/`ServerSandboxResult`/`SandboxLimits`, the EXTENDED `ServerSandboxBackend` (+`'agentos'`), the `ever.yml` `sandbox:` block shape, the AgentOS provider + its `SandboxBackendDescriptor` (modes, commercial flag, honoredLimits), and the "Sandbox" `DashboardPage` (the 048 contribution) — with validation rules (gate-before-execution, additive-only, reported-never-trusted, secrets-by-name, OSS-only-defaults).
- **`contracts/`**:
  - `sandbox-provider-seam.ts` — `SandboxProviderRef`, the `sandbox:` selection + the not-provisioned/degrade behavior, RE-STATING the EXISTING `ServerSandbox`/`SandboxProvider`/`ServerSandboxBackend`/`SandboxLimits`/`DEFAULT_SERVER_SANDBOX_BACKEND`/`COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS`/`isCommercialOptInBackend` as the grounding it extends (vendor-neutral; no backend named).
  - `sandbox-agentos.ts` — the AgentOS provider integration contract (the mapping of `run`/limits/egress onto the AgentOS kernel + the manifest; the ONE file where naming AgentOS is permitted).
  - the "Sandbox" page contribution shape — referencing 048's `DashboardPage` / `UiSurfacePoint` / `PageContext.resolve` / `PageDataResolver` verbatim (no kind re-invention), with the `nav { group:'Project', label:'Sandbox' }` placement and the `table.emptyText` empty state (FR-014/FR-016).
- **`quickstart.md`** — `0 add plugin-sandbox-agentos`, set `sandbox: agentos`, run a build/transform on the AgentOS kernel, prove the egress/limit mapping + a breach `terminated`, prove the default `node:vm` is unchanged, prove a selected-but-unprovisioned backend degrades, see the "Sandbox" page in `0 ui`, and switch backends with one `ever.yml` line.

## Complexity & Risks

- **Additive widening must not break the existing seam + two backends.** The `node:vm` default (`createDefaultServerSandbox`/`createDefaultSandboxProvider`) and the `@ever-zero/plugin-sandbox-vercel` host must stay valid with no edit. Mitigation: only ADD a union member + a token + a page; a contract test asserts `createDefaultSandboxProvider()`/`createVercelServerSandbox()` still satisfy the (unchanged) `SandboxProvider`/`ServerSandbox` shapes, and `isCommercialOptInBackend('node:vm') === false` && `=== true` for `'vercel-sandbox'` is preserved (FR-013).
- **OSS-only-defaults integrity.** `node:vm` must stay the LOCKED default; AgentOS must NOT slip into the commercial list nor become a default. Mitigation: a test asserts `DEFAULT_SERVER_SANDBOX_BACKEND === 'node:vm'`, `isCommercialOptInBackend('agentos') === false`, and that with no `sandbox:` selection the resolved provider's `backend === 'node:vm'` (FR-001/FR-007, NFR-003).
- **Faked-run hazard.** A selected-but-unprovisioned backend must never report `{ ok: true }` for a run that did not happen. Mitigation: the AgentOS host throws `SandboxNotProvisionedError` (the SAME typed error the vercel host throws) and the caller degrades to `node:vm`; a test asserts no `{ ok: true }` is returned for an unprovisioned AgentOS host (FR-003, NFR-009; Principle 6).
- **Reported-never-trusted.** A kernel breach (timeout / limit / egress) must set `terminated`, and a host must not treat the result as a trust boundary. Mitigation: the host classifies a timeout/limit/firewall hit as `terminated` (mirroring the vercel host's `isTerminationError`); a test drives a fake kernel that breaches and asserts `terminated: true`, `ok: false` (FR-010, NFR-009).
- **Page must be CONTRIBUTED, not just built.** A risk is shipping a `sandbox-page.ts` IR builder that no plugin wires into 048's `UiSurfacePoint`, so `0 ui` never routes/shows it. Mitigation: `@ever-zero/plugin-ui` calls `reg.add(UiSurfacePoint, { plugin, pages:[sandboxPage] })` in `register(reg)` after the built-ins; a test asserts `0 ui` routes the page and `GET /_ever/api/v1/pages` lists it (FR-014; 048 FR-024). The page resolves its provider via `ctx.resolve(SandboxProviderRef)` and degrades to `table.emptyText` for an unbound ref (FR-015/FR-016).
- **Secret leakage (managed mode).** The managed-AgentOS access token must never reach `ever.yml`, the manifest, the page IR, or logs. Mitigation: the token is referenced BY NAME (resolved through the 051 secrets provider) and masked in the UI; a test asserts no value appears in the rendered IR (NFR-002).
- **Six genuine `[NEEDS CLARIFICATION]` items (routed to Governance; each with a shipped provisional default behind a seam — see spec.md Clarifications):** missing-plugin selection (hard-fail boot error); degrade-vs-honest-error for a selected-but-unprovisioned backend (degrade to `node:vm` + surface the typed error); the default AgentOS mode (self-hosted in-process); per-environment vs per-project selectability (per-environment); the `table.emptyText` empty-state copy; and how partial limit-honor is advertised (a per-backend `honoredLimits` descriptor).

## Progress

- [x] Spec read; all FR/NFR traced to the real source (`policy/sandbox.ts` / `sandbox-default.ts` / `sandbox-vercel/{index,host}.ts` / `plugin/src/tokens.ts`) + the 048/053 surfaces
- [x] Phase 0 research complete (`research.md`) — 8 decisions with rationale + alternatives
- [x] Constitution Check passed (Principles 1, 4, 6, 8, 9 explicitly honored; no unjustified violation)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] `SandboxProviderRef` minted (`packages/plugin/src/tokens.ts`); boot resolution winner > `KernelOptions.sandboxProvider` > `createDefaultSandboxProvider(clearedJs)` (`packages/kernel/src/lifecycle/resolve-sandbox.ts`, wired in `kernel.ts`, exposed as `ResolvedRuntime.sandbox`; the `sandbox` layer added to `SELECTION_LAYERS`); per-backend tokens (`ever.sandbox.vercel`, `ever.sandbox.agentos`) still resolve (kernel `sandbox-tokens-coexist.test.ts`); the clearedJs accessor threads via `KernelOptions.sandboxClearedJs` + the structural `withClearedJs` seam (contract I12 — kernel `sandbox-resolve-boot.test.ts` proves the floor executes the cleared artifact)
- [x] `'agentos'` added to `ServerSandboxBackend`; `isCommercialOptInBackend('agentos') === false`; `DEFAULT_SERVER_SANDBOX_BACKEND` stays `'node:vm'`; existing seam shapes reused unchanged (core `sandbox-agentos-backend.test.ts` + `sandbox-additive.test.ts`)
- [x] `@ever-zero/plugin-sandbox-agentos` runs the cleared GatePass in the in-process kernel (structural `AgentosVm`, lazy optional-peer SDK); egress → deny-by-default allowlist; limits → kernel; breach → `terminated`; unprovisioned → `SandboxNotProvisionedError` → `createSandboxDegradePolicy().runWithDegrade` degrades to `node:vm` with `degradedTo` (kernel `sandbox-degrade.test.ts`; package suite 38 tests)
- [x] The "Sandbox" page is CONTRIBUTED via 048's `UiSurfacePoint` into the registry after the built-ins with `nav { group:'Project', label:'Sandbox' }` (`packages/plugins/ui/src/render/sandbox-page.ts` + `plugin.ts`; the `0 ui` bridge binds `ResolvedRuntime.sandbox.provider` under `ever.sandbox`) (FR-014)
- [x] The page resolves its provider via 048's `PageContext.resolve` / `PageDataResolver` and renders the active backend (`node:vm` default) or the `table.emptyText` honest empty state; uses only 048-added + base kinds; managed token by-name + masked (ui `sandbox-page.test.ts`) (FR-015, FR-016, FR-018)
- [x] The sandbox plugin is enumerable through 053 (`category 'sandbox'`, `kind 'provider'`, `selectionKey 'sandbox'`, manifest-readable `provides`/`needs`; `selectionFromDoc` accepts the `sandbox:` bare-string AND object forms) (plugin-admin `sandbox-agentos-census.test.ts`)
- [x] Six `[NEEDS CLARIFICATION]` items each have a shipped provisional default behind a seam; routed to Governance — encoded: FR-006 hard-fail typed `SandboxSelectionError` at boot (resolve-sandbox); FR-003 degrade-to-node:vm + surfaced `degradedTo` (createSandboxDegradePolicy); FR-008/FR-017 default mode `self-hosted` (host.ts); FR-005 per-environment selection rides the existing §62 selection layering (the `sandbox` layer key); FR-016 empty-state copy `SANDBOX_EMPTY_TEXT` (sandbox-page.ts); FR-009 partial limit-honor advertised via `AGENTOS_SANDBOX_DESCRIPTOR.honoredLimits` (manifest.ts)
