# Quickstart — Pluggable Ever Zero Secrets (swappable secrets backend)

**Feature**: `051-secrets-providers` · **Plan**: ./plan.md · **Spec**: ./spec.md

How a developer exercises and verifies the pluggable secrets backend once it is built. Every step maps to
an acceptance scenario in the spec and a requirement that traces to the design finding or the design §. The
`0 ...` verbs are the Ever Zero CLI; resolution stays BY NAME (no value ever lands in `ever.yml`).

> Prereq: a local Ever Zero install (the `0` binary) and a project with an `ever.yml`. The sample for these
> steps is `packages/plugins/provider-secrets-ever/fixtures/ever.yml`. Set any backend access token BY
> NAME in your environment (`export DOPPLER_TOKEN=…`, `export GITHUB_TOKEN=…`) — never in `ever.yml`.

---

## 0. Default backend unchanged — env resolution still works (FR-001 · scenario 1)

With no `secrets.provider:` selection, nothing changes:

```bash
0 env run -- node -e "console.log(process.env.DATABASE_URL)"
#  resolves @db-url through EnvSecretsProvider (process.env) — exactly as today
```

**Verify:** a project with no `secrets:` block resolves by-name references through `process.env`
(`EnvSecretsProvider`) byte-for-byte as before — the feature is additive, the default is untouched.

---

## 1. Switch the backend to Doppler with one line (FR-002/FR-005 · scenario 2)

```bash
0 add provider-secrets-doppler
export DOPPLER_TOKEN=dp.st.…           # by NAME, in the environment — NOT in ever.yml
```

```yaml
# ever.yml
secrets:
  provider: doppler                    # the SecretsProviderRef winner
  doppler: { project: acme-web, config: production }
```

**Verify:**
- At boot the Doppler plugin WINS `SecretsProviderRef` (the chain is winner > `opts.secretsProvider` >
  `EnvSecretsProvider`); from now on by-name resolution goes through Doppler.
- `ever.yml` contains only the provider NAME + non-secret config (project/config) — **no token, no
  values** (Principle 9, NFR-002).

> Edge: name a `secrets.provider:` whose plugin is not installed.
> [NEEDS CLARIFICATION — FR-018: hard-fail vs. fall back to env with a warning.]
> **As shipped:** a clear, typed selection error naming the missing plugin — never a silent env fallback.

---

## 2. Resolve a `secret:`/`env:` handle (FR-006 · scenario 6)

```yaml
# ever.yml
env:
  DATABASE_URL: "secret:DATABASE_URL"  # → the SecretsProviderRef winner (Doppler)
  GITHUB_TOKEN: "env:GITHUB_TOKEN"     # → EnvSecretsProvider, bypassing the backend
  FLAG_X: "@flag-x"                    # legacy `@` shorthand — still works
```

```bash
0 env run -- printenv DATABASE_URL GITHUB_TOKEN FLAG_X
```

**Verify:**
- `secret:DATABASE_URL` resolves through the selected backend (Doppler); `env:GITHUB_TOKEN` resolves from
  `process.env`; `@flag-x` resolves via the default/selected provider — the legacy shorthand is unchanged.
- A plain literal value (no `secret:`/`env:`/`@`) passes through untouched (it is already a value).

---

## 3. Manage values with the new `0 secret` verb (FR-007 · scenario 8)

`0 secret` manages VALUES in the backend (distinct from `0 env`, which manages by-name REFERENCES):

```bash
0 secret ls                            # names + metadata only — NEVER values
0 secret set NEW_API_KEY               # prompts for the value; writes it to the backend
0 secret rm OLD_KEY                    # deletes it from the backend
```

**Verify:**
- `0 secret ls` lists secret NAMES (+ `updatedAt`/scope) and **prints no values** (NFR-002).
- `0 secret set`/`rm` mutate the selected backend (proving the interface is no longer read-only — FR-004).

---

## 4. The write-only asymmetry — GitHub Actions Secrets (FR-003/FR-016 · scenario 4)

Switch a project to the write-only backend:

```bash
0 add provider-secrets-github
export GITHUB_TOKEN=ghp_…
```

```yaml
# ever.yml
secrets: { provider: github, github: { owner: acme, repo: web, scope: repo } }
```

```bash
0 secret set DEPLOY_KEY                 # seals (libsodium) + PUTs into GitHub Actions Secrets
0 secret ls                             # lists names (GitHub CAN enumerate)
0 secret get DEPLOY_KEY                 # → reports: this backend is write-only; value not readable
```

**Verify:**
- `set`/`list`/`delete` work; `get` surfaces a distinct `write-only` resolution / `WriteOnlyBackendError`
  — **never a blank or fabricated value** (NFR-001).
- The capability is legible from the manifest before invoking (`canGet: false`) (NFR-009).

---

## 5. Full CRUD + scoping — Doppler project/config (FR-009/FR-017 · scenario 3)

```bash
0 secret ls   --env production          # Doppler config = environment (SecretScope.environment)
0 secret set DATABASE_URL --env preview # scoped write to a different Doppler config
0 secret get DATABASE_URL --env production
```

**Verify:**
- Doppler reads values back (full `get`), and the `--env` flag maps to `SecretScope.environment`
  (Doppler `config`); `project` comes from the `ever.yml` `doppler.project`.
- A scope a backend does not support is ignored, never an error.

---

## 6. The default OSS backend — managed Ever Zero Secrets (FR-010 · scenario 1)

```yaml
# ever.yml
secrets: { provider: ever }
```

```bash
# NO env required — provider-secrets-ever is CREDS-FREE (FR-021):
0 secret set DATABASE_URL                # generates+persists a sealing key on first use; sealed via node:crypto
0 secret get DATABASE_URL                # Ever Zero Secrets CAN read back
0 secret ls                              # lists real masked SecretMeta[] — with ZERO env
export EVER_SECRETS_KEY=…                # OPTIONAL override: supply your own sealing key by name
```

