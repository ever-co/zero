# Concurrency and user intent

059 FR-001, FR-002 · [Private progress](./progress.md) · [Pending input](./conversation-input.md)

A user can leave a page, send another instruction, stop work or decline a prompt. Give each action a separate meaning. Read `conversation.behavior` before offering concurrent controls. Older providers may omit it. In that case do not assume any policy.

| Capability | Operation | Limits |
| --- | --- | --- |
| Queue | Send with `policy: "queue"` | Local serial admission lasts for one runtime. A second worker can encounter an active reservation. A provider-managed queue follows its own interaction policy. |
| Steer | Send with `policy: "steer"` | An explicit provider capability. A steering request may join a running turn. Never simulate steering by repeating the original tool or silently queuing. |
| Detach | Abort the waiting read after admission | No implicit cancellation. Save the receipt first. |
| Interrupt | Cancel the exact active turn | An interrupted tool may already have caused an external effect. Reconcile that effect independently. |
| Withdraw | Withdraw a named prompt or explicitly cancel its entire turn | A withdrawn prompt cannot subsequently authorize work. A prompt-level operation must never cancel a later turn. |

Allow a host to expose steering only if it can apply the request in its authenticated caller context. Do not retain another caller's identity for a steering delivery. The optional Eve provider handles the running turn in its harness and can move a running call into background work. The timing matters. Before assistant text begins, the provider can interrupt generation and apply both deliveries to one turn. After text begins, the next boundary can fall after settlement. Use inspection to check the turn IDs and receipts. Its queue policy may still withdraw a pending approval from the same caller. For an explicit approval or denial use a structured answer. The host must not attach an unverified caller to a shared session.

For a [repeatable text generator](../074-turn-steering/guide.md), native TypeScript and Rust can amend a named turn up to four times. Save each admission receipt. Cancel by the original turn ID. No provisional answer is published.

## Checks

1. Stop reading an admitted turn and recover it from a new reader. Interrupt a running tool by the original turn ID. A late write must lose to cancellation.
2. Withdraw one native prompt. Check the interaction ID, current owner and active reservation in the same conditional update. Refuse an old answer, a stale withdrawal and a foreign reader. A service that only offers turn-wide cancellation must advertise that scope.
3. Enqueue work while another turn runs. Check ownership again when work starts. A queued send aborted before admission must leave no receipt and invoke no model. Reject unknown policies before any submission.
4. Send a steering instruction during a running turn to the optional service. Verify both receipts identify the affected turn. Do not expose provisional text from a joint turn through a single receipt.
