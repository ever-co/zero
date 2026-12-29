# A Rust site with a private reading desk

The loopback example in `rust/examples/site-agent` composes the
web and conversation contracts in one host. Its public library article and
extractive provider read the same host-owned sentences. The provider has no
access to reader profiles, credentials or other readers' exchanges.

## Acceptance

- Serve `GET /` and `HEAD /` through the document application. Public export
  includes the article in HTML, JSON and Markdown. Export must reject the private
  desk and omit all reader-specific state, including questions and answers.
- Resolve a reader only from a configured bearer credential. A successful
  `GET /desk` returns the reader's question count, latest exchange and a private
  session-bound CSRF header. Anonymous access is denied. A credential or cookie
  prevents shared caching even on the public page.
- Reserve `POST /ask` for one action. Verify the loopback origin against the
  listener address, authenticated grant, reader-bound CSRF token and idempotency
  key through the action policy before generation. Accept only a bounded JSON
  object with a nonblank `message`. Reject client-selected identity, session
  and provider fields.
- Scope the session to application, tenant and principal. A repeated key and
  identical message replay one answer. A changed message returns 409. A second
  reader may use the same key independently. All action responses and private
  documents forbid shared caching.
- Exercise actual requests on an ephemeral IPv4 loopback listener. Check denied
  requests, cross-reader attempts, repeats, deliberate markup in a question,
  fresh users and public export after private activity. Run the exporter without
  binding a port or reading credentials.

The example uses a process-local store. It demonstrates admission and isolation.
Deployment identity, transport security, storage retention, model selection,
abuse controls and public hosting remain host responsibilities.

The [optional conversation actions](../067-conversation-clients/guide.md#mount-rust-actions) add recovery and pending input without changing the original reading desk request sequence. The JavaScript transport runs against a real Rust loopback listener in the interoperability check.
