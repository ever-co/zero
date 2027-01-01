# Private application data

An application can display a report's progress while a model is working, replace a status card and retain an ordered timeline for reconnecting readers. [Conversation events](./session-events.md) record lifecycle transitions. This separate feed holds values the application deliberately accepts. It never writes prompts, triggers a turn, enters model history or causes a session hook to call itself.

## Contract

- **FR-019. Bind a feed.** The server binds a verified session and a named kind to private [conditional records](../073-session-records/guide.md). Choose a whole session or a retained turn by its opening receipt. A correction cannot claim its own turn. Check the current grant for reads and writes separately. Reject a closed or expired session and an unknown or pruned turn. Session-wide values have the lifetime of the session, including across conversational clears. Put information related to a particular exchange on that turn.
- **FR-020. Publish application data.** Only a host can select the kind and its schema. Validate every value on write and every retained value on read. Admit a sequence by conditional write and remember an operation key across workers. An identical retry recovers its sequence. Mismatched reuse fails. An optional item ID replaces its earlier value in the projection. An optional expected sequence on that ID prevents a stale worker from overwriting newer progress. Anonymous entries append independently.
- **FR-021. Read projections.** Return an ordered page after a cursor, the latest item for an ID, or the current set of items sorted by their last update. A missing item differs from JSON null. No projection may contain internal keys or caller data added by the host. A retry or failed admission cannot create a gap. A TypeScript or Rust worker must be able to take over without translating storage.

## Portable profile

The name and optional ID match `[a-z][a-z0-9_.-]{0,63}`. The private operation key is nonblank UTF-8 up to 256 bytes. One kind in one scope holds at most 128 accepted events. A page contains 1 to 100 events unless fewer remain. Sequence 1 follows cursor 0. For a named item use expected sequence 0 to require absence. An omitted expected sequence permits an unconditional update. The original expected sequence is part of the idempotent request.

Use JSON values with well-formed Unicode, finite numbers in the safe integer range, at most 12 levels below the root and a budget of 8,192 units. Count strings by UTF-8 bytes plus two, numbers as 24, booleans as five and null as four. Containers cost two, plus one per member, plus key bytes and three per object member, plus the cost of the values. The host can impose a narrower schema. A change to a kind's incompatible schema requires a new name. Never interpret a value as markup, executable code or a grant.

The record key is `session-data:v1:` followed by lowercase hex SHA-256 of ASCII `session-data-v1`, one zero byte, the raw shared 32-byte session address, the kind, one zero byte and the UTF-8 opening receipt or empty for a session. Store the JSON pair `[digest, rows]`. Each row is `[operationDigest, idOrNull, expectedOrNull, value]`. The operation digest is lowercase hex SHA-256 of ASCII `session-data-op-v1`, one zero byte, the raw feed digest and the private operation key. Array order defines the sequence. Never remove individual rows to free space. Expire the entire record with its session.

## Verification plan

Alternate hosts on a real file during paused work. Exercise create-only publication, lost acknowledgement, stale writers, independent readers, turn retention, replay, capacity and a revoked grant. Verify a report update while a model call is still running, and confirm the model and hook journal never receive application data.

## Provider projections

**FR-022.** A TypeScript application can depend on an `ApplicationDataReader` with `items()` and `latest(id?)`. Expose the same JSON checks and permission shape across readers. A service adapter may use its own timeline and reconcile updates by ID. Require caller-bound sessions and a live read grant. Reject unrecognized handles, another owner, ended sessions and turn IDs outside the selected conversation. Never return model, tool, trace or delivery metadata through the application reader.

A service project can choose an authenticated completion hook. It projects only approved application values, validates the schema and supplies the provider's explicit session or turn scope. Reject mixed participants, child work, failures and denied or late grants. A projected value is visible under the service's own channel and retention rules. Use the independent native feed for conditional publication, history pages, private operation receipts or a separate access boundary.

## Publish from two native workers

Bind the feed on the server. In this example the application owns a private conditional record store, a synchronous grant check called `mayAccess` and a validator called `isReport`. The validator accepts a JSON object with one field, a nonnegative integer named `checked`. Both callbacks must return a boolean. Check the current application, tenant, principal, session, kind, requested turn and action. Never derive a grant from the value itself.

