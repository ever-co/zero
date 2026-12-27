# @ever-zero/provider-secrets-ever

**"Ever Zero Secrets" — the default-eligible OSS secrets backend** (spec `051-secrets-providers`): a
full-CRUD **sealed local store** behind the one `SecretsProviderRef` seam (`'ever.secrets'`).

- **Fully OSS, creds-free, offline** (OSS-only-defaults): values are sealed at rest with
  aes-256-gcm via `node:crypto` — no network, no vendor SDK, no account.
- **Creds-free by construction (FR-021, NFR-006):** if `EVER_SECRETS_KEY` is absent, the store
  **generates a sealing key on first use** and persists it to the gitignored `.ever/secrets.key`,
  so `0 secret set/ls/get` work with **zero env**. Supplying `EVER_SECRETS_KEY` (by name, via env)
  overrides the generated key deterministically.
- **Nothing lands in the data repo:** the sealed store (`.ever/secrets.local.sealed`) and the key
  file are shielded by an idempotently-maintained `.ever/.gitignore`. `ever.yml` keeps by-name
  references only (Constitution Principle 1/9).
- **Scope-aware (FR-009):** entries bucket per `{ project?, environment? }`; omitting the scope
  addresses the default bucket — exactly the pre-051 by-name behavior.
- **The only `list`-capable default:** with `secrets.provider: ever` selected, the "Ever Zero Secrets"
  dashboard page renders real **masked** `SecretMeta[]` creds-free (names + metadata only — a value
  never crosses `list`, invariant I7).

## Select it

```yaml
# ever.yml
secrets:
  provider: ever          # the SecretsProviderRef winner
  DATABASE_URL: "@db-url" # references stay BY NAME — never values
```

## Manage values

```bash
0 secret set DATABASE_URL postgres://localhost/dev
0 secret ls            # names + metadata only
0 secret get DATABASE_URL
0 secret rm DATABASE_URL
```

## Surface

| Export | Role |
| --- | --- |
| `everSecretsPlugin` (default) | `definePlugin` instance providing `SecretsProviderRef` |
| `createEverSecretsStore({ root, env? })` | the full-CRUD sealed store (`get/has/list/set/delete` + sync `listSnapshot`) |
| `resolveSealingKey` / `ensureGitignore` | the creds-free key seam + the gitignore shield |
| `EVER_SECRETS_BACKEND` / `EVER_SECRETS_MANIFEST` | static descriptor + manifest mirror |

Open `[NEEDS CLARIFICATION]` provisional defaults (routed to Governance, encoded behind seams):
the store is **gitignored-local** (not sealed-in-Git, FR-010) and the auto-generated key lives in a
**gitignored key file** (not an OS keystore, FR-021).

```bash
pnpm --filter @ever-zero/provider-secrets-ever test
```
