# Native remote task host

**068 FR-010.** A Rust application can delegate a text task directly from its own process. It may also pick up a remote task started by a TypeScript worker. The two hosts must agree on the endpoint, the authenticated actor and the provider account. A transfer carries no credential.

## Interface

- Add a `task-peer` feature to the agent crate. Keep network libraries and account resolution outside the crate. A trusted host supplies an approved endpoint, the public card, a live policy and a private transport. Require an exact A2A 1.0 JSON-RPC interface. Permit streaming only when separately enabled and advertised.
- Check every operation before transport and again before publishing a view. Require explicit permission for context operations and read permission on the relevant handles. Bind each reference to an exact task and context. Keep diagnostics generic. Suppress history, tool activity and partial results. Treat all projected text as untrusted.
- Support single-response start, answer, inspection, cancellation and context follow-up. Preserve immediate admission on start and follow-up. Support bounded listing, streaming messages and subscriptions through a host-owned response reader. Enforce request IDs, deadlines and limits. Drop the reader on interruption. Leave remote cancellation to a separate operation.
- Keep the framework's existing TypeScript binding independent of the Rust feature. Use the same portable handle for both. Do not rely on language-specific object identity or trust a serialized reference as a permission grant.

## Portable handle

Represent a handle as an object with string fields `id`, `context` and `binding`. The binding is the lowercase hexadecimal SHA-256 digest of the UTF-8 bytes of a compact JSON array. In order, the strings are `a2a:1.0`, the canonical endpoint URL, application, tenant, principal, task ID and context ID. Use the exact same strings on both workers. The check detects accidental reuse. It is public and grants no rights.

## Acceptance

Exercise byte fragmentation, recovery across workers, one-time messages, terminal results, changed grants, interruption, context pagination and replaced IDs. Run both hosts against the same loopback service and compare task references and final answers. A Rust host must also run independently against a second transport.

## Bind a host

Run `0 integrations plan host/agent/tasks --host rust`. Enable `task-peer` on `ever-zero-agent` and implement `peer::Host`. Pass a preapproved canonical HTTPS endpoint with a lowercase hostname, explicit path and no query or fragment. Fetch the public card separately without credentials or redirects.

```rust
use ever_zero_agent::peer::{Message, Operation, Options, Peer};

let peer = Peer::new(&host, &scope, endpoint, &card,
    Options { streaming: true, ..Options::default() })?;
let prior = peer.request(Operation::Get(&reference))?;
let question = Message { id: &message_id, text: "When does the garden close?" };
let next = peer.submit(Operation::Follow(&prior.task, question))?;
```

Save the new reference privately. Use `peer.request` to wait for an ordinary reply, `peer.submit` for immediate admission and `peer.stream` for a live message or subscription. For a subscription pass `Operation::Get(&reference)`. Return false from the callback to stop observing. Use `Operation::Cancel` separately to stop remote work. Pass the original handle and an answer to `Operation::Answer` for a paused question. A lost response is uncertain. Reconcile before sending another message.

Use `peer.list(&reference, 10, None)` for the first page of task states. Consume its opaque continuation with `peer.next(cursor)`. Restart from the first page after changing workers. Each page requires permission to list the context and read every task returned.

### Host responsibilities

- Check the original caller and each operation in `authorized`. Reject unsupported operations. The actor controls access to the actual remote account. The serialized reference is only a consistency check.
- Resolve a fresh credential for the approved endpoint in `post`, then call `request.body()?` to recheck access immediately before sending. Send a single JSON POST with `A2A-Version: 1.0`. Request JSON for ordinary calls or `text/event-stream` for streams. Disable redirects, caching and automatic retries. Validate the response status and media type before returning a reader.
- Apply `deadline` during connection and every read. Honor `max_response_bytes` on decoded data and drop the connection on reader disposal. A synchronous adapter cannot interrupt a blocking transport by itself. Never log credentials, bodies or provider errors.

### Verify locally

Run the [ordinary loopback commands](./guide.md#verify-locally) with `EVER_ZERO_TEST_RUST_PEER=1` and Cargo on PATH. The test application owns the loopback HTTP credential and passes response bytes to the Rust example. Rust checks the original TypeScript handle, reads an answer, asks a related question, retrieves two pages and opens another question. TypeScript reads the Rust result and answers the outstanding question. The example's fixed identity and buffered test pipe are for this fixture only. The independent Rust tests also deliver SSE one byte at a time.

```sh
cargo test --locked --manifest-path rust/agent/Cargo.toml --features task-peer,chat --test peer --test chat
```
