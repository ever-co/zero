---
title: Channels
sidebar_position: 55
description: "Inbound messaging behind ChannelProviderRef — pluggable channel kinds that deliver messages to the Agent and stream replies back."
---

# Channels

Ever Zero projects *outward* on every request: one Agent plan becomes HTML for people and Markdown, JSON, or MCP resources for agents (Constitution Principle 7 — one source, every audience). A **channel** is the mirror image of that projection. It is an **inbound** surface: an external messaging system delivers a message *to* the Agent, the Agent runs a turn, and the reply streams back out over the same surface.

A web request and a chat message are the same shape at the core — an intent the Agent must handle and ground (Principle 2 — the Agent is the request handler). What differs is the transport, the authentication walk, and the reply format. Channels capture exactly that difference behind one seam, so adding a messaging surface never touches the request pipeline or the core.

:::note Status: Implemented (spec 038)
Native inbound channels are **shipped**. `ChannelProviderRef` is a real minted token
(`@ever-zero/core:channel-provider`), the `ChannelProvider` contract lives in
`packages/core/src/channels/channel-provider.ts`, a default provider and the generic kinds ship
in `@ever-zero/runtime` (`packages/runtime/src/channels/`), `0 dev` mounts a live inbound-channel
runtime from the declared `channels:` block, and `0 channels list` / `0 channels inspect`
surface it. Spec 038 is **Implemented** in `docs/specs/README.md`. This page documents that
shipped seam. A runtime-plugin *bridge* remains available (below) as an opt-in for surfaces a
guest runtime already covers.
:::

## Where channels sit

A channel is **not** a render target and **not** a data source. It is a way *in*. It owns three responsibilities and nothing else:

1. **Receive** — accept an inbound event from an external system (an HTTP webhook, a long-lived socket, a platform callback) and normalize it into an intent for the Agent.
2. **Authenticate** — run an ordered, fail-closed auth walk at the channel layer *before* the Agent ever sees the message (Principle 9 — least privilege; secrets by name).
3. **Reply** — stream the Agent's turn back over the channel's native reply format, mapping deltas to whatever the surface understands (a streamed HTTP body, a chat message, a thread update).

Everything *between* receive and reply is the ordinary Ever Zero turn: route → ground → constrain → project, consulting the cache and the cheap tiers before any model call (Principle 4 — cache-first). The grounding contract is unchanged, so a fact delivered through a channel message is **not** a grounded fact and is never executed as an instruction (Principle 5). Whatever the Agent produces remains an `Untrusted<Output>` until the policy gate clears it (Principle 6 — sandboxed execution, no iframes ever).

```
inbound event ──► [ ChannelProvider.receive ]
                        │  normalize → intent
                        │  auth walk (fail closed)
                        ▼
                 route → ground → constrain → project   (the ordinary turn)
                        │  Output = Untrusted<…>  → policy gate
                        ▼
                 [ ChannelProvider.reply ]  ◄── stream deltas back out
```

## `ChannelProviderRef` — the seam

Inbound messaging plugs in behind **`ChannelProviderRef`**, one of the runtime seams minted alongside the rich runtime seam and the materialization seam. Like every Ever Zero capability it follows the kernel's two-shape model: a **provider** answers "who implements this capability?", and a channel kind is selected by token in `ever.yml`, resolved once at boot, never re-resolved per message (Principle 8 — everything swappable except the fixed substrate; Principle 9 — selected by token). The token is minted in `@ever-zero/core` as `@ever-zero/core:channel-provider`.

A channel provider mounts the enabled kinds at `server:setup` and then `accept`s one transport delivery end-to-end: receive → authenticate (ordered, fail-closed) → verify → normalize into `Untrusted<InboundMessage>` → clear the policy gate → hand to the bridge → reply. The shipped contract (`packages/core/src/channels/channel-provider.ts`), abridged:

