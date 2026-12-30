# 062 · Scoped text conversations in Rust

An application can run a conversation inside a Rust process, choose its own
generation provider and retain receipts across restarts. A trusted host resolves
the application, tenant and principal on every call. A session ID or receipt by
itself never grants access.

See the [public site and private reading desk](./site.md) for a running application.

## Contract v1

| Requirement | Observable result |
| --- | --- |
| FR-001 Provider | `AgentProvider` accepts a typed turn with a separate message, receipt and bounded prior exchanges. A local provider produces text without network access. Provider errors and invalid output settle as failed receipts. |
| FR-002 Scope | `open` reserves an ID for one application, tenant and principal. A different scope may use the same ID independently. Missing and closed sessions are unavailable. |
| FR-003 Delivery | `send` reserves the turn before generation. A repeated key and message replay the same receipt. Changed text conflicts. One in-flight turn per session prevents overlapping work. |
| FR-004 Recovery | `inspect` shows visible settled turns, a stable cursor and any active receipt. `recover` reads only a retained completed reply for that exact scope and session. Neither operation triggers generation. |
| FR-005 Retention | [Manual compaction](../063-turn-composition/recap.md#manual-controls) keeps a chosen number of recent turns. A clear forgets all visible content. Both preserve key reservations and cursor positions. Closing removes conversation data and leaves a tombstone. An earlier writer cannot restore closed content. |
| FR-006 Storage | `SessionStore` offers versioned conditional writes. The memory store follows process lifetime. An optional SQLite store uses a private host-owned file and coordinates independent connections. |
| FR-007 Portability | Rust and TypeScript consume the same [conversation vectors](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/docs/specs/062-rust-agent/conversation-v1.json). The default stores are independent. Both hosts can select a [shared SQLite journal](./shared-sessions.md) for cross-language continuation. |
| FR-008 Progress | A [preview](../059-agent-operations/progress.md) is scoped to one delivery. It is absent from history and disappears at settlement. |
| FR-009 Continuation | A host may require an approval, bounded question, named account check or allowance before generation. The [continuation](./continuations.md) survives a restart and consumes one answer under the issuing policy version. |
| FR-010 Files | [Private text attachments](./attachments.md) bind admission and replay to exact content and remain outside later history. |

## Boundaries

This contract covers synchronous text delivery with optional progress and pending input.
Schedules, tool execution and HTTP authorization remain separate capabilities. Hosts must
enforce identity, quotas, deadlines, confidentiality, retention and authorization
for external effects. Recovery never repeats a provider call. If a worker exits
mid-turn, inspect the active receipt and reconcile any effects before ending that
session. No lease can make an uncertain mutation safe to retry.

## Conformance format

Read the JSON array in order using a fresh store. Each step selects `session` and
the default owner or one differing scope field through `actor` (`otherTenant`,
`otherPrincipal`, `otherApplication`). Generate `Echo: ` followed by the message
except for `fail`, which returns a provider error. Bind the first occurrence of a
`receipt` alias on send and require exact equality on replay and recovery.
An unbound recovery alias means an unknown receipt. Check `expect`, optional
`text`, cumulative provider `calls` and the visible settled `turns` count on
inspection. The fixture contains synthetic data only.

## Compatible inference

An application may use [chat completions](./chat.md) on an approved route. Keep endpoint configuration outside session data and enforce a bounded tool loop.
