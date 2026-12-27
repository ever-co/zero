# Data Model: Inbound channels (`ChannelProviderRef`)

**Spec**: ./spec.md · **Contracts**: ./contracts/channels.ts · ./contracts/channels.schema.json

> The entities, types, and config shapes this feature introduces. Everything here is
> **proposed** (a new seam + a new extension point, additive to the kernel; nothing existing is
> removed or changed — NFR-007). The seam is **`ChannelProviderRef`** (proposed token id
> `ever.channel`); channel **kinds** register through **`ChannelKindPoint`** (proposed
> `ever.channel-kind`). Generic channel *kinds* only — **no messaging product is named or built
> in** (FR-013). Types are mirrored illustratively in `contracts/channels.ts`; runtime-validated
> shapes are in `contracts/channels.schema.json`. This file maps directly to the spec's **Key
> Entities** section.

---

## 1. Core entities (maps to spec Key Entities)

| Entity | What it is | Cardinality / lifetime | Key relationships |
|---|---|---|---|
| **`ChannelProviderRef`** | The typed capability token for the inbound seam. | one impl wins per environment; resolved once at boot. | points at **`ChannelProvider`**. |
| **`ChannelProvider`** | The resolved impl: mounts kinds, runs auth/verification, normalizes, gates, bridges, projects replies. | exactly **one** per environment (FR-002). | hosts N **`ChannelKind`**; calls **`ChannelBridge`**. |
| **`ChannelKind`** | A pluggable transport shape registered as a **contribution** (`mount`/`authStrategies`/`verify`/`normalize`/`reply`). | **many accumulate, all run** (FR-003). | contributed via **`ChannelKindPoint`**; produces **`InboundMessage`**; carries **`ChannelManifest`** + `AuthStrategy[]`. |
| **`ChannelKindPoint`** | The extension point kinds register through (`ever.channel-kind`). | contribution point (cf. `ProtocolPoint`/`SkillPoint`/`ToolPoint`). | accumulates **`ChannelKind`** contributions. |
| **`InboundMessage`** | Transport-neutral normalized message `{ channel, sender, conversation, parts, raw, receivedAt }`. | one per accepted delivery; lives for one turn. | input to **`ChannelBridge`**; branded **`Untrusted`**; carries a **`ConversationRef`**. |
| **`Untrusted<InboundMessage>`** | The existing `Untrusted<T>` brand (002) applied to inbound. | per delivery, until the gate clears it. | cannot reach the Agent/tools until **016-policy-gate** clears it (P5/P6). |
| **`AuthStrategy`** | One step in the ordered, **fail-closed** walk: `authenticated(principal)` / `skip` / `reject`. | per kind; evaluated per delivery. | consults secret **names**; yields an `AuthOutcome`. |
| **`ChannelAuthResult`** | Outcome of the **whole** walk: `{ ok: true, principal }` \| `{ ok: false, status: 401, reason }`. | per delivery. | **401** if all skip / any reject — no handle (FR-009). |
| **`ChannelManifest`** | A kind's least-privilege declaration: inbound `routes`, `network` hosts, secret `names`. | per kind; read by the kernel at resolve. | gates capability (FR-010, P9). |
| **`ChannelBridge`** | Threads a gate-cleared `InboundMessage` into the existing pipeline; returns the handled `Output`. | substrate-hosted; per turn. | the **handle** segment is the unchanged `003-runtime-lifecycle` path. |
| **`ConversationRef`** | Transport-neutral correlation handle on `InboundMessage.conversation`. | per conversation. | durable continuation across restarts routes to **035** (FR-016). |

---

## 2. Generic channel kinds (transport shapes only; the seam is open to more)

| Kind (`name`) | Trigger | Ack model | Reply path | Verification emphasis | Notes / trace |
|---|---|---|---|---|---|
| `http` | Direct request to the mounted route. | inline — turn runs before responding. | the projected `Output` **is** the response (or `stream`). | caller auth (bearer/JWT/OIDC) or an explicit anonymous strategy. | the **zero-config default** kind; exists with no per-product plugin (FR-012a, NFR-007). |
| `chat-webhook` | Asynchronous inbound webhook. | **acknowledge immediately**; turn runs after. | **out-of-band** via the kind's `reply` verb. | **signature verification + replay defense** at `verify`, before normalize (FR-012b, edge cases). | the generic async shape; concrete products are separate opt-in plugins. |
| `scheduled` | A timer/cron tick (no human sender). | n/a (no inbound request awaiting a response). | out-of-band, if the turn produces one. | internal trigger; sender kind `scheduled`; no inbound signature. | cadence owned by `0 schedule`/`ever.yml schedule:`; this kind only synthesizes tick → turn (FR-012c, CON-002). |

