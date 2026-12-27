---
title: "Add channels"
sidebar_position: 54
description: "Enable inbound messaging channels in Ever Zero through opt-in plugins selected in ever.yml, under least-privilege and the policy gate."
---

# Add channels

A **channel** is an *inbound* entry point: a way for a message to reach your Agent from
the outside — an HTTP webhook, a chat platform, an email or SMS bridge, an issue or
pull-request event. This is the mirror image of Ever Zero's outbound projections (REST, MCP,
GraphQL, `llms.txt`), which expose your facts *to* callers. A channel lets a caller start
or continue an Agent conversation.

:::note Status: implemented (spec 038)
Native inbound channels **ship today**. The `ChannelProviderRef` seam is minted in
`@ever-zero/core` (`packages/core/src/tokens.ts`), `@ever-zero/runtime` provides the default channel
provider (`createDefaultChannelProvider`: receive → authenticate → verify → normalize →
gate → bridge → reply), the `0` dev server wires a live `POST /channels/<name>` inbound
route (`apps/cli/src/channels-runtime.ts`), the `channels:` block is validated by the
`ever.yml` schema (`apps/cli/src/ever-yml-schema.ts`), and `0 channels list|inspect`
surfaces the declared kinds. Channels are still fully **opt-in** — no channel is on unless
you declare one.
:::

## The model

Channels follow the same rule as everything else in Ever Zero that is not the fixed substrate:
they are **swappable plugins**, not core code (Principle 8). You do not write channel code
in your data repo — the repo holds facts (Principle 1). You **enable** a channel by
selecting its plugin in `ever.yml`; the kernel loads it at boot, under least privilege,
with secrets referenced **by name only** (Principle 9).

Two things make a channel different from an ordinary plugin, and both are about trust:

1. **A channel is an inbound boundary.** Anything that arrives over a channel is data from
   the outside world. Ever Zero treats generated and inbound material as `Untrusted` until the
   policy gate clears it, and it **never executes instructions injected through data**
   (Principle 5, Principle 6). A message body is content to ground on, not a command to
   obey.
2. **A channel needs a verified sender.** Most real channels sign their webhooks or carry
   a bearer/OIDC credential. Authentication runs at the channel layer and **fails closed** —
   if no rule accepts the request, it is rejected.

```
inbound message ──▶ [channel plugin] ──▶ verify sender (fail closed)
                                     └──▶ wrap payload as Untrusted
                                          └──▶ Agent turn ──▶ policy gate ──▶ Output
```

## The seam: `ChannelProviderRef`

Inbound messaging plugs in behind a single seam, **`ChannelProviderRef`**
(`@ever-zero/core:channel-provider`). A channel provider's job is to:

- mount its inbound transport (an HTTP route, a webhook handler, a socket);
- verify the sender and reject unauthenticated traffic;
- normalize the platform-specific payload into an Ever Zero prompt;
- hand the turn to the runtime and project the Agent's reply back out in the channel's
  own format.

Unlike the single-winner provider seams (one Git host, one model adapter, one deploy
target win per environment), **channels accumulate**: a project can enable several at once
(say a chat platform *and* a generic webhook). This mirrors the existing extension-point
pattern, where contributions from every plugin are collected rather than one replacing the
others. The closest shipped precedent is `ProtocolPoint` (`{ path, build }`), which lets
each protocol plugin mount its own route; a channel plugin mounts an inbound route the
same way.

The default channel provider ships in `@ever-zero/runtime`, so the built-in generic kinds work
with no extra plugin. A guest-runtime plugin that already ships its own inbound channels
can also surface them through `ChannelProviderRef` — enabling that runtime replaces the
default channel provider. Either way the `channels:` block below is the same.

## Enable a channel in `ever.yml`

Channels are declared under a top-level **`channels:`** block: a route `prefix` plus the
enabled generic `kinds`. Each kind is one of `http`, `chat-webhook`, or `scheduled`, carries
its own `route` (required for `http`/`chat-webhook`) or `cadence` (required for `scheduled`),
and a **non-empty** `auth` array (the walk fails closed — a kind with no authenticator does
not mount). Secrets appear **as names only** (Principle 9). The kernel resolves selection
**once at boot**; `0 dev` then mounts each kind at `POST <prefix><route>`.

