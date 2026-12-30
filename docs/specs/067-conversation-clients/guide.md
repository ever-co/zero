# Connect a browser conversation

## Choose a host

An application can attach a store to any implementation of `ConversationTransport`. The built-in action transport sends one private JSON question to a fixed URL. The TypeScript application action and the Rust reading desk support that request. Leave `controls` empty on a send-only host. Enable each additional route only when deployed.

Use HTTPS on the application's own origin. Loopback HTTP works for development. The browser sends eligible same-origin cookies. Supply a function that reads the current anti-forgery token for each request. The transport rejects redirects, bounds response reads to 64 KiB, and exposes only display fields. A custom fetch implementation is trusted application code and must uphold the same routing and identity policy.

## Mount TypeScript actions

Import `createConversationEndpoint` from `@ever-zero/runtime`. Mount the returned request handler on the exact action URL and its enabled child routes. A host configured with action `ask` and URL `https://library.example/ask` has the following operations.

| POST route | Required grant | Body and effect |
|---|---|---|
| `/ask` | `ask` | A message queues one private delivery. The idempotency key names the operation. |
| `/ask/view` | `ask.view` | The original operation key selects a fresh read of the owner's delivery. The host never saves a preview as a mutation result. |
| `/ask/respond` | `ask.respond` | The operation key, visible interaction ID and one option ID or text answer must match a single open prompt. |
| `/ask/steer` | `ask.steer` | Optional. The operation key selects the opening question and a fresh retry key identifies this edit. |
| `/ask/cancel` | `ask.cancel` | The operation key selects a currently running turn. A provider must support interruption. A different operation sharing that turn prevents cancellation. |

Reuse the [conversation action](../059-agent-operations/application.md) configuration for authentication, CSRF, audit, journal admission, provider binding and invalidation. The endpoint also takes three callbacks.

- `receipts(actor, operation)` returns a copy of the ordered, private admission chain. Key storage by application, tenant, principal, binding and the original question's operation key. For controls, `actor.idempotencyKey` is the current control request's key.
- `continued(actor, operation, previous, next)` appends an additional provider delivery. Compare the latest stored receipt to `previous` atomically. Refuse a stale update. A native continuation retains its original receipt and needs no append.
- `invalidateControl(actor)` refreshes the host-selected views affected by cancellation, an amendment or a human response. Make it safe to repeat across workers.

Recheck membership in `authenticate` even for cached mutations. Resolve the session on the server. Keep each binding stable for that session's lifetime. Rotate it when the session, policy or provider changes. Keep the receipt chain and action ledger durable in a multi-worker service. The loopback example uses memory for a single process.

## Handle a pending turn

1. Save a random operation key in the signed-in user's private application state. Call `store.send(message, key)`. Use a single live store per thread. Render text with escaping. A preview replaces the previous preview and can change before settlement.
2. On `awaiting-input`, present the supplied prompt and choices. Send `store.respond({ interactionId, optionId })` or `store.respond({ interactionId, text })` for free text. Use a fresh idempotency key for each distinct decision. Sign-in and spending still require independent host verification.
3. `store.detach()` aborts observation. It cannot revoke an admitted turn. Resume by key with `store.resume(key)`. The client polls while running. The default interval is 750 ms. A host may choose 100 ms through 60 seconds. A missing operation may still be awaiting admission. A new read is safe. Never automatically resubmit a mutation after an uncertain response.
4. Offer `store.cancel()` only with a mounted, authorized cancellation route and a running, interruptible turn. Inspect the returned state. Cancellation may race a completed answer.
5. On sign-out or thread change, call `store.dispose()` and clear any saved operation key. A stale asynchronous result cannot overwrite the next store's state.

The shared store handles one active question at a time. It does not own the transcript, browser storage, user authentication or provider routing. Keep a private application page for history. Session providers can support additional operations that a particular browser host leaves disabled.

[Acceptance tasks](./tasks.md) · [Reading desk](../059-agent-operations/reading-desk.md) · [Private session input](../059-agent-operations/conversation-input.md)

## Mount Rust actions

