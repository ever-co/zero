# Committed session events

A host can react to an approved turn, update a private inbox or refresh a report after a conversation changes. A [current view](./views.md) is sufficient to paint the latest screen. Use an opt-in journal when each intermediate transition matters, including a question opened and answered before the next read.

## Requirements

- **FR-014. Capture committed transitions.** Enrol a new session explicitly. Append only during its successful conditional write. A failed append must roll back the session change. Replaying a receipt, losing a race and persisting a partial preview produce no duplicate event. Reject writes that would bypass an enrolled journal. Ordinary sessions retain their existing contract.
- **FR-015. Read private history.** Resolve a verified application, tenant, principal and session. Read up to 100 events after a sequence number, in order, from one snapshot. Reject a gap, future cursor, expired session or absent journal. Never return message or attachment data, prompts, model output, caller identifiers, provider errors or raw receipts. Closing records the end of the session. A separately authorized worker can finish processing the metadata until expiry.
- **FR-016. Deliver to a named hook.** Require live authority to inspect and consume events. Claim one sequence using a conditional record with a bounded lease. A hook returns an explicit acceptance or asks to retry. Check authority again before invoking it and before committing its cursor. Keep the delivery key stable across attempts and worker languages. Hold no transaction across application callbacks. A hook error cannot alter an accepted turn. A later worker may retry unfinished work. The destination must deduplicate its effects.

## Event contract

Sequence numbers start at one per enrolled session. Each entry has a sequence, session revision, kind and a one-based turn position for turn or input events. Several events can share a revision. Revisions without a transition need no event. A turn position remains stable after history compaction.

| Transition | Ordered event kinds |
|---|---|
| Open an enrolled session | `session.opened` |
| Reserve a new turn | `turn.accepted`, followed by `input.requested` if waiting |
| Leave a pending interaction | `input.closed`, followed by `turn.cancelled` if cancelled |
| Accept a correction during generation | `turn.steered` |
| Finish work | One of `turn.completed`, `turn.cancelled`, `turn.failed` |
| Discard at least one retained turn | `history.pruned` |
| Close a session | Close pending input and cancel active work first, then `session.closed` |

The stream covers committed session state. Tool calls, model attempts, partial text and diagnostics have separate lifetimes. Hooks receive no implicit right to call a tool or post a message.

## Connect a subscriber

Select `0 integrations plan host/session/journal --host typescript --local` for the local writer or use `--host rust` with the same ID. Open a new session through this store and pass it to the native runtime. All workers that write this session must use the journal. Ordinary shared sessions continue to use their existing store. They have no event history to replay. A normal writer cannot bypass an enrolled session's journal, and a journaled worker rejects an ordinary session. Keep the database private. Enrolment and subscription are separate choices.

Use `host/session/hooks` to poll once per invocation. In this example the application supplies an authenticated scope, a current permission check, a private database connection for [conditional records](../073-session-records/guide.md) and a scoped [queue](../061-portable-queues/spec.md). Only forward an approved reference. The page renderer still decides which data can be public.

```ts
import { bindSessionHook, journaledSqliteSessionStore } from "@ever-zero/runtime-native";
import { sqliteRecords } from "@ever-zero/runtime-native/records";

const source = await journaledSqliteSessionStore(path);
const poll = bindSessionHook({
  scope, sessionId, name: "refresh", source,
  records: sqliteRecords(db, "subscribers"),
  authorize: (owner, id, name) => permits(owner, id, name),
  async handle(event, key) {
    if (event.kind === "turn.completed") {
      await queue.publish({ kind: "rebake", ref: "page:catalog", key });
    }
    return "ack";
  },
});
const result = await poll();
```

A Rust worker can take over the same subscription. Use feature `sqlite` for these stores. The hook itself works with a host event source and record implementation without enabling SQLite. Here the host checks the same grant and `publish_once` confirms durable acceptance of a job or its prior receipt.

