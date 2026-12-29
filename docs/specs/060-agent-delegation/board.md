# Shared work and notification delivery

A worker pulls a board assignment and resolves the task in its own authenticated environment. It reserves a child grant before opening an executor. A second worker handling another assignment must see the same remaining budget. An operator can stop a single child tree or the entire run. Completion creates a durable notification for the authenticated host.

## Host contract

- Bind a journal to an authenticated application, tenant, principal, run ID and immutable policy version. When reopening the run, require exactly the same total steps, cost units, maximum depth, deadline and version. Resolve tools and executors afresh in the host. A stored task is never permission to run.
- Use one atomic operation to reserve the grant, charge its full step and cost ceilings and record the assignment ID. Do not refund cancellations or crashed work. An assignment can be admitted only once within the run. Never send another model request while an earlier outcome remains uncertain.
- Store the requested agent and tool names, parent ID, child ID, step and cost ceilings, progress percentage and status. Exclude prompts, generated results, tool arguments, exception text and credentials. Use only host-approved identifiers. A host that needs private results must supply its own authorized storage.
- Recheck active membership before invoking tools and before accepting output. A cancellation on another connection must fence late completion. Cancel descendants with their parent. A terminal state cannot transition back to running. Report progress as a monotonic integer percentage, with 100 reserved for success.
- A host can quarantine an abandoned assignment as indeterminate. Reconcile any external effect separately. Stop dispatching after the deadline and settle overdue work. Retain the journal through the complete retry and reconciliation window.
- Write the terminal state and notification intent together. Claim a notification with an expiring lease. After a lost acknowledgement, retry with the same stable key. The receiving queue or sink must deduplicate that key. Dispatch references only. Recheck the actor's current grant before posting anywhere.

## Verification

Race two independent SQLite connections for the final reservation. Restart with consumed budget and a completed assignment. Reject an incompatible policy or foreign principal. Cancel a live child and its descendants from a second worker while leaving a sibling available. Exercise a stale completion, a stranded assignment and an interrupted publication. Verify that only one notification reaches a deduplicating queue consumer.

## Rust and TypeScript workers

A host can choose the TypeScript dispatcher or Rust `tasks::dispatch` independently on each worker. The Rust `TaskJournal` trait supports alternate storage. The optional `sqlite` feature includes `SqliteTasks`. The two adapters share the local database format, run identity, reservation units, deadlines in Unix milliseconds and publication keys. Use an absolute path on a private volume with reliable SQLite locking. Set a busy timeout on every connection and keep database transactions short. No transaction spans model execution or a notification callback.

Resolve the same authenticated scope, roster, version and limits in every process. Supply the assignment key and any parent ID from the trusted worker envelope. One authenticated dispatcher may observe a parent admitted by the other. The child's reviewed tools must be a subset of the parent's grant. Never pass a database handle or the full roster to an executor.

A TypeScript executor receives an abort signal. A Rust executor checks `work.check()` at each effect boundary and uses `work.report(percent)` during execution. Supply transport timeouts and cancellation for blocking operations. A completed external effect cannot be undone. On both paths a terminal journal update rejects completion by a cancelled worker. Only the authenticated host receives the return value. Treat it as untrusted.

The interoperability test starts a real Node process while a Rust assignment is running. The TypeScript worker reads the parent's progress, cancels it, simulates a lost publication acknowledgement and reserves the remaining budget. The Rust worker reads that progress and cancels the new assignment. Both reject the late result. Rust retries publication with the original key, then acknowledges the second notice separately.

```sh
pnpm --filter '@ever-zero/plugin-agent-delegation...' build
cargo test --locked --all-features --manifest-path rust/agent/Cargo.toml --test tasks
cargo test --locked --all-features --manifest-path rust/agent/Cargo.toml --test tasks -- --ignored
```
