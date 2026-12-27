# @ever-zero/provider-secrets-doppler

**Doppler secrets backend** for Ever Zero (spec `051-secrets-providers`) — the **full-CRUD** reference
implementation of the pluggable secrets seam (`SecretsProviderRef`, `'ever.secrets'`).

- **Full CRUD (FR-004):** Doppler can read values back, so the provider implements every widened
  member — `get`/`has`/`list`/`set`/`delete` — over the REST `/v3` shape
  (`GET/POST /v3/configs/config/secrets`; delete = the same POST with the value set to `null`).
- **Scope (FR-009):** `SecretScope.project` → Doppler `project`; `SecretScope.environment` →
  Doppler `config`. Provider-level defaults (`project`/`config` options or `DOPPLER_PROJECT` /
  `DOPPLER_CONFIG` env) apply when a call carries no scope.
- **Value-free `list` (invariant I7):** the fetched values are dropped at the boundary — `list`
  returns names + metadata only; a value is returned only by an explicit `get`.
- **Bootstrap by name (FR-011):** `DOPPLER_TOKEN` (a config-scoped service token) is read from env
  only — never through the backend itself. Creds-absent operations fail with the typed
  `not-provisioned` error naming the token.
- **Injectable transport:** live HTTP rides an injectable `fetch` port — tests use fakes, never a
  live token. **Opt-in, never default** (OSS-only-defaults).

## Select it

```yaml
# ever.yml
secrets:
  provider: doppler
```

```bash
DOPPLER_TOKEN=dp.st.… 0 secret set DATABASE_URL postgres://…
0 secret ls
0 secret get DATABASE_URL
0 secret rm DATABASE_URL
```

## Surface

| Export | Role |
| --- | --- |
| `dopplerSecretsPlugin` (default) | `definePlugin` instance providing `SecretsProviderRef` |
| `createDopplerSecretsProvider({ project?, config?, env?, fetch?, apiUrl? })` | the full-CRUD provider |
| `createDopplerSecretsRest` / `dopplerScopeOf` / `metasFromSecretsMap` | the `/v3` transport + scope mapping |
| `DopplerSecretsNotProvisionedError` / `DopplerSecretsApiError` | the typed failure vocabulary |
| `DOPPLER_SECRETS_BACKEND` / `DOPPLER_SECRETS_MANIFEST` | static descriptor + manifest mirror |

```bash
pnpm --filter @ever-zero/provider-secrets-doppler test
```

## Live test (`test/live/doppler.live.test.ts`)

A REAL Doppler `/v3` round-trip, gated + SKIP-green by default (the creds-free suite is unaffected):

```bash
# provide the token as an environment variable, or in a *.env file inside EVER_TEST_CONFIG_DIR, then:
pnpm --filter @ever-zero/provider-secrets-doppler test   # RUNS the live legs; SKIPS green with no creds
```

- **Env (by name):** `DOPPLER_TOKEN` (required) + the non-secret `DOPPLER_PROJECT` / `DOPPLER_CONFIG` scope.
- **Exercised live:** the REAL provider over the GLOBAL `fetch` against the live API — `list()` folds
  the fetched map into value-free `SecretsMeta[]` (invariant I7), `has()` answers without a value, and
  the plugin's `SecretsProviderRef` binding lists live. Read-only + value-free (never echoes a secret).
- **Always-run (creds-free):** an empty env fails `list()` with the typed `DopplerSecretsNotProvisionedError`.
