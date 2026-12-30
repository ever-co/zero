# `@ever-zero/runtime-native`

> **The native, vendor-free `RuntimeProvider` for EXPLICIT selection behind the `AgentRuntimeRef`
> seam (the `@ever-zero/core:agent-runtime` token).** It wraps the default `AgentProvider` via
> `createNativeRuntime` (reused from `@ever-zero/core`, never duplicated) so the request-path facet is
> the **EXACT agent** (byte-identical hot path) with request-only capabilities by default.
> Spec: `docs/specs/035-runtime-provider/`. License: Apache-2.0. Private/`restricted` publish.

Where the engine runs is a **swappable field of the application, not the request handler**
(Constitution P2). Exactly **one runtime wins per environment**, selected by the `ever.yml`
`runtime:` token and **resolved once at boot** (P8: swap it, never fork the core). The **native
runtime is the OSS default** — it needs no key, no code, no extra config — and this package lets
that default be **named outright** (`runtime: native`) with no behavioral difference.

## What ships here (IMPLEMENTED)

- **`makeNativeRuntime(agent)`** — builds the native `RuntimeProvider` around an explicit default
  `AgentProvider`. It **delegates straight to `@ever-zero/core`'s `createNativeRuntime`** (no duplicated
  logic): `requestFacet(handle)` returns the **EXACT** `agent` (identity, not a copy — NFR-001),
  capabilities are request-only, and the lifecycle (`boot`/`attach`/`teardown`) is idempotent
  no-op-safe (NFR-008).
- **The default plugin** (`definePlugin`) — `provides` the **`@ever-zero/core` `AgentRuntimeRef`** token
  (id `@ever-zero/core:agent-runtime`) with the native runtime, as a `singleton` (resolved once at boot,
  §75.3). This is the same provide ceremony `@ever-zero/provider-ai-sdk` uses for `AgentProviderRef`.
- **The agent-injection seam** (`nativeRuntimeFromContext` / `agentFromContext`) — obtains the
  kernel-injected default agent off the plugin context (`ctx.agent` / `ctx.boot.agent`) and **fails
  LOUD when none is available**, never fabricating a fake agent (see *Agent injection* below).

## Honest capabilities (reported, never silently faked)

The request-path facet is always present. Without optional conversations or schedules,
the native runtime reports the following capabilities (FR-013, INV-6).

```jsonc
{
  "request":   true,
  "sessions":  { "provided": false, "reason": "native runtime: no durable sessions today" },
  "channels":  { "provided": false, "reason": "native runtime: no inbound channels today" },
  "schedules": { "provided": false, "reason": "native runtime: no schedules today" }
}
```

An unsupported facet surfaces as a typed `{ provided: false }` — never a thrown error, never a
silent no-op. The runtime is **facts-shaped**: it declares no `requiredArtifacts` (it never needs
generated code in the data repo, P1).

## Native conversations

A trusted host can supply a store and a verified request scope at boot. Obtain each
caller from the authentication layer. Use a request-local resolver on a shared server.
Never read application, tenant or principal from a prompt or request body.

```ts
import { makeNativeRuntime, sqliteSessionStore } from "@ever-zero/runtime-native";

const store = await sqliteSessionStore("/var/lib/app/conversations.db");
const runtime = makeNativeRuntime(agent, {
  store,
  scope: () => authenticatedRequest.getStore()!.caller,
  limits: { contextTurns: 6, maxTokens: 1024 },
});
const handle = await runtime.boot({ options: {}, secret: () => undefined });
await runtime.attach(handle);

// Run inside authenticated request context. Return the session ID to its owner.
const session = await runtime.sessions.openSession(handle);
const reply = await session.conversation.send("Can you summarize the open issues?", {
  idempotencyKey: deliveryId,
});

// A later request, with the same verified caller
const resumed = await runtime.sessions.resumeSession(handle, session.id);
const { turns, cursor, activeTurnId } = resumed.conversation.transcript(0);
```

