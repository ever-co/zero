# Private uploads with a conversation

058 FR-010–012, 059 FR-005, 062 FR-010 and 067 FR-006

## FR-010 · Bind the bytes to the operation

A reader can attach private evidence to a new question. Keep text-only JSON submissions and URL-encoded HTML forms working. Enable multipart input only on a host that has selected an upload policy. Require the existing send grant and a separate upload grant for a file. The application must enforce the media allow list, validate the content under the current identity and check the bound conversation's file capability. Recheck permission when replaying a receipt. Do not retry with another provider or silently send the question alone.

Use the original operation key and private ledger scope. Retry with identical message, ordered filenames, media types and bytes under another browser boundary. A changed file or a text-only retry under that key must conflict. Record only the normalized fingerprint, delivery receipt and normal response. Raw file bytes, filenames and multipart headers stay out of public content, audit events and client store snapshots. A response may quote private evidence and inherits its access restrictions.

## FR-011 · Accept an explicit browser profile

Use the [multipart form standard](https://www.rfc-editor.org/rfc/rfc7578) with an ASCII boundary of up to 70 token characters. Accept ordinary browser-generated parts, CRLF framing and an optional final CRLF. Each part uses a single form-data disposition with a quoted name. A file also requires a quoted, portable filename and one simple media type. Treat filenames only as display data. Never resolve a path or fetch a URL. Reject unknown or duplicate scalar fields, foreign encodings, incomplete frames, unsupported part headers and mixed sources of authorization. An empty, unnamed browser file control is equivalent to an unselected file only when it is the sole file field.

| Input | Proof and key | Fields |
|---|---|---|
| Server-rendered form | Hidden fields bound to the session | `csrf`, `key`, `message`, repeated `file` |
| Browser transport | CSRF and idempotency headers | `message`, repeated `file` |

Require a nonempty question up to 8,192 UTF-8 bytes. Bound multipart overhead, including scalar fields, to 32 KiB. Enforce [shared text rules](../062-rust-agent/attachments.md) for native delivery and at most eight files. A host may explicitly enable binary uploads where supported by a selected conversation provider. Require host verification of actual content and bound total file bytes to 2 MiB. Keep provider storage, document extraction, scanning and retention under host control.

## FR-012 · Preserve the original turn

Native applications use files only on the current turn. Keep a paused question bound to the same evidence during approval. Do not reuse file bodies for a later question. The optional service client must accept approved input and allow the same authorized reader to recover an answer by operation key. Do not persist a browser File or local path during recovery. Use the same host contracts from HTML and a browser store. Keep private file controls and text out of every static export.

## Enable an application

Start with `createConversationAction` or `createConversationEndpoint`. Pass `uploads` alongside the application's existing authentication, ledger and session resolver. A browser file picker does not validate the contents. A host should bind a scanner or a strict parser for its particular data. The local [notebook](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/examples/portable-app/src/guest.ts) accepts only small UTF-8 notes. It checks the extension and control bytes after the runtime validates the text. Public document generation never receives the submission.

```ts
const uploads = {
  mediaTypes: ["text/plain"],
  maxBytes: 65_536,
  html: true,
  verify: checkPrivateNotes,
} satisfies ConversationUploads
```

With `html: true`, the server may accept a hidden `csrf` and `key` pair from an HTML form with `enctype="multipart/form-data"`. Render a fresh key for a new question. A duplicate POST of the same form uses the old key. Browser applications can separately opt into the [client upload control](../067-conversation-clients/guide.md#attach-files). Keep automatic retries and resends disabled after a lost response. Read the operation first.

In Rust, enable the web crate's `conversation` feature. Read at most 98,305 bytes and reject the request above 98,304. Use `parse_conversation_form` on those original bytes. Authenticate the reader and validate the session's anti-forgery token. Build an `ActionAuthorization` with that result and the exact operation key. Pass a content verifier to `ConversationAction::submit_form`. The [reading desk](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/rust/examples/site-agent/src/site/notes.rs) accepts hidden fields only on the HTML route and headers only on its programmatic route. A generator must opt into `accepts_files`. Each native generator receives the evidence for that operation only.

## Privacy and lifecycle

A reply can quote a note. Apply the same retention and access policy to past replies, conversation history, accepted operations and paused turns. A completed turn drops its pending inputs. Private descriptors and the answer may remain. Keep content verification free of side effects because it runs again for a duplicate request. Verify a remote service's storage, deletion and regional policies independently before enabling it. Set upload limits at the ingress and use a request timeout as well as the parser's byte limit.

## Acceptance

- [x] U01 Share byte-level admission cases across TypeScript and Rust, including unselected controls, ordered files, invalid text, unsupported media and malformed multipart frames.
- [x] U02 Exercise active permission checks, provider capability, cancellation, content validation, exact replay and a changed file before making a second provider call.
- [x] U03 Submit a private upload through the browser client and the optional service. Reconnect by operation key and verify the evidence descriptor in the bound turn.
- [x] U04 Run both HTML forms in Chromium with and without scripts. Check file answers, approval after reload, private sessions, later turns and public exports.

[Form contract](./forms.md) · [Conversation inputs](../059-agent-operations/conversation-input.md) · [Client bindings](../067-conversation-clients/guide.md)
