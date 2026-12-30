# Reconnecting to a running turn

059 FR-001, FR-006 · [Reply recovery](./recovery.md) · [Acceptance tasks](./tasks.md)

A private page can lose its connection after admission. Save the receipt in the caller's private action record before reading a reply. On a new request authenticate the caller, recover the original provider and session binding and read progress by receipt. This path may never submit work, answer a question or retry a tool.

## Read contract

- Feature-detect `conversation.progress(receipt, { after, signal })` or use the Rust host's `progress` method. Start without a cursor. Send the cursor from the last successful read on subsequent requests. Unchanged reads return no update. Keep at most one read in flight per view.
- Each update replaces the entire previous preview. A cursor belongs to one session and receipt. It is an opaque cache validator, never an access grant. Keep it private and drop it when the session binding changes. Invalid or future cursors fail closed. Every read must check ownership, including reads with an unchanged cursor.
- A queued delivery has no preview. A running delivery may include one untrusted plain text preview of at most 16 KiB and a count of visible tool calls. Progress is optional. Service journals may omit intermediate records. Never expose reasoning, tool data, files or child task output here. Suppress previews for a turn shared by multiple deliveries.
- On any other status discard the preview. For completed work call `recover` to obtain retained text. For pending input use authorized inspection. Missing, forgotten or expired work cannot be reconstructed from a cursor. Do not copy previews into history, telemetry, public caches or render plans.
- Disconnecting a reader never cancels admitted work. Reopening durable storage after a writer dies can show its last preview. It does not imply the writer is alive. Reconcile or cancel stranded work separately.

## Acceptance

1. Read an overlapping prefix from a fresh handle, then a later prefix. Show each character once. Reject wrong caller, wrong receipt and future positions.
2. Pause inference after a preview. Reopen SQLite, inspect and recover. Neither read returns a final reply. Settle once and verify the preview disappears, including on failure or cancellation.
3. Exercise an installed service client with interleaved facts, hidden calls, child tasks and interrupted output. Verify the read path performs no submission.
4. Keep existing generators compatible. Native TypeScript streaming requires explicit selection and one valid terminal output. Rust providers can opt into a preview callback. Bound stored previews and stop stale writes on close.

## Connecting a web page

```ts
// Run only after resolving a private action record and checking its current owner.
const update = await conversation.progress?.(record.receipt, { after, signal })
if (update?.status === "running") {
  // Replace the previous text node, even if a preview disappeared.
  showText(update.preview ?? "")
} else if (update) {
  showText("")
  if (update.status === "completed") {
    const reply = await conversation.recover?.(record.receipt, signal)
    if (reply?.text) showText(reply.text)
  }
}
```

Set `Cache-Control: private, no-store`. Keep the receipt on the server. Advance the cursor only after applying a successful read. Back off polling and set a deadline. An accepted delivery may be missing before it reaches the journal. If the private admission record is recent, retry the read within that deadline. Never infer permission to send another message from absence.

The native TypeScript host opts into `streamReplies: true` when its agent emits full text plans in `patch.partialPlan` and one terminal output. Rust providers can implement `generate_with_progress` and publish replacement text during generation. For compatible chat endpoints, enable [live chat completions](../062-rust-agent/chat-stream.md) on either host. Existing providers continue to work. A native writer persists up to 256 preview changes per delivery and ignores oversized previews. Select SQLite to survive a process restart. The Rust host returns text and status, without tool counts.

The optional service provider reads a finite journal snapshot. It uses the selected conversation, checks the original part ownership and suppresses hidden and nested activity. Snapshot cost grows with retained history. Bound polling and provider retention accordingly. Bind a stable caller scope across requests. A low-level client created without a stable tenant has instance-local cursors. A session reset can remove a branch from this display without erasing the provider's underlying journal.
