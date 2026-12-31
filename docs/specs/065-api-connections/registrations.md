# Shared event registrations

A remote event subscription and a local delivery decision have separate lifetimes. Use this optional registry when multiple workers need the same decision. Select a private conditional [record store](../073-session-records/guide.md) per deployment. Keep the approved routing table in the host. The registry stores a fingerprint and a state, without addresses, filters, user identifiers or event content.

## Admission

Bind a saved registration to its exact owner, source, subscription ID, topic, consumer, binding and expiry. The consumer names the responsible agent and session or inbox. Rotate the binding for any change of installation, approval, filter, callback route, provider or delivery policy. Require a fresh provider subscription ID for a new registration. Use a conservative deadline in UTC epoch milliseconds, within the provider lifetime. Every call also checks current host authorization for that operation.

| Decision | Required evidence | Result |
| --- | --- | --- |
| Activate | Confirmed active status for the exact saved provider ID and a future deadline | A missing registration becomes active. A replay returns the current state without changing it. |
| Inspect | Same binding and current authorization | Only an active, unexpired registration permits delivery. |
| Pause | Accepted gap or a host decision to resynchronize | Active becomes paused. A new gap advances the paused version. |
| Resume | Completed reconciliation of precisely that paused version | Active only if the conditional write wins. A concurrent pause or stop prevents stale recovery. |
| Stop | Approved local revocation or verified termination | Fence the ID even before activation. Stop remote delivery independently and track provider cleanup. |

Suppress delivery for conflicts, missing evidence, inactive accounts, expired deadlines, storage failures and unrecognized records. A stop remains final. Never reuse a stopped ID. Retain the fence past the lifetime of every delayed response and retry. A lost race requires a fresh inspection. Check the registry again in a worker immediately before dispatching accepted work. The host still owns authorization, provider cancellation, inbox ordering and in-flight work.

## Record format

Hash compact UTF-8 JSON string arrays with SHA-256 and lowercase hex output. The key is `registration/` followed by the hash of `[registration-v1, application, source, subscription]`, with the first element the literal string `registration-v1`. The value is `<fingerprint>:<state>`. The fingerprint hashes the ordered strings `[key, tenant, principal, mode, name, account, generation, topic, consumer, binding, expiresAt]`. The application mode uses an empty principal and expiry uses decimal digits. The states are `active`, `paused` and `stopped`. The store supplies a fresh version on every write. Use one deployment namespace across workers and never put model-writable records in that namespace.

## Use the registry

In TypeScript, pass the same saved subscription to the registry and receiver. Install an independent verifier for the exact endpoint. Supply a host record store or the native `memoryRecords` or `sqliteRecords` adapter.

```ts
import { bindRegistration, createSubscriptionReceiver } from "@ever-zero/plugin-api-accounts";

const registration = bindRegistration({
  ...saved, records, now: Date.now,
  authorize: (route, action) => directory.permits(route, action),
});
const remote = await watch.inspect(saved.subscription, signal);
const local = await registration.activate(remote);
const receive = createSubscriptionReceiver({
  ...saved, verify, ledger, active: registration.active,
  accept: (address, key, content) => inbox.persist(address, key, content),
});
```

Choose the host's own watch or the optional Vercel Connect provider. Only a verified active response for the saved ID can create a registration. Check `local.state` before announcing readiness. The host can allow an administrator to stop a registration after the associated account has lost its other permissions.

In Rust, enable the `subscriptions` feature on `ever-zero-agent`, or enable `sqlite` for the shared store. Construct a `Registration` from the saved account and current consumer. The host verifies provider status before using `Action::Activate`. The host also supplies the verifier, inbox and transport.

```rust
use ever_zero_agent::subscriptions::{Action, State};

let decision = saved.apply(&mut records, Action::Inspect, authorize, now_ms);
if decision == State::Active {
    inbox.persist(verified_event)?;
}
```

After durably accepting a gap, pause the registration before processing more inbox items. Persist the returned version with the recovery job. A later gap advances the version even if already paused. Reconcile from the provider and resume with the original version. If that conflicts, keep the newer pause. A stopped registration requires a new subscription. Retry a conflicted stop against the original identity until the fence is confirmed. Treat `unavailable` as a failed check.

The [shared sequence](./registrations-v1.json) covers recovery and terminal revocation. A separate SQLite test activates in TypeScript, pauses in Rust, resumes in TypeScript and verifies the Rust stop against a late TypeScript response.

Use `0 integrations plan host/events/registration --host rust` or `--host typescript`. Use `0 integrations providers` to choose a broker, watch, verifier and receiver. Verify delivery and remote cleanup in the selected deployment before relying on them.
