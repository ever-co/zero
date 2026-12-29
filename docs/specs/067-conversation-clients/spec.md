# Private conversation clients

A web application needs to ask an agent a question, show progress and reconnect after a tab closes. The browser does not choose a server session. The application authenticates each request and binds it to the right principal, tenant and thread.

| Requirement | Contract | Failure to test |
|---|---|---|
| FR-001 Independent client | A small browser package owns transport and immutable view state. Accept a replaceable transport. Expose framework bindings through optional subpaths. | An import loads a server, UI library, provider or private deployment settings. |
| FR-002 Server actions | Wrap the existing private question action. Support separate grants for a read, an answer to a pending prompt and an explicit cancellation. Validate the origin, anti-forgery token and actor on every invocation. | A different principal can use a saved operation key or an old grant still replays a response. |
| FR-003 Recovery | The host journals admission by operation key. Read a bounded replacement view through a fresh handle. Never send a question to discover whether it was accepted. | A stale response replaces a newer view, a preview becomes a completed answer, or a reconnect repeats inference. |
| FR-004 Interruption | Detach cancels local observation only. Cancel checks a named, running, single-delivery turn. Answer checks a single visible prompt. | A disconnected browser cancels work, an old interaction controls a new turn or a shared delivery affects another message. |
| FR-005 Presentation | Project the same state through plain JavaScript, React, Vue, Svelte and Solid. Subscribe within the view lifetime. Use text rendering and keep credentials and provider internals outside state. | Listeners survive disposal, data crosses readers or a browser follows a redirect with credentials. |
| FR-006 Interoperability | Accept both the typed action envelope and the Rust reading desk's direct reply. Require explicit routes for capabilities beyond a basic send. | A client assumes a server supports cancellation or recovery based on the provider brand. |

[Host setup and browser lifecycle](./guide.md) · [Acceptance tasks](./tasks.md)

## Rust host requirements

Choose the conversation feature independently from SQLite. A caller supplies the authenticated scope and a fixed session binding. Look up the original operation through the session's stored idempotency digest. A missing, cleared or foreign operation can never select the newest turn. Admit each action with its own grant and the same origin and CSRF checks as the question route. Return only the browser view. Do not send a receipt, private file, sign-in connection or token budget to the browser. A host must check pending input at the time of response and retain the runtime's version and expiry checks.

## Delivery order

1. Define the browser contract and reuse the private action checks on the host. Keep site rendering independent of any UI dependency.
2. Exercise a local native conversation, a question with approval and a loopback service through the same handler. Verify replay after the first reader disconnects.
3. Exercise the framework bindings with their installed libraries. Keep the existing document client unchanged.
4. Verify the small send-only configuration with a running Rust host. Add recovery and control routes to a Rust host independently.