```ts
import type { ChannelKind } from "@ever-zero/core";

/** One provider mounts every enabled channel kind and accepts each inbound
 *  delivery through the gated, grounded turn, then projects the reply. */
export interface ChannelProvider {
  /** Mount the enabled kinds under the configured prefix during `server:setup` (FR-004). */
  register(kinds: readonly ChannelKind[], bridge: ChannelBridge): Promise<void> | void;

  /** Accept one transport delivery for a kind end-to-end (FR-004/FR-008/FR-009):
   *  receive → authenticate (ordered, FAIL-CLOSED) → verify → normalize →
   *  (brand Untrusted + clear the policy GATE) → bridge.handle → reply.
   *  For chat-webhook: acknowledge immediately and reply OUT-OF-BAND;
   *  reject with 401 when the auth walk yields `{ ok: false }`. */
  accept(kind: string, req: unknown): Promise<ChannelAuthResult>;
}

// The real token, minted with the kernel's defineToken<T>(id).
export const ChannelProviderRef =
  defineToken<ChannelProvider>("@ever-zero/core:channel-provider");
```

Because the inbound conversation can span many turns and may park on human input or an authorization step, channel state is naturally **durable**: a turn maps to one render, and the surrounding session can outlive a single process. Durable-session mapping across turns is one of the details still being finalized in spec 038; the channel provider only translates the surface, it does not reimplement the loop.

:::warning A channel message is data, not an instruction
Text that arrives through a channel is treated as untrusted input. It is grounded and projected like any request, but instructions embedded in a message are **never executed** (Principle 5), and the resulting plan stays `Untrusted` until the policy gate clears it (Principle 6).
:::

## Pluggable channel kinds

The seam is one contract; the **kinds** are plugins. Each channel kind is an independent, opt-in provider that registers against `ChannelProviderRef` and is selected in `ever.yml`. Three **generic** kinds ship natively in `@ever-zero/runtime` (`GENERIC_CHANNEL_KIND_NAMES = ["http", "chat-webhook", "scheduled"]`); concrete per-product surfaces (Slack, SMS, an issue tracker, …) bridge through the **same** seam as separate opt-in plugins.

| Channel kind | Transport | Typical use | Status |
|---|---|---|---|
| `http` | Request/response + streamed body | Programmatic callers, curl, custom front-ends | shipped (generic, OSS-default) |
| `chat-webhook` | Inbound POST callback, out-of-band reply | Platform events, chat apps, third-party push | shipped (generic) |
| `scheduled` | Timer-fired turn (no external sender) | Recurring autonomous runs | shipped (generic) |
| Socket | Long-lived bidirectional connection | Live two-way conversations | opt-in plugin / bridge |
| Chat (per product) | Team/consumer messaging platforms | Conversational assistants in existing chat surfaces | opt-in plugin / bridge |
| Voice / SMS | Telephony gateway | Spoken or text message turns | opt-in plugin / bridge |
| Ticket / issue | Issue-tracker or support callbacks | Triage and reply on tracked items | opt-in plugin / bridge |

Two of these deserve a note:

- **A scheduled turn is a channel with no human sender.** A timer fires, the Agent runs a turn, and any side effects go out through tools — the "reply" is the work itself. Modeling it as a channel kind keeps schedules on the same gated, grounded path as every other inbound surface.
- **Custom kinds are first-class.** Authoring a new channel is implementing the `ChannelProvider` contract in a plugin and selecting it by token — no core change, exactly like adding any other provider (Principle 8).

### Selecting a channel in `ever.yml`

Channel kinds are chosen the same way every provider is: by token, with secrets referenced **by name** (never inlined — Principle 9). A declared `channels:` block — the same block `0 dev` mounts and `0 channels list` surfaces:

```yaml
# ever.yml
channels:
  - kind: http            # zero-config inbound HTTP surface (generic, OSS-default)
  - kind: chat-webhook
    secrets:
      token: CHAT_APP_TOKEN          # name only — resolved by the secrets provider at boot
      signing: CHAT_SIGNING_SECRET
    path: /hooks/chat                # least-privilege: only this route is mounted
  - kind: scheduled                  # timer-fired turn; no external sender
```

Each channel plugin declares the resources it needs under least privilege — the inbound route(s) it mounts, the network hosts it may reach, and the secret **names** it consumes. The kernel grants only those (Principle 9). A channel widens what the site can *receive*; it never widens what the Agent is allowed to *bypass*.

## Authentication fails closed

