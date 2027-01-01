# Private text workspaces

## Outcome

A user asks an agent to locate a sentence in a collection, correct it and draft a new page. The agent can inspect selected text, never the application's checkout. The editor sees exact before and after text before deciding whether to save. Both native hosts must produce the same result. A host may select the same tools with a local model, remote inference or a sandbox.

## FR-001 · Scope and lifetime

Open one workspace per authorized turn. Bind a host-owned opaque scope to the tenant, application, reader, session and turn. Start with an explicit copy of the readable documents for that scope. A provider with mixed-access files must filter them before opening the workspace. Neither the scope nor a storage root is a tool parameter. Offer only allowed operations. Require a fresh host decision before every tool operation and before release. A closed, cancelled or exhausted workspace refuses further operations. Never execute commands, follow links, fetch URLs or resolve names against the host filesystem.

## FR-002 · Five tools

| Operation | Arguments | Behavior |
|---|---|---|
| `read_file` | `path` | Return the selected text and its SHA-256 version. |
| `glob` | `pattern` | Match path components using literals, `*` within a component, and a whole `**` component for zero or more levels. Return sorted paths. |
| `grep` | `query` | Return lines containing the literal text, ordered by path then one-based line number. Keep carriage returns in the original file only. |
| `write_file` | `path`, `text` | Create a new text record only. |
| `edit_file` | `path`, `version`, `find`, `replace` | Require the current version and exactly one literal match, including overlapping matches. Change only that occurrence. |

Return untrusted data. Allow complete responses only. An unavailable operation reports a stable error without source text, local paths or host diagnostics. Reject extra fields. Tools do not publish, authorize or change a deployed resource.

## FR-003 · Resource ceilings

Accept at most 128 files, 16 KiB per file and 256 KiB combined. Limit a run to 64 calls or a smaller host budget. Count attempted tool calls including denied and failed requests. Limit each search to 64 matches and 16 KiB of matched paths and text. Empty text is valid. Reject NUL and malformed Unicode. Cap literal queries at 256 UTF-8 bytes and keep them to one line. Use a case-sensitive, ASCII logical path up to 192 bytes in at most eight components. Components start with a letter or digit and use only letters, digits, dot, underscore and hyphen. Reject repeated dots, trailing dots, hidden paths, file/directory collisions and absolute names. Paths are virtual identifiers. A storage adapter that maps them to a filesystem must enforce its own platform and link rules.

## FR-004 · Independent review and publication

Use a sorted list of path and text pairs. The file version is the lowercase hexadecimal SHA-256 of exactly its UTF-8 content. The snapshot version hashes the fields `workspace.v1`, the scope, then each path and text in ASCII path order. Prefix each field with its UTF-8 byte length as an unsigned big-endian 32-bit integer. Bind the release to both the base version and the proposed version. Supply the complete changed paths, before and after, to the host reviewer only. Require a fresh match against the original snapshot, exact reviewed versions and current permission. Release at most once. Storage must still use an atomic compare-and-set against the reviewed base. Digests identify content. They carry no authority.

## FR-005 · Shared storage

Offer an optional SQLite adapter on both hosts. Bind the connection to one trusted scope and a private, absolute file path. Key its row by the empty snapshot version for that scope. Store the current revision and a bounded JSON array of records with `path` and `text`. Recompute the revision when reading. A missing row is an empty collection. Compare and save in one local transaction, without running a user callback under a lock. Fail on malformed data or uncertain acknowledgement. Both implementations must reopen each other's data, refuse stale writes and preserve a separate reader's files. Support independent stores through the same load and compare-exchange operations.

## Delivery plan

- [x] W01 Exercise the same wire operations and versions from Rust and TypeScript, including Unicode, nested paths and ambiguous edits.
- [x] W02 Publish opt-in catalog and provider bindings. Check cancellation, revocation, exhaustion and strict parsing. Use the existing tool admission gate in a real native turn.
- [x] W03 Demonstrate a reviewed release against an independent storage adapter. Check a stale source, changed proposal, stale approval, crossed scope and failed publication.
- [x] W04 Document how a sandbox or storage provider supplies a filtered snapshot and receives a reviewed change. Keep shell, execution and live publishing grants separate.
- [x] W05 Open the same private SQLite store from separate native and JavaScript workers. Check stale writes and recovery across a restart.

[Host guide](./guide.md) · [Tool selection](../063-turn-composition/guide.md) · [Release gates](../056-portable-agent-runtime/delivery.md)
