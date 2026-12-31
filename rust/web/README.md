# Ever Zero web applications for Rust

Use [`application::DocumentApplication`](../../docs/specs/058-portable-web/documents.md#run-the-rust-application)
to serve HTML, JSON and Markdown through an HTTP adapter. It checks grants, validates a bounded
HTML kit plan, applies layouts, escapes HTML and exports public paths to the tier-zero format.
The host supplies grounded documents and verified identities. It owns persistent storage,
agent execution and deployment.

Run the [loopback example](./examples/documents.rs) from this directory. The first command
serves `http://127.0.0.1:8080/notes/coast`. The second prints a static artifact to stdout.

```sh
cargo run --locked --example documents
cargo run --locked --example documents -- export
```

Use [`routes::DocumentTable`](../../docs/specs/058-portable-web/documents.md) to compile an
application manifest, match canonical paths, extract parameters and select public export paths.
For a custom renderer, compose layouts with `DocumentMatch::compose` and your own typed
component constructor. Custom renderers must authorize private matches and validate plans.

For host-owned POST endpoints, use [`actions::authorize_action`](../../docs/specs/058-portable-web/actions.md)
after authenticating the caller and verifying the session-bound CSRF token. A successful
admission permits schema validation. The application still owns business authorization,
receipt storage, execution and invalidation.

For normalized agent deliveries, use [`turn::TurnConsumer`](../../docs/specs/058-portable-web/turn-stream.md).
The consumer binds progress, a candidate and settlement to one trusted receipt. Its `finish`
method consumes the handle. The host owns authentication, persistence and output validation.

```rust
use ever_zero_web::{serve_document, WebRequest};

let (policy, body) = serve_document(
    WebRequest {
        method: "HEAD",
        accept: Some("application/json"),
        credentials: true,
        private_route: false,
    },
    |_| panic!("unexpected shared cache access"),
    |media| Ok::<_, ()>(media.media_type()),
).unwrap();
assert_eq!(policy.status, 200);
assert!(!policy.shared);
assert!(body.is_none());
```

Set `credentials` whenever an authorization header, cookie or authenticated session exists. The isolated handler must avoid public caches, shared in-flight work, trace storage and promotion. Both handlers must honor the selected representation and apply the same validation rules. Send `policy.headers()` with the response. They include the negotiated media type, Vary, cache controls and the allowed methods on 405. A private route still needs an independent authorization check.

Run `cargo test --locked --manifest-path rust/web/Cargo.toml` from the repository root. Tests read the same [web-v1 fixtures](../../packages/runtime/test/fixtures/web-v1.tsv) as the TypeScript runtime. One dash represents a missing Accept header, an empty cell represents an explicitly empty header, and the booleans use 0 and 1.

## Static file hosting

Call `app.export_static_files(&["/"])` to return a sorted UTF-8 file table for a reviewed public route. Both the directory and Build Output providers can stage the serialized table. See [public site files](../../docs/specs/058-portable-web/static-files.md).

Enable the optional `sqlite` feature for [portable private action receipts](../../docs/specs/059-agent-operations/portable-receipts.md). A Rust worker can recognize a completed TypeScript action, resume invalidation or help reconcile an interrupted worker after host verification.

Enable `transfer` for [reviewed handoff](../../docs/specs/059-agent-operations/transfer.md) between two native conversations with a shared SQLite receipt. The feature adds the Rust agent dependency. Both agent execution and receipt storage remain optional for a document-only host.

Use `with_site` to enable [metadata, redirects and fallback pages](../../docs/specs/058-portable-web/site.md) for a document application. Static HTML uses the same validated page settings. JSON and Markdown remain independent.

The `conversation` feature adds [private actions](../../docs/specs/067-conversation-clients/guide.md#mount-rust-actions) without requiring SQLite. Bind identity and CSRF on the host. Map the four grants independently.

## Approved API changes

Under `sqlite`, construct a `changes::Change` from host-validated inputs, a fixed canonical URL and a sorted map of scalar fields. Use `review` to show the authorized operator the normalized JSON and store the approved digest with an expiry. Implement `changes::Host` with independent identity, account and transport providers. Call `execute` with the original input and a shared ledger. Restrict HTTP delivery to that exact destination. Reconcile ambiguous outcomes with the upstream operation before issuing another key.

See [the wire format](../../docs/specs/065-api-connections/portable-writes.md). To exercise the two-process test, build the TypeScript runtime and REST plugin, then run `cargo test --locked --all-features --manifest-path rust/web/Cargo.toml --test changes -- --ignored`.

An authenticated server can mount [`ConversationAction::Steer`](../../docs/specs/067-conversation-clients/guide.md#correct-a-running-question) with its own grant and a repeatable text generator. Resolve the original browser operation and handle requests concurrently.

The optional `conversation` feature supports [private multipart submissions](../../docs/specs/058-portable-web/uploads.md) with `parse_conversation_form` and `ConversationAction::submit_form`. The host checks the session and token, binds the retry key and supplies a verifier for the file contents.

Enable `page` for [conditional public page publication](../../docs/specs/058-portable-web/page-cache.md) with `page::PublicPage`. Enable `sqlite` for the interoperable local store. An optional `PageEdge` controls deployment headers and tag purges.

Use `DocumentApplication::with_navigation` after installing the site to validate public links for dynamic and static HTML. Use `handle_progressive` to send delayed sections after the main article. The [delivery contract](../../docs/specs/058-portable-web/progressive.md) defines the limits, cache policy and cancellation model.

Use `assets::AssetCatalog` with the `page` feature to build immutable public image and font addresses. Call `DocumentApplication::handle_with_assets` to route binary responses before document loading. See [public media](../../docs/specs/058-portable-web/assets.md) for conditional delivery, static export and responsive image markup.

Use the optional `stream` feature for `DocumentApplication::handle_stream`. Its response implements `http_body::Body` with at most one pending section. For an accepted Tokio socket, enable `http1` and call `http1::serve_http1`. See [HTTP streaming](../../docs/specs/058-portable-web/http-stream.md) for a host example, browser tests and the Windows GNU linker setup.