**Verify:**
- `provider-secrets-ever` is fully OSS (no network, `node:crypto` sealing) AND CREDS-FREE: with no
  `EVER_SECRETS_KEY` it generates+persists its own key on first use, so `set`/`list`/`get` all work with
  zero env — it is the only `list`-capable default, so the local "Ever Zero Secrets" page (step 7) shows REAL
  masked data creds-free, not the empty state (OSS-only-defaults; GitHub/Doppler stay opt-in).
> [NEEDS CLARIFICATION — FR-010: does the default store COMMIT sealed values to Git, or stay gitignored?]
> **As shipped:** a **gitignored** local sealed store (`.ever/secrets.local.sealed`) — the repo keeps only
> by-name references (Principle 1). Routed to Governance.
> [NEEDS CLARIFICATION — FR-021: where the auto-generated creds-free sealing key is persisted — a gitignored
> `.ever/secrets.key` vs an OS keystore.] **As shipped:** gitignored `.ever/secrets.key`. Routed to Governance.

---

## 7. The "Ever Zero Secrets" dashboard page — contributed, routed, masked (FR-008/FR-015/FR-019/FR-020 · scenarios 9, 11, 12)

The page is CONTRIBUTED through feature 048's `UiSurfacePoint` (not merely an IR builder), so it shows up
in `0 ui` like a built-in:

```bash
0 ui                                       # opens the local dashboard
#  → the "Ever Zero Secrets" page is ROUTED at its route and SHOWN in the nav under group "Project"
curl -s http://127.0.0.1:<port>/_ever/api/v1/pages | jq '.data.pages[] | select(.id=="secrets")'
#  → the page is listed with its `plugin` attribution (048 FR-024)
```

**Verify:**
- The page is registered through 048's `UiSurfacePoint` AFTER the built-ins with `nav { group:'Project',
  label:'Ever Zero Secrets' }`; `0 ui` ROUTES to it and SHOWS it in the nav, and `GET /_ever/api/v1/pages` lists
  it (FR-019; 048 FR-010/024/033) — it is a real contributed surface, not just an IR builder.
- The page reaches its data through 048's `PageContext.resolve(SecretsProviderRef)` / `PageDataResolver`
  seam (ITS backend, not the whole-workspace `ctx.data`). A **provider switcher** lets you pick the backend;
  a **masked key-value list** + a `table` show each secret NAME (from `SecretMeta`/`SecretDescriptor`) with
  the value **masked** (a masked `key-value` row).
- CREDS-FREE (FR-021): with the default `ever` backend and zero env, the page shows REAL masked
  `SecretMeta[]`. With a `get`/`has`-only winner (e.g. the `EnvSecretsProvider` default) or an
  unbound/ungranted ref, the page renders the HONEST EMPTY STATE — `table.emptyText` "no secrets backend
  configured — select a provider" — never a hard "not provisioned" error and never a blank (FR-020; 048 FR-032).
- The page uses ONLY the 048-added (`nav`/`table`/`key-value`) + base node kinds — inventing none.
- Inspect the rendered IR — **no secret value appears anywhere** (NFR-002); values are resolved by name
  through the winner and never printed.
> [NEEDS CLARIFICATION — FR-020: the exact `table.emptyText` copy.] **As shipped:** "no secrets backend
> configured — select a provider", behind the page's `emptyText` seam. Routed to Governance.

---

## 8. The bootstrap chicken-and-egg (FR-011 · scenario 10)

**Verify:**
- The selected backend's OWN access token (`DOPPLER_TOKEN`/`GITHUB_TOKEN`/`EVER_SECRETS_KEY`) resolves BY
  NAME through `EnvSecretsProvider` ONLY — it is never resolved through the backend being bootstrapped, and
  never chained to a second backend.
> [NEEDS CLARIFICATION — FR-011: confirm env-only bootstrap, no chaining.] **As shipped:** env-only.

---

## 9. Additive guarantee — nothing existing broke (FR-012/FR-013 · scenario 5)

**Verify:**
- Existing `get`/`has`-only providers (`EnvSecretsProvider`, the CLI `LocalDevSecretsProvider`, the git
  plugins' local resolvers) still compile and resolve a no-scope `get(name)` exactly as before.
- The git plugins (`git-github`/`git-gitlab` auth) transparently use the selected backend via
  `GrantEnforcer` — no edit needed beyond the threaded provider (NFR-008).

---

## Acceptance trace

| Step | Scenario | Requirement(s) |
|---|---|---|
| 0 | 1 | FR-001 |
| 1 | 2 | FR-002, FR-005, FR-018, NFR-002, NFR-003 |
| 2 | 6 | FR-006 |
| 3 | 8 | FR-004, FR-007, NFR-002 |
| 4 | 4 | FR-003, FR-016, NFR-001, NFR-009 |
| 5 | 3 | FR-009, FR-017 |
| 6 | 1 | FR-010, FR-021, NFR-006 (sealed-store: NFR-003) |
| 7 | 9, 11, 12 | FR-008, FR-015, FR-019, FR-020, FR-021, NFR-002 |
| 8 | 10 | FR-011 |
| 9 | 5 | FR-012, FR-013, NFR-008 |

> Clarification-gated assertions (FR-018 missing-plugin behavior, FR-010 sealed-in-Git, FR-009 default
> scope, FR-011 bootstrap chaining, FR-003 union-vs-thrown, FR-021 creds-free key location, FR-020
> empty-state copy) are exercised against the **shipped provisional defaults** (spec.md Clarifications) and
> flagged pending until Governance rules.
