# Private channel delivery

An application can receive a verified event from a platform adapter or a signed webhook and use a selected conversation provider to reply in the originating thread. The UI, messaging transport, membership directory, session provider and receipt store are independent. Build on [channel admission](../038-channels/spec.md) and [private action receipts](../059-agent-operations/durable-ledger.md).

| Requirement | Boundary | Acceptance |
| --- | --- | --- |
| FR-001 Ingress | Accept only a provider-verified event. Validate adapter, installation audience and thread ownership before resolving a conversation. Refuse bot loops and missing addresses. | Signed webhook and adapter callbacks. A stale signature, wrong audience or missing membership invokes no agent. |
| FR-002 Delivery | Bind the receipt to the host, channel, installation, event and revision. Fingerprint sender, room, thread, content and session binding. A changed destination cannot inherit an old receipt. | Concurrent and repeated delivery, restart, changed body, updated message and separate account. |
| FR-003 Authorization | The host maps membership and grants to one tenant and principal. Verify permission on each attempt and again before posting. The model cannot select an address. | Denied room, revoked account, changed session, no reply from revoked work. |
| FR-004 Responses | A silent listener must not invoke generation. Publish only bounded settled text through the originating transport. Surface indeterminate delivery without automatic reposting. | Unsettled response, posting exception and a changed grant during generation. |
| FR-005 Provider selection | Use independent optional adapters for text channels. Keep native installation, storage and delivery free of any mandatory messaging SDK. | Process the same scenario through a local signed transport and an installed messaging adapter. |
| FR-006 Private actions | Keep answer controls bound to the exact private prompt and destination. [Contract](./cards.md) | Match portable action values and preserve provider routes under custom layouts. |

[Private documents](./documents.md) cover explicit read approval and duplicate-safe transfer of text files (FR-007–008).

[Operator guide](./guide.md) · [Acceptance tasks](./tasks.md)

## Boundaries

Attachments, voice, meetings, interactive buttons, reactions and proactive messages need explicit permission and provider-specific tests before enablement. Never infer a grant to read attachments or publish to a different room from the permission to answer a message. The operator owns credential rotation, receipt retention, identity binding and deployment.

## Scheduled and background follow-ups

[Notice delivery](./notices.md) covers separate subscriptions (FR-009), current authority (FR-010), shared occurrence receipts (FR-011) and optional transport acknowledgements (FR-012).
