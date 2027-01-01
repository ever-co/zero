# Correct a private answer in progress

Use steering when a reader wants to refine one unfinished question. An ordinary send keeps its queue policy. A host must explicitly enable this feature for a **repeatable text generator**. Verify that every provider the host can select is safe to invoke again. Never enable it for a model that can perform a write, submit an approval or call a tool with side effects.

## Set a policy

Bind the generator and the permission rules to a stable version. Install the same version on every worker for that session. Derive the owner from the current authenticated request. Check the entire proposed message, including the opening question, before accepting each amendment. Check the effective permissions again at generation and release. A policy callback can run repeatedly and must be read-only.

```ts
import { makeNativeRuntime } from "@ever-zero/runtime-native";

const host = makeNativeRuntime(textAgent, {
  store,
  scope: () => authenticatedRequest.getStore()!.caller,
  steering: {
    id: "reader-v1",
    repeatable: true,
    authorize({ scope, sessionId, turnId, message }) {
      return grants.allowDraft(scope, sessionId, turnId, message);
    },
  },
});
```

Open the question in one request. The server saves the original receipt from `onAccepted` before offering the control. A second request can resume the same private session on another process and use that receipt as its target. Give each distinct edit a fresh operation key.

```ts
const session = await host.sessions.resumeSession(handle, sessionId);
const controls = session.conversation;
if (!controls.steer) throw new Error("Corrections unavailable");
const result = await controls.steer(originalReceipt, "Only fiction.", {
  idempotencyKey: editKey,
  onAccepted: receipt => journal.save(editKey, receipt),
  signal: readerSignal,
});
```

The promise waits for settlement. Detaching the reader after admission leaves the edit in force. Save the receipt in private storage and use `progress` or `recover` on reconnect. An application that explicitly means *the active turn at admission* can send with `policy: "steer"` and an idempotency key. Prefer the named target for a control displayed against a particular question. A stale target or an idle session rejects a new edit.

## Use the Rust host

```rust
use ever_zero_agent::Runtime;

let host = Runtime::new(text_provider, store)
    .with_steering("reader-v1", move |ctx| {
        grants.allow_draft(ctx.scope, ctx.session, ctx.turn_id, ctx.message)
    })?;

// One request calls send_recorded and journals its receipt.
// Another authenticated request can now submit an edit to the same store.
let receipt = host.steer(&scope, session, original_receipt, "Only fiction.", edit_key)?;
let progress = host.progress(&scope, session, &receipt, None)?;
let reply = host.recover(&scope, session, &receipt)?;
```

Rust returns the admission receipt immediately. Recovery can still be empty while processing. Resolve an operation using `receipt_for` and inspect a retained turn using `delivery_receipts`. A Rust provider can implement `generate_revisable` and check the supplied callback between chunks to stop work early. Otherwise it finishes the attempt and the host discards any superseded result. Set provider deadlines on the host.

## Settlement and limits

- Only the original worker generates. A conditional store update chooses between a correction and a finished answer. A losing writer cannot publish an obsolete draft. An accepted edit joins the question with a newline. Four edits and 8,192 UTF-8 bytes including separators are the upper bounds. A smaller host limit still applies. Increasing the general message limit cannot bypass this ceiling for opening questions or edits.
- The TypeScript host polls for changes, signals cancellation to the provider and uses one deadline across attempts. An interrupted attempt can continue on a remote service. Allow for up to five billable calls, even if the user sees one answer. A provider with its own steering implementation can use different scheduling rules. Check [concurrency behavior](../059-agent-operations/concurrency.md) at the binding.
- Text appears only after settlement. Every admitted delivery retains its own receipt. The transcript holds one exchange, including the joined question. Use the original turn ID to cancel. A disconnected worker leaves a reservation that requires reconciliation. Never automatically regenerate work after a crash.
- An identical retry can recover the same receipt. A different edit, target or operation with a used key conflicts. A concurrent update can require another read. Preserve the original target and key if the same edit is still intended. Clearing the conversation drops recoverable content and retains key reservations.
- Native streaming previews, interaction policies and TypeScript composition are incompatible with this option. File turns use the ordinary path and reject corrections. Authenticate each request separately. Keep receipts, keys, messages and permission decisions out of public pages and shared caches.
- Drain older workers before enabling the feature. Both hosts exercise the [same cases](./cases-v1.json) with their own stores. Their private conversation databases have separate formats.

A browser can [amend the same question](../067-conversation-clients/guide.md#correct-a-running-question) by its application operation key. Keep the original and amendment receipts on the server.

## Verify the deployment

Run two isolated workers with a shared store, a test principal and a metered text model. Start one long answer, then amend it from the other worker before settlement. Compare the two delivery receipts, one transcript exchange and provider usage. Repeat with cancellation and access revocation. Check actual provider stop times and billed tokens before choosing a quota. Local tests use deterministic models and cannot establish remote billing behavior.
