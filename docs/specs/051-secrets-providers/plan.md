# Implementation Plan: Pluggable Ever Zero Secrets (swappable secrets backend)

**Spec**: ./spec.md · **Repo**: ever

> Scope: make the SECRETS BACKEND a swappable one-winner-per-ref plugin. Add a `SecretsProviderRef`
> token (`'ever.secrets'`) in `@ever-zero/plugin`; resolve it once at boot (winner > `opts.secretsProvider`
> > `EnvSecretsProvider`) mirroring `resolve-runtime`; WIDEN `@ever-zero/kernel`'s `SecretsProvider`
> ADDITIVELY (optional scope-aware `get`/`has`/`list`/`set`/`delete` + a `write-only` resolution);
> implement the documented `<source>:<NAME>` handle in `apps/cli/src/ops/secrets-provider.ts`; thread
> the resolved provider into `0 env` (`commands/env.ts`) and add a `0 secret` verb; ship three reference
> backend plugins (`provider-secrets-ever` default OSS + CREDS-FREE — auto-generates+persists its own
> sealing key (NFR-006), `provider-secrets-github` write-only, `provider-secrets-doppler` full CRUD);
> add the `SecretDescriptor` metadata + a "Ever Zero Secrets" dashboard page CONTRIBUTED through feature 048's
> `UiSurfacePoint`/`DashboardPageRegistry`/nav (resolving its backend via 048's `PageContext.resolve` /
> `PageDataResolver` seam; real masked `SecretMeta[]` or an HONEST EMPTY STATE), consumed by 053. OUT of scope: the platform per-project column
> (the hosted platform), the full 053 dashboard, and unifying the git plugins' local resolvers. Everything
> traces to the design + the real source — nothing is
> invented. Genuine gaps marked `[NEEDS CLARIFICATION]`.

## Technical Context

