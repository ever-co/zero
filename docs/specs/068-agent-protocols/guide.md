# Connecting another agent or editor

Pick a protocol for each boundary. No site or session needs to mount these routes by default. Keep the host identity resolver and the destination list in application code. The optional protocol package has no mandatory editor dependency.

| Need | Binding | Selection |
|---|---|---|
| Send a private task to another agent | [A2A 1.0 JSON-RPC](https://a2a-protocol.org/latest/specification/) | A host implementation of `TaskPeer`, including `connectTaskPeer` |
| Let an editor ask questions | [ACP v1](https://agentclientprotocol.com/protocol/initialization) | `connectEditor` and an authenticated private conversation |
| Publish selected tools and procedures | [MCP tools](https://modelcontextprotocol.io/specification/latest/server/tools) and [skill resources](https://modelcontextprotocol.io/seps/2640) | Application MCP server or optional service channel |
| Advertise a read-only commerce service | [UCP business profile](https://ucp.dev/specification/overview/) | `createCommerceDiscovery` with an existing Common REST service |

## Assign a private task

Install `@ever-zero/plugin-agent-protocols` in the host. The destination is an operator setting. Public card discovery must advertise the exact configured endpoint with JSON-RPC version 1.0. The client never follows a redirect or sends a credential during discovery. Production endpoints use HTTPS. The explicit local test mode permits HTTP at the IPv4 loopback address.

```ts
import { connectTaskPeer } from "@ever-zero/plugin-agent-protocols"
import { unwrap } from "@ever-zero/core"

const peer = await connectTaskPeer({
  endpoint: approvedPeer.endpoint,
  async authorize(endpoint, input, signal) {
    const actor = await identity.current(signal)
    if (!await grants.allow(actor, endpoint, input)) return
    return {
      application: actor.application,
      tenant: actor.tenant,
      principal: actor.principal,
      credential: abort => accounts.bearer(actor, endpoint, abort),
    }
  },
})

const task = await peer.request({ action: "start", messageId, text }, signal)
await privateStore.record(actorKey, task.ref)
const latest = await peer.request({ action: "get", task: task.ref }, signal)
if (latest.status === "completed" && latest.text) {
  displayAsText(unwrap(latest.text))
}
```

All policy and storage callbacks above belong to the application. Authorization must be a repeatable read. It runs before credential resolution, immediately before dispatch and before returning the result. Check the caller and the actual operation, including the remote task and all submitted text. Deny a missing grant. Every request obtains a fresh credential. A reference binds a particular endpoint and actor to the task and context IDs. It detects a mismatch and confers no authority. The remote service must enforce ownership as well.

Use a new caller-owned message ID for each submission. When the task is waiting for input, show the question as plain untrusted text. Have the authenticated user choose an answer, then call `peer.request({ action: "answer", task: task.ref, messageId, text })`. Use `cancel` with the exact reference to stop a task. A sign-in state requires a separately approved account flow. The client omits login URLs, failure diagnostics, tool activity and history. It accepts text only. Structured or file artifacts require a different binding.

The default request deadline is 30 seconds. Input is limited to 8 KiB, returned text to 16 KiB and each complete JSON response to 128 KiB. No operation retries automatically. A timeout does not establish whether an effect took place. Persist the original intent in a host journal, reconcile before another submission and use idempotent downstream effects.

For [live updates](./task-stream.md), enable `streaming: true` on a host that can authorize each task read. Save the handle as soon as the first state arrives. If the task is interrupted, resume observation through a separate subscription.

Use [private context operations](./task-context.md) for a new question in a conversation or a bounded list of its tasks. These require the separate `allowContext` callback.

For a native Rust worker, enable [the task peer](./native-tasks.md). A Rust or TypeScript worker can continue a task started by the other host.

## Attach a local editor

For [retained threads](./editor.md) use `connectNativeEditor` in TypeScript or `editor::Editor::serve` in Rust. Both hosts can restore the same private conversation. Use the temporary binding below for an editor that must release its session on disconnect.

Install `@agentclientprotocol/sdk` alongside the optional package. Import the editor binding from `@ever-zero/plugin-agent-protocols/acp`. Create one connection per transport owner. Wrap the host's writable and readable byte streams in the SDK's `ndJsonStream`. Keep diagnostics off the outgoing protocol stream.

```ts
import { ndJsonStream } from "@agentclientprotocol/sdk"
import { connectEditor } from "@ever-zero/plugin-agent-protocols/acp"

const editor = connectEditor(ndJsonStream(output, input), {
  workspace: absoluteWorkspace,
  async open() {
    const owner = await authenticateEditor()
    if (!owner) return
    const session = await privateSessions.open(owner)
    return {
      conversation: session.conversation,
      authorized: () => stillAuthorized(owner, session.id),
      interrupt: receipt => cancelDelivery(owner, session.id, receipt),
      close: () => privateSessions.close(session),
    }
  },
})
await editor.drained
```

The host resolves an accepted delivery to its own turn when cancelling. Never cancel whatever happens to be active in a shared thread. Bind a fresh session to each editor conversation. Limit each connection to 16 open sessions and each prompt to one text block of at most 8 KiB. The editor cannot supply terminal or file access, extra servers, additional directories, a system prompt or model options. The host can opt into [one-time approvals and questions](./editor-input.md). An unsupported continuation is refused. Use the [browser controls](../067-conversation-clients/guide.md) for account and budget flows.

## Publish tools and skills

The local service example in `examples/agent-loopback` uses the optional Eve provider for inbound [A2A](https://eve.dev/docs/channels/a2a) and [MCP](https://eve.dev/docs/channels/mcp). Its configured task route is `/desk/tasks` and its tool route is `/desk/tools`. Each uses the existing ephemeral principal resolver. The example grants the reader one read-only tool and withholds it from the guest. Direct tools are allowlisted. Invoking the whole agent over the tool endpoint is disabled.

Skill publication makes every packaged skill readable by every authenticated tool client in this example. The example contains one deliberately public procedure. Use a separate deployment, a restricted server or no publication for private skills. A tool filter on the direct tool endpoint does not change the separate agent's own tool grants. Existing data projections use `@ever-zero/proto-mcp`. Outbound connections use [their own grants](../057-optional-integrations/guide.md).

## Advertise an existing service

`createCommerceDiscovery({ origin, endpoint, publish })` returns a Fetch handler for `/.well-known/ucp`. Set the public business origin and the exact same-origin HTTPS base of an existing [Common REST service](https://ucp.dev/2026-08-25/services/common/rest.openapi.json). The host's `publish` check must explicitly allow the profile on each GET or HEAD. The profile advertises the 2026-08-25 [Ask capability](https://ucp.dev/2026-08-25/specification/common/ask/) only. It has an empty payment handler registry. The route has no account, checkout, signing, order or payment methods. Do not mount it until the advertised service is ready.

## Verify locally

```sh
pnpm --filter '@ever-zero-example/agent-loopback^...' build
pnpm --filter @ever-zero/plugin-agent-protocols typecheck
pnpm --filter @ever-zero/plugin-agent-protocols test
pnpm --filter @ever-zero-example/agent-loopback start
```

The protocol tests use paired ACP byte streams, a controlled task peer and local Fetch requests. The loopback exercise uses the installed service provider and the MCP client. It requires the local port 43117 and no hosted account. Run one instance at a time. Hosted identity, payment and external provider access remain separate deployment checks.
