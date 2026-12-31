# Store private session records

Use a conversation provider for ordinary sends, questions and replies. Use conditional records when implementing a storage adapter or embedding a runtime with its own event format. Both native hosts can operate on the same [SQLite layout](./rows.md). Keep independent applications and incompatible event formats in separate scopes.

## Choose the storage lifetime

Choose `host/records/memory` for one process and `host/records/sqlite` for restart recovery. Both native hosts also accept an application-provided store. A private instance is one namespace. Keep it alive across reads and across any service handle replacements that require replay. Create a separate instance for each independent tenant. A new instance starts empty.

For an in-process TypeScript agent, select the store without opening a database.

```ts
import { createSelectionCache } from "@ever-zero/runtime-native";
import { memoryRecords } from "@ever-zero/runtime-native/records";

const records = memoryRecords({ maxBytes: 4 * 1024 * 1024, maxRecords: 500 });
const inputs = createSelectionCache(records, "library.v2");
```

The Rust implementation of `Records` is available in the default build. Enable `catalog` to bind [dynamic selection](../063-turn-composition/selection.md) to it.

```rust
use ever_zero_agent::records::{MemoryRecords, RecordError};

fn inputs() -> Result<MemoryRecords, RecordError> {
    MemoryRecords::new(4 * 1024 * 1024, 500)
}
```

The defaults are 64 MiB of UTF-8 keys and values and 10,000 live records. Configure 1 to 2,147,483,647 bytes and 1 to 10,000 entries. These limits exclude versions, runtime overhead and temporary copies. Each successful operation must fit at its position in the batch. If a batch exceeds either limit, the store rejects it without publishing any changes. Release expired entries explicitly under the host's retention policy. A lost process loses its receipts, so choose durable storage when a retry can repeat an external effect.

## Conditional writes

The host opens the database and supplies the authorized namespace. Keep that namespace stable through upgrades. Do not select it from a message or URL parameter. For example, an indexing worker can attempt two inserts together.

```ts
import type { DatabaseSync } from "node:sqlite";
import { sqliteRecords } from "@ever-zero/runtime-native/records";

export async function publish(db: DatabaseSync) {
  const store = sqliteRecords(db, "library.editorial.v1");
  const results = await store.casMany([
    { key: "pages:1", expectedVersion: null, value: "published" },
    { key: "pages:2", expectedVersion: null, value: "pending" },
  ]);
  if (!results[0]!.ok) return store.get("pages:1");
  return { value: "published", version: results[0]!.version };
}
```

A successful update returns a new opaque version. Save it with the record. To replace a record, supply that exact token. If another worker won, read the current value and decide whether the change is still appropriate. A conflict on the first insert leaves the second eligible to succeed. Use a single record or a different transactional interface for a business invariant spanning multiple records.

A Rust worker can update the second key in the same scope. The native `Records` trait supports other stores. Enable the `sqlite` feature and pass an owned connection to `SqliteRecords::new(connection, "library.editorial.v1")` for the shared layout.

```rust
use ever_zero_agent::records::{Records, RecordError, Write, Written};

fn advance(store: &mut impl Records) -> Result<Written, RecordError> {
    let Some(previous) = store.get("pages:2")? else {
        return Ok(Written::Conflict);
    };
    if previous.value != "pending" {
        return Ok(Written::Conflict);
    }
    store.put(Write {
        key: "pages:2", expected: Some(&previous.version), value: "published",
    })
}
```

A literal prefix never treats underscores or percent signs as wildcards. Lists are ordered by UTF-8 bytes and limited to 10,000 keys. A prefix removal requires a nonempty prefix. Access to the connection is trusted, so any worker with file access can reach other scopes. Use separate databases and OS permissions when tenants require physical separation.

## Embed a runtime

The optional Eve provider exposes `@ever-zero/plugin-runtime-eve/embedded` for SDK 1.32 or later. This entry isolates the experimental browser and storage APIs. The application supplies a model, reviewed tools and a storage choice. On a server, pass a dedicated `sqliteRecords` store or another implementation of the same operations. A database connection belongs to its host. Close the agent before closing the database.

```ts
import { embeddedAgent } from "@ever-zero/plugin-runtime-eve/embedded";

const agent = embeddedAgent(
  { model, instructions: "Answer from the public index." },
  { records: store },
);
try {
  const result = await agent.run("When is the library open?", {
    sessionId: authorizedSessionId,
    deliveryId: stableOperationId,
  });
  render(result);
} finally {
  await agent.close();
}
```

The example assumes the host has resolved `model`, `store`, the two identifiers and a safe renderer. Persist an operation ID before a send. Reuse it only for the same authorized request. The adapter can use batched writes or `singleWrites: true` for individual writes. If you replace the store, run the provider's public `verifySessionStorage` against a disposable namespace. Its checks exercise insert and update races and removal. Plan backups, private attachment storage, wake processing and worker notifications separately. Keep the underlying database on a lock-capable filesystem.

## Run locally in a browser

Pass `{ local: "memory" }` for one lifetime or `{ local: "indexeddb", name: "public-reader-v1" }` for storage across reloads. Bind a browser-safe model or an authenticated server proxy. Never bundle a private API token. Every script running on the origin can potentially access browser storage. Use a different namespace on account changes and apply an explicit retention policy. Local names are a data organization mechanism. Enforce private account boundaries on the server.

Use `sessionOffer` inside the agent's tool map to narrow a fixed set of callbacks. The host's `authorize` function returns `null` to omit the menu or supplies an opaque caller scope, a revision and a list of allowed names. The provider can reuse discovery metadata for that scope and revision within one session. The adapter intersects it with the mounted tools and the fresh grant on each model call. Increment the revision when the visible catalog changes. An executor must always recheck permission before a private effect.

The automated browser check uses a local model fixture, a fresh browser profile and an intercepted local origin. It checks a replay after reload, an independent namespace and two fresh memory lifetimes. The fixture makes no external network requests. Hosted models, identity and cross-device synchronization require separate deployment checks.