```ts
const data = session.conversation.data({
  records, kind: "report", turnId: openingReceipt,
  authorize: mayAccess, validate: isReport,
});
const published = await data.emit({
  key: "step-1", id: "index", expected: 0, value: { checked: 1 },
});
const page = await data.read(0, 25);
const card = await data.latest("index");
```

With a native session, use the opening receipt from the original submission or the active turn ID from `conversation.transcript()`. Omit `turnId` for session-wide state. A separate TypeScript session host can bind `bindSessionData({ scope, sessionId, available }, options)` from `@ever-zero/runtime-native`. Its `available(turnId)` must enforce live ownership, expiry and retention on every access.

For a Rust worker enable `session-data` on `ever-zero-agent`. Use the same verified scope, record namespace, session ID and opening receipt. Here `may_access` accepts a `Target` and `Access::Read` or `Access::Write`. The validator takes a borrowed JSON value. The runtime implements `data::DataSource`. A host can supply its own implementation.

```rust
use ever_zero_agent::data::{SessionData, Target};
use serde_json::json;

let target = Target {
    scope: &user, session: "loan", kind: "report",
    turn: Some(opening_receipt),
};
let mut feed = SessionData::bind(&runtime, target, &mut records, &may_access, &is_report)?;
let first = feed.emit("step-1", Some("index"), Some(0), json!({"checked": 1}))?;
assert!(first.replayed);
feed.emit("step-2", Some("index"), Some(first.sequence), json!({"checked": 2}))?;
let card = feed.latest(Some("index"))?;
```

The example assumes the TypeScript write committed in session `loan`. If acknowledgement was lost, retry the same operation and use the returned sequence whether or not the request was replayed. A new operation can require the current sequence of that particular item. Other items may have advanced the feed in the meantime. On a conflict, read the current card and decide whether the proposed change is still appropriate. Never retry a stale edit as an unconditional write.

For shared storage, use the shared session store with the same private SQLite records namespace on both sides. Memory implementations are process-local. The feed and session are separate records. A concurrent revocation can deny a receipt after the write commits. Recheck access before retrying. Never recycle session IDs within a scope. The host must expire stored values and backups according to its retention policy. Closing the session or pruning a turn stops access through these bindings and does not erase the underlying bytes.

A [private browser action](../067-conversation-clients/cards.md) can render one turn-bound card on both web hosts without sending the rest of the feed to a browser.

## Show progress from a service

Choose `0 integrations plan host/session/service-data --host typescript` for the optional Eve provider. Export a reviewed callback in the provider project's `agent/hooks` directory. The host supplies the channel, policy and schema.

```ts
import { sessionDataHook } from "@ever-zero/plugin-runtime-eve/hooks";

export default sessionDataHook({
  channel, authenticator: "host", kind: "report", id: "index", scope: "session",
  authorize: (request, signal) => canPublishReport(request, signal),
  project: ({ turn }) => ({ checked: turn }),
  validate: isReport,
});
```

The callback receives a session ID, principal, optional issuer and subject, and a one-based turn number. It runs only for an authenticated, successful root turn with one consistent participant. A denied grant, a five-second timeout, an invalid value or an undefined projection skips publication. Store only values suitable for everyone authorized to inspect the service timeline. A local reader policy cannot restrict another client with direct access to that timeline.

Read through the [caller-bound runtime](./caller-identity.md) that opened or resumed the session.

```ts
const reader = runtime.applicationData(session, {
  kind: "report", authorize: mayAccess, validate: isReport,
});
const card = await reader.latest("index");
```

A turn-specific reader must name a retained service turn. Session-wide readers exclude turn data. Task and change records are excluded before replacement by ID. A reader accepts up to 128 current items and preserves anonymous items, including JSON null. It returns the most recently updated item when no ID is supplied. `items()` and `latest()` return fresh values. Service delivery, replay, history and retention follow the provider. The service binding offers no conditional write or native sequence.

Run `0 integrations plan host/session/data --host rust` or select `--host typescript` for the native bindings. The Rust `events` suite with `sqlite,session-data` and `--include-ignored` runs the two-process check after the TypeScript packages are built. Run `pnpm --filter @ever-zero-example/agent-loopback start` for the service example. The example uses a deterministic local model.
