# 064 · Scoped recall

A host can attach private read-only retrieval to one authenticated agent turn. Choose a local lexical index or a remote semantic search adapter without changing tool inputs. Recall returns evidence. Its contents cannot authorize actions, supply instructions, become public grounding or enter a shared response cache.

## Requirements

- **FR-001** The host supplies one application, tenant, principal, provider and live permission check. Snapshot the identity. Derive a stable namespace from the ordered tuple. Callers can supply a query and result limit only. Check access before any lookup, immediately before sending credentials and before releasing results.
- **FR-002** Provide deterministic lexical ranking over scoped, detached local notes. Search locally with no I/O. Bound corpus size and distinguish empty queries from no matches.
- **FR-003** Implement opt-in Supermemory and Mem0 search using the documented read endpoints. Constrain each request by a native namespace or user filter and matching scope metadata. Require the exact scope marker on every record. Fail the complete response on a missing or foreign binding. No writes, deletes, profile updates or automatic provider fallback.
- **FR-004** Resolve provider credentials by name only after permission. Use fixed HTTPS destinations and decline redirects. Enforce one abortable deadline covering permission checks, credential resolution, request, streamed response and result validation. Bound query, result count, bytes and individual fields. Never expose raw provider errors, headers, full metadata or credentials in results.
- **FR-005** Return detached untrusted evidence with source, identifier, plain text and relevance. Provide a generic tool definition suitable for native composition. Reject extra arguments and revalidate direct tool executions. Model-supplied data cannot choose a tenant, URL, grant or credential.
- **FR-006** Verify scope isolation, wire formats, poisoned responses, credential hygiene, revocation during lookup, timeouts and cancellation offline. No hosted account is needed to run tests.

## Host contract

Use the recall package guide in `packages/plugins/recall/README.md` to prepare the external index and bind a tool. The indexer and its write grants are separate host responsibilities. Keep read-only retrieval separate from the path-based memory store, the authored facts repo and the scheduler. Applications must evaluate evidence through normal policy checks before acting on it.

[Scoped search providers](./providers.md) define bank-based retrieval, a Rust host transport, shared verification, turn hooks and offline ranking (FR-007–011).
