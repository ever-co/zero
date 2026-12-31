# Routing private messages

Choose a [channel integration](../057-optional-integrations/guide.md), a host-controlled membership directory, a [receipt store](../059-agent-operations/durable-ledger.md) and a conversation provider. These can be selected independently. The optional `@ever-zero/plugin-conversation-channel` package offers a signed text webhook. Its `/chat` entry point binds a dedicated Chat SDK adapter.

## Signed transport

Accept a POST to one fixed HTTPS URL with JSON and no content encoding. The request size ceiling is 65,536 bytes. The message has a separate 8,192-byte UTF-8 limit. Sign the decimal epoch timestamp in seconds, a dot and the exact UTF-8 body with HMAC-SHA256. Send the timestamp in `x-timestamp` and the hexadecimal signature in `x-signature`. The time window is five minutes either side of the host clock. A sender uses a separate signing key per audience. Resolve it by name at request time.

```json
{
  "channel": "local",
  "audience": "desk",
  "room": "reference",
  "thread": "hours",
  "sender": "reader",
  "event": "event-27",
  "text": "When does the library open?"
}
```

A signed edit carries the original event ID and a new `revision`. It submits a new turn. It does not recall a previous reply. Other fields, including file references, are rejected. Use globally distinct event IDs within an installation. The platform callback normalizes room-local message IDs. It refuses mismatched threads, system messages, bots, unknown bot status and edits without a timestamp. Attachments are disabled by default. A verified adapter can opt in to [private text documents](./documents.md) with a separate host policy.

## Admission and recovery

Resolve the caller from the verified transport. The host checks membership, actor, thread visibility and the session binding on each attempt. A listener returns `silent` before opening a session. A replying host uses the queue policy. A model cannot choose the destination. A pending question produces no automatic channel reply. Use authorized inspection and a separately verified answer flow.

The receipt key identifies the application, adapter, installation, event and revision. The fingerprint binds the full address, grant and message. A changed payload under the same key returns `conflict`. A successful replay can return `posted` without posting twice. A failed publication may already have reached the provider. Treat `indeterminate` as requiring operator reconciliation. Map `pending` to a platform-appropriate acknowledgement and monitor longer-running work separately. The handler's status is for the host. Do not send it to the room.

Configure storage retention to outlast the entire callback and redelivery window. With the signed timestamp tolerance, allow at least ten minutes plus clock error and any longer provider retry period. After expiry only the underlying provider's idempotency guarantees remain. A memory ledger coordinates a single process. Use a shared file only where SQLite locking is reliable. Coordinate [callback drain](../059-agent-operations/maintenance.md) before release.

## Background notifications

[Follow-up delivery](./notices.md) requires an approved subscription and a current worker lease. Use `0 integrations plan host/channel/notice --host rust` or `--host typescript` to find the native binding. The optional `host/channel/chat` poster supports a dedicated messaging installation. The local adapter tests check consent, an incorrect room, the original thread, replay and revocation on both platforms below.

## Verified paths

| Provider | Local proof | Operator checks |
| --- | --- | --- |
| Signed webhook | Exact bytes, stale signature, wrong audience, duplicate callback, changed thread, edited message, silent listener, revocation during projection and uncertain publication. SQLite recovery and a native agent. | Public endpoint, key rotation, ingress rate and body limits, directory and outbound transport |
| Chat SDK with Slack | Real webhook signature verification, mention routing, duplicate callback and one reply to the original thread through a loopback API | Confirm platform app, workspace, bot membership, audience, required scopes and visible rendering |
| Chat SDK with Telegram | Real webhook secret verification and a private message reply with outbound requests intercepted | Confirm webhook registration, bot identity, private sender and account revocation |

Other adapters remain opt-in. Test them individually against [the acceptance checklist](./tasks.md) before enabling traffic. The local runs use generated test credentials and synthetic messages.

## Private interaction cards

Follow [private answer admission](./cards.md) when a host opts into questions or approval actions. The default text handler still reports pending input without forwarding a prompt. Configure the interactive adapter independently. Test actual callback verification and sender authorization before enabling buttons.
