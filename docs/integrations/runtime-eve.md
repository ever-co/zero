---
title: "Eve service provider"
sidebar_position: 2
description: "Connect a supervised or independently operated agent service to Ever Zero."
---

# Eve service provider

Use `@ever-zero/plugin-runtime-eve` when an application needs an independently running [Eve service](https://eve.dev/docs/guides/client). The plugin implements `AgentRuntimeRef`. The host can instead choose the [native runtime](../specs/059-agent-operations/spec.md) or [Flue](./runtime-flue.md). Document routes, access checks, facts and rendering remain with Ever Zero.

The development and transport tests pin `eve@1.32.0`. The core session adapter retains compatibility with the earlier 1.30 peer. Use 1.31 or later for dynamic model delegation. Install the peer alongside the plugin in the host. A supervised build project also needs its own local CLI and dependencies. Keep application code, installed packages and the durable workflow store outside the facts tree.

## Connect an existing service

Register the provider and grant access to the named environment variables. A minimal selection for a preconfigured service is shown below.

```yaml
runtime: eve
eve:
  mode: attach
  baseUrlSecretName: EVE_BASE_URL
  channels: [http]
secrets:
  eve_base_url: EVE_BASE_URL
  route_auth: EVE_ROUTE_AUTH_TOKEN
```

Set `EVE_BASE_URL` to an operator-controlled HTTPS service origin. A reverse proxy prefix or an existing URL ending in `/eve/v1` is supported. Use loopback for local development. If the service uses route bearer authentication, configure `EVE_ROUTE_AUTH_TOKEN` to match it. These names are resolved through the host's grants. A health check can succeed while the session route rejects unauthenticated requests. The environment variable alone does not configure service authentication. Declare an [HTTP channel policy](https://eve.dev/docs/guides/auth-and-route-protection) in `agent/channels/eve.ts` that accepts and validates the selected credential. A route credential identifies the service client. Establish user identity and session ownership separately.

For a shared service, pass a trusted credential source to `createEveRuntime` as its second argument. Bind the callbacks to your host authentication system. `currentVerifiedActor` and `grants` below belong to the application.

```ts
const runtime = createEveRuntime(ctx, {
  scope: () => currentVerifiedActor(),
  authorize: (actor, sessionId) => grants.bearerFor(actor, sessionId),
})
```

Return an application, tenant and principal from the scope callback. For a new session the ID is initially absent. The source must check the caller's current access before providing each short-lived credential. The health probe retains a separate credential. If authorization fails, the adapter refuses dispatch. The service must verify the bearer and enforce remote session ownership. See [caller identity](../specs/059-agent-operations/caller-identity.md).

The CLI also reads `providers.agent: eve` with a nested `runtime.eve` options block. Use one options block. Omitting the selection keeps the native default. A URL alone does not choose an operating mode.

| Mode | Who starts the service | What happens at shutdown |
|---|---|---|
| `subprocess` (default) | The supervisor builds and starts the project on `127.0.0.1:43117`. Development mode uses the CLI's development server. | The host stops its own child. |
| `attach` | An operator starts the project. The plugin checks readiness. | The host disconnects. |
| `remote` | An external deployment owns the service, TLS and callback routes. | The host disconnects. |

Each mode needs a working health route. A failed readiness probe stops boot. The supervisor passes a small operating environment and named model and route credentials when provided. It does not forward arbitrary shell secrets. Use a separately managed service for custom credentials, private networking, multiple replicas or specialized runner configuration.

## Supervise a build project

```yaml
runtime: eve
eve:
  mode: subprocess
  eveVersion: "1.32.0"
  codegen:
    outDir: ever.output/eve
  commit_generated: false
```

Prepare a reviewed project in that directory with the local CLI installed, a configured model and the required agent modules. Run the project's build independently before cutover. The version option records the requested build version. It does not install dependencies or migrate existing files.

The [materialization contract](../specs/037-generation-layer/spec.md) describes the producer. With a producer bound, the plugin declares the required manifest and accepts only its declared paths. The host owns validation and approval of generated code. Keep the output directory under exclusive operator control. Without a producer, provide the project yourself. Typical artifacts include the agent entry, assembled instructions, sandbox module, tools, connections, schedules and copied skill files. Generated TypeScript is a build artifact.

Use the [integration guide](../specs/057-optional-integrations/guide.md) for registry installation, account setup and additional execution providers. Configure the following independently.

- **Sandbox.** The materializer can receive a backend preference. The actual project chooses its sandbox and enforces filesystem, network and process limits. The framework's server sandbox and the service's sandbox are distinct.
- **Channels.** List only configured names. Omitting the list preserves the eight legacy descriptors. An empty list exposes none. Additional adapters such as `chat-sdk-whatsapp` and `photon-imessage` need explicit bindings. Browser applications can use HTTP. A descriptor does not start a webhook or grant permission.
- **Schedules.** Each entry names a schedule and a cron expression. Choose one scheduler per occurrence. When using the native SQLite scheduler instead, run ticks from the host and deduplicate downstream effects using the occurrence ID.
- **Connections.** Supply names and kinds (`mcp` or `openapi`). The service project owns credentials, OAuth scopes and operation filters. Native outbound MCP uses its own explicit grants.

## Local service ports

Supervised mode uses `127.0.0.1:43117` by default. Give concurrent projects distinct `localPort` values between 1024 and 65535 and separate output directories. A real launcher checks whether the address is already occupied immediately before starting its child. This check is not a port reservation. Use exclusive build workers and service authentication. Attach and remote modes use the selected service URL and reject a local port override.

## Provider modules and upgrades

The adapter uses the public client and session event projection. The operator's project owns authoring, models, workflow tools, schedules, connections, channels, memory, sandbox, extensions and evaluation modules. User-interface bindings belong to the application. Keep experimental modules behind explicit selection in the provider project.

The provider's `test/public-modules.test.ts` checks the installed package's public export names on every upgrade. An added, removed or renamed module requires an ownership decision. The check never loads application frameworks, starts a tool or provisions a service. Passing this check establishes the module inventory. Use the [delivery gates](../specs/056-portable-agent-runtime/delivery.md) and the [site and agent guide](../guides/site-and-agent.md) to check runtime behavior.

## Serve a page or continue a conversation

For a page, the request facet sends the grounded intent with a structured output schema. Text progress and tool calls are provisional. A successful response requires a handled delivery and a committed reply in the matching turn. A paused or failed delivery cannot publish a plan. The active kit and policy gate still validate the untrusted result. One-shot renders retire their isolated session when the stream closes.

For a conversation, use the session-bound facet. The host controls whether to resume the same authorized session for a later request.

```ts
const session = await runtime.sessions.openSession(handle);
const conversation = session.conversation;
if (!conversation) throw new Error("Interactive sessions unavailable");
const reply = await conversation.send(message, {
  policy: "queue",
  idempotencyKey: operationId,
  onAccepted: receipt => journal.save(owner, session.id, receipt),
});
```

Here `journal` is an application-owned private store. Bind the receipt to the authenticated caller, service deployment and session. On a pause, present the pending request to its intended audience and answer by interaction ID using `respond`. Do not reuse an old approval after the outstanding request changes. Use `cancel(turnId)` to target the observed work. A reader's abort signal detaches the read. The `compact`, `clear` and `prewarm` controls are optional.

Resume by ID after authorization and use [reply recovery](../specs/059-agent-operations/recovery.md) to read a retained completed reply without executing a new turn. End the session explicitly through `closeSession`. The service owns retention and durability. Use a persistent store and test restart, retention expiry and callback availability on the actual deployment.

## Local round trip

After installing workspace dependencies and building the framework, run `pnpm --filter @ever-zero-example/agent-loopback start`. This example reserves port 43117 and starts a real supervised project with a deterministic test model, an explicitly configured local shell and two independent test readers. It checks that an authenticated second reader cannot inspect the owner’s session through a reused handle or a fresh attachment by ID. It verifies an inline attachment, admission, completion, reattachment, [inspection](../specs/059-agent-operations/conversation-input.md), token totals, recovery and closure without a hosted model. Production projects need their own channel policy and sandbox definition. A production service build can decline to choose a sandbox even when the local shell package is installed.

With immediate run-data expiry a successful end request may retire the journal before the client observes the final event. The adapter treats `session_expired` after an admitted end as terminal. Recovery reads and failed control submissions still report errors.

## Optional completion hook

Use `sessionDataHook` from `@ever-zero/plugin-runtime-eve/hooks` to publish a [reviewed report](../specs/059-agent-operations/application-data.md#show-progress-from-a-service) on a service timeline. Read it with `runtime.applicationData(session, policy)` through the caller-bound runtime. Native TypeScript and Rust hosts can share a separate conditional feed.

Use the [inline follow-up adapter](../specs/059-agent-operations/session-events.md#use-a-service-callback) in an authenticated provider project. The entry point `@ever-zero/plugin-runtime-eve/hooks` targets the public hooks API in 1.32.0. Other hosts can enforce the same turn limit with [native follow-ups](../specs/059-agent-operations/session-events.md#request-a-follow-up).

## Upgrade and verification

A saved workflow can require the version that created it. Check unfinished sessions before retiring that deployment. Keep compatible workers available until work finishes when deployment routing supports it. A new process starting successfully does not confirm that an older workflow can replay.

The adapter converts a `409 session_stranded` from the SDK to `SessionRecoveryRequiredError`. Keep the original receipt and phase. Stop automated redelivery and reconcile prior effects with the operator. A replacement conversation needs a new, authorized request. Do not copy pending answers, old grants or accepted operations into it. A channel address and an explicit session ID have different [provider recovery behavior](https://eve.dev/docs/concepts/execution-model-and-durability#stranded-sessions). A replacement session that identifies a predecessor is ineligible for automatic follow-ups in this adapter.

1. Preserve the agent scope and route prefix. Back up workflow state and drain incompatible callbacks. Verify each integration against the chosen service release.
2. Run `pnpm --filter @ever-zero/plugin-runtime-eve test` after building dependencies. The installed client uses a deterministic HTTP transport in the offline suite.
3. Exercise the [private application action](../specs/059-agent-operations/application.md). Check authorization again on replay and verify that the application never publishes private replies.
4. Verify real webhooks, account grants, model output and queue delivery separately on an isolated deployment. An offline pass cannot establish provider availability.

See the [capability map](../specs/056-portable-agent-runtime/capabilities.md) for provider ownership and the [operating plan](../specs/056-portable-agent-runtime/plan.md) for remaining gates.

## Bind an isolated environment

The [optional sandbox entry](../specs/069-agent-workspace/service.md) configures the environment and selector in the service project. Keep the chosen environment consistent with the boot preference. Selecting a runtime, attaching a client or publishing a tool grants no additional host file access.

## Bind an isolated program

A service project can [review the program catalog](../specs/063-turn-composition/programs.md) before registering a workflow tool. The provider needs a project build with the isolated runtime, plus a durable worker for resumable operations. Keep direct tool grants independent.
