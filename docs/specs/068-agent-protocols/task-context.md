# Continue a private remote conversation

**068 FR-009.** A remote conversation can contain multiple tasks. Applications need a way to ask a new question in that conversation and find the current task after a restart. Starting a new task, answering an outstanding request and listing tasks have distinct permissions.

## Requirements

1. Enable the operations through an optional host callback. Reuse an existing task handle bound to the exact endpoint, application, tenant, principal and remote context. Never accept a raw context ID from a form. Recheck access to the anchor task at dispatch and before disclosure. A provider with task-only access remains usable.
2. Follow up by sending a new message with the existing context and a fresh message ID. Do not send a previous task ID as the target. Require a different task ID and the original context in the result. Preserve the existing operation for answering a question on the same task. The receiving host arbitrates concurrent work.
3. Allow the application to request immediate acknowledgement on an ordinary start or follow-up. Persist the returned handle before observing longer work. Treat an interrupted or ambiguous submission as uncertain. Never fall back to another send.
4. Use [A2A 1.0 context-scoped listing](https://a2a-protocol.org/latest/specification/) with a finite page size, optional status and no history or artifacts. Return handles and states only. Keep the opaque continuation token inside the adapter. Bind each continuation to the same context and filter. Each page reacquires a credential and checks current read access to every returned task. Reject the entire page on a malformed result, duplicate task, changed actor, foreign context or invalid cursor.

## Acceptance

- Exercise an existing context through two tasks, a page boundary and a fresh worker. Verify the first page contains no answer text or raw cursor. Decline access to a row or later page and confirm no unauthorized results reach the application.
- Exercise nonblocking admission and a follow-up on an installed loopback service. Check the relationship between the new and original handles, the continuation and the independent final reads.

## Choose the operation

| Intent | Call | Permission |
|---|---|---|
| Start a conversation | `peer.request({ action: "start", messageId, text })` | Start |
| Answer a pending question | `peer.request({ action: "answer", task, messageId, text })` | Answer on that task |
| Create a different task in the conversation | `peer.context.follow({ task, messageId, text })` | Start, read the anchor and allow a follow-up |
| List task states in the conversation | `peer.context.list({ task, pageSize: 10 })` | List the conversation, read the anchor and every returned task |

Use the [private task client](./guide.md#assign-a-private-task). Resolve a saved reference from the authenticated owner's private store. The `allowContext` callback checks the same caller and the actual conversation. For a follow-up it also receives the submitted message and intent ID. A separate read grant is required before returning the new task.

```ts
const peer = await connectTaskPeer({
  endpoint, authorize,
  async allowContext(endpoint, request, signal) {
    const actor = await identity.current(signal);
    return grants.allowConversation(actor, endpoint, request, signal);
  },
});
if (!peer.context) throw new Error("Conversation access is disabled");

const recent = await peer.context.list({ task: saved, status: "completed", pageSize: 10 });
showTaskStates(recent.tasks);
if (recent.next) offerMore(recent.next);
```

The example assumes host implementations of the grant checks and the presentation callbacks. Keep the continuation on the server. It fetches one more page with fresh authorization. The default page size is 20 and the allowed range is 1 through 100. A chain stops after at most 100 continuations. A page is limited to 128 KiB. Reduce the size for providers with large records. Entries contain only `ref` and `status`. Use a separate `get` for answer text. Restart at the first page after changing workers. Treat listing as a live view whose ordering can change between reads.

## Queue a new question

```ts
const next = await peer.context.follow({
  task: saved, messageId, text, returnImmediately: true,
});
await privateStore.record(actorKey, next.ref);
```

The application assigns the message ID and journals the intent before dispatch. A fast worker may already have finished. Otherwise use a [subscription](./task-stream.md) or an independent read with the returned handle. The same `returnImmediately` option works on a single-response `start` request. Omit it for a streaming message. If a conversation is busy, read its outstanding task. Never treat a failed or uncertain follow-up as permission to create another conversation.

Run the [loopback exercise](./guide.md#verify-locally) to check two independent answers in one conversation and page through their states on a fresh client.
