# Turn stream contract v1

A website, application or agent may show progress before a structured result is ready. Both
runtime implementations release the result only after the delivery succeeds and the stream
ends cleanly. The transport must authenticate the caller and authorize access first.

## Bind a receipt

Create one consumer per delivery from a trusted receipt. It contains `version: 1` and the
opaque identifiers `tenantId`, `sessionId`, `turnId` and `deliveryId`. Each identifier must
be nonempty and contain no ASCII controls or spaces. Do not initialize the receipt from an
unverified incoming event. Check any provider-specific identity fields before translating
events. The guard checks equality with the expected receipt. It cannot verify authentication.

Filter out other deliveries and nested calls before passing each normalized frame to the
consumer. Every frame repeats the receipt and carries a nonnegative, strictly increasing
integer `sequence` of at most 9007199254740991. Gaps are allowed. A stale sequence, scope
mismatch or invalid frame invalidates the entire delivery, including a buffered result.

## Consume a delivery

| Frame kind | Data | Behavior |
|---|---|---|
| `text` | `text` | Emit a display delta. Never include private reasoning. |
| `tool` | `name` | Emit a tool name for display. It cannot authorize execution. |
| `result` | `value` | Hold exactly one candidate. Do not emit it or accept further progress. |
| `completed` | None | Require a candidate and await the end of the stream. |
| `paused` | `interactionId` | Discard the candidate and report a pending interaction. |
| `failed`, `cancelled` | None | Discard the candidate and return the respective outcome. |

Reject any frame after a terminal event. Call `finish()` once after a successful read.
A missing terminal event, duplicate result or premature completion raises a protocol error.
Treat all displayed progress as untrusted text. Validate completed values before rendering,
running a tool or writing a cache entry.

```ts
import { createTurnConsumer, type TurnFrame, type TurnReceipt } from "@ever-zero/runtime";

async function consume(expected: TurnReceipt, frames: AsyncIterable<TurnFrame<unknown>>) {
  const turn = createTurnConsumer(expected);
  for await (const frame of frames) {
    const progress = turn.push(frame);
    if (progress?.kind === "text") showText(progress.text);
    if (progress?.kind === "tool") showToolName(progress.name);
  }
  return turn.finish();
}
```

The example leaves progress display to the host. A paused interaction requires an independently
authorized continuation. A read abort or transport error drops the consumer. It does not cancel
work on a remote server.

## Replay boundaries

Pass the last committed progress sequence as the optional second argument when recovering a
delivery. Replay any uncommitted candidate and its settlement. The host must persist the cursor
and terminal acknowledgement under the full receipt. Keep receipts scoped to the current
principal and deployment. The in-memory guard does not provide durable storage, external
effect deduplication or server cancellation.

The Rust equivalent is `ever_zero_web::turn::TurnConsumer::new(receipt, after_sequence)`.
Both implementations consume the same successful and adversarial examples in
`packages/runtime/test/fixtures/turn-v1.tsv`.
