# Private text attachments

062 FR-010, 059 FR-001 and FR-005

A verified caller may attach one to eight inline text files to a nonempty message. The two native providers accept the same text formats, names and aggregate 65,536-byte budget as specified in [conversation input](../059-agent-operations/conversation-input.md). Validate all files before policy checks or admission. A MIME declaration is a routing hint. A filename is display data and must never be resolved as a path. Reject URLs as names, invalid UTF-8, NUL, duplicate names and device aliases.

Bind idempotency to the ordered names, media types and original file bytes. A new message, different order or changed file under the same key conflicts. A policy may inspect metadata before asking for input. Only the current generation receives text bodies, separately from standing instructions and tool permissions. Persist the bodies only for a paused delivery. Remove them before inference, cancellation, expiry, clearing or closure. Retain the bounded descriptors for private inspection and no file bodies in subsequent history. The caller must independently verify provenance and retention policy.

Require explicit provider support. Use shared acceptance cases plus a restart during an open approval. Assert one inference after replay, a conflict on changed content and absence of attachment text from both transcript and subsequent context.

## Rust host

Implement `AgentProvider::accepts_files` only for a provider that reads `turn.files` as untrusted evidence. Use `send_files` with a slice of `FileInput` and an admission recorder. Each item takes a filename, a media type and a byte slice. On a pause, `InteractionContext::files` carries names, types and sizes. The provider may receive the bodies after the owner responds. Call `Runtime::files` with the original scope, session and receipt to list retained descriptors.

The [26 common cases](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/docs/specs/062-rust-agent/attachments-v1.json) use a repeated byte A unless a sample selects NUL or malformed UTF-8. Replace the N placeholder in multi-file names with the zero-based file index. The collision case uses a pair of case variants of the same name. The Rust suite also switches SQLite connections between admission and approval. Logical removal of a body does not promise physical erasure from a database journal or backup.
