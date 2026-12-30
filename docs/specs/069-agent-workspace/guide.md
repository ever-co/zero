# Review a private text change

A reading desk can prepare a correction to opening hours without allowing an assistant to publish a page. Open a workspace for just the files that the current reader can inspect. The host can load those records from a private object store, an isolated sandbox, an editor buffer or the optional SQLite adapter. Keep public assets and private reader notes in distinct collections. A file name is a virtual identifier. Never concatenate it with an operating system path.

## Select the tools for one turn

Install `@ever-zero/plugin-agent-workspace` in the host. A workspace contains no provider SDK. Use a fresh opaque scope for each application, tenant, reader, conversation and turn. The example uses the host's scope binding, store, access check and pending-review registry. They are application dependencies. A registry must be private, bounded and short lived.

```ts
import { Workspace } from "@ever-zero/plugin-agent-workspace"

const composition = {
  async select(ctx) {
    const binding = await openAuthorizedCollection(ctx.scope, ctx.turnId)
    const draft = new Workspace({
      scope: binding.id,
      files: await binding.store.load(binding.id),
      tools: ["glob", "grep", "read_file", "edit_file"],
      calls: 8,
      signal: binding.revocation,
      authorize: (scope, operation) => binding.canUse(scope, operation),
    })
    pending.set(binding.id, { draft, binding })
    return { catalog: draft.catalog(ctx.signal) }
  },
  authorize: checkCatalogGrant,
}
```

The [native catalog](../063-turn-composition/guide.md) checks discovery and invocation separately. A tool needs both permission to enter the catalog and a current workspace grant. A model sees only the selected operations. Discovery does not disclose file contents. The binding's revocation signal closes the draft. The shorter turn signal stops the model's tools at settlement so the editor can still review a successful turn. Close discarded, failed, cancelled and expired drafts. Never expose the host review, release or store methods as model operations.

The native catalog currently imposes independent serialized request and result limits of 8 KiB and 16 KiB. Smaller host limits take precedence over the [workspace ceilings](./spec.md). Split large sources before selecting them. There is no automatic truncation or arbitrary path fallback.

## Decide and save

Call `draft.review()` in the host to get the complete before and after text for every change. Render those strings as escaped data. Ask a currently authorized editor to review that exact proposal. Store the two approved versions with the authenticated approval. Never accept a digest supplied by a model as proof of approval.

```ts
const { draft, binding } = pending.get(verifiedBindingId)
const approval = await approvals.requireCurrent(editor, verifiedBindingId)
try {
  await draft.publish(binding.store, approval)
} finally {
  pending.delete(verifiedBindingId)
  draft.close()
}
```

A different base or proposal requires another review. The storage adapter checks the whole current snapshot again at the actual write. A false result means a conflicting change. If the save may have happened but acknowledgement was lost, inspect the stored revision before taking any new action. Repeating the release on the old draft is forbidden. Published here means saved to the selected private store. Deploying a site, changing skills, pushing Git commits or running code requires separate authorization.

## Use Rust independently

`ever_zero_agent::workspace` includes the same operations, budgets and versions without JavaScript. Supply a trusted callback for tool grants, review and release. A host should stop admitting calls as soon as the turn ends. Reject messages with extra fields before dispatch. Reserve ingress limits for requests rejected during decoding, too.

```rust
use ever_zero_agent::workspace::{Entry, Error, Request, Workspace};

fn inspect() -> Result<(), Error> {
    let source = [Entry { path: "hours.txt".into(), text: "Open at nine.".into() }];
    let mut work = Workspace::new("desk/reader/turn-1", &source, 4, |_, operation| {
        matches!(operation, "read_file" | "grep" | "review")
    })?;
    let _hits = work.call(Request::Grep { query: "nine".into() })?;
    work.close();
    Ok(())
}
```

To enable edits, grant `edit_file` and supply the version returned by `read_file`. Use `review()` and `publish(&store, &approved_base, &approved_proposal)` from the host. Check the original caller again after asynchronous storage access. Close the workspace on cancellation.

## Choose a storage provider

Implement `WorkspaceStorage` or the Rust `Storage` trait with a load operation and atomic compare-and-exchange. Treat the expected files as a complete collection, independent of order. Never emulate this with a separate read followed by an unconditional write. For a provider without atomic writes, stage the reviewed files in a private transactional store first. Export a reviewed copy only through a separately authorized operation.

The optional local store uses `sqliteWorkspace(absolutePath, scope)` from `@ever-zero/plugin-agent-workspace/sqlite` or `SqliteWorkspace::open(path, scope)` with the Rust `sqlite` feature. Initialize an empty collection through a conditional save if necessary. A new scope starts empty. A reader changing turns needs an explicitly reauthorized selection of files. The SQLite rows contain plaintext source. Use private host-owned storage, restrict access to the files and backups, and set retention outside the tool. A content digest provides no confidentiality. Do not copy a live SQLite database into a public export.

## Verify the exchange

Build the plugin and its dependencies from the repository root. The test starts with Rust data, runs all shared operations in a separate Node process, checks the reviewed result in Rust, then reopens it after another native change.

```sh
pnpm --filter '@ever-zero/plugin-agent-workspace...' build
pnpm --filter @ever-zero/plugin-agent-workspace test
cargo test --locked --all-features --manifest-path rust/agent/Cargo.toml --test workspace
cargo test --locked --all-features --manifest-path rust/agent/Cargo.toml --test workspace -- --ignored
```

[Select sandbox evidence](./service.md) · [Contract and tasks](./spec.md) · [Cross-language fixture](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/docs/specs/069-agent-workspace/workspace-v1.json) · [Agent operations](../056-portable-agent-runtime/delivery.md)