Enable the Rust web crate's `conversation` feature and bind `ConversationAction::{Send, View, Respond, Cancel}` to the four POST routes above. The fixed grants are `ask`, `ask.view`, `ask.respond` and `ask.cancel`. Authenticate the principal and compare the origin, method and CSRF token before consuming the body. Enforce JSON media type and reject duplicate headers. Pass the action authorization, selected runtime, authenticated scope, fixed session name and bounded JSON body to `execute`. It rechecks admission and identity. Return successful JSON directly with `Cache-Control: private, no-store`. Use the returned error status without exposing diagnostics.

This configuration needs no SQLite dependency. Each native session preserves its own operation digests. `Runtime::receipt_for` maps an original operation to the current private receipt and ignores cleared turns. A completed answer is recovered from the same receipt. A changed question under the same key conflicts. A prompt accepts one decision and a late decision receives a conflict. After a response timeout, read the operation again to learn its state. For cross-worker mutation replay, mount a separate [action ledger](../059-agent-operations/portable-receipts.md).

The loopback example uses a synchronous listener. A concurrent host is required to interrupt a running generation over HTTP. The Rust worker test stops an active generation in a separate thread and verifies that a late response cannot replace the cancellation.

## Correct a running question

Enable [repeatable text steering](../074-turn-steering/guide.md) on the host. A client needs both `"view"` and `"steer"` in the action transport's controls. Show the operation only for a running view with `canSteer === true`, an installed store method and the user's grant. This flag indicates runtime readiness. The server decides permission for the combined text at submission.

```ts
const before = store.getSnapshot();
if (before.status === "running" && before.canSteer && store.steer) {
  const edit = crypto.randomUUID();
  await store.steer("Only upstairs.", edit);
}
```

- **TypeScript** · Set `steering: true` on `createConversationEndpoint`. The control requires `steer(turnId, message, options)` and the runtime's explicit record of which corrections belong to the initial delivery. A provider with only an active-turn policy cannot enable this action. The native store records corrections with the question in a single update. Keep the question's original receipt in the application journal. The endpoint waits for the revised answer.
- **Rust** · Mount `ConversationAction::Steer` separately. Give the worker access to the same storage and time limits. It acknowledges an accepted change with a current view. The browser continues to poll the operation if it is still running. Use a concurrent server. The synchronous example leaves this control unmounted.
- **Both** · A new edit requires its own idempotency key and `ask.steer` grant. Send only `{ operation, message }` in the JSON body. A reader cannot select a session or turn. The original operation stays in browser state across corrections, cancellation and reload. An edit key alone cannot read or interrupt the question. Detaching or losing the response leaves admitted work in place. Recover with `store.resume(before.operation)` before deciding whether a further edit is needed.

The Chromium fixture submits the same question and a correction through plain JavaScript, React, Vue, Svelte and Solid. It checks one original submission, one edit, two model attempts, a single transcript exchange, escaped output and reload by operation. Run `pnpm --filter @ever-zero/plugin-conversation-client run test:browser` against the built entry points.

## Attach files

Add `"upload"` to the transport's `controls` only when the server has enabled [private uploads](../058-portable-web/uploads.md) and the reader is permitted to use them. The control is optional on the store. Keep the same store for your current reader and dispose it on sign-out.

```ts
if (!store.upload) throw new Error("File input unavailable")
const operation = crypto.randomUUID()
await store.upload(question, Array.from(picker.files ?? []), operation)
picker.value = ""
```

Use ordinary `send` for text alone. For files the client generates a fresh multipart boundary and sends the CSRF token and key as headers. Send only authorized `File` values. If the connection breaks, call `resume(operation)` with the view control enabled. The store holds the operation and its projected result. It never writes selected files to browser storage. A server may return a private answer that quotes an excerpt. Treat that answer as untrusted text.

## Verify a browser build

Run `pnpm --filter @ever-zero/plugin-conversation-client run test:browser` after building the package and installing the matching Playwright Chromium headless shell. Five small application entry points live in the package's `test/browser` directory. They import the published JavaScript surfaces. Each build checks that the other view bindings stayed out of its bundle.

The loopback host supplies an HttpOnly cookie and a page-specific anti-forgery token. A browser submits the form and renders an answer containing literal markup. A fresh document restores the same answer using only the original operation key. The ordinary submission checks one posted question and one generation. Run the same exercise through your own deployed router and identity service before enabling hosted traffic.
