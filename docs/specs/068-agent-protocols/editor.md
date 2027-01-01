# Private editor continuity

**068 FR-006.** Attach a trusted editor transport to a native conversation. A writer may stop after answering a question. A fresh worker in either language should be able to continue it. Require a host-owned identity and live permission at every operation. Use a separate binding for each authenticated editor owner.

## Protocol

- Negotiate [Agent Client Protocol v1](https://agentclientprotocol.com/protocol/initialization) once. A transient host offers new threads, text prompts, cancellation and close. A retained host also offers [load and resume](https://agentclientprotocol.com/protocol/session-setup). Opt in to retention explicitly.
- Pin one absolute workspace string. It identifies the application. Do not mount it, follow paths, attach editor tools, import extra roots or accept a system prompt, configuration overrides or additional servers. Use [newline-delimited UTF-8 JSON-RPC](https://agentclientprotocol.com/protocol/transports) on an already authenticated local connection. Keep logs off the protocol stream.
- Hold at most 16 active editor sessions per connection. Allow one prompt at a time in each. A prompt contains one nonblank text part through 8,192 UTF-8 bytes. Publish one final text part through 16,384 bytes. For a trusted client, enable [one-time permissions and questions](./editor-input.md) separately. Refuse an unsupported interaction and cancel its exact receipt. Never answer an approval on the user's behalf. Suppress late output after an interrupt, disconnect or access change.
- Check `new`, `resume`, `load` and `prompt` independently. Only `load` permits transcript disclosure. Replay an ordered snapshot of user text and completed answer text before returning success. Validate the entire snapshot first. Reject an unfinished or partially pruned transcript, more than 128 turns or more than 256 KiB of text. Recheck permission before every notification. Never return private tool inputs, receipts, account attributes or internal state. If interrupted after a partial replay, discard that view.
- Resume restores a thread without sending any history. A busy thread must settle before attachment. A missing, expired, ended, unowned or incompatible thread cannot be attached. A repeated close is harmless. Closing releases the editor binding and interrupts its active generation. Retain the underlying thread for its configured lifetime. Use a dedicated store and apply the host's retention policy.

## Shared address

Allocate a random lowercase version 4 UUID on the server. Derive a native session name as `editor-v1:` followed by lowercase SHA-256 hex of the UTF-8 bytes of `editor-v1`, one zero byte, the exact workspace string, one zero byte and the UUID. Never normalize the pathname or accept an alternate spelling. [Shared native sessions](../062-rust-agent/spec.md) additionally bind application, tenant and principal. A UUID alone grants no access. Each host must agree on storage, workspace, caller, model context policy and retention.

## Verification

Run the installed client against a TypeScript binding, a Rust process and a second TypeScript binding. Exchange questions through the same file. Check both recovery modes, new work after resumption, history after restart, separate reader identity, cancellation, changed grants and hidden metadata. Verify ordinary transient sessions still advertise only the operations they support.

## Attach native workers

TypeScript project code can select `@ever-zero/plugin-agent-protocols/acp` and install the optional `@agentclientprotocol/sdk` peer. Use the same private session resolver as the rest of the application. This example assumes the host has authenticated the incoming pipe and has already booted the runtime.

```ts
import { ndJsonStream } from "@agentclientprotocol/sdk";
import { connectNativeEditor } from "@ever-zero/plugin-agent-protocols/acp";

const transport = connectNativeEditor(ndJsonStream(output, input), {
  sessions: runtime.sessions, handle, workspace,
  authorize: (sessionId, action) => permit(owner, workspace, sessionId, action),
});
await transport.drained;
```

`owner` is captured at connection time. Check that the caller is still that owner when the grant is evaluated. Bind the native runtime to the same current application, tenant and principal. Use `connectEditor` with an [ephemeral session](./guide.md#attach-a-local-editor) for providers that should close the underlying thread on disconnect.

Rust callers enable `editor` on `ever-zero-agent`. Pass a native runtime, a trusted scope, an exact workspace and a live gate to the blocking transport. The grant callback must return promptly and must not write to the editor stream.

```rust
use ever_zero_agent::editor::Editor;

let editor = Editor {
    runtime: &runtime, scope: &scope, workspace,
    authorize: &|id, access| permit(&scope, workspace, id, access),
};
editor.serve(std::io::stdin().lock(), std::io::stdout())?;
```

Rust accepts frames up to 65,536 bytes including the newline. Each active prompt has its own bounded worker slot. Cancellation marks the original receipt and suppresses late replies. A blocking provider can continue running until it returns, so enforce its deadline separately. The transport joins outstanding work on disconnect. Keep stdout exclusive to the protocol.

## Operate a private connection

- Run `0 integrations plan host/agent/editor --host rust` or select `--host typescript`. Keep the editor namespace separate from sessions created through other routes.
- Memory stores last only as long as their host. For cross-worker continuity choose `sharedSqliteSessionStore` and `SqliteStore::open_shared` with one private file, an exact common workspace and a finite session lifetime. Protect the file and backups as conversation content. Store the editor UUID per owner. The protocol does not enumerate other sessions.
- A failed, cancelled or unsupported turn can retain user text but has no completed assistant reply. Replaying a pruned history fails. Use resume for continued work if the host permits it. A disconnected generation that still owns its receipt must be reconciled before resuming.
- The example executable uses a fixed demonstration identity, a private local pipe and a ten-minute lifetime. Use a disposable file and an owner-controlled editor. Never expose the example on a shared transport.

From the repository root, build the TypeScript packages, then run the installed client with the Rust toolchain on PATH.

```sh
pnpm --filter '@ever-zero/plugin-agent-protocols...' --filter '@ever-zero/runtime-native...' build
cargo test --locked --manifest-path rust/agent/Cargo.toml --features editor --test editor
node --import tsx packages/plugins/agent-protocols/test/editor-interop.mjs
```

The client opens on Node, loads on Rust, loads on Node and resumes on Rust. The final model call receives three earlier exchanges. No provider keys or editor filesystem permissions are used.