```rust
use ever_zero_agent::{
    SqliteStore,
    events::{EventKind, HookDecision, SessionHook},
    records::SqliteRecords,
};

let source = SqliteStore::open_journaled(path)?;
let mut records = SqliteRecords::new(connection, "subscribers")?;
let hook = SessionHook { scope: &scope, session: session_id, name: "refresh" };
let result = hook.poll(
    &source,
    &mut records,
    |h| permits(h.scope, h.session, h.name),
    |event, key| {
        if event.kind == EventKind::TurnCompleted && !publish_once("rebake", "page:catalog", key) {
            return HookDecision::Retry;
        }
        HookDecision::Ack
    },
)?;
```

Continue on `ack`, back off on `retry` or `busy`, and wait for new work on `idle`. A thrown TypeScript handler error requests a retry. A failed authorization, a broken checkpoint or a lost claim stops this poll with an error. Recheck access and store health before starting again. Work interrupted by a crash becomes eligible after 30 seconds. A late worker cannot overwrite another worker's acknowledgement. If an effect succeeds before a crash, the next worker can repeat it. Pass the stable key to the destination and retain its receipt for the full retry window. Enqueue long jobs instead of holding a claim while they run.

## Bring a different source

Choose `host/session/event-source`. Implement `SessionEventSource.readEvents(scope, sessionId, after, limit)` or `SessionEventSource::read_events`. A TypeScript hook also accepts an asynchronous reader. Return `events`, the last returned sequence as `cursor` (or `after` for an empty page), and the last committed sequence as `tail`. Begin at zero and pass the previous cursor for the next page. Use limits from 1 through 100. The subscriber requests one entry and verifies the same entry before invocation and acknowledgement.

Authorize any direct reads in the host. A scope identifies a record and cannot prove identity or permission. Set a finite session lifetime and enforce retention for the private file, backups and checkpoint store. Expiry prevents reads and does not erase stored rows. Closing a session lets authorized consumers finish before expiry. Treat even the event timing and number of interactions as private. Never reuse the same session identity for a new conversation or the same subscriber name for an unrelated destination.

## Shared delivery format

Use one [shared session address](../062-rust-agent/shared-sessions.md) and one records namespace across workers. The name matches `[a-z][a-z0-9_.-]{0,63}`. Changing it starts another subscription at zero. The subscription digest is SHA-256 over ASCII `session-hook-v1`, one zero byte, the raw 32-byte session address and the ASCII name. Prefix its lowercase hex form with `session-hook:v1:` for the record key. The value holds the acknowledged sequence, lease deadline in Unix milliseconds (zero after release) and a 32-character lowercase hex claim token separated by colons. Replace it conditionally by record version. Keep worker clocks synchronized.

The delivery key is lowercase hex SHA-256 of the raw subscription digest followed by the unsigned 64-bit big-endian event sequence. It identifies an effect and grants no access. Each subscriber has its own cursor. Skipping an event still requires acknowledging it.

## Verification plan

Exercise each transition locally. Inject an append failure and verify the original revision still wins. Race two writers and verify replay. Run a TypeScript producer and a Rust consumer, switch roles and compare the same sequences and stable delivery IDs. Simulate a process exit between a private effect and acknowledgement. Test an independent subscriber, an expired lease, a revoked handler and another principal with the same session ID.

## Request a follow-up

**FR-017.** A named hook can propose a text turn after a successful completion. The host must authorize the proposal separately from receiving the event. The session, scope, hook name and sequence must match that delivery's key. Only the exact retained, completed turn at the same revision qualifies. The host supplies a fixed last permitted turn number (1 through 100 including all human and automated turns, also counting pruned history). Never derive it from a moving cursor. A host should choose the smallest limit that meets the task.

Use the same conditional reservation as an ordinary message. If another turn, clear, close, compaction or another hook got there first, skip the follow-up. A competing write during reservation may require a retry from the original occurrence. A retry cannot reserve a second turn. Do not retry with an unconditional send. Keep the automated origin in the message shown to the model, approval policy and transcript. Treat the label as display text. A person can paste the same text.

The ordinary approval, model, tools, usage limits and cancellation rules still apply. The model cannot select the subscriber, issue the grant or increase the limit. A new approval must be answered separately. No hook receives implicit authority from a prior approval. A lost acknowledgement after admission must not repeat the model call, create another approval or prevent a human from sending a new message.

