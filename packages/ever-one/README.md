# @ever-zero/ever-one

The framework's client of **Ever One**, the hosted Ever Zero platform. The `0` CLI, `@ever-zero/deploy-ever` and `@ever-zero/provider-secrets-ever-one` share it (Ever One parity R108; Ever One spec 009 §5).

Vendor-free: plain JSON over HTTPS through an injectable `fetch`.

## Host config

Which Ever One to talk to, first match wins:

1. an explicit host (`0 login --host …`, `0 whoami --host …`);
2. `EVER_ONE_HOST`;
3. the host of the last `0 login`;
4. `one-app.ever.co`.

`hostOrigin()` normalises a host to an origin. HTTPS is always used, except for a loopback host (`localhost`, `127.0.0.1`, `[::1]`), which may use plain HTTP. `*.localhost` names are not trusted as loopback, because Node resolves them through the system resolver. An explicit `http://` for any other host throws `InsecureHostError`, so an API key never travels in clear text.

## The stored login

`0 login` saves the API key Ever One minted (device grant, RFC 8628) **per host** in `<EVER_CONFIG_DIR or ~/.ever>/credentials.json`.

- The file is written atomically and owner-only (0600 file, 0700 dir on POSIX; on Windows it inherits the profile's ACL).
- The key never goes in a data repo or in `ever.yml`. `0 login` reports only the by-name reference `@ever-login-<host>` (Principle 9).
- `resolveSession()` picks the key for a call: `EVER_ONE_TOKEN` (a CI secret) for **its** host only (`EVER_ONE_HOST`, else one-app.ever.co), otherwise the stored login for the resolved host. A key is never sent to a host it was not meant for.
- A corrupt or unreadable credentials file is never overwritten (`CredentialsFileError`), and no temp copy of a key is left behind. Logging out of the default host clears the default.
- Ever One has no endpoint for a key to revoke itself. `0 logout` forgets the local copy; revoke the key on the Account → API keys page.

## The `/v1` client

```ts
import { createEverOneClient, resolveSession, EverOneNotLoggedInError } from "@ever-zero/ever-one";

const session = await resolveSession();
if (!session) throw new EverOneNotLoggedInError("https://one-app.ever.co");
const one = createEverOneClient({ baseUrl: session.host, token: session.token });

await one.whoami();                       // GET  /v1/ever-auth/whoami
await one.listProjects();                 // GET  /v1/projects
await one.projectSettings("acme", { env: "preview", resolve: true }); // GET /api/projects/settings
await one.createDeployment({ project: "acme", environment: "preview", ref: "refs/pull/42/merge" });
await one.getDeployment("dpl_…");         // poll until ready | error | canceled
await one.listSecrets({ project: "acme", environment: "production" }); // names only, never values
await one.queryLogs({ project: "acme", level: "warn" });
await one.listDomains();
```

Field names follow Ever One exactly: deployments and logs are camelCase; projects, secrets and domains are snake_case. Ever One refuses unknown body fields, so the client sends only the documented ones. For example, `createDeployment` sends `environment` every time, because a missing one defaults to production.

## Errors

| Class | When |
| --- | --- |
| `EverOneApiError` | any non-2xx: `status`, problem `kind` (`not-found`, `invalid`, `forbidden`, …), `detail`, `reason` |
| `EverOneSignedOutError` | 401, **or 403 `sign in required`**: Ever One treats an unknown or expired key as anonymous, so callers should say "run `0 login`" |
| `EverOneNotLoggedInError` | no key for the host |
| `InsecureHostError` / `InvalidHostError` | a host that is not https, or not an origin |

`isNotFound(err)` and `isSignedOut(err)` are the guards.

```bash
pnpm --filter @ever-zero/ever-one test
```
