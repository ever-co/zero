# Quickstart: Inbound channels (`ChannelProviderRef`)

**Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> A short, **creds-free** walkthrough: enable the generic **`http`** inbound kind, send it a
> message, watch it become one Agent turn handled by the **same** Agent that renders pages, then
> add a signed **`chat-webhook`** kind and a **`scheduled`** kind. Everything is declared in
> `ever.yml` — **no code in the data repo** (Principle 1 / NFR-008). With no model key the
> deterministic offline provider answers, so the `http` path runs end-to-end **offline**. All
> shapes here are **proposed** (the `ChannelProviderRef` seam + `ChannelKindPoint` are additive).
> Channel *kinds* are generic transport shapes; **no messaging product is involved** (FR-013).

---

## 0. Prerequisites

An Ever Zero data repo (see the [source-build instructions](../../getting-started.md)) with an `ever.yml`. No credentials are needed for
the `http` echo step. Later steps reference secrets **by name** (resolved from your environment),
never as literals in `ever.yml` (Principle 9).

---

## 1. Select the channel provider and enable a public `http` kind

Add a `channel` provider selection and a `channels:` block. The first kind is a public
health/echo endpoint (an explicit `anonymous` strategy, allowed only because the kind's manifest
opts in) so you can exercise the inbound path with **zero** secrets.

```yaml
# ever.yml — declarative only (Principle 1); secrets by NAME only (Principle 9)
providers:
  channel: "@ever-zero/channel-default"   # the ChannelProviderRef impl (one wins per environment)

channels:
  prefix: "/channels"                # route prefix the provider mounts kinds under
  kinds:
    - kind: "http"                   # the zero-config OSS-default kind (FR-012a / NFR-007)
      route: "/ping"                 # mounts at /channels/ping
      methods: ["POST"]
      auth: [{ strategy: "anonymous" }]   # explicit public opt-in (never silent)
```

---

## 2. Install the provider and verify selection

```bash
# install the inbound-channel provider plugin at runtime, least-privilege (Principle 9)
0 add @ever-zero/channel-default

# confirm what's wired: the single provider + the channel KINDS that accumulate (FR-002/FR-003)
0 channels list
```

Expected (illustrative):

```
ChannelProviderRef → @ever-zero/channel-default   (one wins, resolved at boot)
channel kinds (accumulate, all run):
  http           POST   /channels/ping     auth: anonymous   [enabled]
```

`0 channels list` is the inbound counterpart to `0 providers list` (CON-001): it prints the
resolved single **provider** and each enabled **kind** with its route, methods, and auth summary.

---

## 3. Run the dev server and send an inbound message

```bash
0 dev
```

In another shell, POST a message to the mounted route. For the `http` kind the turn runs inline
and the **projected `Output` is the response** (FR-006/FR-007):

```bash
curl -sS -X POST http://localhost:3000/channels/ping \
  -H "Content-Type: application/json" \
  -d '{ "text": "say hello to the team" }'
```

What happens, end to end — `receive → authenticate → verify → normalize → (gate) → handle →
reply` (FR-015):

1. **receive / authenticate** — the `http` kind runs its ordered, **fail-closed** auth walk; the
   `anonymous` strategy authenticates (allowed because the manifest set `allowAnonymous`).
2. **normalize** — the body becomes a transport-neutral `InboundMessage`
   `{ channel: "http", sender: { verified: true }, conversation, parts: [{ type: "text",
   text: "say hello to the team" }], raw, receivedAt }` (FR-005).
3. **gate** — the message is branded **`Untrusted<InboundMessage>`** and MUST clear the
   **policy-before-execution gate**; its content is **data, not a prompt** (P5/P6, FR-008).
4. **handle** — the `ChannelBridge` runs **one turn** through the **unchanged** pipeline
   `route → ground → constrain → project` — the same renderer that serves pages (FR-006).
5. **reply** — the turn's structured `Output` is projected back as the response, bi-modally (a
   human rendering or an agent Markdown/JSON payload), never a free-form per-channel format (P7).

Offline, the deterministic provider returns a schema-valid DEV/OFFLINE plan — proof the inbound
edge reaches the Agent and back **without any credentials** (NFR-007).

---

## 4. Confirm "a message = one turn", reusing the render pipeline

