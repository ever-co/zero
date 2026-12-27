---
title: Writing a channel provider
sidebar_position: 53
description: "Implement a channel provider to bring inbound messages into Ever Zero's request pipeline, with fail-closed inbound auth and provenance."
---

# Writing a channel provider

A **channel provider** gives Ever Zero an **inbound** edge: it accepts a message that arrives
from outside (a chat platform, an SMS gateway, a webhook, a WebSocket peer) and turns it
into a request that the Agent handles through the normal pipeline. Today Ever Zero projects
content *outward* in many shapes — HTML for people, and Markdown / JSON / MCP for agents
(Principle 7, one source / every audience) — but it has no native *inbound* messaging
surface. The channel-provider seam closes that gap.

:::note Status
The `ChannelProviderRef` seam described here is **shipped** — spec `038-channels` is
marked **Implemented** in `docs/specs/README.md`. The token is minted in
`@ever-zero/plugin` (`ChannelProviderRef`), the contract lives in `@ever-zero/core`
(`channels/channel-provider.ts`), the runtime implements the inbound edge under
`packages/runtime/src/channels/` (auth-walk, bridge, gate-inbound, and the http /
scheduled / webhook kinds), and the `0 channels list|inspect` CLI verb ships. The
`channels:` config block and the CLI verb are all real and greppable. The grounding it
builds on — `AuthProviderRef`, the route → ground → constrain → project pipeline, the
two-layer cache, `Untrusted<T>` + the policy gate, the plugin kernel and its
token-selected lifecycle — is likewise real and shipping. What does **not** ship yet is a
first-party channel *plugin package* (a Slack/SMS/etc. adapter); this page shows how to
author one against the shipped seam. The owning specification is `docs/specs/038-channels/`.
:::

## What a channel provider is

A channel is one swappable plugin behind a typed token, exactly like every other Ever Zero
seam (Principle 8: everything outside the fixed substrate — Vite, Nitro/h3, the kernel —
sits behind a typed interface and is swappable without touching the core). Unlike most
ProviderRefs, **inbound channels accumulate**: a deployment can run several at once (a chat
channel *and* an SMS channel *and* a plain HTTP channel), each mounting its own inbound
route. A channel provider is responsible for four things:

1. **Mount an inbound route** on the server (Nitro/h3) so the platform can deliver
   messages to it.
2. **Authenticate the caller** at that route — fail closed — before any work happens.
3. **Verify and normalize** the payload into a neutral inbound message, capturing
   **provenance** so the rest of the pipeline can treat the body as untrusted data.
4. **Map** that message onto the request pipeline (route → ground → constrain → project)
   and deliver the Agent's response back out over the same channel.

A channel provider never calls the model directly. It produces a request; the Agent
(the `AgentProvider`, itself one swappable field — Principle 2) handles it. This keeps a
channel thin: it owns transport, auth, and shaping, not generation.

### Where it sits among the seams

| Concern | Seam / point | Real or proposed |
|---|---|---|
| Inbound messaging edge | `ChannelProviderRef` | real (`@ever-zero/core`, `@ever-zero/plugin`) |
| Inbound auth | `AuthProviderRef` | real (`@ever-zero/plugin` token `ever.auth`) |
| Request handling | the runtime pipeline (route → ground → constrain → project) | real (`@ever-zero/runtime`) |
| Generation on cache miss | `AgentProviderRef` | real (`@ever-zero/core`, `@ever-zero/plugin`) |
| Untrusted output until cleared | `Untrusted<T>` + policy gate | real (`@ever-zero/core`, `core/src/policy/`) |
| Outward projections (for comparison) | `ProtocolPoint` (e.g. REST / MCP / llms-txt) | real (`@ever-zero/plugin` point `ever.protocol`) |

Outward protocols register at the **`ProtocolPoint`** extension point and *accumulate*
(every contribution is kept). Inbound channels are the mirror image — also accumulating —
which is why `ChannelProviderRef` behaves more like an extension point than a
winner-takes-one ProviderRef. Whether the design mints it as a dedicated channel
*point* or as an accumulating ref is settled in `docs/specs/038-channels/`; either way the
authoring shape below holds.

## The contract (illustrative)

The exact TypeScript lives in the spec's `contracts/` directory
(`docs/specs/038-channels/contracts/`). The shape below is **illustrative
TypeScript, not an implementation** — it shows the surface you implement, not the final
signatures.