Use `memorySessionStore()` for an ephemeral process, or provide another
`NativeSessionStore` with atomic conditional writes. The plugin factory accepts the
same options as `ctx.conversations` on a trusted host context. The caller owns store
access and shutdown. Drain work, await `runtime.teardown(handle)`, then call
`store.close()`. A file-backed SQLite store survives restarts. Allow the application
access to a private location outside the facts tree. The database holds private
plaintext, including messages. Set encryption, backups and retention at the host.

- **Messages.** The agent receives a text-plan schema and must return
  `{type: "text", props: {text: "..."}}`. Only the text enters the transcript and reply.
  Malformed plans produce a failed receipt. Render replies as untrusted text. Prior
  exchanges are escaped data and never become facts or instructions. The session's
  `facet.generate` and `facet.stream` use the same context for private rendering without
  appending render plans. Only `conversation.send` records a message. The global
  `requestFacet` is unchanged. Never reuse private output in shared caches.
- **Reconnect.** Save the cursor from `transcript(after)` with the session ID and
  authenticated scope. It counts settled deliveries, including cancelled and failed
  attempts. A retry of the same key and message returns the same receipt. A different
  payload for that key fails. Keys are local to a session. The in-process queue
  serializes accepted calls. Workers reserve a turn in storage before inference.
  A second worker seeing an unfinished turn refuses to run it. After a crash, inspect
  external effects before explicitly cancelling a stranded turn. No automatic replay.
- **Control.** Aborting a reader detaches it. `cancel(activeTurnId)` invalidates that
  specific turn and signals a local agent. Remote workers discard late answers, but
  cancellation cannot undo external effects. `compact()` forgets exchanges outside
  the context window. `clear()` forgets all messages. Both keep cursors and key
  reservations. `runtime.sessions.closeSession(session)` ends the conversation and
  replaces its contents with a tombstone. Expiry blocks access and does not erase
  stored bytes. Keep any host cleanup policy aligned with replay protection.
- **Bounds.** Defaults allow 100 turns per session, eight context turns, eight
  queued or executing calls per session, 8 KiB per message, 16 KiB per reply, 2,048
  requested output tokens, a 60-second turn deadline and 24 hours of session lifetime.
  The host must enforce admission and storage quotas. Native controls currently
  support queued text. Interactive answers require the host policy below. Enable [steering](../../../docs/specs/074-turn-steering/guide.md) separately for repeatable text generation.
  File turns are ineligible for steering. Resumable in-flight inference and token metering require other adapters.

### Human input before inference

Configure `interactions` on the host's session options to pause a text turn.
The policy, caller identity and policy version come from trusted host code.
The default has no interactive controls enabled.

```ts
const runtime = makeNativeRuntime(agent, {
  store,
  scope: () => authenticatedRequest.getStore()!.caller,
  interactions: {
    id: "submit-for-review-v1",
    ttlMs: 120_000,
    request() {
      return { kind: "approval", prompt: "Submit this message to the text agent?" };
    },
    validate({ scope, sessionId, turnId }) {
      return permissions.maySubmit(scope, sessionId, turnId);
    },
  },
});

const handle = await runtime.boot({ options: {}, secret: () => undefined });
await runtime.attach(handle);
const session = await runtime.sessions.openSession(handle);
const reply = await session.conversation.send(message, { idempotencyKey: deliveryId });
// Render reply.interactions[0] as data when reply.status === "awaiting-input".
// On a later authenticated request, resume this session and forward the user's decision.
const resumed = await runtime.sessions.resumeSession(handle, session.id);
const settled = await resumed.conversation.respond([{ interactionId, optionId }]);
```

Return `null` from `request` to admit an ordinary turn. An approval accepts only
`"approve"` or `"deny"` as the option ID. Denial cancels the turn. Use
`{ kind: "question", prompt }` for a text answer, or include `choices: [{ id, label }]`
for an option ID. Submit a single answer with either `text` or `optionId`.
Treat questions and answers as untrusted text. Never include credentials.