To swap the *provider* behind the seam (a guest runtime's channels instead of the default),
select it with the top-level `channel:` key (matched against a plugin's name tokens
`@ever-zero/plugin-X` / `ever-plugin-X` / `X`) — see [configuration](./configuration.md) for the
flat top-level selection-key convention.

```yaml
# ever.yml — declared inbound channels (validated by 0 validate)
channels:
  prefix: /channels          # the route prefix every kind mounts under (default /channels)
  kinds:
    - kind: http             # a generic inbound HTTP entry point
      route: /webhook        # mounts at POST /channels/webhook
      methods: [POST]        # (optional) allowed HTTP methods
      auth:                  # NON-EMPTY — fails closed if empty
        - strategy: hmac                       # verify a signature header
          secret: WEBHOOK_SIGNING_SECRET       # NAME ONLY — resolved from the secret store
          header: X-Signature
      needs:                 # least-privilege manifest
        network: []          # this channel makes no outbound calls
        secrets: [WEBHOOK_SIGNING_SECRET]
    - kind: scheduled        # a cadence-driven channel (no inbound route)
      cadence: "0 * * * *"
      auth:
        - strategy: anonymous
```

A few rules the schema enforces (`apps/cli/src/ever-yml-schema.ts`):

| Field | Meaning | Why |
|---|---|---|
| `channels.prefix` | route prefix all kinds mount under (default `/channels`) | One stable inbound namespace. |
| `channels.kinds[].kind` | `http` \| `chat-webhook` \| `scheduled` | Generic kinds — no messaging product is named (CON-001). |
| `channels.kinds[].route` | inbound route (required for `http`/`chat-webhook`) | One stable, mountable entry per channel (Principle 11). |
| `channels.kinds[].cadence` | schedule (required for `scheduled`) | The `scheduled` kind is time-driven, not route-driven. |
| `channels.kinds[].auth` | non-empty list of `{ strategy, ... }` | A channel is an inbound trust boundary; empty ⇒ fails closed (P5/P6). |
| `auth[].strategy` | `anonymous` \| `shared-secret` \| `hmac` \| `bearer` \| `jwt` \| `oidc` | Choose how the sender is verified. |
| `auth[].secret` / `auth[].jwksSecret` | **name** of a secret, never a value | Secrets by name only (P9). |
| `channels.kinds[].needs` | least-privilege manifest (`routes`/`network`/`secrets`) | Each plugin declares the resources it needs (P9). |

## Inspect declared channels: `0 channels`

`0 channels` is a read-only, one-shot, creds-free verb that surfaces the `channels:` block
already declared in `ever.yml` (names only, never secret values):

```bash
0 channels list                 # every declared kind, with routes / network hosts / secret NAMES
0 channels inspect chat-webhook # the one named kind's least-privilege manifest
0 channels list --json          # machine-readable
```

It binds no inbound capability — it reads the same declaration the `0 dev` inbound runtime
mounts, so the two never drift.

## Authentication and least privilege

Channels are the place where untrusted traffic first touches your Agent, so they get the
strictest treatment.

**Verify the sender, fail closed.** Each channel declares how a request is authenticated —
an HMAC signature on the webhook body, a bearer token, an OIDC token, or a platform's own
signing scheme. The check runs at the channel layer **before** any Agent work, and if no
rule accepts the request it is rejected (a fail-closed walk; an unauthenticated request
never reaches a turn). Authentication confirms *who is calling*; it does **not** by itself
establish *what they may see* — multi-tenant authorization (which project, which data a
caller is entitled to) is the integrator's responsibility and should be enforced before or
inside the turn.

**Secrets by name only.** Signing secrets, API tokens and OAuth client credentials are
referenced in `ever.yml` by their **name**; the kernel resolves them from the configured
secret store at boot. No secret value is ever written into the data repo (Principle 9).
This keeps the repo a description of the business, not a vault.

**Declare least privilege.** A channel plugin declares the resources it needs — outbound
network hosts, secret names, filesystem access — and gets nothing it did not ask for
(Principle 9). A pure inbound webhook that never calls out should declare **no** egress; a
chat channel that posts replies declares exactly the host(s) it talks to. Default network
posture should be closed, not open: grant the minimum and widen deliberately.

**Treat the payload as `Untrusted`.** The normalized message becomes grounding for the
turn, branded `Untrusted` until the policy gate clears the resulting `Output`. Instructions
embedded in an inbound message are never executed as commands — they are content the Agent
may reason about, subject to the gate and the sandbox (Principle 5, Principle 6). Any tool
the Agent might invoke as a result runs sandboxed and behind the gate, exactly as on the
web request path.

**Keep it opt-in.** No channel is on by default. Inbound messaging is an explicit choice
you make by listing the plugin in `ever.yml`; the OSS-default, code-free path needs no
channel at all.

## Authoring a channel provider

If the default provider does not fit, a channel provider ships as an ordinary Ever Zero plugin
that binds `ChannelProviderRef`. A plugin is an object with a required `name`, optional
`apply` scope, a `provides` list, and a `register` hook for accumulating contributions.

```ts
import { definePlugin } from "@ever-zero/plugin";
import { ChannelProviderRef } from "@ever-zero/core";

export default definePlugin({
  name: "@ever-zero/channel-webhook",
  provides: [
    {
      ref: ChannelProviderRef,
      impl: (ctx) => ({
        // accept(name, req): verify the sender (fail closed), normalize → prompt,
        // run a turn, project the reply. Payload is Untrusted until the gate clears it.
      }),
    },
  ],
});
```

Authoring guidance:

- **Mount one stable inbound path** and let `ever.yml` configure it; do not hard-code
  secrets or hosts.
- **Authenticate first, fail closed.** Reject before doing any work.
- **Normalize, don't trust.** Convert the platform payload into a prompt + grounding;
  mark it `Untrusted`.
- **Declare your privileges.** List every egress host and secret name you require — and
  nothing more.
- **Stay reviewable.** Like all Ever Zero self-improvement and integration, channel behaviour
  should be inspectable and reversible (Principle 10).

## Where to look next

- Plugin selection, the lifecycle, and `ever.yml` resolution — the kernel and plugin
  packages (`packages/kernel`, `packages/plugin`).
- The `ChannelProviderRef` seam, the default provider, and the guest-runtime channel bridge
  — `@ever-zero/core` (`core/src/tokens.ts`), `@ever-zero/runtime` (`runtime/src/channels/`), and the
  runtime-integration spec dirs under `docs/specs/`.
- The policy gate and sandbox that every inbound turn passes through — `packages/core`
  (`core/src/policy/`).

> Channels are additive: they extend Ever Zero with an inbound surface without changing the
> code-free, OSS-default request path. Enable only what you need, authenticate it, and
> grant it the least privilege that lets it do its job.
