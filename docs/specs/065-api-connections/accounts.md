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

[Configuration and example](../../../packages/plugins/api-accounts/README.md) · [Requirements](./spec.md) · [Acceptance tasks](./tasks.md)
