---
title: The channel provider seam
sidebar_position: 53
description: "How Ever Zero receives an inbound message — the ChannelProviderRef seam, channel kinds, the Untrusted InboundMessage, and the bridge that hands a turn to the same Agent that renders a page."
---

# The channel provider seam

Ever Zero projects **outward** by default: every response it ships is a projection of facts — HTML
for people, Markdown/JSON/MCP for agents (Principle 7). What Ever Zero historically could **not**
do is *receive* a message and act on it. The only inbound surface was an HTTP request for a
page or route that the runtime already serves; every protocol Ever Zero ships emits, none ingest.

The **channel provider seam** adds the missing return leg. It is the typed attachment point by
which an external message — an HTTP call, a chat platform's webhook, a scheduled tick — is
received, authenticated under least privilege, normalized into a transport-neutral message,
and **bridged into the existing request pipeline** so the **same Agent that renders a page**
handles it. The reply is then projected back out the channel as the same structured output a
render produces. An Ever Zero project becomes something you can *drive*, not only *browse* — without
writing application code in your data repo, and without baking any messaging product into the
framework.

This seam has **shipped** (spec 038, Implemented). `ChannelProviderRef` is a real minted token
(`@ever-zero/core:channel-provider`), the three generic kinds `http` / `chat-webhook` / `scheduled`
ship in `@ever-zero/runtime` (`packages/runtime/src/channels/kinds/`), `0 dev` mounts a live
inbound-channel runtime from the declared `channels:` block, and `0 channels list` / `0 channels
inspect` surface the mounted channels. It is a capability token plus an extension point, additive
to the kernel — nothing existing is removed or changed. It is specified in
`docs/specs/038-channels/` (cite that dir for the full contract and acceptance scenarios). A few
details remain genuinely open — durable-session mapping, degraded-reply behavior, and channel
cache keying — and are called out inline below.

:::note Native, generic, pluggable
This page describes the seam in **native, generic** terms. Ever Zero ships **no** messaging product
as a built-in or default. The generic HTTP kind (no third-party credentials) is the OSS-default
path that works with zero plugins; concrete per-product channels — and a selected guest
runtime's own channels — bridge through this **same** seam as separate opt-in plugins.
:::

## What `ChannelProviderRef` is

`ChannelProviderRef` is a typed capability token, minted with the kernel's `defineToken<T>(…)`
machinery (proposed token id `ever.channel`). Like every other Ever Zero provider seam, **exactly
one implementation wins per environment**: you select it by token in `ever.yml`, the kernel
resolves it **once at boot**, and the inbound path never re-resolves. Swap the whole channel
layer by installing a different plugin — never by forking the core (Principle 8).

A channel is the **attachment / lifecycle facet** of the broader runtime seam. The primary
runtime seam, `AgentRuntimeRef` / `RuntimeProviderRef` (`docs/specs/035-runtime-provider/`),
owns boot/attach/run, sessions, schedules, and durable execution; a channel is the specific
facet that *receives* a message and bridges it *into* that runtime and pipeline. Durable
continuation of a long-lived conversation is therefore the runtime seam's concern, not the
channel's — see [Durable conversations](#conversations-and-durable-continuation) below.

### Provider versus contribution

Ever Zero draws a consistent line between a **provider** (one winner per environment) and a
**contribution point** (many accumulate, all run). Channels use both:

| Concept | Token id | Cardinality | Role |
|---|---|---|---|
| `ChannelProviderRef` | `ever.channel` (proposed) | **one** wins per environment | mounts the kinds, runs auth/verification, normalizes payloads, gates, bridges, projects replies |
| `ChannelKindPoint` | `ever.channel-kind` (proposed) | **many** accumulate, all run | the extension point individual channel **kinds** register through |

