# Continue the same session in either native host

An application may keep its private conversation journal on a filesystem shared by trusted TypeScript and Rust workers on one machine. Choose the shared adapter explicitly. Each process can change its generator or restart independently. A completed delivery retains its original receipt and answer. A waiting question can continue under the issuing policy. A new process never infers permission to rerun an active delivery.

## Runtime contract

- **FR-020.** Use the same SQLite key, revision, receipt, progress cursor, application identity and expiry in both languages. Reserve the next revision in one conditional SQL statement. Never hold a transaction across a network call, generation or human decision. An unavailable or unsupported record cannot be treated as an empty session.
- **FR-021.** Compare original messages, ordered file contents, answer fingerprints and amendments using identical rules. An identical request returns the prior receipt without inference. Changed input conflicts. Keep cleared receipt positions and consumed keys while discarding content. Close and expiry make the session unavailable on both workers.
- **FR-022.** Preserve pending input and its deadline, policy version, attachment evidence and stable IDs. The receiving host must bind the same policy and validate the decision locally. Require independent sign-in or budget verification. Re-read the current revision after validation. If the other worker cancels or answers first, no second provider runs. Treat untrusted evidence only as data.
- **FR-023.** Preserve in-flight state across restarts. A reader can see provisional text and interrupt a running receipt. Never promote a preview to an answer. Compare the stored revision before every write and reject an obsolete worker. Keep the existing rules for repeatable [corrections](../074-turn-steering/guide.md).
- **FR-024.** Read and write only the supported record version. Refuse malformed, out-of-range and unrecognized encodings before mutation. Keep database contents, scope, keys and error payloads out of public responses. Test both directions across a real process boundary.

## Bind a private journal

Use the same absolute filename outside the facts directory and serve only authenticated requests. Keep the parent directory and every database sidecar private. Bind the scope from the current authorized call on each host. Choose model and tool grants independently. Both applications must agree on who is allowed to continue each policy version.

```ts
import { makeNativeRuntime, sharedSqliteSessionStore } from "@ever-zero/runtime-native"

const store = await sharedSqliteSessionStore(databasePath)
const runtime = makeNativeRuntime(agent, { store, scope: authenticatedScope, interactions: review })
const { conversation } = await runtime.sessions.resumeSession({ kind: "in-process" }, sessionId)
const view = await conversation.inspect?.(undefined, { observe: receipt })
```

```rust
use ever_zero_agent::{Runtime, SqliteStore};

let store = SqliteStore::open_shared(database_path)?;
let runtime = Runtime::new(agent, store).with_interactions("review-v1", 60_000, review)?;
let snapshot = runtime.view(&scope, session_id)?;
let turn = snapshot.by_receipt(receipt);
```

Use the optional Rust `sqlite` feature. A host creating a conversation uses `openSession` or `Runtime::open` once. The stored lifetime controls every subsequent read. TypeScript creates expiring sessions by default. Rust's `with_lifetime` is optional. Agree on a lifetime before accepting new work. The journal accepts up to 100 turns, 8,192 UTF-8 bytes per message and 16,384 per reply. A TypeScript host may set stricter limits. Larger values fail at startup. Verify the receiving model's capabilities before allowing continuations.

Use `0 integrations plan host/session/shared-sqlite --host rust --local` or select `--host typescript` to check the required binding offline. The plan opens no files.

## Storage and upgrade boundaries

Use the existing Rust v1 table `ever_zero_agent_sessions_v1` with a binary scoped address, a positive revision and a JSON byte record. The address uses SHA-256 over length-prefixed UTF-8 application, tenant, principal and session fields. Lengths use eight big-endian bytes. The progress binding appends the receipt to that binary address before hashing. Files use the ordered filename, media type and original bytes with the same length framing. Answer identity includes the framed interaction ID, a one-byte text or option discriminator and the value. Validate each serialized record against the v1 layout before participating. This encoding supplies stable keys and concurrency control. The database and all writers must be trusted.

The ordinary TypeScript `sqliteSessionStore` keeps its own table. Selecting this adapter does not move that history. Never create an empty replacement on a failed lookup. Keep using the originating adapter for its existing sessions or transfer a [reviewed excerpt](../059-agent-operations/transfer.md) into a different session. Service-owned workflows keep their provider's storage and routing. A shared record cannot resume an external workflow engine.

Before admitting a second host, drain older writers, take and validate a [backup](../059-agent-operations/maintenance.md), rehearse against a private copy and compare terminal receipts. Preserve the same scope and explicit policy IDs. Test restored approvals, clears, cancellations and stale writes. Use local filesystems with reliable SQLite locks. Distributed replicas require an equivalent store with atomic conditional writes and independent verification of its consistency.

## Release tests

Run the native package tests and the Rust `shared_sessions` integration test, including its ignored cross-process scenarios with Node available. The [handoff fixture](./shared-sessions-v1.json) contains synthetic messages only. The worker must read records actually written by the opposite host, retain IDs through recovery and produce new commits that the first worker can read. A test that translates both records inside one process cannot establish this property.

## Optional event history

Choose [journaled sessions](../059-agent-operations/session-events.md) at creation to retain committed transitions and process them from either host. Deploy journal-aware writers for that session. Existing ordinary sessions keep using the shared store without event history.