For a two-turn check, let a person submit the first turn and reserve position two at most once. Use a host-owned `check` subscriber and a conversation handle bound to the same identity. The grant to start a new turn is separate from the grant to receive events. Both examples use synchronous, current write authorization.

```ts
// Inside the "check" subscriber's async handler
async function handle(event: SessionEvent, deliveryKey: string): Promise<"ack"> {
  if (event.kind === "turn.completed" && event.turn === 1) {
    await conversation.continueAfter({
      event, deliveryKey, name: "check", throughTurn: 2,
      message: "Verify the index entries against the approved catalog.",
      authorize: (owner, id, name) => mayStartTurn(owner, id, name),
    });
  }
  return "ack";
}
```

```rust
use ever_zero_agent::events::{EventKind, FollowUp, HookDecision};

let result = hook.poll(&source, &mut records, may_read_events, |event, key| {
    if event.kind == EventKind::TurnCompleted && event.turn == Some(1) {
        let request = FollowUp {
            event, delivery_key: key, through_turn: 2,
            message: "Verify the index entries against the approved catalog.",
        };
        if runtime.continue_after(&hook, request, || may_start_turn(&hook)).is_err() {
            return HookDecision::Retry;
        }
    }
    HookDecision::Ack
})?;
```

A successful call returns a normal reply, possibly waiting for input. A superseded or over-budget proposal yields `undefined` or `Ok(None)`. Acknowledging a skipped proposal is safe. Observe a previously admitted turn through the private session view. Do not expect a repeated proposal to return the prior answer. Monitor retries and stop polling on persistent failure.

The label and message together must fit the normal input limit. The internal reservation hash covers byte `0xff`, ASCII `follow-up-v1:` and the lowercase delivery key. The prefix keeps this key separate from ordinary UTF-8 request keys. Use the exact completion event and key supplied together by a trusted handler. They correlate work across workers. They are neither an identity proof nor signed claims. Never accept these fields or write permission from browser input, model output or a remote tool.

## Use a service callback

**FR-018.** A service provider can request the same bounded follow-up in its own lifecycle. Keep provider imports in a separate adapter and bind the callback in the selected application. Forward only a fixed, host-reviewed message after an authenticated, successful root turn on an approved channel. Require a live host decision on the session, principal and turn. Reject missing or ambiguous identity, mixed participants, child or scheduled work, changed turns and invalid limits. Expose no prompt, reply, channel metadata or credentials to the decision. A denied or broken optional check must leave the completed answer intact.

The service owns settlement and later admission. A proposal can be dropped, including when a person speaks first. Never substitute a separate message send after losing a proposal. This binding provides no durable subscription cursor. Choose a journaled worker for recoverable delivery.

For the optional Eve provider use `0 integrations plan host/session/service-follow-up --host typescript`. Install the selected channel in the service project. In a file under `agent/hooks/`, pass the actual channel definition and an authorization function from the application.

```ts
import { followUpHook } from "@ever-zero/plugin-runtime-eve/hooks";
import channel from "../channels/eve.js";
import { mayVerifyIndex } from "../permissions.js";

export default followUpHook({
  channel, authenticator: "host", throughTurn: 2,
  message: "Verify the index entries against the approved catalog.",
  authorize: (request, signal) => mayVerifyIndex(request, signal),
});
```

The check receives a session ID, user principal, one-based turn and optional issuer and subject. Bind the tenant and application in the host and verify the current user against that session. Never grant by a display name. The adapter limits the permission check to five seconds and ignores a late grant. Use a short read-only check that respects cancellation. Missing or changed initiators, other participants steering the turn and predecessor sessions are ineligible.

Run `pnpm --filter @ever-zero-example/agent-loopback start` after building the workspace dependencies. This [local service check](../../integrations/runtime-eve.md#optional-completion-hook) runs one allowed and one denied reader with a deterministic model. Both readers can continue manually. Verify routing and permissions separately in each deployment.
