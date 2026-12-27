# Phase 0 — Research: Pluggable Server-Sandbox Providers (ever.yml-selectable + UI/SaaS-exposable; +AgentOS backend)

**Feature**: `054-server-sandbox-providers` · **Plan**: ./plan.md · **Spec**: ./spec.md

Decisions are grounded in the REAL source (`packages/core/src/policy/sandbox.ts`,
`packages/core/src/policy/sandbox-default.ts`, `packages/plugins/sandbox-vercel/src/{index,host}.ts`,
`packages/plugin/src/tokens.ts`) + the 048/053 surfaces + the Constitution (Principles 1, 6, 8, 9) and
design §58.2 / §9.4 / Appendix F. Nothing is invented. Genuine gaps are marked `[NEEDS CLARIFICATION]` and
routed to Governance rather than guessed.

Each decision: **Decision / Rationale / Alternatives considered.**

---

## D1. The active-provider token + boot resolution

**Decision:** Add `SandboxProviderRef = defineToken<SandboxProvider>('ever.sandbox')` in
`packages/plugin/src/tokens.ts` alongside `AuthProviderRef` (L183), minted identically (the `SandboxProvider`
TYPE imported type-only from `@ever-zero/core`). Resolve the ACTIVE server-sandbox provider ONCE at boot with a
strict chain — the plugin that wins `SandboxProviderRef` (a `sandbox:` selection) > the existing
policy/placement-resolved default > `createDefaultSandboxProvider()` (the OSS `node:vm` provider) — in a new
`packages/kernel/src/lifecycle/resolve-sandbox.ts` mirroring `lifecycle/resolve-runtime.ts` / 051's
`resolve-secrets.ts`. The EXISTING per-backend tokens (`ever.sandbox.vercel`, and the new
`ever.sandbox.agentos`) KEEP resolving alongside.

**Rationale:** The seam has a `SandboxProvider` FACTORY (`policy/sandbox.ts` L179) AND a default provider
(`createDefaultSandboxProvider()`, `sandbox-default.ts` L272), but there is NO `ever.sandbox` ref — selection
today is implicit via the policy/placement resolver, and the only declarative entry points are the per-backend
tokens (`@ever-zero/plugin-sandbox-vercel` binds `ever.sandbox.vercel`, `index.ts` L29). The 051 `secrets.provider:`
/ `git:` precedent is the proven one-winner-per-ref selection (mirror `resolve-runtime.ts`). Constitution
Principle 8 (everything swappable). FR-002/FR-004/FR-005.

**Alternatives considered:**
- *Keep implicit placement-only selection* — rejected: that IS the gap; a project cannot declaratively say
  `sandbox: agentos` the way it says `git: github`.
- *Replace the per-backend tokens with the new ref* — rejected: breaks the existing `ever.sandbox.vercel`
  binding; must stay additive (FR-004; "improve additively, never remove").
- *A new selection layer outside the token system* — rejected: the kernel's winner-per-ref machinery already
  exists (`resolve-runtime`); reuse it, don't fork it (Principle 8/12).

---

## D2. The union widening + the commercial flag

**Decision:** Add `'agentos'` to the `ServerSandboxBackend` union (`policy/sandbox.ts` L74) as an OSS opt-in.
Do NOT add it to `COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS` (L101). Keep `DEFAULT_SERVER_SANDBOX_BACKEND`
(L92) at `'node:vm'`.

**Rationale:** The union is OPEN (`(string & {})`, L81) so the addition is additive and does not widen the
default. AgentOS is Apache-2.0 (OSS) → `isCommercialOptInBackend('agentos')` MUST be `false`, so the
OSS-only-defaults rule holds and a deployment can run it creds-free. `node:vm` stays the LOCKED default
(`sandbox-default.ts` L9-16 documents it as the OSS, creds-free, always-available floor). FR-007; NFR-003.

**Alternatives considered:**
- *Add `'agentos'` to the commercial list* — rejected: AgentOS is Apache-2.0, NOT commercial; adding it would
  forbid it as a default-eligible OSS backend (it is not the default anyway, but the flag must be honest).
- *Make AgentOS the default* — rejected: violates OSS-only-defaults's LOCKED `node:vm` default (NFR-003) and
  the "creds-free, zero-provisioning" guarantee the `node:vm` floor gives.

---

## D3. The AgentOS provider (the `@ever-zero/plugin-sandbox-vercel` shape)

