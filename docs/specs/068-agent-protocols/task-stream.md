# Live remote tasks

**068 FR-008.** A private application should see when a delegated task starts, needs a decision or finishes. Keep the handle independent of a particular connection. A host should be able to resume observation from another worker without repeating the original message.

## Contract

- Enable live delivery separately on the approved task endpoint. Require the exact negotiated interface and an explicit streaming capability on its public card. Keep single-response requests available. Never start a second task as an automatic fallback.
- Use [A2A 1.0 JSON-RPC](https://a2a-protocol.org/latest/specification/) with server-sent events. A streaming message starts a task or answers its current question. Subscribing to an existing task is a read. Both begin with a snapshot. All following events must match the request, task and context. Bind the first handle to the authorized actor and endpoint. Check the original operation and read permission on the actual task before releasing each update.
- Report application states and untrusted text only. Questions may contain plain text. Hold text artifacts privately until a completed status. Bound the total bytes, event count, artifact count and assembled text. Never publish partial results on failure, cancellation or loss of access. Exclude history, private messages, raw payloads and diagnostics.
- A streaming send stops on a question, sign-in or terminal status. A subscription stays open through pauses. Answer a question through a separately authorized message. Stop observing on caller cancellation, timeout or early return. Stopping observation does not cancel remote work.
- A disconnect before settlement is uncertain. Persist the first handle before relying on any progress. Recover by reading the current task. Resume observation explicitly if still active. If no handle was received, reconcile through the operator. Do not retry a send automatically.

## Acceptance

Exercise a second provider over local byte streams with split UTF-8, comments, multiple lines, question handling, redaction, mismatched identities, failed and interrupted work. Exercise the installed service adapter over loopback. Compare the final response with an independent read and verify a separately answered question over a resumed subscription.

## Start or observe a task

Use the [same endpoint and host authorization callback](./guide.md#assign-a-private-task) as a single-response task. The TypeScript host must opt in and the card must advertise streaming. Keep the existing request operation available for other peers.

```ts
import { connectTaskPeer } from "@ever-zero/plugin-agent-protocols";
import { unwrap } from "@ever-zero/core";

const peer = await connectTaskPeer({ endpoint, authorize, streaming: true });
const request = { action: "start", messageId, text } as const;

if (peer.stream) {
  for await (const update of peer.stream(request, signal)) {
    await privateStore.record(actorKey, update.ref);
    showStatus(update.status);
    if (update.text) displayAsText(unwrap(update.text));
  }
} else {
  const update = await peer.request(request, signal);
  await privateStore.record(actorKey, update.ref);
  showStatus(update.status);
  if (update.text) displayAsText(unwrap(update.text));
}
```

The example assumes the application has authenticated the caller, assigned one message ID and registered the intent. The storage and presentation functions belong to the application. Treat each update as a snapshot. Replace the status on screen. Never concatenate successive snapshots into one answer.

To follow a task that was already started, pass `{ action: "subscribe", task: ref }` to `peer.stream`. Each subscription authorizes a `get` against the stored reference. A message stream checks the original operation and a `get` on the resulting task. The grant callback must be read-only and repeatable. A new task may be running remotely even if its first read is denied.

For an input request, collect a decision from the authenticated owner. Submit an `answer` with a fresh message ID through `peer.request`. A subscription continues to observe that task. An application without an open subscription may stream the answer directly. If its first snapshot shows a pending prompt, the adapter waits for a new state before presenting another question. An ambiguous close requires a fresh read.

The whole stream uses the configured deadline, normally 30 seconds and at most five minutes. Each response permits 1 MiB of wire data, 512 events, 128 KiB per event, 16 text artifacts and 16 KiB of assembled reply text. An abort signal interrupts an outstanding read. Leaving the loop releases the transport. Cancel remote work separately using the exact task reference.

The [local verification commands](./guide.md#verify-locally) exercise a real service with a deterministic model alongside a controlled second peer. No hosted account is needed.
