# Reusable tool extensions

A reading desk may use the same search package for two collections. Mount it as `public` and `staff` to offer `public.lookup` and `staff.lookup`. Staff access can expire while the public collection stays available. A mount represents a host decision to load reviewed tool definitions. Facts and messages cannot declare mounts.

## Contract

- **FR-023.** Bind up to 32 uniquely named mounts alongside the host catalog. Each declaration includes an extension ID, revision and mount name. Capture these at registration. Use the existing catalog segment grammar for the extension ID, mount and local tool name. Use 1–64 ASCII letters, numbers, underscores, dots or hyphens for the revision. Reject empty, duplicate or already qualified names. Reserve each mount namespace even when its loader is disabled. A package supplies local tools only. Preserve the active model, permissions, step policy and common limit of 128 tools. Nothing is loaded by default.
- **FR-024.** Rebuild tool callbacks for each admitted turn. Require current host membership before and after loading, around the usual discovery and invocation authorization, and before returning an executed result. Do not initialize a disabled mount. If revoked during loading, discard its tools. If revoked during execution, hide its result. A side effect can already have occurred. Bind any actual data access to the caller and check permission at the resource. Do not run loaders on a committed replay.
- **FR-025.** Hand the loader only the mount identity and a scoped state prefix. A TypeScript loader also receives a cancellation signal. The prefix is not a permission or a storage handle. Bind a [record provider](../073-session-records/guide.md) separately, grant only the needed operations and use conditional writes. Compute the suffix as lower-case SHA-256 hex over the compact UTF-8 JSON string array of [selection prefix](./selection.md#record-format-v1), extension ID, mount and revision. Join `extension:v1:`, the suffix and a trailing colon. A different package, alias, session, revision or verified scope has a different prefix. A new turn in the same session reuses it. The operator owns retention.

## Verification plan

Use two real native catalog loops. Search both collections, authorize a validated input and execute the intended implementation. Disable a mount while resolving a permission and in a running handler. Confirm that qualified calls still require prior discovery, step limits and current authority. Replay a settled delivery without another load. Reopen versioned records in a second language. The host can replace the catalog, storage and extension implementations independently.

Only trusted application code can implement the callbacks. Namespace checks isolate catalog entries and state keys. They cannot sandbox code executing in the host process. Choose an isolated execution provider for untrusted tools.

## Bind the same package twice

Start with `0 integrations plan host/tools/mounts --host typescript` or `--host rust`. The loader below builds local `lookup` tools from a preselected collection. The host supplies the collection handles, membership check and ordinary [catalog policy](./guide.md). Keep the loader read-only and inexpensive. It can run again for a different turn.

### TypeScript

```ts
import { mountToolExtensions, type ToolMount } from "@ever-zero/runtime-native";

function collection(name: "public" | "staff"): ToolMount {
  const library = collections[name];
  return {
    name, extension: "books", revision: "v1",
    enabled: (caller, mount) => membership.current(caller.scope, mount.name),
    load: ({ signal, statePrefix }) => [{
      tool: library.lookup({ signal, bookmarkKey: statePrefix + "bookmark" }),
      usage: "Supply a book code",
    }],
  };
}

const composition = mountToolExtensions(hostPolicy, [
  collection("public"), collection("staff"),
]);
```

Pass `composition` to `makeNativeRuntime`. The local `ToolDef` needs a validator and executable handler. Its name must be `lookup`, with no namespace. The host policy's `authorize` receives the qualified name. Its optional `planStep` can narrow access to the selected namespaces. Include only namespaces that were selected for this turn.

### Rust

Enable `catalog` on `ever-zero-agent`. Supply a host policy implementing `catalog::Policy`. Here `current_member` is the application's live check. The `book_tools` function builds local `catalog::Entry` values and chooses its collection from the trusted mount ID.

```rust
use ever_zero_agent::{
    catalog::Binding,
    mounts::{MountedPolicy, ToolMount, ToolMountId},
};

let collection = |name: &str| ToolMount::new(
    ToolMountId {
        name: name.into(),
        extension: "books".into(),
        revision: "v1".into(),
    },
    current_member,
    book_tools,
);
let policy = MountedPolicy::new(
    host_policy, vec![collection("public"), collection("staff")],
)?;
let runtime = runtime.with_catalog(Binding::new(policy))?;
```

The loader receives the same private prefix as TypeScript. Keep the bookmark in a host-provided record store, with an expected version on every update. The two applications must agree on storage namespace and the meaning of the bookmark. Rotate the mount revision when changing this format or the collection it addresses. A revision change selects new keys. It leaves the old records under the existing retention policy.

### Run locally

```sh
pnpm --filter @ever-zero/runtime-native... build
pnpm --filter @ever-zero/runtime-native exec vitest run src/composition.test.ts
cargo test --locked --manifest-path rust/agent/Cargo.toml --features catalog --test mounts
cargo test --locked --manifest-path rust/agent/Cargo.toml --all-features --test selection -- --include-ignored
```

The last test writes a staff bookmark from Node, updates it conditionally in Rust and reads it again from a fresh Node worker. The public collection cannot see the staff key through its own prefix.