| Concern | Choice | WHY |
|---|---|---|
| Provider token | **`SecretsProviderRef = defineToken<SecretsProvider>('ever.secrets')`** added in `packages/plugin/src/tokens.ts` | the gap is "no `SecretsProviderRef`". Minted IDENTICALLY to `AuthProviderRef` (tokens.ts L183) — the proven `git: <provider>` precedent; Constitution Principle 8. |
| Boot resolution | **Winner > `opts.secretsProvider` > `EnvSecretsProvider`, resolved once at boot** | change `kernel.ts` L225 (`opts.secretsProvider ?? new EnvSecretsProvider()`) to consult the `SecretsProviderRef` winner first, mirroring `lifecycle/resolve-runtime.ts` (the existing winner-per-ref machinery). FR-002; Principle 4/9 (resolve once, request path never re-resolves). |
| Interface widening | **Additive optional members on `SecretsProvider`** (`get?` now optional; `+scope?` on get/has; `+list/set/delete`) | widen `packages/kernel/src/grants/secrets.ts` L19 without breaking `get`/`has`. New members optional → `EnvSecretsProvider`/`ScopedSecrets`/`LocalDevSecretsProvider` stay valid. "Improve additively, never remove." |
| Write-only asymmetry | **`get?` optional + a `write-only` `SecretResolution` state + `WriteOnlyBackendError`** | GitHub Actions Secrets are write-only (cannot read values back); Doppler is full CRUD. The interface MUST tolerate both. NFR-001; FR-003. |
| Scope model | **`SecretScope = { project?; environment?: 'production'|'preview'|'development'|string }`** | Reuses the `Environment` union from `apps/cli/src/ops/environments.ts` (§62 three envs + custom). Maps onto Doppler project/config AND GitHub repo/org/env. FR-009. |
| Handle parsing | **Implement `<source>:<NAME>` in `apps/cli/src/ops/secrets-provider.ts`** (`secret:`→winner, `env:`→Env, `@`→shorthand) | The design / gap 5: configuration.md L162-174 documents the form but `secretNameOf` (L26) only parses `@`. Implement it; keep the `@`-shorthand. FR-006. |
| CLI wiring | **Thread the resolved provider into `EverYmlEnvOps`; add a `0 secret` verb** | `commands/env.ts` L67 hardcodes `new EverYmlEnvOps(ctx.cwd)` with no provider; `EverYmlEnvOps` already takes `secrets?`. Pass `ctx.resolved`'s winner. `0 secret` mirrors `EnvOps` (`apps/cli/src/ops/contracts.ts`). FR-007/FR-014. |
| Backends | **3 plugin packages: `provider-secrets-ever` (default), `-github`, `-doppler`** | The design: follow the `git-github`/`export-github` shape (`ever.provides:['ever.secrets']`, `needs.secrets:[token]`). The existing named-integration plugin precedent (`git-gitlab`): a NAMED integration file MAY name its target. FR-010/16/17. |
| Default backend | **`provider-secrets-ever` — OSS Git/sealed local store, full CRUD, CREDS-FREE (auto-generates+persists its own sealing key)** | OSS-only-defaults rule: every default is fully OSS AND creds-free; if `EVER_SECRETS_KEY` is absent it generates+persists a key on first use (gitignored), so the local page shows real masked data with zero env. GitHub/Doppler opt-in. FR-010, FR-021, NFR-006. |
| Metadata | **`SecretDescriptor` (label/required/group/help) + `SecretMeta` for `list`** | The design: secrets are name-only with no metadata; a SaaS form has nothing to render. Feature 053 consumes it. FR-008. |
| Dashboard | **A "Ever Zero Secrets" `DashboardPage` CONTRIBUTED through 048's `UiSurfacePoint` → `DashboardPageRegistry` (after built-ins, `nav { group:'Project', label:'Ever Zero Secrets' }`), data via `PageContext.resolve(SecretsProviderRef)` / `PageDataResolver`** | 048 FR-003/004/010: the page is contributed (not just an IR builder) so `0 ui` ROUTES + SHOWS it and `GET /_ever/api/v1/pages` lists it (FR-019). It resolves ITS backend (not the whole-workspace `ctx.data`) and renders real masked `SecretMeta[]` (creds-free `ever` default) or the `table.emptyText` HONEST EMPTY STATE when the winner lacks `list` (FR-020). Kinds: ONLY the 048-added `nav`/`table`/`key-value` + base kinds; a masked row never prints a value (048 FR-014). FR-015/FR-019/FR-020. |
| Config format | **`ever.yml` `secrets.provider: <id>` + non-secret backend config** (declarative YAML) | Principle 1: declarative, non-executable; only the provider NAME + non-secret config (Doppler project/config), never values. NFR-003. |
| Testing | **Vitest** (contract over the widened interface, boot-resolution, handle parsing, the 3 backends with stubbed REST) | Repo-wide vitest; creds-free (stubbed GitHub/Doppler REST), no live token (CLAUDE.md "tests must never require live credentials"). |

**Key dependencies (direct, with WHY):**

- `@ever-zero/plugin` (the `defineToken`/`ProviderRef` machinery) — to mint `SecretsProviderRef` alongside `AuthProviderRef` (tokens.ts).
- `@ever-zero/kernel` (`SecretsProvider`/`SecretResolution`/`ScopedSecrets`/`EnvSecretsProvider`) — the widened interface + the boot-resolution change live here; everything reuses the existing tri-state.
- `yaml` — parse the `secrets:` block in `ever.yml` (already used by the CLI ops).
- **feature 048** (`@ever-zero/plugin-ui` `UiSurfacePoint` / `DashboardPage` / `DashboardPageRegistry` / `PageContext.resolve` / `PageDataResolver` + the five added node kinds) — the "Ever Zero Secrets" page is CONTRIBUTED through this surface (not re-invented); the secrets feature plugin (or `@ever-zero/plugin-ui`) calls `reg.add(UiSurfacePoint, …)` in `register(reg)` and the page resolves `SecretsProviderRef` via `ctx.resolve`. The node kinds are reused verbatim — this feature invents no kind.
- Per-backend opt-in deps (in the backend packages ONLY, never the core): `libsodium-wrappers` + an `octokit`/REST client for `provider-secrets-github`; `@dopplerhq/node-sdk` for `provider-secrets-doppler`. The default `provider-secrets-ever` uses `node:crypto` sealing only — OSS, no network.

