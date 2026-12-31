# Session maintenance and restore

059 FR-001 and FR-006 · [Progress](./progress.md) · [Action recovery](./durable-ledger.md)

A release must preserve private pending input, avoid duplicate effects and keep expired sessions unavailable. The application owns the release boundary. Coordinate **all** processes before taking a cut across files. No provider-independent API can automatically discover every writer.

With the [shared native journal](../062-rust-agent/shared-sessions.md), include TypeScript and Rust workers in the same drain. Restore a copy to an isolated local filesystem. Check a completed receipt in the other language and verify that an interrupted turn stays active until reconciled. Use the same approved policy version for pending input.

## When a provider defers replay

The optional Eve provider can leave a session active when an earlier provider version owns a stranded run. For example, the 1.32.0 local host can skip automatic replay of work owned by 1.30.0 or 1.31.0. Preserve the journal and original deployment binding. Reconcile accepted receipts and external effects before deciding whether to wait for the next ordinary channel message or the session timeout. An explicit reset is a separate operator decision that can affect conversation history. Never send a synthetic user message to force recovery.

When a provider refuses a session because of version ownership, catch `SessionRecoveryRequiredError` from `@ever-zero/core`. Its code is `session-recovery-required` and `retryable` is false. Use the phase to decide what to reconcile.

| Phase | Meaning | Next action |
|---|---|---|
| `submission` | The provider rejected this operation before returning a receipt. | Keep the prior session binding and reconcile earlier work before offering a new conversation. |
| `delivery` | A receipt was returned before following the result failed. | Keep the receipt captured by `onAccepted`. Check the journal and downstream effects before deciding whether work finished. |
| `inspection` | The provider refused a historical read. | Preserve the saved cursor. Ask the deployment owner to check access and retention. |

The diagnostic omits identifiers, raw headers, version strings, server text and nested exceptions. A provider with a different retention policy might still allow a historical read on a session that rejects new input. The [Eve service provider](https://eve.dev/docs/concepts/execution-model-and-durability) reports this condition with `409 session_stranded`. Other conflicts and expired journals have different meanings. Continue routing in-flight sessions to compatible workers where the deployment supports that.

[Compare accepted receipts](./receipt-check.md) against the last authorized view after the upgrade. Use a [private view](./views.md) to distinguish a waiting prompt, an active turn and an existing answer. A successful new-session smoke test cannot establish that an old run resumed. Include pre-upgrade receipts in the release drill and record their individual outcomes.

## Before the release

1. Stop routing new work to the old process and stop schedule ticks, subscriptions and queue consumers. Return a retryable response before accepting a new callback. Drain the operations admitted by this host, including the underlying work behind a detached response. A timeout does not establish that work stopped.
2. Check any remaining running receipts against the provider and effect journal. Fence a stranded delivery by its exact ID only after verification. Never turn its last preview into a result. An ordinary pending question may survive a restart under the same policy version. Do not copy credentials or operator keys into a snapshot.
3. Select a fresh, access-controlled directory outside the facts tree. Take one consistent SQLite snapshot per database. Refuse an existing destination, verify the copy and leave the source untouched. Independent stores have independent formats. A shared application receipt file can coordinate TypeScript and Rust even though session storage remains provider-specific.
4. Keep backups private under the host's confidentiality, access and retention rules. A failed or interrupted copy cannot be promoted. A snapshot may contain private messages, pending attachments and answers.

## Restore drill

Open a new copy in isolation. Keep all original workers stopped and check expiry against the current clock. Test both a permitted read and a refused cross-tenant read. Before permitting any callback, reconcile any later settlements and retention events against the authoritative journals. Never use a stale snapshot to resurrect an expired session or a revoked grant. Revalidate each caller and policy, then accept the same request key. It must not cause another provider call. Observe a restored approval, an ended session, an expired delivery and a stranded operation. Test both native storage paths.

Client disconnect, callback completion and worker shutdown are distinct events. If a provider can outlive the host callback, the drain barrier must include its session or a verified external reconciliation. A local barrier cannot stop work in a different process.

## Native hosts

In TypeScript, wrap each inbound handler in `createCallbackGate().run` using one shared gate per admission boundary. At shutdown, stop the external listeners, await `gate.drain(signal)` and then call `drain(signal)` on the native session runtime. Draining refuses new admissions and waits for existing sends and response handlers even when their original readers disconnected. An interrupted wait leaves the gate closed. Retain the runtime until all operations have settled. The session gate covers conversation work. Wrap separate render streams, callbacks and long-lived provider tasks at the application boundary.

In Rust, stop dispatch, join request workers and recover exclusive ownership of the runtime before calling `into_store()`. Set the lifetime for new sessions through `with_lifetime(milliseconds)`. Existing records retain their original deadlines when reopened. Records created without a lifetime have no automatic expiry. Expiry is logical. Choose a separate physical retention policy for the source, copies and database journals.

On either native SQLite store, call `snapshot(absolutePath)` with a **new** path. This operation copies the whole database. Use one private database per application and environment. The adapter reserves a new file, uses SQLite's consistent copy operation and checks the resulting database before returning. Protect the directory itself, including its access control list on Windows. Do not copy a live main file using ordinary file-copy tools.

The restore tests open independent temporary databases, retain the original admission key, restore a pending approval and reject a closed and an expired session. The [progress drill](./progress.md) covers a failed writer. The [receipt drill](./portable-receipts.md) covers explicit reconciliation. Neither test authorizes restoring a live deployment.