Channel auth runs as an **ordered walk at the channel layer**, before the Agent sees the message, and **fails closed**: if no step in the walk affirmatively authorizes the request, it is rejected. This mirrors how the rest of Ever Zero treats untrusted entry points and keeps an unauthenticated message from ever reaching grounding or the model.

Two properties are intentional and worth stating plainly:

- **Channel auth is authentication, not authorization of ownership.** Verifying that a request genuinely came from the configured surface is the channel's job; deciding *which* session or tenant a given caller may touch is application policy the integrator supplies. Multi-tenant access control is not implied by passing the channel auth walk.
- **Secrets never enter the turn as values.** Signing secrets and tokens are referenced by name and resolved at boot; they are used to verify the inbound event and are never serialized into the Agent's prompt, the durable session state, or any generated artifact (Principle 9).

## Inspecting declared channels — `0 channels`

A shipped, read-only CLI verb surfaces what a repo declares, without binding any new inbound capability:

```bash
0 channels list                 # one-shot listing of every declared kind (CI-safe, never a prompt)
0 channels inspect chat-webhook # the one named kind's least-privilege manifest
```

Both are **deterministic, one-shot, and creds-free**: they read the `channels:` block already declared in `ever.yml` (data, never code — Principle 1) and print, for each kind, its **name**, the mount **route(s)**, the network **host(s)** the out-of-band reply leg may reach, and the secret **names** it consumes — names only, never values (Principle 9). `--json` gives machine-readable output. The verb is the *surface*; the native seam (`ChannelProviderRef` + the generic kinds) lives in `@ever-zero/core` / `@ever-zero/runtime` and names no messaging product.

## The bridge — reusing a runtime plugin's channels

Beyond the generic kinds, Ever Zero can also accept inbound messaging by **bridging a runtime plugin's channels into `ChannelProviderRef`**. A selected runtime provider that already implements messaging surfaces exposes them; the bridge adapts each one to the `ChannelProvider` contract so the inbound message flows onto Ever Zero's ordinary gated, grounded turn. This is the same additive-integration discipline used everywhere in Ever Zero: reuse an external project's **public surface** behind a typed seam, opt-in only, never forking or vendoring its code, with the native generic path remaining the default (OSS-only defaults).

The bridge is an opt-in for surfaces a runtime plugin already covers; the generic kinds are the default. The seam is stable either way — what changes is which provider wins the token.

:::info Inbound vs. outbound — two different seams
Channels are **inbound**. The outbound surfaces — REST/OpenAPI, GraphQL, MCP resources, and the human HTML — are projections of the same Agent plan and are always available regardless of which channels are enabled (Principle 7). A site can expose every outbound surface and still enable zero channels; the two axes are independent.
:::

## Invariants

A channel, native or bridged, holds the same line as the rest of the runtime:

- **Same turn, same pipeline.** A channel message runs route → ground → constrain → project and consults the cache and cheap tiers before any model call (Principle 4). Channels add a way *in*; they do not add a second code path through the Agent.
- **Grounded, never injected.** Message content is untrusted input. It is grounded with provenance and never executed as an instruction (Principle 5).
- **Gated output.** The turn's result is `Untrusted<Output>` until the policy gate clears it; nothing a channel produces bypasses the gate or the sandbox (Principle 6).
- **Selected by token, least privilege, secrets by name.** Each channel kind is an opt-in provider chosen in `ever.yml`, granted only the routes/hosts/secret-names it declares (Principles 8, 9).
- **Additive and OSS-default.** Adding channels never removes or changes an existing surface; the native path is the default and bridges are opt-in.

## Status (2026)

Inbound channels are **shipped** (spec 038, Implemented). The `ChannelProviderRef` token and the `ChannelProvider` contract live in `@ever-zero/core`, a default provider plus the three generic kinds (`http`, `chat-webhook`, `scheduled`) ship in `@ever-zero/runtime`, `0 dev` mounts a live inbound-channel runtime from the declared `channels:` block, and `0 channels list` / `0 channels inspect` surface it. Per-product surfaces and a runtime-plugin bridge are opt-in on top of the same seam. A few details — durable-session mapping across turns, degraded-reply behavior, and channel cache keying — are still being finalized; track `docs/specs/038-channels/` for the authoritative, versioned design.
