# Account credentials and subscription callbacks

The `@ever-zero/plugin-api-accounts` plugin connects an application-owned credential broker or the optional [Vercel Connect provider](https://vercel.com/docs/connect/ts-sdk-reference) to API operations. It also hosts verified subscriptions. Importing the main package never loads the platform SDK.

## Bind a credential

```ts
import { bindAccount } from "@ever-zero/plugin-api-accounts"

const credentials = bindAccount({
  name: "ISSUE_ACCOUNT",
  subject: verifiedActor,
  mode: "caller",
  account: link.remoteSubject,
  generation: link.grantVersion,
  current: binding => accounts.isCurrent(binding),
  issue: (binding, { refresh, signal }) =>
    vault.exchange(binding, { refresh, signal }),
})
```

Return `{ account, generation, token, expiresAt }` from the vault. Supply UTC milliseconds. Resolve the name under the exact application, tenant and principal. Use only application and tenant for `mode: "application"`. Each binding shares an in-flight exchange, without retaining its own token cache. An expiring token can request one renewal. Recheck scopes and role membership in the operation's authorization callback as well as `credentials.current()`. Pass `credentials.read` or `credentials.write` to a [reviewed operation](../../../docs/specs/065-api-connections/guide.md).

Install `@vercel/connect` only when using `@ever-zero/plugin-api-accounts/connect`. Its `bindConnectAccount` takes the same options except `issue`. Supply `connector`, `installation`, `scopes` and a host-mapped `userId` for caller mode. The deployment supplies workload identity or a server-owned `getAuthHeaders`. Use only connectors returning the selected installation ID, connector UID and external subject. A failed exchange requires an account status check. New grants require a fresh generation.

## Receive events

```ts
import { createSubscriptionReceiver, signedEvents } from "@ever-zero/plugin-api-accounts"

const receive = createSubscriptionReceiver({
  url: "https://desk.example.org/events",
  owner: saved.account,
  source: saved.source,
  subscription: saved.id,
  topic: saved.topic,
  ledger: durableReceipts,
  verify: signedEvents({ secretName: signingKeyName, secrets: resolveSecret }),
  active: binding => registrations.active(binding),
  accept: (binding, key, event) => inbox.persist(binding, key, event),
})
```

Pass a raw Fetch request. Use a fresh signing key per source. Send a timestamp in seconds in `X-Timestamp` and the hexadecimal HMAC-SHA256 of `timestamp + "." + body` in `X-Signature`. The receiver accepts UTF-8 JSON within 64 KiB and five minutes of clock skew. The signed body has `source`, `subscription`, `delivery` and `kind`. For `kind: "event"` include `topic`, `event` (an event ID) and `data` (an object). A `gap` or `terminated` notification has no extra fields. Use an HTTP server with a request deadline.

For managed deliveries select `connectEvents({ url, projectId, environment, ownerId })` from the optional subpath. The SDK verifies the deployment and original path. Use the connector ID as `source`. The host must enforce a unique, current subscription record. Use a fresh provider subscription ID after connecting a different account. Treat a gap as a request to resynchronize. Look up termination details directly in the provider.

Return the handler's response. A 204 acknowledges durable acceptance. A 409 indicates a changed event or binding and a 410 indicates an inactive subscription. A 503 may indicate an indeterminate write. Check the inbox and ledger before resolving that outcome. Keep ledger entries through the full provider retry window.

## Register a watch

Use `bindSubscription` with a `WatchProvider` to start, inspect and stop a host-approved registration. Use a stable key only for retries of the same request. Persist the returned ID and the full binding before enabling the receiver. The host must check ID ownership in `authorize` on inspect and stop. A provider must enforce its own idempotency, scope and deadline. Register a native sender directly with the host if it does not support a remote subscription API.

The optional `bindConnectSubscription` uses the experimental event API. Supply the reviewed connector account, source ID, topic, project ID, environment, receiver URL, filter, finite duration in milliseconds, request key and authorization callback. Rotate the key when changing any filter or grant. A pending creation still needs activation. Pending cleanup requires a follow-up check at the provider.

Run `pnpm --filter @ever-zero/plugin-api-accounts test`. The tests use synthetic credentials, local SQLite and an intercepted SDK transport. See [account lifecycle](../../../docs/specs/065-api-connections/accounts.md) for deployment checks.
