# @ever-zero/plugin-runtime-eve

The optional Eve service provider implements `AgentRuntimeRef` (035, 043, 056). It uses the public service client, installed as an optional peer. The development dependency pins the compatibility suite to 1.32.0. No provider SDK is required by core.

## Select the provider

Register this plugin with the host and grant it the named secrets. For an existing authenticated service use the following project configuration.

```yaml
runtime: eve
eve:
  mode: attach
  baseUrlSecretName: EVE_BASE_URL
```

The CLI also accepts the existing `providers.agent: eve` selection with options nested under `runtime.eve`. Declare one options block. An options block alone never selects a runtime. Include only explicitly configured service transports, for example `channels: [http, chat-sdk-whatsapp]`. Without an explicit list the adapter retains the eight legacy descriptors for compatibility. Descriptors alone do not install a transport.

The service URL can include a reverse-proxy prefix. The client also accepts a legacy URL ending in `/eve/v1`. Set `EVE_ROUTE_AUTH_TOKEN` through the secret provider to match the service's configured bearer policy. A shared service credential does not authenticate individual visitors. The host must authorize the session's owner before attaching, resuming or closing it. Use a distinct caller-scoped client where the service enforces per-user membership.

## Modes and ownership

- **Attach and remote** connect to an existing deployment. They never start or stop it. A failed health probe blocks boot.
- **Subprocess** uses the local CLI installed in a reviewed build project, runs `eve build` then `eve start`, and probes loopback port 43117. Development mode runs `eve dev`. Provide `eve.codegen.outDir` or prepare `ever.output/eve`. Keep executable artifacts and installed dependencies outside the facts tree. The materialization handoff accepts only declared paths from the host, validates each batch before writing and refuses linked parent directories. Hosts must review and validate generated code before supplying it to the build. Keep the project directory under exclusive operator control.
- **Secrets** for the supervised process include `AI_GATEWAY_API_KEY` and `EVE_ROUTE_AUTH_TOKEN` when available. Other credentials are not inherited from the parent shell. Use a separately managed service for custom deployment configuration. Choose a persistent workflow store before relying on restart recovery.
- **Channels, schedules and connections** are descriptors. The service project owns actual binding and dispatch. Installing an integration and configuring its service account are separate steps. See [optional integrations](../../../docs/specs/057-optional-integrations/guide.md).

## Requests and conversations

A one-shot render opens an isolated session and retires it when the stream closes. The adapter sends grounding as client context and requests a structured plan. The receipt must settle successfully with a committed reply in the matching turn. A paused or failed delivery cannot publish a plan. The downstream rendering kit and policy gate still validate untrusted output.

For multi-turn work, use `runtime.sessions.openSession(handle)`, then `session.facet.generate(prompt)` for typed plans or `session.conversation?.send(message)` for an interactive reply. Use `respond` for pending questions and approvals and `cancel(turnId)` for the targeted turn. Cancelling an observation with an abort signal only stops the client read. Resume an authorized session by ID. Closing a session ends it on the service. Disposing an attached runtime only disconnects it.

Use `send(message, { onAccepted })` to record a receipt before reading. For [recovery](../../../docs/specs/059-agent-operations/recovery.md), reauthorize the session, attach by ID and call `conversation.recover?.(receipt)` to read a retained text reply from the service snapshot. The read never resubmits the prompt. A deliberate keyed HTTP send can resolve to an earlier admission. If the original reader has already passed it, the adapter uses a separate reader from the beginning of the same session. This can read more history. Prefer receipt recovery when a completed answer is all you need.

## Verification

Run `pnpm --filter @ever-zero/plugin-runtime-eve test` after building dependencies. The installed client reads deterministic HTTP and NDJSON responses. Additional tests exercise absent peers, legacy injected clients, real child processes, health checks and output validation. The live test needs a model credential and an operator-provided `EVE_LIVE_PROJECT_DIR`. It does not provision infrastructure.

### Private turn input