**Decision:** Ship `@ever-zero/plugin-sandbox-agentos` following the vercel plugin EXACTLY:
`index.ts` `definePlugin({ provides:[{ ref: SandboxProviderRef, impl }] })` (work-free at import) + a
per-backend `ServerSandboxAgentosRef` (`ever.sandbox.agentos`); `host.ts` `createAgentosSandboxProvider()` /
`createAgentosServerSandbox()` reporting `backend: 'agentos'`. `run(cleared, { egressAllow, hardTimeoutMs,
limits })` drives `vm.createSession()` + `session.exec()` inside the AgentOS in-process kernel and `dispose()`s
in a `finally`. The `@rivet-dev/agentos-core` SDK loads LAZILY on the first provisioned run; an injected fake
`vm` (like the vercel host's `options.api`) drives the seam logic creds-free in tests. `setup()`/`teardown()`
MAY warm/dispose a session pool.

**Rationale:** `@ever-zero/plugin-sandbox-vercel` is the verified provider-plugin precedent: `index.ts` L43-53
binds the seam behind a token; `host.ts` L101-167 IMPLEMENTS the `@ever-zero/core` `ServerSandbox` (does NOT
redefine it), wraps the vendor SDK, injects a fake API for creds-free tests, and tears the host down in a
`finally`. AgentOS's `vm.createSession()` + `vm.exec()` map cleanly onto `create`+`runCommand`+`stop`. Design
§58.2 (the server-sandbox tier); Appendix F (no ambient authority). FR-008/FR-010; NFR-008.

**Alternatives considered:**
- *Run AgentOS code on the host process directly* — rejected: defeats the whole point (the kernel's
  deny-by-default fs/net/process isolation); nothing may run on the host (Appendix F).
- *Eagerly import the SDK at plugin load* — rejected: breaks the `definePlugin` work-free-at-import guarantee
  (FR-020 precedent) and forces the dep even when AgentOS is not selected (NFR-008).

---

## D4. The egress + limit mapping

**Decision:** `toAgentosAllowlist(egressAllow)` maps the profile allowlist onto the AgentOS outbound
allowlist DENY-BY-DEFAULT (an empty `egressAllow` ⇒ fail-closed deny-all). `toAgentosLimits(hardTimeoutMs,
limits)` maps `limits.timeoutMs ?? hardTimeoutMs` onto the wall deadline (floored at 1ms) and passes
`memoryMb`/`cpuMs`/`maxOutputBytes` through; the AgentOS kernel honors as many as its substrate supports and
IGNORES the rest, advertising which on `honoredLimits`. A breach (timeout / honored-limit cap / egress block)
is classified as `terminated` (reported, never trusted).

**Rationale:** The vercel host's `toNetworkPolicy(opts.egressAllow)` is "fail-closed `deny-all` when empty"
(`host.ts` L124) — mirror it. The `node:vm` default's `effectiveTimeoutMs` maps `limits.timeoutMs ??
hardTimeoutMs`, floored at 1ms (`sandbox-default.ts` L136-139). The `SandboxLimits` contract (`sandbox.ts`
L48-57) is explicit: "a backend honors as many of these as its substrate supports and IGNORES the rest … A run
that BREACHES a limit it honors is reported as `terminated`." The AgentOS microVM-class kernel honors
memory/cpu the in-process `node:vm` cannot. FR-009/FR-010; NFR-009.

**Alternatives considered:**
- *Allow-all egress when `egressAllow` is empty* — rejected: violates the fail-closed egress firewall (§58.2 /
  Appendix F); empty MUST deny-all.
- *Throw on a limit the kernel cannot honor* — rejected: the existing `SandboxLimits` rule is honor-what-you-can
  + ignore-the-rest; throwing would break the additive contract (FR-013).

---

## D5. Self-hosted vs managed AgentOS modes

**Decision:** Two modes — `'self-hosted'` (the in-process kernel via `@rivet-dev/agentos-core`; CREDS-FREE +
NET-FREE; no `needs`) and `'managed'` (an AgentOS / Rivet-Cloud host; `needs.net: [<host>]` + `needs.secrets:
[<tokenName>]` BY NAME). The DEFAULT is self-hosted in-process. The static manifest declares the per-mode
`needs`.

**Rationale:** The brief specifies the manifest `needs` as `{ net: [agentos/Rivet-Cloud hosts IF managed;
none for self-hosted in-process], secrets: [the by-name token IF managed, else none] }`. OSS-only-defaults
(NFR-003): the DEFAULT mode must be creds-free + net-free — self-hosted in-process satisfies that. The managed
token is BY NAME only (Principle 9; NFR-002), resolved through the 051 secrets provider.

**Alternatives considered:**
- *Managed as the default* — rejected: not creds-free; violates OSS-only-defaults's zero-provisioning default.
- *Self-hosted only (no managed mode)* — viable but needlessly narrow; the seam already supports a managed
  host behind the same `ServerSandbox` contract — keep it as an opt-in mode.

The default mode when `sandbox: agentos` is selected with no host config is **[NEEDS CLARIFICATION —
FR-008/FR-017]**; shipped provisional default is self-hosted in-process.

---

## D6. The CONTRIBUTED "Sandbox" dashboard page

**Decision:** A "Sandbox" `DashboardPage` is CONTRIBUTED through feature 048's `UiSurfacePoint`
(`reg.add(UiSurfacePoint, { plugin, pages: [sandboxPage] })` from `@ever-zero/plugin-ui`'s `register(reg)`) into
048's `DashboardPageRegistry` AFTER the built-ins, WITH `nav { group: 'Project', label: 'Sandbox' }`, `tier:
'cached'` — so `0 ui` ROUTES + SHOWS it and `GET /_ever/api/v1/pages` lists it (a real contributed surface,
not merely an IR builder). Its `project(ctx)` resolves its provider through 048's
`PageContext.resolve(SandboxProviderRef)` / `PageDataResolver` seam (ITS provider, not the whole-workspace
`ctx.data`): the resolved provider → the active backend (`provider.backend`, `node:vm` by default) + a `table`
of available backends with their `isCommercialOptInBackend` flag and provisioned status (value-free); an
unbound/ungranted ref (`ctx.resolve → undefined`) → the `table.emptyText` HONEST EMPTY STATE ("no sandbox
provider resolved — default node:vm"). The page uses ONLY the `nav`/`table`/`key-value` kinds (of the five
048-added kinds; NOT `log-stream`/`metric`) + base kinds — inventing none — and NEVER transports a secret value
(the managed token is by-name + masked, 048 FR-014).

**Rationale:** Feature 048 is the spine: it provides `UiSurfacePoint` (048 FR-003), registration-after-built-ins
(048 FR-006), nav composition so `0 ui` routes+shows the page (048 FR-010/033), the `/_ever/api/v1/pages`
listing (048 FR-024), and the `PageContext.resolve`/`PageDataResolver` seam by which a contributed page reaches
ITS OWN provider data and degrades to an honest empty state for an unbound ref (048 FR-032). The 051 "Ever Zero
Secrets" page is the verbatim precedent for a provider-backed contributed page. Principle 6/9: the page shows
WHICH backend executes the server tier; no secret value is printed. FR-014/15/16/18.

**Alternatives considered:**
- *Build the page IR without contributing it through `UiSurfacePoint`* — rejected: an un-contributed builder
  never routes under `0 ui` and never appears in `/_ever/api/v1/pages`; the page reaches users ONLY by being
  registered through 048's surface after the built-ins (FR-014).
- *Read the active backend from the whole-workspace `ctx.data`* — rejected: `ctx.data` does not carry the
  resolved `SandboxProvider`; the page resolves its own provider via `ctx.resolve` instead (048 FR-032).
- *Hard-fail / "not provisioned" when the ref is unbound* — rejected: violates the honest-empty-state
  cross-cutting rule; the page degrades to `table.emptyText` (FR-016; 048 FR-032). The exact copy is **[NEEDS
  CLARIFICATION — FR-016]**; shipped default "no sandbox provider resolved — default node:vm".

---

## D7. The 053 enumeration + the SaaS boundary

**Decision:** The sandbox plugin's static `ever` manifest declares `provides: ['ever.sandbox']`, `category:
'sandbox'`, `kind: 'provider'`, `selectionKey: 'sandbox'`, and its least-privilege per-mode `needs` — so
feature 053's plugin-management enumerator lists it from the manifest WITHOUT executing it (§73.2). The hosted
SaaS wrap is the hosted platform, which CONSUMES (never forks) this surface — adding the
org/all-projects layer with address-only Postgres (`Project.sandboxProvider`), mirroring 051's platform secrets
column + the `dataRepoProvider` precedent. OUT of scope here.

**Rationale:** The sandbox IS a plugin → 053 enumerates it like any other provider (053's `category`/`kind`/
`selectionKey` fields). NFR-007 / §73.2: the manifest must be readable pre-install. The cross-cutting rule
(048–053): the platform CONSUMES the framework provider/JSON/React surface and adds the org layer
with address-only Postgres (no secret values/content) — exactly 051's platform boundary. FR-017; Out of Scope.

**Alternatives considered:**
- *A bespoke sandbox-admin surface* — rejected: the sandbox is a plugin; 053's generic plugin-management
  surface already enumerates providers — reuse it (Principle 8).
- *Store the active backend per-project in framework Postgres* — rejected: framework has no DB; the per-project
  column is platform-owned (034), address-only.

---

## D8. The degrade-vs-honest-error policy + the missing-plugin boot error

**Decision:** A `sandbox: <id>` naming an UNINSTALLED plugin throws a typed `SandboxSelectionError` at BOOT
(naming the missing plugin) — distinct from the run-time `SandboxNotProvisionedError`. A SELECTED-but-
unprovisioned backend at RUN time (its `run` throws `SandboxNotProvisionedError`) degrades to the `node:vm`
default AND surfaces the typed error / a `degradedTo` marker to the caller (NEVER a faked `{ ok: true }`).

**Rationale:** 051's FR-018 sets the missing-plugin precedent (a hard, typed selection error naming the missing
plugin). The vercel host throws `SandboxNotProvisionedError` when its creds are absent (`host.ts` L115-122),
"Falling back to the bounded node:vm default" — the same typed-pending behavior; the caller degrades. Principle
6: an un-runnable input falls back, it does NOT "succeed" without executing. FR-003/FR-006.

**Alternatives considered:**
- *Silent fall-through with no error* — rejected: hides which backend executed; the caller must be able to see
  the selected backend was not provisioned (NFR-009; reported-never-trusted spirit).
- *Always honest-error, never degrade* — viable for a strict mode; the shipped default degrades (mirrors the
  vercel host) but surfaces the typed error so it is honest; the strict mode is revisable behind the seam.

The degrade-vs-honest-error choice for an EXPLICIT selection is **[NEEDS CLARIFICATION — FR-003]**; the
missing-plugin hard-fail is **[NEEDS CLARIFICATION — FR-006]**; per-environment vs per-project selectability is
**[NEEDS CLARIFICATION — FR-005]**; the empty-state copy is **[NEEDS CLARIFICATION — FR-016]**; how partial
limit-honor is advertised is **[NEEDS CLARIFICATION — FR-009]**. Each has a shipped provisional default behind
a seam (spec.md Clarifications).

---

## Boundary notes (explicitly out of scope, recorded so the seams are clean)

- **The platform per-project server-sandbox column** (`Project.sandboxProvider String @default("node:vm")`,
  mirroring 051's `Project.secretsProvider` + `dataRepoProvider`) and any managed-AgentOS provisioning — the hosted platform owns it. This feature defines the framework seam the
  platform selects against.
- **The CLIENT sandbox** (`ClientSandbox`, §9.4 — Worker → QuickJS-WASM/SES) — feature 026; this feature is the
  SERVER-sandbox tier only.
- **The §58 policy gate internals + the placement-tier resolver** (banned-pattern analysis, allowlists, SRI;
  WHEN server-sandbox is chosen over server-edge) — owned by the gate/placement specs; this feature consumes a
  cleared `GatePass` and formalizes WHICH provider, not WHEN the tier is chosen.
- **Durable-execution orchestration** (Rivet / Temporal / Trigger.dev as durable runners) — a separate concern;
  the durable-execution default is a creds-free local/in-process runner, not the server-sandbox tier.

---

## Known gaps / follow-ups

1. **Governance rulings owed** — missing-plugin selection (hard-fail boot error default); degrade-vs-honest-error
   for a selected-but-unprovisioned backend (degrade-to-`node:vm` + surface the typed error default); the default
   AgentOS mode (self-hosted in-process default); per-environment vs per-project selectability (per-environment
   default); the `table.emptyText` empty-state copy; how partial limit-honor is advertised (a per-backend
   `honoredLimits` descriptor). Each has a shipped provisional default behind a seam (spec.md Clarifications) so a
   ruling changes the default without changing callers.
2. **The `node:vm` default is a SOFT isolate, not a microVM security boundary** (`sandbox-default.ts` L24-28) —
   AgentOS provides a stronger kernel boundary as the opt-in. This feature does not change the default's
   security posture; it makes a stronger backend selectable.
3. **`needs` key canonicalization** (`net` vs `network`, `fs` vs `filesystem`) — the new sandbox manifest uses
   the canonical `net`/`secrets` keys (the kernel `EverManifest` shape); normalizing the whole corpus is out of
   scope (same note as 051).