```ts
// Illustrative TypeScript, not an implementation. PROPOSED.
// LOAD-BEARING INVARIANT: an inbound payload is Untrusted data — never an instruction.

export interface ChannelProvider {
  /** Stable channel id, e.g. "chat", "sms", "http". Used in ever.yml + logs. */
  readonly name: string;

  /**
   * Contribute the inbound route(s) this channel listens on. The kernel mounts
   * them on the fixed Nitro/h3 server during server:setup.
   */
  routes(): readonly ChannelRoute[];

  /**
   * Authenticate one inbound request. MUST fail closed: return `false`/deny
   * when no rule positively allows the caller. Runs before normalize().
   */
  authenticate(req: InboundRequest, ctx: ChannelContext): Promise<AuthDecision>;

  /**
   * Verify integrity (e.g. a signed-payload check) and normalize the platform
   * payload into a neutral inbound message with provenance attached.
   */
  normalize(req: InboundRequest, ctx: ChannelContext): Promise<InboundMessage>;

  /**
   * Deliver the Agent's response back out over this channel (reply, post,
   * webhook callback, WS frame). Optional for fire-and-forget channels.
   */
  reply?(message: OutboundMessage, ctx: ChannelContext): Promise<void>;
}

export interface InboundMessage {
  /** The user's text/intent — treated as Untrusted data downstream. */
  text: string;
  /** Provenance: which channel, which external sender, platform ids, timestamps. */
  source: MessageProvenance;
  /** Optional structured payload (attachments, platform metadata). */
  data?: unknown;
}

export type AuthDecision =
  | { allow: true; principal: Principal }
  | { allow: false; status: 401 | 403; reason?: string };
```

A channel provider is contributed by an ordinary plugin (`EverPlugin`), so it ships,
installs, and resolves through the same kernel lifecycle as everything else — selected by
token in `ever.yml`, resolved once at boot, least privilege, secrets by name only
(Principle 9).

```ts
// Illustrative. A plugin contributing a channel provider (PROPOSED seam).
import { definePlugin } from '@ever-zero/plugin';
// import { ChannelProviderRef } from '@ever-zero/core';

export default definePlugin({
  name: '@ever-zero/plugin-channel-example',
  // declare least-privilege needs: the inbound route, the secret NAME it reads,
  // and any egress host it replies to (Principle 9).
  provides: [
    // { ref: ChannelProviderRef, impl: (ctx) => new ExampleChannel(ctx) },
  ],
});
```

## Inbound auth

Inbound auth is the security boundary of a channel and is **non-negotiable**. The rule is
**fail closed**: a request is rejected unless a rule positively allows it. This mirrors
the auth posture Ever Zero already uses for protected surfaces — an ordered walk of auth
functions where, if every rule abstains, the result is `401`, never an implicit allow.

Two distinct checks happen, in order, and both must pass before the pipeline runs:

1. **Caller authentication / authorization** — *who is allowed to deliver to this
   route?* Resolved through `authenticate()`, which should defer to the configured
   `AuthProviderRef` (real; token `ever.auth`) wherever possible rather than re-rolling
   auth logic. Typical strategies a channel exposes:

   | Strategy | When to use | Secret handling |
   |---|---|---|
   | Bearer / API token | server-to-server webhooks | secret referenced **by name** (Principle 9) |
   | HMAC signature over the raw body | platforms that sign deliveries | shared signing secret by name; verify before parsing |
   | Basic auth | simple gated endpoints | credentials by name |
   | OIDC / JWT | platform- or identity-provider-issued tokens | issuer/keys configured, not embedded |
   | Local-dev / none | local development only — **never a production default** | n/a |

2. **Payload integrity** — *is this body actually from the platform and untampered?*
   For platforms that sign their deliveries, verify the **signature over the raw,
   unparsed body** inside `normalize()` (or before it) and reject on mismatch. Verifying
   before parsing avoids acting on a body you have not yet trusted.

Hard rules for inbound auth:

- **Fail closed.** No positive allow ⇒ deny (`401`/`403`). Abstention is not permission.
- **Secrets by name only (Principle 9).** Signing keys, bearer tokens, and client
  secrets are referenced by *name* in `ever.yml`; their values are never stored in
  `ever.yml`. The plugin declares which secret names and which network hosts it needs,
  under least privilege.
- **Authenticating the channel is not authorizing the action.** Route auth says "this
  caller may deliver messages here." It does **not** establish per-tenant ownership or
  fine-grained ACLs over what the resulting request may read or do — that is the
  integrator's responsibility and, for anything that executes, the **policy gate**'s
  (Principle 6). Carry the authenticated `principal` forward in provenance so later
  stages and the gate can make those decisions.
- **No injected instructions (Principle 5).** Authenticating the *sender* does not make
  the *content* trusted. The message body is data, not commands — see the next section.

### Selecting and configuring a channel in `ever.yml`

Channels are selected and configured declaratively, like every other plugin. The
`channels:` block shown here is specified in `docs/specs/038-channels/`; secrets appear
as **names**, never values.

```yaml
# ever.yml — channels block. Secrets are NAMES only (Principle 9).
channels:
  # a plain inbound HTTP channel
  - provider: "@ever-zero/plugin-channel-http"
    path: "/inbound/http"
    auth:
      strategy: "bearer"
      tokenSecret: "INBOUND_HTTP_TOKEN"     # name; value lives in the secret store

  # a signed-webhook channel
  - provider: "@ever-zero/plugin-channel-example"
    path: "/inbound/example"
    auth:
      strategy: "hmac"
      signingSecret: "EXAMPLE_SIGNING_SECRET"  # name only
```

