# Account and subscription lifecycle

The optional `@ever-zero/plugin-api-accounts` package binds a host-approved account to `createReadOperation` or `createWriteOperation`. Keep providers on separate import paths. Use one binding per tenant, subject, installation, scope set and authorization generation. Issue a new generation after disconnect, reconnect, role change or reassignment.

## Token contract

1. Capture the application and tenant. In caller mode capture the verified principal as well. A host maps that principal to an external identity. Never accept this mapping from a tool.
2. Before asking the broker for an access token, check the exact credential name, binding and live host policy. The broker owns refresh credentials, rotation and the durable mapping. A disconnected link requires another sign-in.
3. Coalesce concurrent exchanges on the same binding. Allow one waiter to leave without cancelling another request. Discard tokens from a previous generation, mismatched identities and tokens too close to expiry. A broker may renew an expiring token once before dispatch. Never repeat an outbound mutation after an HTTP error.
4. Check host policy again after resolution and before returning an acknowledgement. The application must enforce the same policy on replay even when no credential is requested.

The [Vercel Connect provider](https://vercel.com/docs/connect/ts-sdk-reference) can issue caller or application tokens. This binding requires a pinned connector, installation and account identity. Hosted consent, deployment credentials and refresh-token storage remain with the operator and provider. No platform SDK is required for a host-owned broker.

## Subscription contract

The operator selects a fixed HTTPS receiver, event source, subscription identifier and topic for each account generation. The host chooses how to store that registration and looks it up on every delivery. An inbox accepts only verified, bounded POST requests. A native sender signs the bytes and timestamp. A managed sender uses its own verifier bound to a project, owner, deployment environment and receiver path.

Use the saved subscription to determine the caller and destination. Treat event content as untrusted. A gap requests reconciliation. A termination requests an account status check. Neither carries provider diagnostics to an agent. Record one accepted delivery per source, subscription and delivery identifier. A duplicate with changed contents, subscriber or generation is a conflict. The host must persist work under a stable key before acknowledging it. On receipt failures keep the sender eligible to retry. Resolve ambiguous application writes in the ledger before resuming.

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

Return `{ account, generation, token, expiresAt }` from the vault. Supply UTC milliseconds. Resolve the name under the exact application, tenant and principal. Use only application and tenant for `mode: "application"`. Each binding shares an in-flight exchange, without retaining its own token cache. An expiring token can request one renewal. Recheck scopes and role membership in the operation's authorization callback as well as `credentials.current()`. Pass `credentials.read` or `credentials.write` to a [reviewed operation](./guide.md).

Install `@vercel/connect` only when using `@ever-zero/plugin-api-accounts/connect`. Its `bindConnectAccount` takes the same options except `issue`. Supply `connector`, `installation`, `scopes` and a host-mapped `userId` for caller mode. The deployment supplies workload identity or a server-owned `getAuthHeaders`. Use only connectors returning the selected installation ID, connector UID and external subject. A failed exchange requires an account status check. New grants require a fresh generation.

## Shared subscription state

Use a [shared registration](./registrations.md) for conditional pause, recovery and local revocation across TypeScript and Rust workers. A provider returning an active status cannot override an existing pause or stop. Keep the approved routing table in the host.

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

[Cross-host changes](./portable-writes.md) · [Requirements](./spec.md) · [Acceptance tasks](./tasks.md)
