# @ever-zero/provider-secrets-github

**GitHub Actions Secrets backend** for Ever Zero (spec `051-secrets-providers`) — the load-bearing
**write-only** example of the pluggable secrets seam (`SecretsProviderRef`, `'ever.secrets'`).

- **Write-only (FR-003, NFR-001):** GitHub seals every secret one-way, so values cannot be read
  back. The provider **structurally omits `get`** — `0 secret get` / `0 env` surface the honest
  `write-only` state, never a fabricated value. `set`/`list`/`delete`/`has` work.
- **`set` = public-key GET → sealed PUT:** the value is sealed client-side (`crypto_box_seal`)
  before it leaves the process. The sealer is an injectable port; the default dynamically imports
  the **optional peer dependency** `libsodium-wrappers` (install it for real writes:
  `pnpm add libsodium-wrappers`). Tests inject fakes — no dependency, no network, no live token.
- **Scope (FR-009):** `repo` (default; `project` = `owner/repo`), `org` (`kind: 'org'`, with
  `visibility`), `environment` (inferred from `scope.environment`).
- **Bootstrap by name (FR-011):** `GITHUB_TOKEN` is read from env only — never through the backend
  itself. Creds-absent operations fail with the typed `not-provisioned` error naming the token.
- **Opt-in, never default** (OSS-only-defaults; the creds-free default is
  `@ever-zero/provider-secrets-ever`).

## Select it

```yaml
# ever.yml
secrets:
  provider: github
```

```bash
GITHUB_TOKEN=ghp_… GITHUB_REPOSITORY=acme/site 0 secret set DEPLOY_KEY <value>
0 secret ls          # names + metadata only (GitHub never returns values)
0 secret get DEPLOY_KEY   # → the honest write-only report, exit 2
```

## Surface

| Export | Role |
| --- | --- |
| `githubSecretsPlugin` (default) | `definePlugin` instance providing `SecretsProviderRef` |
| `createGitHubSecretsProvider({ repository?, env?, fetch?, seal?, apiUrl? })` | the write-only provider (no `get`) |
| `createGitHubSecretsRest` / `basePathFor` / `scopeKindOf` | the REST transport + scope mapping |
| `libsodiumSeal` / `SealDependencyMissingError` | the injectable sealed-box port |
| `GitHubSecretsNotProvisionedError` / `GitHubSecretsApiError` | the typed failure vocabulary |
| `GITHUB_SECRETS_BACKEND` / `GITHUB_SECRETS_MANIFEST` | static descriptor + manifest mirror |

```bash
pnpm --filter @ever-zero/provider-secrets-github test
```

## Live test (`test/live/github.live.test.ts`)

A REAL GitHub Actions Secrets round-trip, gated + SKIP-green by default (the creds-free suite is unaffected):

```bash
# provide the token as an environment variable, or in a *.env file inside EVER_TEST_CONFIG_DIR, then:
pnpm --filter @ever-zero/provider-secrets-github test   # RUNS the live legs; SKIPS green with no creds
```

- **Env (by name):** `GITHUB_TOKEN` (a repo-scoped token with the `secrets` permission) + `GITHUB_REPOSITORY` (`owner/repo`).
- **Exercised live:** the REAL provider over the GLOBAL `fetch` against the live API — `list()` returns
  value-free `SecretsMeta[]` (GitHub is WRITE-ONLY, invariant I7), `has()` answers without a value, and
  `get()` is structurally ABSENT. READ-ONLY (never writes/deletes a secret in the live repo).
- **Always-run (creds-free):** an empty env fails `list()` with the typed `GitHubSecretsNotProvisionedError`.
