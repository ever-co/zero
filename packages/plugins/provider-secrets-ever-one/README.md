# @ever-zero/provider-secrets-ever-one

The **Ever One** secrets backend (spec `051-secrets-providers`; Ever One parity R104). It binds `SecretsProviderRef` (`'ever.secrets'`) to the secret store of a project hosted on Ever One, so that **local** `0 env` and `0 secret` work against the hosted project.

The name ends in `-ever-one` so it never clashes with the framework's **local** sealed store, `@ever-zero/provider-secrets-ever` (`secrets.provider: ever`).

## Select it

```yaml
# ever.yml
link:
  project: acme-careers   # the Ever One project slug (`0 link --project …`)
  target: ever
secrets:
  provider: ever-one
env:
  AI_GATEWAY_API_KEY: secret:AI_GATEWAY_API_KEY
```

The `0` CLI bundles this provider. With `secrets.provider: ever-one`, the CLI selects it by package name and, when the project has no copy of its own, adds its bundled copy to the plugins the kernel boots, so nothing needs to be installed. A copy installed in the project wins over the bundled one. If neither loads, `0 env run` and `0 env pull --resolve` refuse (`secrets-backend-unavailable`) and never fall back to the local store.

## What it does

| Call | Ever One | Notes |
| --- | --- | --- |
| `list` (`0 secret ls`) | `GET /v1/secrets?project=&environment=` | names and metadata only, never a value |
| `has` | same | |
| `set` (`0 secret set`) | `PUT /v1/secrets` | needs a key with `project:deploy` |
| `delete` (`0 secret rm`) | `DELETE /v1/secrets` | |
| `get` (`0 secret get`, `0 env run`, `0 env pull --resolve`) | `GET /api/projects/settings?…&resolve=1` | see below |

**Values (`get`).** Ever One exports secret values only:

- to roles that may export them (`secrets:manage`, which admin and owner have),
- with a key that has the `project:secrets` scope (`0 login --scope project:secrets`),
- through the project's settings, which resolve the `secret:NAME` handles `ever.yml` declares.

`get(NAME)` finds the env variable whose reference is `secret:NAME` and returns its resolved value. When Ever One cannot export the value, the provider throws `EverOneSecretNotExportableError`. That covers a role or key that may not export, a secret that no `ever.yml` handle references, and a write-only backend such as GitHub Actions secrets (Ever One answers `400 invalid` with a `backend-unsupported: …` detail). The error carries the kernel's `write-only-backend` reason, so `0 secret get` and `0 env` report "set there, not readable here" and never a made-up value. An unknown name resolves to `undefined`.

**Scope.** `SecretsScope.project` is the project **slug** (default: `ever.yml` `link.project`). `SecretsScope.environment` is the Ever One environment (default: `development`). `0 env run` and `0 env pull --resolve` pass the environment they resolve for.

**Key.** `EVER_ONE_TOKEN` (for its own host) or the stored `0 login`. It is resolved lazily on first use, so booting reads nothing.

## Surface

| Export | Role |
| --- | --- |
| default / `everOneSecretsPlugin` | `definePlugin` providing `SecretsProviderRef` |
| `createEverOneSecretsProvider({ cwd?, project?, environment?, session?, host?, store?, env?, fetchImpl? })` | the provider (`host` overrides `EVER_ONE_HOST` / the last login) |
| `EverOneSecretNotExportableError` / `EverOneSecretsNoProjectError` | typed failures |
| `EVER_ONE_SECRETS_BACKEND` / `EVER_ONE_SECRETS_MANIFEST` | descriptor and manifest mirror |

```bash
pnpm --filter @ever-zero/provider-secrets-ever-one test
```