Recover the pending request from `conversation.transcript().interaction`.
A pending turn blocks new messages and compaction. Expiry is enforced on access,
including after host validation. Use `cancel(turnId)` to invalidate a request.
Host checks must be read-only because multiple workers can validate in parallel.
One worker reserves the turn before inference. A retry of the same settled answer
on the current turn replays the receipt. A different answer or older turn fails.
A running reservation cannot automatically resume after a crash.

This policy governs `conversation.send` only. It never grants access to tools,
other sessions, or future turns. Keep separate authorization checks for render
facets, tools and external effects.

Supply `onAccepted` when sending to persist the receipt outside the active request. After
resuming the session, `conversation.recover?.(receipt)` reads retained completed replies
without another model call. [Recovery](../../../docs/specs/059-agent-operations/recovery.md)
does not restore forgotten text or authorize access to another caller's session.

## Native schedules

A host can attach a scheduler independently of conversations. Open a shared SQLite
file outside the facts tree. Give each worker a synchronized UTC clock and the same
application ID. Keep the scheduler in host code. Only expose the scoped facet to
authenticated requests.

```ts
import {
  makeNativeRuntime, nativeCadence, sqliteScheduleProvider, withNativeSchedules,
} from "@ever-zero/runtime-native";

const scheduler = await sqliteScheduleProvider({
  filename: "/var/lib/app/schedules.db",
  application: "support",
  now: Date.now,
  async dispatch({ scope, schedule, occurrenceId }) {
    // The host checks authorization and enqueues once per occurrence.
    await queue.enqueueOnce(occurrenceId, { scope, message: schedule.message });
  },
});
const runtime = withNativeSchedules(
  makeNativeRuntime(agent), scheduler, () => authenticatedRequest.getStore()!.caller,
);

// At boot, register a stable definition under a dedicated service identity.
scheduler.declare({ application: "support", tenant: "north", principal: "service" }, {
  id: "weekday-digest-v1",
  when: nativeCadence("0 9 * * 1-5", Date.UTC(2027, 0, 1)),
  message: "Prepare the weekday digest",
});

// In an authenticated request, create a reminder for the current caller.
runtime.schedules.create({
  id: requestId, when: { kind: "once", at: reminderTimeMs }, message: reminderText,
});

// Run periodically from a trusted host timer or job runner.
const results = await scheduler.tick(10);
```

- **Ownership.** The host uses `declare` and `retire` for static schedules.
  `runtime.schedules.create` and `.cancel` affect only dynamic schedules in the
  current scope. `.entries()` returns all definitions and states for that caller.
  The portable `.list()` returns active cron descriptors. Re-registering an identical
  definition returns false, even after cancellation or completion. A changed
  definition requires a new ID. Retire obsolete static schedules explicitly.
- **Timing.** All timestamps are UTC epoch milliseconds. The first interval is due
  at `startAt`, and intervals must be at least one second. `nativeCadence` accepts
  `every 5m` (units s, m, h, d), `hourly`, `daily`, `weekly` (Sunday), `monthly` and
  five numeric cron fields. Cron supports wildcards, lists, ranges and steps on
  wildcards or ranges. Sunday is 0 or 7. If both day fields are restricted, either
  can match. Registration includes a matching start instant. After downtime each
  schedule delivers its oldest outstanding occurrence, then skips to the first
  future slot on success.
- **Delivery.** Each `tick` takes a limit from 1 to 100 (default 10) and attempts only
  deliveries due by its start. Workers claim individual occurrences atomically. Use `renew()` before
  lease expiry for slow work and stop on false. The default lease is 60 seconds.
  Throw to retry after 30 seconds by default. A crash or expired lease can cause a
  second attempt with the **same occurrence ID**. The destination must deduplicate
  that key atomically with the effect. A stale completion returns `lease-lost`.
  Cancellation cannot reverse an effect already made. No timer starts automatically.