**The feature deliberately does NOT depend on:** the hosted platform, Postgres/Prisma, any KMS/HSM SDK in the core, or the `EverAuthAdapter` channel — those are out of scope. The core (`@ever-zero/plugin`, `@ever-zero/kernel`, `apps/cli`) gains the token + the widened interface + handle parsing + the `0 secret` verb, but takes on NO vault SDK; the vault SDKs live only in the opt-in backend plugins (Principle 8).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | NFR-003: only `secrets.provider:` + non-secret config in `ever.yml`; selecting a backend introduces no code. The one watch item is whether the default store commits SEALED values — kept gitignored by default pending the FR-010 ruling. |
| 2 | Agent is the request handler | **NA** | This feature is a config/boot seam (secrets resolution), not a request-render path; it neither adds nor removes a request handler. |
| 3 | Probabilistic planning, deterministic output | **NA** | No model output / render projection is involved; secrets resolution is deterministic by construction. |
| 4 | Cache-first; inference is the exception | **PASS (scoped)** | NFR-007: the backend winner is resolved ONCE at boot (the request path never re-resolves); value resolution stays lazy by name — no inference, no per-request re-selection. |
| 5 | No hallucinated facts — everything grounded | **PASS** | A write-only backend MUST surface `write-only`, never a fabricated value (FR-003); resolution is grounded in the actual backend, never a guess. |
| 6 | Sandboxed execution — no iframes | **NA** | No generated markup / client execution; the dashboard page is the standard inert surface (feature 048), no iframe. |
| 7 | One source, every audience — bi-modal | **PASS (scoped)** | The "Ever Zero Secrets" page is CONTRIBUTED through 048's `UiSurfacePoint` and inherits the bi-modal projection from feature 048 (one `view(route)` → HTML + the `/_ever/api/v1` JSON); the secrets model is one definition. It resolves its backend via 048's `PageContext.resolve`/`PageDataResolver` and degrades to the `table.emptyText` honest empty state when the winner cannot `list` (FR-019/FR-020). |
| 8 | Everything swappable except the fixed substrate | **PASS** | The core of the feature: `SecretsProviderRef` makes the secrets backend a one-winner-per-ref socket exactly like `GitProviderRef`; switching is an `ever.yml` change + a plugin, never a core edit (NFR-005). |
| 9 | Plugins install at runtime; secrets by name | **PASS** | NFR-004: each backend is `0 add`-installable with its own least-privilege `needs.secrets`/`net`. NFR-002: secrets stay by name; no value in `ever.yml`/`SecretMeta`/logs/UI. Principle 9 is the spine. |
| 10 | Self-improvement = reviewable commits | **NA** | The self-improvement loop (`packages/runtime`) is untouched; the only Git writes are the (optional, gitignored) sealed store + `ever.yml` selection diffs. |
| 11 | Stable, crawlable URLs | **NA** | No public URL space; the dashboard page is a local/authenticated tool (feature 048 scope). |
| 12 | TypeScript first; one spec across languages | **PASS** | All deliverables are TypeScript in the Apache-2.0 framework repo; no contract fork. |