This mirrors the existing kernel pattern — one `ProtocolPoint`/`SkillPoint`/`ToolPoint`
*contribution* set, resolved against single-winner provider refs. Enable two kinds at once
(say HTTP + scheduled) and **both** mount and run, while exactly **one** `ChannelProvider`
owns mounting, auth, and normalization (spec 038 acceptance #8).

## Channel kinds

A **channel kind** is a pluggable *transport shape* registered as a contribution. Each kind
declares four things (spec 038 FR-004):

- **mount** — the inbound route/prefix it owns (stable, crawlable — Principle 11);
- **authenticate** — its ordered, fail-closed [auth-strategy walk](#authentication-fail-closed-least-privilege);
- **verify** — a signature/replay check for transports that define one, run **before**
  normalization (a failed verification never reaches the bridge);
- **normalize** — how a raw payload becomes a transport-neutral
  [`InboundMessage`](#the-inboundmessage-envelope).

The contract specifies **three generic kinds**, described only as transport shapes — **no
messaging product is named** (spec 038 FR-012/FR-013):

| Kind | Trigger | Ack model | Reply path | Verification emphasis |
|---|---|---|---|---|
| `http` | direct request to the mounted route | inline — the turn runs before responding | the projected output **is** the response (or a stream) | caller auth (bearer / JWT / OIDC), or an explicit anonymous strategy |
| `chat-webhook` | asynchronous inbound webhook | acknowledge immediately; the turn runs after | **out-of-band** via the kind's `reply` verb | **signature verification + replay defense** at `verify`, before normalize |
| `scheduled` | a timer/cron tick (no human sender) | none — no inbound request awaits a response | out-of-band, if the turn produces one | internal trigger; sender kind `scheduled`; no inbound signature |

`http` is the **zero-config default** kind: it exists even with no per-product plugin and no
third-party credentials, so it is the OSS-default inbound path. The `scheduled` kind
*consumes* the cadence authored by the existing `0 schedule` verb / `ever.yml` `schedule:`
block — it synthesizes a tick into an inbound turn, it does **not** redefine that verb or own
cron infrastructure. Plugins may contribute additional kinds (including per-product channels)
through `ChannelKindPoint`.

## The inbound request flow

The seam's load-bearing invariant is that an inbound turn **reuses the existing render
pipeline unchanged**. Channels add an inbound *front-half* and a reply *back-half* around the
same `route → ground → constrain → project` path that serves a page (spec 038 FR-006/FR-015).
The full bridge is:

```
receive → authenticate → verify → normalize → (gate) → handle → reply
                                                          │
                                  ┌───────────────────────┘
                                  ▼   the UNCHANGED render pipeline (003-runtime-lifecycle)
                            route → ground → constrain → project
```

Stage by stage:

1. **receive** — the `ChannelProvider` accepts a delivery on a kind's mounted route (or a
   scheduled tick fires).
2. **authenticate** — the kind's ordered, **fail-closed** auth-strategy walk runs. If every
   strategy skips, or any rejects, the result is **401** and **no handle is created** — auth
   never falls open to an unauthenticated turn.
3. **verify** — for a signed transport, the signature and timestamp are checked (replay
   defense). A missing/malformed signature or a stale timestamp is rejected here, **before**
   normalization; it never reaches the bridge.
4. **normalize** — the raw, verified payload becomes a transport-neutral
   [`InboundMessage`](#the-inboundmessage-envelope), branded `Untrusted`.
5. **gate** — the `Untrusted<InboundMessage>` MUST clear the **policy-before-execution gate**
   (`docs/specs/016-policy-gate/`) before the bridge hands it to the Agent. Message content is
   **data, never a prompt**: instructions embedded in a message are not executed, and any
   tool/skill/memory access the turn triggers clears the same gate (Principle 5, Principle 6).
6. **handle** — a `ChannelBridge` threads the gate-cleared message into the **unchanged**
   request pipeline. The Agent handles the turn into the **same structured `Output`** it
   produces for a render — there is no second renderer.
7. **reply** — the handled `Output` is projected back out through the kind's `reply` verb
   (request/response or out-of-band) and optional `stream` verb. The reply is the same
   structured output projected bi-modally (a human rendering or an agent-facing
   Markdown/JSON payload as the channel dictates) — **not** a separate, free-form output path
   (Principle 7, Principle 3).

The `http` kind runs the turn inline and the projected output *is* the response. The
`chat-webhook` kind acknowledges the inbound request immediately and delivers the reply
out-of-band once the turn completes. The `scheduled` kind has no human sender and no request
awaiting a response.

### The `InboundMessage` envelope

Whatever the transport, a payload is normalized into one uniform unit so the bridge and the
Agent handle every channel identically (spec 038 FR-005):

| Field | Type | Notes |
|---|---|---|
| `channel` | `string` | the channel kind/instance that accepted the delivery |
| `sender` | `{ id?: string; verified: boolean; kind?: 'human' \| 'scheduled' \| 'service' }` | authenticated identity; `verified` reflects the **auth walk**, not trust of the *content*; a scheduled tick has sender kind `scheduled` |
| `conversation` | `ConversationRef` (`string`) | correlation handle tying messages on one channel together |
| `parts` | `MessagePart[]` | transport-neutral content (`text` / `data` / `ref`) — **data, never a prompt** |
| `raw` | `unknown` | the original payload, for plugins; never auto-trusted, never executed |
| `receivedAt` | `string` (ISO-8601) | acceptance timestamp |

The whole envelope is `Untrusted<InboundMessage>` — the existing `Untrusted<T>` brand
(`docs/specs/002-core-contracts/`) applied to inbound — and cannot reach the Agent or any
tool until the gate clears it. The handled reply is `Untrusted<OutputPayload>`, the same type
a render returns.

## Authentication: fail-closed, least-privilege

Route authentication is an **ordered, fail-closed walk** of the kind's configured strategies.
Each strategy, given the raw request, returns one outcome:

| Outcome | Meaning |
|---|---|
| `authenticated(principal)` | this strategy claims and authenticates the request (first to authenticate wins) |
| `skip` | this strategy does not apply; try the next |
| `reject` | deny — short-circuits the walk |

The walk reduces to a single result. If **all strategies skip** or **any rejects**, the result
is **401** with **no handle created** — auth never falls open (spec 038 FR-009). Common generic
strategy shapes a provider may ship (described as shapes, never as products) include
`anonymous` (an *explicit* public opt-in that requires the manifest to declare it),
`shared-secret`, `hmac` (signature header + timestamp + tolerance for replay defense),
`bearer`, `jwt`, and `oidc`.

Every credential is referenced **by name** (pattern `^[A-Z][A-Z0-9_]*$`) and resolved through
the secrets provider — a secret value is **never** stored in `ever.yml`, and an unresolvable
secret name fails **loudly at boot**, not on the first payload (Principle 9, spec 038 FR-011).

Each kind also declares a **least-privilege manifest** the kernel reads at resolve — the
inbound `routes` it mounts, the `network` hosts its out-of-band reply leg may reach, and the
secret `names` it needs. A capability the manifest does not declare is unavailable to the
channel (Principle 9, spec 038 FR-010).

## Declarative configuration

Enabling channels requires **no code** in the data repo — a channel is selected and configured
declaratively, with secrets by name only (Principle 1, the facts-never-code HARD RULE):

```yaml
# ever.yml — declarative selection + config only; secrets by NAME.
providers:
  channel: "@ever-zero/channel-default"     # selects the ChannelProviderRef impl (one wins)

channels:
  prefix: "/channels"                  # route prefix the provider mounts kinds under
  kinds:
    - kind: "http"                     # the zero-config OSS-default kind
      route: "/ping"                   # mounts at /channels/ping
      methods: ["GET", "POST"]
      auth: [{ strategy: "bearer", secret: "PING_TOKEN" }]   # NAME only

    - kind: "chat-webhook"
      route: "/ingest"                 # mounts at /channels/ingest
      methods: ["POST"]
      auth:
        - strategy: "hmac"
          secret: "INGEST_SIGNING_SECRET"  # NAME only; resolved by the secrets provider
          header: "X-Signature"
          timestampHeader: "X-Timestamp"
          toleranceSeconds: 300            # replay defense
      needs: { network: ["hooks.example.com"], secrets: ["INGEST_SIGNING_SECRET"] }

    - kind: "scheduled"
      cadence: "0 9 * * *"             # consumes the 0 schedule / ever.yml cadence
      auth: [{ strategy: "anonymous" }]    # internal trigger; allowAnonymous required
```

Selecting **no** channel provider adds nothing: no inbound route mounts beyond the
pages/routes the runtime already serves, no auth strategy runs, and the project behaves
exactly as it does today. Channels are additive and optional (spec 038 acceptance #1).

## Conversations and durable continuation

An `InboundMessage` carries a transport-neutral `conversation` correlation handle so multiple
messages on one channel are tied together. That per-turn handle is owned here; the **durable
continuation** of a long-lived conversation across restarts — and the at-least-once / overlap
semantics of scheduled ticks — belong to the runtime / durable-execution seam
(`docs/specs/035-runtime-provider/`), not to channels (spec 038 FR-016). The exact mapping
between a channel's `ConversationRef` and a runtime's durable-session id is the channel↔runtime
seam, routed to 035 and flagged as an open clarification in spec 038.

## Guest-runtime channels bridge through the same seam

A selected guest runtime (an opt-in runtime plugin, per `docs/specs/035-runtime-provider/`)
may ship **its own** channels. When it does, those channels bridge through this **same**
`ChannelProviderRef` / `InboundMessage` contract rather than introducing a parallel inbound
path — they fill the inbound gap behind this seam until native per-product channels land. The
core never names that runtime; the bridge contract is defined here, and the concrete per-runtime
wiring ships with the runtime plugin under its own spec (spec 038 FR-014).

## Where the contract lives

The seam is **core**, with the plumbing layered exactly where Ever Zero's existing seams sit (spec
038 CON-001):

| Concern | Package |
|---|---|
| `ChannelProviderRef`, the `ChannelKind` / `InboundMessage` contract, the auth/gate/bridge shapes | `@ever-zero/core` |
| the `ChannelKindPoint` extension point | `@ever-zero/plugin` |
| the inbound-bridge plumbing + the generic `http` / `chat-webhook` / `scheduled` kinds | `@ever-zero/runtime` |
| the `0` surfacing (a verb to list/inspect channels) | `apps/cli` |
| **per-product channel integrations** and the **guest-runtime channel bridge** | separate opt-in plugins under `packages/plugins/*` (their own specs) |

No messaging product is named anywhere in `@ever-zero/core`, `@ever-zero/plugin`, or `@ever-zero/runtime`.

## Boundaries (by design, not gaps)

The channel seam deliberately does **not** own:

- the **runtime lifecycle** seam (`AgentRuntimeRef` / `RuntimeProviderRef`) and **durable
  execution** — `docs/specs/035-runtime-provider/`;
- the base **`AgentProvider` / `Output` / `Untrusted<T>`** contracts — `docs/specs/002-core-contracts/`;
- the **policy-before-execution gate** itself — `docs/specs/016-policy-gate/`;
- the **request pipeline** the bridge plugs into (`route → ground → constrain → project`,
  tiers, two-layer cache) — `docs/specs/003-runtime-lifecycle/`;
- the **outward** protocols / projection (`@ever-zero/proto-rest`, `@ever-zero/proto-mcp`,
  `@ever-zero/llms-txt`) — those *emit*; channels *receive*. MCP-as-output is not a channel;
- any **per-product channel** plugin or the **guest-runtime channel bridge** wiring — their
  own specs.

Several questions are genuinely open and tracked as clarifications in `docs/specs/038-channels/`:
whether a kind may opt into an explicit public/anonymous endpoint, the exact degraded-reply
behavior on budget exhaustion, scheduled delivery/overlap semantics, the channel↔runtime
durable-session mapping, cache keying of an inbound turn, and reply-modality selection.

## How it honors the Constitution

| Principle | How the channel seam honors it |
|---|---|
| **1 — facts, never code** | a channel is selected and configured declaratively in `ever.yml`; no code is required in the data repo to receive a message |
| **3 — deterministic output** | a channel reply is recovered to determinism at projection — the same constrained-decode-into-typed-`Output` discipline as a render |
| **5 — no injected instructions** | message content is **data, never a prompt**; embedded instructions are not executed |
| **6 — sandboxed, gated** | every inbound payload is `Untrusted` until the policy gate clears it; no iframe is introduced |
| **7 — one source, every audience** | inbound is the **return leg** of bi-modal projection; a channel reply is the same structured output projected for humans or agents |
| **8 — everything swappable** | the whole channel layer sits behind `ChannelProviderRef` + `ChannelKindPoint`; swap or extend by plugin, never by forking the core; no product baked in |
| **9 — runtime install, least privilege, secrets by name** | providers and kinds are selected by token, constrained by a least-privilege manifest, with fail-closed auth and secrets by name only |
| **12 — TypeScript-first, one spec** | the contract ships as part of the single TypeScript runtime; later language runtimes follow the same `ChannelProvider` / `InboundMessage` contract |