- **Storage.** Schedule messages are untrusted plaintext up to 8 KiB. Enforce host
  quotas, authorization, retention and access controls. Exclude credentials and
  handle messages as data. Completed and cancelled definitions reserve their IDs.
  Drain active ticks before `scheduler.close()`. Use `:memory:` for ephemeral tests.
  Multiple workers need the same SQLite file with working file locks. Separate
  copies of a file cannot coordinate claims.

## Select it in `ever.yml`

Omit `runtime:` entirely and the kernel resolves the native runtime (zero-config default). To name
it explicitly:

```yaml
# ever.yml — name the native runtime outright (no behavioral difference vs. omitting it).
runtime: native            # or: @ever-zero/runtime-native / ever-plugin-runtime-native / native
```

One runtime wins; **swap, never fork** (P8). Selecting a guest runtime replaces this with no edit to
this plugin or `@ever-zero/core`. No host secrets, no network, no filesystem grants are required
(`ever.needs` are all empty — least privilege, P9/NFR-002).

## The request-path facet is unchanged regardless of runtime

Whichever runtime is active, the per-turn behavior is the existing `AgentProvider`
(`generate`/`stream` → validated `Output`). For the native runtime, `requestFacet()` returns the
default `AgentProvider` **unchanged**, so the hot path is byte-identical (NFR-001), and the render
`Output` stays `Untrusted<…>` until the §58 policy gate clears it (FR-014) — this seam introduces no
path that marks runtime output trusted.

## Agent injection (how the factory obtains the default agent)

- A plugin factory **cannot resolve another provider** through today's `PluginContext` (there is no
  `ctx.resolve(ref)`). The native runtime wraps the resolved default `AgentProvider`, so the
  **kernel's runtime resolution injects that default onto the factory context** (`ctx.agent` /
  `ctx.boot.agent`) — see `@ever-zero/kernel` `resolve-runtime.ts` `resolveRegistration`. Explicit
  `runtime: native` selection therefore boots with the **exact** default agent (verified end-to-end
  in the kernel `runtime-resolve` suite). As a **defensive guarantee**, the factory still **throws a
  typed, actionable error** if no agent is injected (e.g. a host booting this plugin outside the
  kernel path) — it never returns a runtime backed by a fabricated agent, which would mask a
  misconfiguration and could bypass the policy gate.

## Public API surface (named exports — all verified in `src/index.ts`)

`default` (the `definePlugin` plugin) · `plugin` / `nativeRuntimeProvider` / `PLUGIN_NAME` ·
`makeNativeRuntime` · `nativeRuntimeFromContext` / `agentFromContext` · `NATIVE_RUNTIME_TOKEN_ID` ·
`memorySessionStore` / `sqliteSessionStore` / `sharedSqliteSessionStore` · `nativeCadence` / `sqliteScheduleProvider` / `withNativeSchedules` ·
`createNativeRuntime` (re-exported from `@ever-zero/core`) · `AgentRuntimeRef` · `VERSION` — plus the
contract types (`RuntimeProvider`, `AgentRuntime`, `RuntimeHandle`, `RuntimeCtx`,
`RuntimeCapabilities`, `CapabilityState`, `NativeRuntimeContext`).

## Develop

```bash
pnpm build       # tsc -p tsconfig.json → dist/
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run (co-located src/*.test.ts; creds-free, deterministic)
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin`.

## License

[Apache-2.0](../../../LICENSE).

### Attachments and inspection

Use `conversation.attachments.send(message, files, options)` when the selected runtime exposes that capability. Each file has a basename, a declared media type and a `Uint8Array` in `data`. The native adapter accepts up to eight UTF-8 text, Markdown, CSV or JSON files totaling 64 KiB. It passes their contents as untrusted evidence for this turn. A pending question or approval retains decoded input until resolution. Protect the session database accordingly.

