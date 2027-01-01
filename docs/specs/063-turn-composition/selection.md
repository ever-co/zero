# Private inputs for dynamic selection

A host may need an inventory, a routing hint or a small index to select tools, models or instructions. Read it once per session or once per turn, then rebuild the actual resources in the active host. Keep questions, credentials, permissions, executable code and effect receipts outside this store.

## Contract

- **FR-018. Bind a reading to an admitted scope.** Select an optional [private record store](../073-session-records/guide.md) and a deployment ID in trusted application code. Partition by application, tenant, principal, session, input kind and a host-defined name. Require a revision and a lifetime on every lookup. A turn reading also binds the turn receipt. Include the relevant account, configuration or content generation in the revision. Rotate the deployment on a code or schema change.
- **FR-019. Reuse plain data.** Give the read-only loader an opaque operation ID. On a hit, skip the loader. On a miss, validate and detach the result before publication. Keep one current reading per named slot. A version change replaces it. Use a separate name for independently refreshed data. Never retain one record per historical turn. Run independent reads concurrently if useful. Group inputs in one object if a consistent view is required.
- **FR-020. Publish conditionally.** A racing worker can also run the loader. Hold no transaction or lock during the read. The first conditional write wins. A losing worker must read and use that winner when it matches the same operation. A missing, malformed or differently scoped winner fails the selection. Never retry a loader automatically, publish a failed read or return a losing value. A cache cannot guarantee exactly-once effects.
- **FR-021. Bind the live catalog.** For tool discovery cache only unique qualified names. Intersect them with fresh local entries in host order. Keep the existing per-turn selection, per-step namespace limits, disclosure checks and authorization of validated inputs. Revoking a permission or removing an implementation takes effect on a hit. Discovering a name does not authorize an invocation. A cancelled turn cannot use a result. A read already in flight can populate this private cache.
- **FR-022. Stay portable.** Both native hosts must read the same records after restart and in either direction. A callback, storage, validation or version failure returns a fixed error with no provider data. No cache binding may be required for ordinary conversations. The host owns retention, access to the underlying records and shutdown.

## Record format v1

Use lowercase SHA-256 hex of compact UTF-8 JSON string arrays. A private session prefix joins `selection:v1:`, the digest of `[application, tenant, principal, sessionId]` and a trailing colon. The slot key appends the digest of `[kind, name]` to that prefix. An authorized host can list exactly this session's slots for retention without enumerating other sessions. The operation ID is lowercase SHA-256 hex of `[slotKey, deployment, revision, lifetime, receipt]` encoded the same way. Use `data` or `catalog` for kind, `turn` or `session` for lifetime, and the empty string for a session reading's receipt. These are opaque identifiers. Do not treat them as credentials. The value is a two-element JSON array of operation ID and payload.

Use nonblank Unicode strings without ASCII controls or DEL. Application, tenant and principal each take up to 512 UTF-8 bytes. Session, turn receipt, deployment and revision each take up to 256. A name starts with a lowercase ASCII letter and allows lowercase letters, digits, underscores, dots and hyphens up to 64 bytes. Names describe a fixed definition. Never allocate them from a message or tool result.

Payloads allow null, booleans, well-formed Unicode strings, safe integers, arrays and objects. Reject floats, unsupported types and unpaired surrogates. Allow 32 nested containers, 16,384 total values and at most 1 MiB of compact UTF-8 payload. A catalog payload is an array of at most 128 distinct names in the [catalog syntax](./catalog.md). The host validates application-specific data before relying on it, including on cache hits.

## Acceptance order

1. Exercise scope, revision, lifetime, size, malformed data, concurrent writes and failure handling on each host.
2. Run two admitted turns against the same selection, revoking discovery or invocation on the second turn. Rebuild callbacks under a new host instance.
3. Alternate hosts against one SQLite file and compare the operation ID, selected names and general data after each restart. Check independent session and turn lifetimes.

## Use a host store

Run `0 integrations plan host/session/selection --host typescript` or `--host rust` to see the binding. Choose a [process-local store](../073-session-records/guide.md#choose-the-storage-lifetime) or [shared SQLite records](../073-session-records/rows.md). In TypeScript a host can also supply just the `get` and `cas` operations. In Rust, a record store can be any implementation of `Records`. Use a private database or a dedicated namespace. The host must authenticate every caller before cache access.

### TypeScript

Create the cache once and use it in the native `composition.select` callback. This example assumes that the host provides a database connection, a current release identifier, the read-only inventory service and the locally reviewed tool registry.

```ts
import { createSelectionCache, type TurnContext } from "@ever-zero/runtime-native";
import { sqliteRecords } from "@ever-zero/runtime-native/records";

const cache = createSelectionCache(sqliteRecords(db, "library.inputs"), releaseId);

async function select(ctx: TurnContext) {
  const grant = await registry.authorizedEntries(ctx.scope);
  if (!grant) return { catalog: [] };
  const catalog = await cache.catalog(ctx, {
    name: "books",
    revision: grant.inventoryRevision,
    lifetime: "session",
  }, grant.entries, ({ operation, signal }) =>
    inventory.listQualifiedNames(ctx.scope, { operation, signal }));
  return { catalog };
}
```

Pair this with the [authorization callback](./guide.md) for disclosure and invocation. A returning reader can see a different tool set even if the inventory has stayed the same. The cache returns only entries from the host's current list. It never reconstructs an executor from a stored name.

Use `cache.read(ctx, key, load)` for JSON data such as an index of collection IDs. Its return type is unknown. Validate the shape and apply current permissions before using it. Use a distinct name per input. Choose a turn reading for data that must refresh before the next question.

### Rust

Enable `catalog` on `ever-zero-agent`. Enable `sqlite` as well for the bundled record provider. Bind one `SelectionCache` to the policy and pass the admitted caller to the read. The store lock is released before the host callback. Share the cache with `Arc` when several policies need it.

```rust
use ever_zero_agent::{
    GenerationFailed,
    catalog::{Caller, Entry},
    records::Records,
    selection::{Lifetime, SelectionCache, SelectionKey},
};

fn select<S: Records>(
    cache: &SelectionCache<S>,
    caller: Caller<'_>,
    revision: &str,
    entries: Vec<Entry>,
    load: impl FnOnce(&str) -> Result<Vec<String>, GenerationFailed>,
) -> Result<Vec<Entry>, GenerationFailed> {
    let key = SelectionKey { name: "books", revision, lifetime: Lifetime::Session };
    cache.catalog(caller, key, entries, load)
}
```

The general `read` method accepts a callback returning a JSON value. A host should bound the service response and enforce a deadline before decoding it. The framework checks portable limits before publishing. Private records remain sensitive even when their keys are opaque.

## Retention and compatibility

Use `selectionPrefix({ scope, sessionId })` or `selection_prefix(&scope, session)` with the record provider's list operation. Retire a session's reads alongside its private history after workers have drained. Closing a conversation alone does not expire a separately bound store. Never reuse an expired session's identity for a new conversation. A deployment or revision change refreshes the next access. A revision must identify every dependency that can change the answer.

The [embedded service provider](../073-session-records/guide.md#run-locally-in-a-browser) owns a separate session format. Its tool offer accepts a scoped revision, a current grant and an inventory callback. The native record format above can be shared directly between TypeScript and Rust workers.