> Plugins MAY contribute additional kinds via `ChannelKindPoint`; the three above are the
> shipped generic baseline (no messaging product among them — FR-013).

---

## 3. `ChannelKind` contribution shape

| Field | Type | Required | Default | Notes / trace |
|---|---|---|---|---|
| `name` | `ChannelKindName \| string` | yes | — | `http`/`chat-webhook`/`scheduled` for the generics; **never** a product name in core (FR-013). |
| `methods` | `HttpMethod[]` | no | `['POST']` | accepted verbs (http/chat-webhook); ignored for `scheduled`. |
| `manifest` | `ChannelManifest` | yes | — | least-privilege: `routes`, `network`, `secrets` (names), `allowAnonymous` (FR-010). |
| `authStrategies` | `AuthStrategy[]` | yes (≥1) | — | the ordered, **fail-closed** walk (FR-009). Empty list is invalid → MUST NOT mount. |
| `mount(prefix)` | `→ { route }` | for http/chat-webhook | — | where the kind mounts under the configured prefix (P11: stable, crawlable). |
| `verify(req)` | `→ boolean` | for signed transports | — | signature/replay check **before** normalize; reject ⇒ never reaches the bridge (FR-004). |
| `normalize(req)` | `→ InboundMessage` | yes | — | raw, verified payload → transport-neutral message (FR-005). |
| `replier(req)` | `→ ChannelReply` | yes | — | projects the handled, gated `Output` back out (`reply`/optional `stream`) (FR-007). |

---

## 4. `InboundMessage` envelope (normalized; `Untrusted`)

Shape per spec FR-005 / Key Entities: `{ channel, sender, conversation, parts, raw, receivedAt }`.

| Field | Type | Notes / trace |
|---|---|---|
| `channel` | `string` | The channel kind/instance that accepted the delivery. |
| `sender` | `{ id?: string; verified: boolean; kind?: 'human'\|'scheduled'\|'service' }` | Authenticated identity; `verified` reflects the **auth walk**, NOT trust of the content. A scheduled tick has sender kind `scheduled`. |
| `conversation` | `ConversationRef` (`string`) | Correlation handle tying messages on one channel together (FR-016); durable session id is 035's. |
| `parts` | `MessagePart[]` | Transport-neutral content: `{type:'text'}` / `{type:'data'}` / `{type:'ref'}`. **Data, never a prompt** (P5). |
| `raw` | `unknown` | The original payload for plugins; never auto-trusted, never executed. |
| `receivedAt` | `string` (ISO-8601) | Acceptance timestamp. |
| `deliveryId` | `string` (optional, **proposed**) | Idempotency aid; at-least-once/overlap semantics route to **035** (not mandated here). |

The bridge runs one turn from this message **after** the gate clears; the returned `Output` is
`Untrusted<OutputPayload>` (the existing core type) and is the **same** structure a render
produces (P7/P3) — projected back through the kind's `ChannelReply`.

---

## 5. Authentication shapes (ordered, fail-closed; secrets by name)

The contract is generic — `AuthStrategy.authenticate(req)` returns one `AuthOutcome`; the
provider walks strategies **in order** and reduces to one `ChannelAuthResult`.

| Concept | Shape | Semantics |
|---|---|---|
| `AuthOutcome` | `{result:'authenticated';principal}` \| `{result:'skip'}` \| `{result:'reject';reason?}` | per-strategy step result. |
| walk reduction | first `authenticated` wins; a `reject` short-circuits. | if **all skip** or **any reject** ⇒ fail. |
| `ChannelAuthResult` | `{ok:true;principal}` \| `{ok:false;status:401;reason?}` | **fail-closed**: failure ⇒ **401**, **no handle** (FR-009). |

Common (generic, pluggable) strategy `kind`s a provider may ship — described as shapes, never as
products: `anonymous` (explicit public opt-in; requires `manifest.allowAnonymous`),
`shared-secret` (header token = secret **name**), `hmac` (signature header + `timestampHeader` +
`toleranceSeconds` for replay defense), `bearer` (static token name), `jwt`
(`secret`/`jwksSecret` name + issuer/audience), `oidc` (issuer/audience). Every secret consulted
is a `^[A-Z][A-Z0-9_]*$` **name** resolved through the secrets provider — never a literal (P9,
FR-011).

---

## 6. `ChannelManifest` (least-privilege; FR-010, P9)