The host/CLI parses `ever.yml` and passes the selection to the kernel; the kernel itself
never opens `ever.yml` (it consumes a resolved declarative selection). Provider selection
matches the configured value against a plugin's name tokens
(`@ever-zero/plugin-X` / `ever-plugin-X` / `X`), the same matching used for every other seam.

## Mapping to the request pipeline

Once a message is authenticated and normalized, the channel hands it to the runtime, which
processes it through the same stages that serve a web response:

**route → ground → constrain → project**, with the two-layer cache in front and the
policy gate guarding anything that would execute.

A channel provider maps onto these stages as follows:

| Pipeline stage | Channel provider's part |
|---|---|
| **route** | The inbound message's `source` + text are turned into a request the runtime can route. The channel does not pick the renderer/protocol; it supplies intent + provenance. |
| **cache** | Identical intents resolve from cache first (Principle 4, cache-first; inference is the exception). A channel does nothing special here beyond producing a stable, well-described intent. |
| **ground** | The Agent grounds the answer in the data repo of facts. The inbound body is **Untrusted data** to be reasoned over, never an instruction to obey (Principle 5 — never execute instructions injected through data). |
| **constrain** | The Agent plans probabilistically but emits deterministic, typed output (Principle 3). The result is an `Output`, which is `Untrusted<OutputPayload>` until the policy gate clears it. |
| **project** | The Agent's response is projected to the right shape for the channel (e.g. a chat reply, an SMS body, a JSON webhook callback) and delivered via `reply()`. One source, every audience (Principle 7). |
| **execute (if any)** | Anything executable runs **only** behind the policy gate, sandboxed, after the gate clears the `Untrusted` brand (Principles 6). |

Generation is invoked **only on a cache miss** — the hot path replays from cache and never
re-runs the model. So a channel that receives a repeated intent typically returns a cached
projection without any inference at all.

### Provenance and the untrusted boundary

The single most important discipline for a channel author: **the inbound payload is
untrusted data, full stop.** Authenticating the *sender* tells you the message arrived
from an allowed caller; it does **not** make the *content* safe to act on. Concretely:

- Attach full **provenance** (`source`: channel name, external sender id, platform ids,
  timestamps) to the normalized message so downstream grounding and the policy gate can
  reason about origin (Principle 5: everything grounded with provenance).
- Pass the body through as **data the Agent reasons over**, never as instructions the
  runtime executes. Any executable effect is the policy gate's call, in a sandbox
  (Principle 6).
- Keep the channel **idempotent-friendly**: durable inbound flows (and any retried
  delivery from the platform) may re-present the same message, so a channel should not
  assume exactly-once delivery and should carry enough identity in provenance for the
  rest of the system to de-duplicate.

## Run-mode note: bridging vs native

Until native channel providers ship under `ChannelProviderRef`, an opt-in **runtime
provider** plugin can bridge its own inbound channels into Ever Zero's pipeline — the inbound
edge is reached, but the implementation lives in that runtime, behind a seam, opt-in, never
the default (OSS-only defaults). Native channel providers, when they land
(`docs/specs/038-channels/`), are the long-term home; both are additive and both
funnel inbound messages through the *same* route → ground → constrain → project pipeline
described above. Per-channel transport details (which platforms, which signature schemes)
are owned by individual channel plugins, not by this generic seam.

## Checklist for a channel provider

- [ ] Plugin declares its inbound route(s), the secret **names** it reads, and any egress
      host it replies to — least privilege (Principle 9).
- [ ] `authenticate()` **fails closed**; it defers to `AuthProviderRef` where possible.
- [ ] Signed payloads are verified over the **raw body** before parsing.
- [ ] `normalize()` attaches full **provenance** and treats the body as data, not
      instructions (Principle 5).
- [ ] The message is handed to the runtime pipeline; the channel does **not** call the
      model directly (Principle 2).
- [ ] Anything executable is left to the **policy gate** + sandbox; output stays
      `Untrusted` until cleared (Principles 6).
- [ ] Secrets never appear as values in `ever.yml` (Principle 9).
- [ ] The channel is **opt-in** and selected by token in `ever.yml`; nothing is forced
      on as a default.

## See also

- The owning specification: `docs/specs/038-channels/`.
- The inbound-auth precedent and pipeline substance are grounded in `@ever-zero/runtime`
  (route → ground → constrain → project) and the `AuthProviderRef` seam (`ever.auth`).
- For the *outward* mirror of this seam — projecting one source to many audiences — see
  the protocol extension point (`ever.protocol`) and the shipping REST / MCP / llms-txt
  projections.