**Violations / gates:** No principle is violated. The single watched item is Principle 1 (the default store's sealed-in-Git question) — kept conservative (gitignored, references-only) pending the FR-010 ruling. Six genuine `[NEEDS CLARIFICATION]` items (Risks) are open questions, not conflicts.

## Project Structure

Real paths this feature creates/edits in the `ever` monorepo (the backend packages follow the `packages/plugins/git-*` shape verified in the design).

```
packages/plugin/src/
  tokens.ts                          # EDIT (additive): add SecretsProviderRef = defineToken<SecretsProvider>('ever.secrets') beside AuthProviderRef (L183)

packages/kernel/src/grants/
  secrets.ts                         # EDIT (additive): widen SecretsProvider (get? optional, +scope?, +list/set/delete);
                                     #   add SecretScope, SecretMeta, the `write-only` SecretResolution state + WriteOnlyBackendError.
                                     #   EnvSecretsProvider/ScopedSecrets UNCHANGED in behavior.
packages/kernel/src/lifecycle/
  resolve-secrets.ts                 # NEW: resolve the SecretsProviderRef winner > opts.secretsProvider > EnvSecretsProvider (mirrors resolve-runtime.ts)
packages/kernel/src/
  kernel.ts                          # EDIT: at L225 consult resolve-secrets instead of `opts.secretsProvider ?? new EnvSecretsProvider()`

apps/cli/src/ops/
  secrets-provider.ts                # EDIT (additive): implement parseSecretHandle (secret:/env:/@) + SecretHandleResolver, keep secretNameOf
  secrets.ts                         # NEW: SecretsOps impl over the resolved backend (ls/set/rm/get) — the `0 secret` delegate
  contracts.ts                       # EDIT (additive): vendor the SecretsOps shape (verbatim from contracts/secrets-provider.ts)
  environments.ts                    # (unchanged shape) — already accepts `secrets?`; the wiring change is in commands/env.ts
apps/cli/src/commands/
  env.ts                             # EDIT: pass the resolved SecretsProviderRef winner into `new EverYmlEnvOps(ctx.cwd, undefined, winner)` (L67)
  secret.ts                          # NEW: the `0 secret` oclif verb (ls/set/rm/get) delegating to SecretsOps

packages/plugins/provider-secrets-ever/      # NEW — the DEFAULT backend (OSS, full CRUD, node:crypto sealing)
  package.json                       #   ever: { provides:['ever.secrets'], needs:{ secrets:['EVER_SECRETS_KEY'], fs:['.ever/secrets'] } }
  src/index.ts  src/store.ts  src/manifest.ts
packages/plugins/provider-secrets-github/    # NEW — GitHub Actions Secrets (WRITE-ONLY: no get)
  package.json                       #   ever: { provides:['ever.secrets'], needs:{ secrets:['GITHUB_TOKEN'], net:['api.github.com'] } }
  src/index.ts  src/seal.ts  src/rest.ts  src/manifest.ts
packages/plugins/provider-secrets-doppler/   # NEW — Doppler /v3 (full CRUD, project+config scope)
  package.json                       #   ever: { provides:['ever.secrets'], needs:{ secrets:['DOPPLER_TOKEN'], net:['api.doppler.com'] } }
  src/index.ts  src/rest.ts  src/manifest.ts

packages/plugins/ui/src/render/           # the "Ever Zero Secrets" DashboardPage (feature 048 surface)
  secrets-page.ts                    # NEW: build the DashboardPage — provider switcher + masked key-value list
                                     #   (ONLY 048-added nav/table/key-value + base kinds; NEVER prints a value).
                                     #   tier:'cached'; route + nav { group:'Project', label:'Ever Zero Secrets' };
                                     #   project(ctx) reads ctx.resolve(SecretsProviderRef) (048 PageDataResolver),
                                     #   list-capable winner → real masked SecretMeta[]; else table.emptyText empty state.
packages/plugins/ui/src/
  index.ts                           # EDIT (additive): register(reg) contributes the secrets page via 048's
                                     #   UiSurfacePoint — reg.add(UiSurfacePoint, { plugin, pages:[secretsPage] })
                                     #   AFTER the built-ins, so 0 ui routes+shows it and /pages lists it (FR-019)

docs/specs/051-secrets-providers/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    secrets-provider.ts              # SecretsProviderRef + widened SecretsProvider + scope/meta/descriptor + handle parsing + SecretsOps
    secrets-backends.ts              # the 3 reference backends (NAMED integration: ever/github/doppler) + bootstrap

# NOT created here (separate repo / feature — boundary explicit):
#   platform Project.secretsProvider column + storage/proxy          — the hosted platform, OUT OF SCOPE
#   the full secrets dashboard (forms/audit/rotation)                — feature 053, OUT OF SCOPE
#   EverAuthAdapter.getGitHubToken rerouting                          — feature 019, separate channel
```

## Phase 0 — Research → `research.md`

Decisions to lock before design (all grounded + real source):

1. **Token + boot resolution** — `SecretsProviderRef` id `'ever.secrets'`; the exact fallback chain (winner > opts > Env) and where it hooks (`kernel.ts` L225, a new `resolve-secrets.ts` mirroring `resolve-runtime.ts`). (FR-002.)
2. **Additive widening shape** — which members become optional, how `get?` optionality coexists with the existing `SecretHandle.resolve()`, and that `EnvSecretsProvider`/`ScopedSecrets`/`LocalDevSecretsProvider` stay valid. (FR-012/FR-013.)
3. **Write-only asymmetry** — `get?` optional + the additive `write-only` `SecretResolution` state + `WriteOnlyBackendError`; how `ScopedSecrets.resolveStatus` maps a write-only backend. (FR-003, NFR-001.)
4. **Scope model** — `SecretScope` reusing the `Environment` union; default-scope behavior with/without an `0 env` target. (FR-009.)
5. **Handle parsing** — `secret:`/`env:`/`@`/literal routing in `secrets-provider.ts`; keeping the `@`-shorthand. (FR-006.)
6. **CLI wiring** — threading the winner into `EverYmlEnvOps` (env.ts L67) + the `0 secret` verb shape mirroring `EnvOps`. (FR-007/FR-014.)
7. **The three backends** — the precise REST shapes (GitHub sealed write-only; Doppler `/v3` full CRUD) + the OSS CREDS-FREE default store (auto-generate+persist the sealing key on first use when `EVER_SECRETS_KEY` is absent, gitignored) + the bootstrap chicken-and-egg. (FR-010/11/16/17/21.)
8. **Descriptor + dashboard contribution** — `SecretDescriptor` fields; the masked key-value page (never print a value), CONTRIBUTED via 048's `UiSurfacePoint` into the `DashboardPageRegistry` after the built-ins with `nav { group:'Project', label:'Ever Zero Secrets' }`, resolving its backend via 048's `PageContext.resolve(SecretsProviderRef)` / `PageDataResolver` and degrading to the `table.emptyText` honest empty state when the winner lacks `list`; uses ONLY 048-added + base node kinds. (FR-008/FR-015/FR-019/FR-020.)

Each entry written as **Decision / Rationale / Alternatives considered**.

## Phase 1 — Design

- **`data-model.md`** — the entities: the widened `SecretsProvider`, `SecretScope`, `SecretMeta`, `SecretDescriptor`, `SecretResolution` (+`write-only`), `ParsedSecretHandle`/`SecretHandleResolver`, `SecretsOps`, the `ever.yml` `secrets:` block shape, and the three backend descriptors — with validation rules (secrets-by-name, additive-only, write-only asymmetry).
- **`contracts/`**:
  - `secrets-provider.ts` — `SecretsProviderRef`, the widened `SecretsProvider`, `SecretScope`/`SecretMeta`/`SecretDescriptor`, the `write-only` resolution + `WriteOnlyBackendError`, `parseSecretHandle`/`SecretHandleResolver`, `SecretsOps`.
  - `secrets-backends.ts` — the three reference backends (`ever`/`github`/`doppler`) with capability matrices + the env-only bootstrap + the creds-free auto-generated sealing key for the `ever` default (FR-021).
  - the "Ever Zero Secrets" page contribution shape — referencing 048's `DashboardPage` / `UiSurfacePoint` / `PageContext.resolve` / `PageDataResolver` verbatim (no kind re-invention), with the `nav { group:'Project', label:'Ever Zero Secrets' }` placement and the `table.emptyText` empty state (FR-019/FR-020).
- **`quickstart.md`** — `0 add provider-secrets-doppler`, set `secrets.provider: doppler` + `DOPPLER_TOKEN`, resolve `secret:NAME`, `0 secret ls/set/rm`, prove a write-only GitHub backend masks values, and switch backends with one `ever.yml` line.

## Complexity & Risks

- **Additive widening must not break four existing impls.** `EnvSecretsProvider`, `ScopedSecrets`, the CLI `LocalDevSecretsProvider`, and the git plugins' local `SecretResolver`/`SecretsProvider` must all stay valid. Mitigation: every new member is optional; a contract test asserts each existing impl is assignable to the widened type, and `SecretResolution`/`SecretHandle` are reused unchanged (FR-012).
- **Write-only asymmetry leaking into every caller.** Callers must branch on `write-only` rather than assume `get` works. Mitigation: type `get?` as optional and add the `write-only` state so the compiler forces the branch; the `0 secret get` verb and the dashboard surface the state distinctly (FR-003, NFR-001).
- **Bootstrap chicken-and-egg.** The selected backend needs its own access token, itself a secret. Mitigation: the bootstrap token resolves through `EnvSecretsProvider` ONLY (no chaining); documented as an invariant (FR-011).
- **Secret leakage.** A value must never reach `ever.yml`, a `SecretMeta`, a log, or the dashboard. Mitigation: `SecretMeta`/`SecretDescriptor` forbid a `value` field by construction; the dashboard uses a masked `key-value` row (048 FR-014's `masked` flag — the real kind, not an invented `masked-field`); tests assert no value is printed (NFR-002).
- **OSS-default integrity + creds-free.** The default must stay fully OSS AND work with zero env. Mitigation: `provider-secrets-ever` uses `node:crypto` only and, when `EVER_SECRETS_KEY` is absent, generates+persists its own sealing key on first use (gitignored) so the local page shows real masked data creds-free; the GitHub/Doppler SDKs live in their opt-in packages, never the core (FR-010, FR-021, NFR-006).
- **Page must be CONTRIBUTED, not just built.** A risk is shipping a `secrets-page.ts` IR builder that no plugin wires into 048's `UiSurfacePoint`, so `0 ui` never routes/shows it. Mitigation: `@ever-zero/plugin-ui` (or the secrets feature plugin) calls `reg.add(UiSurfacePoint, { plugin, pages:[secretsPage] })` in `register(reg)` after the built-ins, and a test asserts `0 ui` routes the page and `GET /_ever/api/v1/pages` lists it (FR-019; 048 FR-024). The page resolves its backend via 048's `PageContext.resolve`/`PageDataResolver` (its OWN data, not `ctx.data`) and degrades to the `table.emptyText` honest empty state — never a hard not-provisioned error — when the winner lacks `list` (FR-020).
- **Six genuine `[NEEDS CLARIFICATION]` items (routed to Governance; each with a shipped provisional default behind a seam — see spec.md Clarifications):** missing-plugin selection (hard-fail default); bootstrap chaining (env-only default); default scope (per-project default); sealed-in-Git for the default store (gitignored default); `write-only` in the kernel union (both: union + thrown error); and the exact `0 secret get` write-only message wording.

## Progress

- [x] Spec read; all FR/NFR traced to the design + real source (secrets.ts / tokens.ts / secrets-provider.ts / environments.ts)
- [x] Phase 0 research complete (`research.md`) — 8 decisions with rationale + alternatives
- [x] Constitution Check passed (Principles 1, 4, 8, 9 explicitly honored; no unjustified violation)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] `SecretsProviderRef` minted; boot resolution winner > opts > Env (mirrors resolve-runtime)
- [x] `SecretsProvider` widened additively; all existing impls still valid (contract test)
- [x] Write-only asymmetry typed; GitHub (write-only) + Doppler (CRUD) both valid
- [x] `<source>:<NAME>` handle implemented; `@`-shorthand preserved
- [x] `0 env` threaded with the winner; `0 secret` verb added
- [x] Three backend plugins ship; default is OSS AND creds-free (auto-generates+persists its sealing key), GitHub/Doppler opt-in (FR-021)
- [x] The "Ever Zero Secrets" page is CONTRIBUTED via 048's `UiSurfacePoint` into the registry after the built-ins with `nav { group:'Project', label:'Ever Zero Secrets' }`; `0 ui` routes+shows it and `GET /_ever/api/v1/pages` lists it (FR-019)
- [x] The page resolves its backend via 048's `PageContext.resolve` / `PageDataResolver` and renders real masked `SecretMeta[]` (creds-free default) or the `table.emptyText` honest empty state; uses only 048-added + base kinds (FR-020, FR-015)
- [x] Six `[NEEDS CLARIFICATION]` items each have a shipped provisional default behind a seam; routed to Governance

> Implementation note: all Progress items are implemented. The six
> [NEEDS CLARIFICATION] items remain routed to Governance; each shipped provisional default is
> encoded behind a seam — FR-018 hard-fail (resolve-secrets.ts PROVIDER_UNRESOLVED), FR-011
> env-only bootstrap (kernel.ts builds plugin contexts on the boot provider), FR-009 default scope
> (no-scope = the pre-051 bucket), FR-010 gitignored local sealed store + FR-021 gitignored
> .ever/secrets.key (provider-secrets-ever store.ts resolveSealingKey seam), FR-003 BOTH the
> write-only union state and the typed WriteOnlyBackendError, FR-020 empty-state copy
> (SECRETS_EMPTY_TEXT seam in @ever-zero/plugin-ui render-secrets.ts).