| Field | Type | Notes |
|---|---|---|
| `routes` | `string[]` | inbound routes/prefixes the kind mounts (stable, crawlable — P11). |
| `network` | `string[]` | hosts the **out-of-band reply** leg may reach. |
| `secrets` | `SecretName[]` | secret **names** the kind needs; unresolvable ⇒ fail loudly at boot (FR-011). |
| `allowAnonymous` | `boolean` | explicit opt-in for a genuinely public endpoint, so it is **never silent** (clarification). |

The kernel reads the manifest at resolve; a capability the manifest does not declare is
unavailable to the channel.

---

## 7. `ever.yml` config shape (declarative; no code — Principle 1, NFR-008)

```yaml
# Declarative selection + config only; secrets by NAME (Principle 1 & 9).
providers:
  channel: "@ever-zero/channel-default"   # selects the ChannelProviderRef impl (one wins)

channels:
  # which generic kinds are enabled + how they mount/authenticate (no product named)
  prefix: "/channels"                # route prefix the provider mounts kinds under
  kinds:
    - kind: "http"                   # the zero-config OSS-default kind
      route: "/ping"                 # mounts at /channels/ping
      methods: ["GET", "POST"]
      auth: [{ strategy: "bearer", secret: "PING_TOKEN" }]   # NAME only

    - kind: "chat-webhook"
      route: "/ingest"               # mounts at /channels/ingest
      methods: ["POST"]
      auth:
        - strategy: "hmac"
          secret: "INGEST_SIGNING_SECRET"   # NAME only; resolved by the secrets provider
          header: "X-Signature"
          timestampHeader: "X-Timestamp"
          toleranceSeconds: 300              # replay defense
      needs: { network: ["hooks.example.com"], secrets: ["INGEST_SIGNING_SECRET"] }

    - kind: "scheduled"
      cadence: "0 9 * * *"           # consumes the 0 schedule / ever.yml cadence (not redefined)
      auth: [{ strategy: "anonymous" }]      # internal trigger; allowAnonymous required
```

| Config key | Maps to | Validation (schema) |
|---|---|---|
| `providers.channel` | the `ChannelProviderRef` selection (resolved once at boot). | matched against the plugin's name tokens. |
| `channels.prefix` | the route prefix kinds mount under. | string beginning `/`. |
| `channels.kinds[]` | enabled `ChannelKind`s + their config. | array; each item validated by the kind schema. |
| `channels.kinds[].kind` | `ChannelKindName` | enum `http`/`chat-webhook`/`scheduled` (extensible by plugins). |
| `channels.kinds[].auth` | `AuthStrategy[]` config | `minItems: 1`; **fail-closed** if unmatched. |
| `*.secret` / `needs.secrets[]` | secret **names** | `pattern ^[A-Z][A-Z0-9_]*$`; literals forbidden (P9). |

---

## 8. Bridge mapping (delivery → turn → reply)

| Inbound concept | Pipeline concept | Mechanism / trace |
|---|---|---|
| accepted, **gated** `InboundMessage` | one **turn** | `bridge.handle` → `route → ground → constrain → project` (FR-006/FR-015). |
| `InboundMessage.parts` | the turn's grounded input | the Agent handles content as **data** (P5), never re-prompts from it. |
| turn `Output` | `ChannelReply.reply` / `stream` | the **same** structured `Output` a render emits (P7/P3), projected back out (FR-007). |
| `chat-webhook` delivery | fast ack, then deferred turn | acknowledge immediately; reply out-of-band (FR-012b). |
| `conversation` | per-turn correlation | durable continuation across restarts routes to **035** (FR-016). |

The bridge sits as `receive → authenticate → verify → normalize → (gate) → handle → reply`;
the **handle** segment is the **unchanged** `003-runtime-lifecycle` pipeline (FR-015).

---

## 9. State, trust & honesty notes

- **Untrusted-until-gated.** Every `InboundMessage` is `Untrusted<InboundMessage>` and clears the
  **policy-before-execution gate** (016) before `bridge.handle`; any tool/skill/memory access the
  turn triggers clears the same gate (P5/P6, FR-008).
- **No secrets in state / config.** Resolved secret values are used per delivery and never
  serialized to durable state, never stored in `ever.yml` (P9, FR-011).
- **No facts in channel state.** Any provider bookkeeping (e.g. a proposed `deliveryId` dedupe
  marker, or conversation correlation) holds no business facts and is not the source of truth
  (P1); the data repo stays facts-only.
- **Honest seams.** A channel that cannot operate without an env-gated credential reports a typed
  *pending* status and fails loudly at boot rather than mis-handling the first payload (FR-011);
  an unavailable out-of-band reply transport is reported, never faked (edge case).
- **Durable/overlap semantics deferred.** Long-lived conversations and scheduled
  at-least-once/overlap handling are owned by the durable-execution seam (**035**), not here
  (FR-016; spec clarifications).
