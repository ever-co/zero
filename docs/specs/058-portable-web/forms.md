# Private HTML forms

## FR-008 · One submission contract

A site can submit an authenticated action from an ordinary HTML form. The TypeScript and Rust hosts share a strict parser for a bounded set of scalar fields. Use an application-selected endpoint with same-origin POST, an authenticated session and a session-bound CSRF token. Browser fields do not select tenants, providers, tools, grants or sessions.

Use UTF-8 form encoding with a maximum of 32 KiB on the wire and 32 named fields. Require exactly one value for each declared field. Decode percent-encoded bytes strictly, preserve explicit empty strings and reject unknown or duplicate names after decoding. Invalid escapes, malformed UTF-8 and NUL fail before invoking the handler. Keep application validation separate. Reject other encodings and media types at the HTTP boundary.

## FR-009 · Keep private actions usable without a client bundle

Serve labels, required inputs and submit controls from the server. Keep prompts, answers, tokens and form markup out of public exports. Check origin, identity, CSRF, the exact action grant and a stable retry key before execution. Use the same conversation action for JSON and form submissions. Redirect after a successful post to a private, non-cacheable GET. Escape all conversation data in HTML. A page refresh must never repeat an effect. Answering a pending approval requires a distinct grant, the current prompt and an explicit choice.

The TypeScript guide uses an ephemeral guest session. The Rust reading room accepts the same local authorization header as the JSON desk. Supply it through a trusted host or the local test fixture. Avoid embedding it in pages and links.

## Integrating a form

Use `parseActionForm(bytes, ["csrf", "key", "message"])` in TypeScript or `forms::parse_action_form(&bytes, &["csrf", "key", "message"])` in Rust. Both take raw ASCII form bytes. Percent-encode spaces or use a plus sign. Percent-encode UTF-8 bytes for non-ASCII text. The parser never authenticates the submitter. A rejected body cannot be used to construct an action.

Both examples use `Referrer-Policy: same-origin`. For an ordinary POST, the [Fetch origin algorithm](https://fetch.spec.whatwg.org/#append-a-request-origin-header) can send a null origin when the page suppresses all referrers. Reject null and foreign origins, and test the actual browser with the policy that will be served.

Use the trail guide's `/start` page to create a temporary identity. In the authenticated Rust example, open `/questions`. Start a question with `Review first: ` to practice approval. The Rust form tracks only a pending submission key for the current reader. A prompt from the separate JSON client stays with that client.

## Acceptance

- [x] T008 Run the same parser cases, including non-ASCII values and ambiguous field names, against both hosts.
- [x] T009 Submit the guide and reading room forms over HTTP. Check missing access, changed message under the same key, foreign origin and incorrect CSRF.
- [x] T010 Exercise the actual applications with scripts enabled and disabled in Chromium. Confirm literal text, keyboard submission, a read-only refresh and separate private sessions.

[Application](./application.md) · [Action grants](./actions.md) · [Browser clients](../067-conversation-clients/guide.md)
