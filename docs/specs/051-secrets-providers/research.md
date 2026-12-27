# Phase 0 — Research: Pluggable Ever Zero Secrets (swappable secrets backend)

**Feature**: `051-secrets-providers` · **Plan**: ./plan.md · **Spec**: ./spec.md

Decisions are grounded in the design and the
real source (`packages/kernel/src/grants/secrets.ts`, `packages/plugin/src/tokens.ts`,
`apps/cli/src/ops/secrets-provider.ts`, `apps/cli/src/ops/environments.ts`) plus the Constitution
(Principles 1, 8, 9) and design §33 / §73.2 / configuration.md L162-174. Nothing is invented. Genuine
gaps are marked `[NEEDS CLARIFICATION]` and routed to Governance rather than guessed.

Each decision: **Decision / Rationale / Alternatives considered.**

---

## D1. The provider token + boot resolution

**Decision:** Add `SecretsProviderRef = defineToken<SecretsProvider>('ever.secrets')` in
`packages/plugin/src/tokens.ts` alongside `AuthProviderRef` (L183), minted identically. Resolve the
secrets backend ONCE at boot with a strict fallback chain — the plugin that wins `SecretsProviderRef`
(a `secrets.provider:` selection) > `KernelOptions.secretsProvider` (today's host constructor option)
> `new EnvSecretsProvider()` (today's `process.env` default) — in a new
`packages/kernel/src/lifecycle/resolve-secrets.ts` mirroring `lifecycle/resolve-runtime.ts`, hooked at
`kernel.ts` L225.

**Rationale:** The design is explicit: "No `SecretsProviderRef`
plugin token … `SecretsProvider` is a kernel constructor option, not a swappable seam selected from
`ever.yml`." Seam 1 names the exact id (`'ever.secrets'`) and the exact location (beside `AuthProviderRef`).
Seam 3: "if a plugin binds `SecretsProviderRef`, use the winner; else `opts.secretsProvider`; else
`EnvSecretsProvider` … mirror `lifecycle/resolve-runtime.ts`." The `git: <provider>` precedent is the proven one-winner-per-ref pattern. Constitution Principle 8.

**Alternatives considered:**
- *Keep the constructor-only option* — rejected: that IS the gap; a project cannot say `secrets.provider:`.
- *A new selection layer outside the token system* — rejected: the kernel's winner-per-ref machinery
  already exists (`resolve-runtime`); reuse it, don't fork it (Principle 8/12).

---

## D2. Additive widening of `SecretsProvider`

**Decision:** Widen `packages/kernel/src/grants/secrets.ts` `SecretsProvider` (L19) ADDITIVELY: make
`get?` OPTIONAL; add an optional `scope?: SecretScope` second argument to `get`/`has`; add optional
`list(scope?)`, `set(name,value,scope?)`, `delete(name,scope?)`. Reuse `SecretResolution`,
`SecretHandle`, `ScopedSecrets`, `EnvSecretsProvider` unchanged. Every existing impl
(`EnvSecretsProvider`, `ScopedSecrets`, the CLI `LocalDevSecretsProvider`, the git plugins' local
resolvers) stays valid with no edit.

**Rationale:** The design prints the exact widened shape and constraint: "Keep existing impls valid
(new methods optional). `SecretResolution` (L41) already gives the tri-state for `get`." The project rule
"improve additively, never remove" (CLAUDE.md) and Principle 8 bind. The source confirms `get`/`has` are
the only members today (secrets.ts L19-24) and `EnvSecretsProvider` (L75-83) implements exactly those.

**Alternatives considered:**
- *A new parallel `ManagedSecretsProvider` interface* — rejected: forks the seam; `GrantEnforcer` and
  the git resolvers consume `SecretsProvider` structurally, so widening one interface is cleaner than
  introducing a second.
- *Make `list`/`set`/`delete` required* — rejected: would break `EnvSecretsProvider` and read-only hosts
  (FR-012).

---

## D3. The write-only asymmetry (GitHub vs Doppler)

**Decision:** Make `get?` optional AND add a fourth `SecretResolution` state `{ status: 'write-only';
name }` plus a typed `WriteOnlyBackendError`. A backend that cannot read values back (GitHub Actions
Secrets) omits `get` (or throws `WriteOnlyBackendError`); `ScopedSecrets.resolveStatus` maps such a
backend's resolution to `write-only`, distinct from `not-provisioned`. A full-CRUD backend (Doppler)
implements `get`.

**Rationale:** The design is decisive: "GitHub cannot READ secret values back …
so a `SecretsProvider` over GitHub Secrets can implement `list/set/delete/has` but NOT `get` (values are
write-only). This is a critical capability asymmetry the interface must tolerate (mark `get?` optional or
have it throw a typed `write-only-backend`)." Doppler "CAN read back, supports full `get`/`list`." NFR-001.

**Alternatives considered:**
- *Have GitHub's `get` return `undefined`* — rejected: indistinguishable from `not-provisioned`; the host
  cannot tell "set but unreadable" from "missing".
- *Only throw, no union state* — viable, but the spec's shipped default is BOTH (union + thrown) so a
  caller can branch without a try/catch; routed to Governance as a confirmation (FR-003 clarification).

---

## D4. The scope model

**Decision:** `SecretScope = { project?: string; environment?: 'production'|'preview'|'development'|string }`,
accepted as the optional last argument on every method. Omitting it resolves exactly as the pre-051
by-name call. The `environment` union reuses the three-environment vocabulary from
`apps/cli/src/ops/environments.ts` (`Environment`, §62) widened with `| string` for custom envs.

**Rationale:** The design prints this exact `SecretScope` shape and notes "`SecretScope = { project,
environment }` covers both vaults' scoping" — Doppler project/config and GitHub repo/org/environment.
`environments.ts` L22 fixes the three built-ins; L37 already widens to a `DeployEnvironment = Environment
| (string & {})` for custom envs — reuse that pattern.

**Alternatives considered:**
- *No scope at all (flat namespace)* — rejected: Doppler and GitHub are inherently scoped; a flat model
  cannot address a per-environment secret.
- *A backend-specific scope type per backend with no shared shape* — rejected: the shared `SecretScope`
  is the portable contract; backends extend it (`GitHubSecretsScope`/`DopplerSecretsScope`) where needed.

The DEFAULT scope when none is given is **[NEEDS CLARIFICATION — FR-009]** (per-project vs per-env);
shipped provisional default is per-project with the active `0 env` environment layered.

---

## D5. The `<source>:<NAME>` handle parsing

**Decision:** Implement `parseSecretHandle` + a `SecretHandleResolver` in
`apps/cli/src/ops/secrets-provider.ts` (additive over the existing `secretNameOf`, L26): `secret:NAME`
→ the resolved `SecretsProviderRef` winner; `env:NAME` → `EnvSecretsProvider`; the legacy `@name` →
the existing shorthand (unchanged); a bare literal → `null` (not a reference).

**Rationale:** The design: "the *code* recognizes only the `@`-prefix … The
*configuration.md docs* (L162-174) describe a `<source>:<NAME>` handle form (`env:GITHUB_TOKEN`,
`secret:AI_GATEWAY_API_KEY`) with a `secret:` source = 'configured secret manager (the selected
`SecretsProviderRef` backend)'. That `env:`/`secret:` parsing does not exist in code." Seam 5: "route `secret:NAME` → the
resolved `SecretsProviderRef` winner, `env:NAME` → `EnvSecretsProvider`, keeping the `@`-prefix as the
env shorthand. This makes the `secrets:` block in configuration.md real."

**Alternatives considered:**
- *Replace the `@`-shorthand with `secret:`* — rejected: breaks every existing `ever.yml` (`@db-url`);
  must stay additive (FR-006).

---

## D6. CLI wiring — threading the provider + the `0 secret` verb

**Decision:** Thread the resolved `SecretsProviderRef` winner into `EverYmlEnvOps` at
`apps/cli/src/commands/env.ts` L67 (today `new EverYmlEnvOps(ctx.cwd)` with no provider) so
`0 env run` / `0 env pull --resolve` use the selected backend; keep `LocalDevSecretsProvider` as the
no-selection fallback. Add a NEW `0 secret` verb (ls/set/rm/get) delegating to a `SecretsOps` impl
(`apps/cli/src/ops/secrets.ts`) over the resolved backend — additive to `0 env` (which manages by-name
REFERENCES, not the backend).

**Rationale:** The design: "`commands/env.ts` L67 hardcodes `new EverYmlEnvOps(ctx.cwd)`
with no provider; the `secrets?` injection seam is dead in practice. There is no `0 secret`/`0 secrets`
verb at all (only `0 env`, which manages *references*, not the backend)." `EverYmlEnvOps` already accepts
`secrets?: SecretsProvider` (environments.ts L206), and `run`/`pull --resolve` already use it
(L283-302, L253-270) — the only missing wire is passing the winner in. `SecretsOps` mirrors `EnvOps`
(`apps/cli/src/ops/contracts.ts` L107-115).

**Alternatives considered:**
- *Fold management into `0 env`* — rejected: `0 env` manages references in `ever.yml`; `0 secret`
  manages values in the backend — distinct responsibilities; conflating them muddies the model.

---

## D7. The three reference backends + the OSS default

**Decision:** Three plugin packages following the `git-github`/`export-github` shape: `provider-secrets-ever` (DEFAULT — OSS Git/sealed local store via `node:crypto`,
full CRUD, CREDS-FREE: when `EVER_SECRETS_KEY` is absent it GENERATES + PERSISTS a sealing key on first use
into the gitignored store, so it works with zero env — FR-021/NFR-006), `provider-secrets-github` (GitHub Actions Secrets REST: public-key GET → libsodium seal →
PUT; `list`/`delete`; `get` unsupported/write-only; repo/org/environment scope), `provider-secrets-doppler`
(Doppler `/v3` + `@dopplerhq/node-sdk`; full CRUD; project+config scope; `DOPPLER_TOKEN` by name). Each
declares `ever.provides:['ever.secrets']` + `needs.secrets:[its own token]`. The default is fully OSS;
GitHub/Doppler are opt-in.

**Rationale:** The design prints the exact REST shapes and the
`provides`/`needs` block. The design establishes the `git-*` precedent and the per-plugin manifest
shape (`ever.provides`/`needs.secrets`). OSS-only-defaults rule (CLAUDE.md / MEMORY): "every Ever Zero DEFAULT
must be fully OSS; commercial/non-OSS is OPT-IN." The existing named-integration plugin precedent
(`git-gitlab`): a NAMED integration file may name its target — so `contracts/secrets-backends.ts` may
name GitHub/Doppler; the native `secrets-provider.ts` stays generic.

**Alternatives considered:**
- *Make GitHub or Doppler the default* — rejected: violates OSS-only-defaults (NFR-006).
- *One backend that branches internally* — rejected: each is a distinct one-winner plugin; the
  one-winner-per-ref model is the whole point (Principle 8).
- *Require `EVER_SECRETS_KEY` for the default to function* — rejected: that would make the default NOT
  creds-free, so the creds-free local "Ever Zero Secrets" page would have no `list`-capable backend and would
  fall to the empty state with zero env (a degraded first-run). Instead the default GENERATES + PERSISTS
  its own sealing key on first use (gitignored), so the creds-free page shows real masked data (FR-021).

The bootstrap chicken-and-egg (the backend's own access token) is **[NEEDS CLARIFICATION — FR-011]**;
shipped provisional default is env-only bootstrap, no chaining. Whether the default store commits SEALED
values to Git is **[NEEDS CLARIFICATION — FR-010]**; shipped default is a gitignored local sealed store.
WHERE the auto-generated creds-free sealing key is persisted (a gitignored `.ever/secrets.key` vs a
per-machine OS keystore) is **[NEEDS CLARIFICATION — FR-021]**; shipped default is a gitignored key file,
behind a seam so a ruling can move it to an OS keystore without changing callers.

---

## D8. The descriptor metadata + the CONTRIBUTED masked dashboard page

**Decision:** Define `SecretDescriptor` (name, label, required, group, help, optional) so a plugin can
declare its required secrets richly enough for a form, and `SecretMeta` (name + non-secret metadata, NO
value) as the `list` element. The "Ever Zero Secrets" `DashboardPage` is CONTRIBUTED through feature 048's
`UiSurfacePoint` (`reg.add(UiSurfacePoint, { plugin, pages: [secretsPage] })` from `@ever-zero/plugin-ui`'s
`register(reg)`) into 048's `DashboardPageRegistry` AFTER the built-ins, WITH `nav { group: 'Project',
label: 'Ever Zero Secrets' }` — so `0 ui` ROUTES + SHOWS it and `GET /_ever/api/v1/pages` lists it (it is a real
contributed surface, not merely an IR builder). Its `project(ctx)` resolves its backend through 048's
`PageContext.resolve(SecretsProviderRef)` / `PageDataResolver` seam (ITS provider, not the whole-workspace
`ctx.data`): a `list`-capable winner → a real masked `SecretMeta[]` (a masked `key-value` row + a `table`);
a winner without `list`, or an unbound/ungranted ref (`ctx.resolve → undefined`) → the `table.emptyText`
HONEST EMPTY STATE ("no secrets backend configured — select a provider"). The page uses ONLY the five
048-added node kinds (`nav`/`table`/`key-value`/`log-stream`/`metric`) + base kinds — inventing none — and
NEVER prints a value (048 FR-014).

**Rationale:** The design: "Secrets are name-only with no metadata … A SaaS secrets form
cannot distinguish required vs optional vs publish-leg from the manifest. GAP: no secret descriptor
(label, required, group, help)." Feature 048 is the spine: it provides `UiSurfacePoint` (048 FR-003),
registration-after-built-ins (048 FR-006), nav composition so `0 ui` routes+shows the page (048 FR-010/033),
the `/_ever/api/v1/pages` listing (048 FR-024), and the `PageContext.resolve`/`PageDataResolver` seam by
which a contributed page reaches ITS OWN provider data and degrades to an honest empty state for an
unbound/ungranted ref (048 FR-032). The brief names feature 053 as the further consumer. Principle 9
(secrets by name) forbids ever printing a value, hence the masked row.

**Alternatives considered:**
- *Reuse bare `needs.secrets` names* — rejected: that IS the gap; a form needs label/required/group/help.
- *Render values for convenience* — rejected absolutely: violates Principle 9 / NFR-002; values are
  masked and resolved only by name through the winner.
- *Build the page IR without contributing it through `UiSurfacePoint`* — rejected: an un-contributed
  builder never routes under `0 ui` and never appears in `/_ever/api/v1/pages`; the page reaches users
  ONLY by being registered through 048's surface after the built-ins (FR-019).
- *Hard-fail / "not provisioned" when the winner cannot `list`* — rejected: violates the honest-empty-state
  cross-cutting rule; the page degrades to `table.emptyText` instead (FR-020; 048 FR-032). The exact
  empty-state copy is **[NEEDS CLARIFICATION — FR-020]**; shipped default "no secrets backend configured —
  select a provider", behind the page's `emptyText` seam.
- *Read secrets from the whole-workspace `ctx.data`* — rejected: `ctx.data` does not carry secrets metadata
  (048's `ctx.data` clarification); the page resolves its own backend via `ctx.resolve` instead (048 FR-032).

---

## Boundary notes (explicitly out of scope, recorded so the seams are clean)

- **The platform per-project secrets-backend column** (`Project.secretsProvider String @default("ever")`,
  mirroring `dataRepoProvider`) and any platform-side storage/proxy — the hosted platform owns it (confirms "the platform has no secrets model" today). This feature defines the framework seam the platform
  will later select against.
- **The full secrets dashboard** (forms, audit, rotation) — feature 053; this feature defines only the page
  contract + the `SecretDescriptor` it consumes.
- **The `EverAuthAdapter.getGitHubToken()` channel** (feature 019) — a parallel, auth-specific token path; this feature does NOT reroute it through `SecretsProvider`.
- **Unifying the git plugins' local `SecretResolver`/`SecretsProvider` interfaces** — they already accept an
  injected provider and will transparently use the winner via `GrantEnforcer` ("No change
  needed there beyond passing the resolved provider"); a hard unification is out of scope.

---

## Known gaps / follow-ups

1. **Governance rulings owed** — missing-plugin selection (hard-fail default); bootstrap chaining
   (env-only default); default scope (per-project default); sealed-in-Git for the default store (gitignored
   default); `write-only` in the kernel union (both: union + thrown error); `0 secret get` write-only
   wording; the creds-free auto-generated sealing-key location (gitignored `.ever/secrets.key` default vs
   OS keystore — FR-021); the "Ever Zero Secrets" page `table.emptyText` empty-state copy (FR-020). Each has a
   shipped provisional default behind a seam (spec.md Clarifications) so a ruling changes the default without
   changing callers.
2. **No central name registry** — `GITHUB_TOKEN` is hardcoded by name in ≥3 places. This
   feature works without forcing a rename; a backend that remaps a name does so via its own config (NFR-008).
   A future central name registry is a separate, optional improvement.
3. **`needs` key inconsistency** (`net` vs `network`, `fs` vs `filesystem`) — the three new
   backend manifests should use the canonical `fs`/`net`/`secrets` keys (the kernel `EverManifest` shape);
   normalizing the whole corpus is out of scope.
