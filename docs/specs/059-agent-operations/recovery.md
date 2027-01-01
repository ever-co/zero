# Reading a settled reply

For interactive conversations, record the application, verified caller, provider binding, session ID and receipt ID together. The host can pass an `onAccepted` callback to `send` to persist that binding as soon as the provider admits the delivery. Keep its failure visible. An error after admission does not imply cancellation. Assign an idempotency key before submitting work.

After a disconnect, authorize the caller again and resume the original session. An optional `recover(receipt, signal)` reads one completed, retained text reply from the provider. It never submits a message or executes a tool. An unknown, expired, failed, paused or in-progress delivery cannot provide a successful reply. Missing data returns `undefined` or the provider's read error. Never resubmit automatically. Treat every returned string as untrusted display data. Stored conversation data must remain outside public caches and retrieval instructions.

- The native runtime reads a scoped store with versioned updates. Clearing or compacting a turn removes its text from recovery. A process using the in-memory store loses its receipts at shutdown.
- The optional Eve provider uses its public snapshot and event projections. The selected deployment controls retention. Inspection and recovery follow the selected conversation. A context reset is separate from deletion of event history. Only the authenticated host should request a receipt that it previously recorded for this principal. An unavailable event stream is a read error.
- Recovery is for completed interactive text only. Structured render requests still require a schema, a matching delivery and policy validation. Attachments and associated grants require a separate transfer contract.

## Repeated sends

In the optional HTTP provider, a client can deliberately submit a message using an existing key during the provider's deduplication window. The accepted delivery may predate the current stream position. A keyed send on an advanced handle uses an independent reader for the same session starting at position zero. It can therefore read the earlier admission and settlement without resetting another reader. The adapter sends one request per call. Long sessions may require additional history reads. Use a separate receipt store for longer retention and check the exact payload before reusing a key.

Keep ordinary unkeyed sends on their existing cursor. Retain the same authenticated client for both paths and resolve the current grant for each network operation. Never use a previous reader's answer from an in-process cache.

Exercise admission before disconnect, recovery after reattachment, unknown and unsettled deliveries, and replay with no second execution on both providers.