```bash
# the inbound turn is observable like any other turn (channel receive, auth, gate, handle, reply)
0 logs --source channel --channel http
```

You should see exactly **one** turn per delivery, ending in the same structured `Output` a render
produces (FR-006, FR-017). The `http` kind did **not** introduce a second renderer — it bridged
into the existing one.

---

## 5. Add a signed `chat-webhook` kind (async, fast-ack, verified)

Real external callers are asynchronous: they want a **fast ack** and a **verified** signature.
The signature check is the kind's `verify` step (a transport signature + replay window),
expressed declaratively as an `hmac` auth strategy over a secret **name**:

```yaml
channels:
  prefix: "/channels"
  kinds:
    - kind: "http"                    # ...the ping kind from step 1...
      route: "/ping"
      auth: [{ strategy: "anonymous" }]

    - kind: "chat-webhook"
      route: "/ingest"                # mounts at /channels/ingest
      methods: ["POST"]
      auth:
        - strategy: "hmac"
          secret: "INGEST_SIGNING_SECRET"   # NAME only — resolved by the secrets provider
          header: "X-Signature"
          timestampHeader: "X-Timestamp"
          toleranceSeconds: 300             # reject stale/replayed deliveries
      needs: { secrets: ["INGEST_SIGNING_SECRET"] }   # least-privilege manifest
```

Provide the secret **by name** (never in `ever.yml`):

```bash
0 env set INGEST_SIGNING_SECRET     # prompts for the value; stored via the secrets provider
0 channels list                      # 'chat-webhook' now appears: POST /channels/ingest auth: hmac
```

Behavior for `chat-webhook` (FR-012b, edge cases):

- A correctly **signed** callback within the timestamp tolerance passes `verify`, is
  acknowledged **immediately**, then the turn runs and the reply is delivered **out-of-band** via
  the kind's `reply` verb.
- A **missing/invalid signature** (or one outside the tolerance) is rejected at `verify`
  **before** normalization — it **never reaches the bridge**, and the auth walk **fails closed**
  (FR-009). Try it: a request with no `X-Signature` is denied **401** with no turn.

---

## 6. (Optional) a `scheduled` kind — a tick becomes a turn

A `scheduled` kind turns a cadence tick into an inbound turn — no human sender, no inbound
signature. It **consumes** the existing `0 schedule` / `ever.yml` cadence; it does not redefine
the verb or own cron execution (CON-002):

```yaml
channels:
  prefix: "/channels"
  kinds:
    - kind: "scheduled"
      cadence: "0 9 * * *"            # 09:00 daily
      auth: [{ strategy: "anonymous" }]   # internal trigger; allowAnonymous in the manifest
```

When the cadence fires, the tick is synthesized into an `InboundMessage` with sender kind
`scheduled` and bridged through the **same** pipeline — a scheduled turn is just an inbound
message with no human sender (FR-012c).

> Note: at-least-once vs at-most-once delivery and overlap handling for scheduled ticks depend on
> the durable-execution seam and are owned by **035-runtime-provider** (see spec Clarifications),
> not by this feature.

---

## What you proved

- Inbound messaging is a **native, generic** capability: one swappable **provider**
  (`ChannelProviderRef`, one winner) plus pluggable **kinds** (`ChannelKindPoint`, many
  accumulate), selected in `ever.yml` — **no code in the data repo** (FR-002/FR-003, NFR-008).
- An accepted, verified, **gated** delivery becomes **exactly one Agent turn** on the **unchanged**
  `route → ground → constrain → project` pipeline, so it reuses the same Agent, grounding, budget,
  and `Untrusted` + policy-gate discipline; the reply is the **same structured `Output`** (FR-006,
  FR-007, FR-015).
- Auth is **per-kind and fails closed** (401 on all-skip/any-reject, no handle); secrets are
  **names only**; webhook signatures and replay windows are the kind's `verify` step (FR-009).
- The whole `http` path runs **creds-free / offline**; env-gated steps (the webhook secret) are
  reported honestly and never faked (NFR-007).

Next: concrete per-product channels arrive as separate **opt-in** plugins contributing a
`ChannelKindPoint` behind this same seam, and an opt-in guest runtime's channels **bridge** here
through the same `InboundMessage` contract (spec FR-013/FR-014) — the generic HTTP kind stays the
OSS default; the core never names a messaging product.