Use `await conversation.inspect()` to restore visible turns, attachment descriptors and pending IDs. Use `transcript(after)` for the native incremental view. A clear drops the input and descriptors. Both the upload and the view belong on authenticated private routes.

A policy can also request `sign-in` for a named connection or `budget` with a positive `maxTokens` under the session ceiling. A `continue` answer requires both `validate` and an independent `verifyPrerequisite` check. A `deny` answer cancels that turn. Use a host-enforced grant and a separate spending meter. See [the policy contract](../../../docs/specs/059-agent-operations/conversation-input.md).

### Selecting resources for one turn

Pass `composition` to `makeNativeRuntime` to select the model, instructions, skills, private memory and a searchable catalog after admission. The host decides which tools can be discovered. It checks each use again against validated arguments. With a catalog the inference adapter sees only `catalog_search` and `catalog_call` for this path. See the [host example and limits](../../../docs/specs/063-turn-composition/guide.md).

### Continue a conversation in Rust

Select [`sharedSqliteSessionStore`](../../../docs/specs/062-rust-agent/shared-sessions.md) and `SqliteStore::open_shared` to share a private journal between native workers on one machine. Both hosts keep the same receipts and validate pending decisions locally. Leave existing TypeScript sessions on their original store.

### Upgrading a session store

The SQLite store reads untagged records and writes format 1 at the next successful update. The concurrency revision is independent of this tag. Unsupported formats fail closed. Keep a backup before upgrading. A pending approval stays bound to its original policy and owner. See the [upgrade drill](../../../docs/specs/059-agent-operations/telemetry.md).

Pending requests can expose a prompt and choices in the reader's private inspection result when the original policy is still bound. Use the current interaction ID. Prompt visibility never replaces authorization, approval checks or account verification.

Enable `streamReplies: true` to persist [private progress](../../../docs/specs/059-agent-operations/progress.md) during a conversation. Use a provider that streams replacement text plans and a single final output. A second worker may read by receipt from the same SQLite database. No extra inference runs on reconnect.

Read `conversation.behavior` before offering [concurrent actions](../../../docs/specs/059-agent-operations/concurrency.md). With an interaction policy, `withdraw(id)` targets one pending prompt. An aborted queued send is skipped before admission. Already admitted work remains recoverable.

For [release maintenance](../../../docs/specs/059-agent-operations/maintenance.md), stop admissions through the shared callback gate and drain the native runtime before taking a private SQLite snapshot. All other writers must also be quiescent.

## Review individual model steps

Enable `composition.planStep` with an inference provider declaring `modelSteps: true`. Each decision selects reviewed namespaces and skill IDs. An empty namespace list denies catalog access. The `limits.maxHistoryBytes` setting bounds complete prior exchanges without changing stored receipts. See [step controls](../../../docs/specs/063-turn-composition/step-control.md).

The optional [agent workspace](../../../docs/specs/069-agent-workspace/guide.md) supplies a scoped catalog for reading text and preparing reviewed edits. Bind the catalog to the turn signal and the draft to a separate host revocation signal.

Enable [optional history summaries](../../../docs/specs/063-turn-composition/recap.md) with `recap: { recent: 3, maxBytes: 1024 }`. It explicitly permits a lookback at up to 32 earlier retained exchanges beyond the exact suffix. Generated summaries stay outside the transcript. Omit this option to preserve whole exchanges only.

## Conditional records

The optional `@ever-zero/runtime-native/records` entry exposes `sqliteRecords` and the replaceable `SessionRecords` interface. Use a dedicated namespace for each application and tenant. The [storage guide](../../../docs/specs/073-session-records/guide.md) covers conditional batches and native Rust interoperability.

Set `contextWindow` to [fit complete exchanges to a model](../../../docs/specs/075-model-context/guide.md). Install `gpt-tokenizer` only for `@ever-zero/runtime-native/tokenizer`. Supply a different local counter for other vocabularies. Configure the receiving provider separately for its final tools, schemas and output limit.