The optional Eve provider exposes `conversation.attachments` and `conversation.inspect()` through the public client. The adapter sends inline documents, PDFs, PNG, JPEG or WebP up to 2 MiB total. It does not retrieve remote URLs. Hosts must authorize and check the content first. The inspection view includes committed replies and reported token totals. Treat an absent price as unknown and keep inspection responses private. See [session input](../../../docs/specs/059-agent-operations/conversation-input.md).

### Restoring a question

Call `inspect()` on the reader's newly attached session. Check `turn.prompts` for active questions and supported choices. Answer with the current interaction ID and one text value or option ID. Callback addresses and sign-in codes stay out of the projected prompt. The [private input contract](../../../docs/specs/059-agent-operations/conversation-input.md) describes the limits.

Use [private progress](../../../docs/specs/059-agent-operations/progress.md) on a fresh session handle to restore a provisional display. The adapter limits inspection and recovery to the selected conversation. Configure the caller binding consistently across workers.

[Concurrent delivery](../../../docs/specs/059-agent-operations/concurrency.md) uses the service's steering policy by default. Choose `policy: "queue"` to wait for an ordinary turn. Cancellation is turn-wide. Inspect receipts to see whether a follow-up joined a running turn.

The optional callback on `respond(answers, signal, onAccepted)` receives the new provider delivery ID before the continued response is read. An application can retain it in a [private operation journal](../../../docs/specs/067-conversation-clients/guide.md).

## Optional sandbox definition

Use `@ever-zero/plugin-runtime-eve/sandbox` only in a service project with the provider SDK installed. The [binding guide](../../../docs/specs/069-agent-workspace/service.md) covers trusted local use, Docker, the optional Vercel Sandbox and a host-provided environment. A client cannot change an active service's isolation policy.

Import `defineServiceEvaluation` from `@ever-zero/plugin-runtime-eve/evals` in a provider test project. The [evaluation guide](../../../docs/specs/059-agent-operations/evaluations.md) explains the shared gates, optional scores and when to use the session runner instead. Keep provider-native artifacts private.

Use the optional `@ever-zero/plugin-runtime-eve/delegation` entry for [dynamic delegation](../../../docs/specs/060-agent-delegation/routing.md) in a 1.31 service project. Keep the existing session client independent of project-only imports. The service root copy inherits capabilities, so approve that whole environment before offering a child.

## Private Slack controls

The optional `@ever-zero/plugin-runtime-eve/slack` entry requires Eve 1.31.0 or later. In an interaction-card renderer pass the provider card and presentation options to `privateSlackControls`. Embed the returned actions block in the private layout if present. The original route always comes from the provider card. Leave callback authentication and answer admission with the provider. See [private controls](../../../docs/specs/066-conversation-channels/cards.md).

For a persistent host with its own driver and journal, use `sessionEnvironment` from `@ever-zero/plugin-runtime-eve/sessions` with the custom binding. The [host guide](../../../docs/specs/072-sandbox-sessions/guide.md) explains build preparation, ownership, keyed sessions and suspension. Install the optional `@ever-zero/sandbox-hosted` peer in the service project.

## Embedded applications

Use `@ever-zero/plugin-runtime-eve/embedded` with Eve 1.32 or later for an explicit storage binding, optional local browser memory or IndexedDB and a dynamically authorized subset of reviewed tools. See the [embedded application guide](../../../docs/specs/073-session-records/guide.md) for the trust boundaries of the experimental provider entry.

## Private memory

For an optional Eve [memory slot](https://eve.dev/docs/memory), install `@ever-zero/plugin-recall` in the same service. Import `scopedMemory` from `@ever-zero/plugin-runtime-eve/memory`. Each turn uses a current authenticated scope and a host-projected query. [Service bindings](../../../docs/specs/064-scoped-recall/providers.md#bind-a-service-slot) cover the read policy and optional completion and pre-compaction capture. No history is saved automatically by this adapter.

## Optional follow-ups

Use `followUpHook` from `@ever-zero/plugin-runtime-eve/hooks` with Eve 1.32.0 in a selected service project. Bind the authenticated channel, host permission check, fixed message and last permitted turn. The service owns admission. The [follow-up guide](../../../docs/specs/059-agent-operations/session-events.md#use-a-service-callback) covers when the callback skips a proposal and how TypeScript and Rust workers can instead use committed events.
