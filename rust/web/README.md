# Ever Zero web policy for Rust

This crate implements [web contract v1](../../docs/specs/058-portable-web/spec.md) for a document route that the host has already matched and authorized. It has no dependencies. It covers representation selection, public versus isolated dispatch, GET, HEAD and rejection before rendering. The complete rendering pipeline, agent plugins, cache and deployment remain TypeScript features.

Use [`routes::DocumentTable`](../../docs/specs/058-portable-web/documents.md) to compile an
application manifest, match canonical paths, extract parameters and select public export paths.
Compose layouts with `DocumentMatch::compose` and your host's typed component constructor.
The host must authorize private matches and validate composed plans.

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
