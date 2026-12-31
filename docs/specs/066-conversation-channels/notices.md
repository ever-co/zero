# Follow-up delivery

An operator can subscribe a private conversation to a reminder or a job result. A scheduler, queue consumer or application worker delivers the approved text. Delivery does not require an incoming event, a model call or a particular job service.

## Host contract

1. **FR-009** Bind the application, tenant, responsible principal, occurrence and subscription in trusted job state. Use a unique occurrence per logical delivery, stable through retries. Fan-out requires separate occurrence IDs. Pass only final text approved for the exact audience, including platform formatting and mention policy. Never use task instructions, generated addresses or an incoming reply grant as consent.
2. **FR-010** Look up the subscription in that scope. Check current membership, installation ownership and permission to notify. Return a short-lived grant with an opaque binding, fixed channel, installation audience, room and thread. Rotate the binding whenever consent, policy, account or destination changes. Repeat the lookup after reserving a receipt. Verify the worker still owns the job immediately before publication. Deny missing or expired grants and changed destinations.
3. **FR-011** Reserve before the external call. A worker authorized to retry an occurrence may read its result. A new subscription, binding, address or message under the same occurrence conflicts with an existing receipt. Reauthorizing an identical binding may extend its expiry. Keep receipts beyond the last possible retry. A process-local ledger only protects one running process.
4. **FR-012** Bind the transport to one installation. Check the addressed room and thread before sending. Pass the operation ID as an idempotency key where supported. Require explicit provider acknowledgement. On an uncertain send, persist an indeterminate outcome. Investigate it at the provider before deciding whether to create another occurrence. A crashed worker may leave a pending reservation. Use [operator reconciliation](../059-agent-operations/durable-ledger.md) after fencing that worker.

Identity fields are nonblank Unicode strings up to 512 UTF-8 bytes without ASCII control characters or DEL. Text allows line feed and tab, up to 4,096 bytes. Adapters may impose smaller limits. Expiry is an integer UTC epoch millisecond in the positive JavaScript safe integer range. The host supplies the clock.

## Portable receipt

Use lowercase SHA-256 of compact JSON string arrays encoded as UTF-8, with no Unicode normalization. Apply the existing ledger's own key encoding to the resulting scope and fingerprint.

| Value | Ordered inputs |
| --- | --- |
| Scope | `notice-v1`, application, tenant, principal, occurrence |
| Fingerprint | subscription, binding, channel, audience, room, thread, text |
| Operation | scope, fingerprint |

Store only the opaque keys and a small outcome. A successful provider acknowledgement records `posted`. A refusal before publication can record `denied`. An unconfirmed effect records `indeterminate`. All three use status 200 in the action ledger without cache invalidation. The delivery API also exposes `invalid`, `conflict` and `pending`. A denial before receipt admission leaves the occurrence unused. Do not treat pending or indeterminate as proof of non-delivery. A ledger and a messaging service cannot commit atomically.

## Wire a worker

In TypeScript, create the delivery function once for the verified installation. The scheduler callback provides a stable occurrence and a lease renewal function. Resolve the subscription and approved text from application state.

```ts
import { createNoticeDelivery } from "@ever-zero/plugin-conversation-channel";
import { createChatNoticePoster } from "@ever-zero/plugin-conversation-channel/chat";

const deliver = createNoticeDelivery({
  ledger, channel: adapter.name, audience, now: Date.now,
  authorize: subject => directory.checkNotificationConsent(subject),
  post: createChatNoticePoster({ adapter, audience }),
});

async function dispatch(job) {
  const followUp = await approvedNotice(job.scope, job.schedule.id, job.occurrenceId);
  if (!followUp) return;
  const status = await deliver({
    ...job.scope, occurrence: job.occurrenceId,
    subscription: followUp.subscription, text: followUp.text,
  }, job.renew);
  if (status !== "posted") await recordForOperator(job.occurrenceId, status);
}
```

The optional Chat SDK adapter checks the installation and the channel derived from the thread and requires a returned message ID in the requested thread. Its send API does not carry the operation ID. Configure retries and deadlines on the underlying client. Delivery acknowledgements do not establish that a recipient read a message.

In Rust, enable `ever-zero-web/notices` and implement `NoticeHost` with the clock, grant lookup, lease check and publishing method. Implement `NoticeLedger` for another receipt backend or enable `sqlite` and supply a `SqliteActionLedger`. The latter can share a file with TypeScript's `createSqliteActionLedger` on a single machine.

```rust
use ever_zero_web::notices::{deliver, Installation, Subject};

let installation = Installation { channel, audience };
let subject = Subject { application, tenant, principal, occurrence, subscription };
let status = deliver(installation, &mut ledger, &mut host, subject, approved_text);
```

Use `noticeReceipt(request, originalGrant)` or `Receipt::new(subject, text, &original_grant).action_key()` in the operator path. Restrict that path to trusted operators. Reconciliation requires authoritative evidence and the original reservation. If a lease or consent check fails after reservation, the denial is final for that occurrence. Treat a new delivery as a separate decision.

The [shared cases](./notices-v1.json) cover both native hosts. Automated adapter checks use local transports for Slack and Telegram. Live platform membership, consent changes, rate limits and delivery still require a private installation.
