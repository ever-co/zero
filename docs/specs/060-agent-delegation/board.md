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
