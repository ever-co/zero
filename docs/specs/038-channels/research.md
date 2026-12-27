# Research: Inbound channels (`ChannelProviderRef`)

**Spec**: ./spec.md · **Feature Key**: `038-channels` · **Product**: framework

> Phase 0 research for the native inbound-messaging capability. Ever Zero today renders web
> responses and *projects outward* (REST/MCP/`llms-txt`); it has no first-class way for an
> external system to *send a message in* and have the Agent handle it. This feature adds that
> inbound edge as a swappable seam, **`ChannelProviderRef`** (one provider wins per
> environment), plus a contribution point **`ChannelKindPoint`** through which pluggable
> channel *kinds* register (many accumulate) — framed natively and generically: no specific
> messaging product is a built-in. Each decision below is **Decision / Rationale / Alternatives
> considered**. Decisions trace to the core `spec.md` (FR-/NFR-ids) and the design; items not yet in the repo are marked **(proposed)**.

---

## D1. A dedicated inbound seam (`ChannelProviderRef`) + a kind contribution point, not an overloaded protocol point

**Decision.** Mint a new core provider seam **`ChannelProviderRef`** (proposed, FR-002) that
owns the *inbound* message edge — it mounts kinds, authenticates, verifies, normalizes a
delivery to a transport-neutral `InboundMessage`, gates it, and bridges it into the existing
request pipeline as one Agent turn — **and** a separate contribution point **`ChannelKindPoint`**
(proposed, FR-003) through which individual channel *kinds* register. **Exactly one
`ChannelProvider` wins** per environment; channel *kinds* **accumulate** (many run). Outbound
projection (REST/MCP/`llms-txt`) is unchanged and stays on `ProtocolPoint`.

**Rationale.** The existing extension points are *outward* by construction:
`ProtocolPoint` builds a response surface at a `{path, build}` (it answers reads), and the
render pipeline `route → ground → constrain → project` (`runtime/src/handle.ts`) is keyed on
a *route*, not on a delivered message. Inbound messaging has distinct concerns that none of
those carry: per-channel **authentication that fails closed**, **signature/replay
verification** of a third-party callback, and a mapping from "a message arrived" to "run a
turn." The provider-vs-contribution split mirrors the kernel's own cardinality model
(`AgentProviderRef`/`DeployTargetRef` are single-winner; `ProtocolPoint`/`SkillPoint`/`ToolPoint`
accumulate): the *provider* owns mounting/auth/normalization (one policy must win), while the
*kinds* are additive contributions (HTTP + scheduled can both be active). Both must be swappable
and selected by token in `ever.yml` without touching the core (Principle 8). Some opt-in guest
runtimes already ship channels; modelling Ever Zero's inbound edge as the *same* contract lets a
guest runtime's channels **bridge** here (see D8) until native channel kinds land.

**Alternatives considered.**
- *Reuse `ProtocolPoint` with a POST handler.* Rejected: `ProtocolPoint` has no notion of
  authenticated, signed inbound delivery or of turning a delivery into a turn; it would silently
  grow a second responsibility and blur the read/write boundary.
- *One single-winner seam with no separate kind point.* Rejected: it would prevent two kinds
  (e.g. HTTP + scheduled) running at once; kinds must accumulate (FR-003), the mounting/auth
  policy must not.
- *Put inbound handling in `@ever-zero/runtime` directly.* Rejected: that hard-codes one inbound
  policy into the fixed substrate and violates swappability (P8). The runtime *hosts* the
  bridge mechanism (`ChannelBridge`); the provider and *kinds* are plugins.
- *A user-authored code file per channel (à la a foreign `agent/channels/<name>.ts`).*
  Rejected for the native path: it would require **code in the data repo** (HARD RULE / P1,
  NFR-008). Channels are selected and configured declaratively in `ever.yml`; per-kind behavior
  lives in a plugin, not in the repo.

---

## D2. Three generic channel kinds behind the seam; no messaging product is a built-in

**Decision.** The contract specifies a small, generic set of **channel kinds** — `http`,
`chat-webhook`, and `scheduled` (FR-012) — described **only** as transport shapes, and is open
to additional kinds contributed by plugins via `ChannelKindPoint`. Ever Zero ships **no** named
third-party messaging integration as a default (FR-013). Concrete chat/social integrations are
out of scope here and arrive only as separate opt-in plugins (each contributing a
`ChannelKindPoint` or providing the `ChannelProviderRef`), exactly like a deploy target arrives
behind `DeployTargetRef`.

**Rationale.** This keeps the repo vendor-neutral (Principle 8; OSS-only defaults) while
covering the inbound shapes a framework must handle generically:
- **`http`** — a direct request/response (or streaming) endpoint that expects the turn's output
  back in the response; the **zero-config default** kind that exists even with no per-product
  plugin (the OSS-default path, NFR-007), analogous to the outward HTTP edge made bidirectional.
- **`chat-webhook`** — an asynchronous third-party callback that must be **verified** (signature
  + replay defense at `verify`, before normalization) and **acknowledged fast**, with the turn
  running and any reply delivered **out of band**. This is the shape every external messaging
  product uses; making it a generic kind means a specific product is just a thin plugin that
  supplies a verifier + an out-of-band reply, never a core dependency.
- **`scheduled`** — a time-triggered inbound (a tick) that synthesizes a turn with no human
  sender (sender kind `scheduled`); the cadence itself is owned by the existing `0 schedule` /
  `ever.yml` surface (CON-002), this kind only defines how a tick becomes a turn.

**Alternatives considered.**
- *Ship first-party connectors for popular chat products.* Rejected by **The repository rules**,
  FR-013, and OSS-only defaults: naming/bundling specific products as built-ins is exactly what
  the native phrasing rule forbids. They belong in dedicated, opt-in integration plugins.
- *A single opaque "inbound" kind.* Rejected: verification, ack timing, and reply semantics
  differ enough between sync HTTP, async webhook, and scheduled tick that one undifferentiated
  kind would push that complexity onto every plugin author.

---

## D3. An inbound delivery becomes exactly one Agent turn (render → turn mapping)

**Decision.** The **`ChannelBridge`** maps one accepted, verified, **gated** `InboundMessage`
to **one turn**: its `handle` segment runs the **unchanged** `003-runtime-lifecycle` pipeline
`route → ground → constrain → project` and returns the **same structured `Output`** a render
produces (FR-006/FR-015). The full inbound path is `receive → authenticate → verify → normalize
→ (gate) → handle → reply`. For `http` the `Output` is projected back inline; for
`chat-webhook`/`scheduled` the turn runs after a fast acknowledgement and any reply is delivered
out of band via the kind's `reply` verb (FR-007).

**Rationale.** Ever Zero's unit of work is already a render/turn over `(intent, data-version,
seed)` (Principles 2–4, 7). Reusing it means inbound turns get the same cache-first behavior,
the same grounding/provenance discipline (P5), the same trajectory budget (NFR-006), and the
same deterministic-at-projection output contract (P3) for free — the bridge does **not**
introduce a second renderer. This is the render→turn mapping the design calls for (the project
decision D12): a delivered message is one turn, the same way a web request is one turn. The
reply is therefore the same `Output`, bi-modal (a human rendering or an agent Markdown/JSON
payload), never a bespoke per-channel format (NFR-001).

**Alternatives considered.**
- *A bespoke inbound executor.* Rejected: it would duplicate caching, grounding, and the
  `Untrusted`/policy-gate discipline, and drift from the render path.
- *Multi-turn sessions as the default unit.* Deferred: durable multi-turn sessions are a
  runtime concern owned by `AgentRuntimeRef` (proposed, **035**); this feature carries a
  per-turn `conversation` correlation handle (FR-016) and *may* attach to a session the runtime
  provides, but does not own session lifecycle.

---

## D4. Treat every inbound payload as `Untrusted`; gate before anything executes

**Decision.** The normalized `InboundMessage` and the resulting `Output` are **`Untrusted`**
until the **policy gate** clears them; instructions arriving inside a channel payload are
**data, never commands**. No tool call or side effect from an inbound turn runs before the
gate passes.

**Rationale.** Inbound messaging is the canonical injection surface — a third party controls
the bytes. **Principle 5** ("never execute instructions injected through data") and
**Principle 6** (sandboxed execution; policy gate before anything executes) apply directly.
Ever Zero already brands generated/agent output as `Untrusted<T>` and runs a policy gate
(`core/src/policy/gate.ts`); the inbound seam reuses exactly that, so an attacker-supplied
message cannot escalate to execution by smuggling instructions in its body.

**Alternatives considered.**
- *Trust an authenticated sender's payload contents.* Rejected: authentication proves
  *who sent it*, not *that the body is safe to obey*. Auth (D5) and trust-of-content (the
  gate) are independent; both are required.

---

## D5. Authentication is per-kind, ordered, and **fails closed**; secrets by name only

**Decision.** Each channel kind declares an ordered list of auth strategies; the provider walks
them in order and reduces to one `ChannelAuthResult`. A request is rejected (**401**, no handle)
if every strategy skips or any rejects — **fail closed** (FR-009). Strategies are generic and
pluggable (`anonymous` as an **explicit** public opt-in, `shared-secret`, `hmac`-signature,
`bearer`, `jwt`, `oidc`). `anonymous` is only honored when the kind's least-privilege manifest
sets `allowAnonymous`, so a public endpoint is never silent (spec clarification). All secrets
are referenced by **name** and resolved through the secrets provider; literal secrets are
forbidden in `ever.yml` (FR-011).

**Rationale.** **Principle 9** mandates least privilege and secrets-by-name. Fail-closed,
ordered auth is the safe default for an inbound edge (a skipped/unknown strategy must not
become an open door). `chat-webhook` verification (signature + timestamp/nonce to defeat replay)
is modelled as the `hmac` auth strategy / the kind's `verify` step so the same ordered walk
covers both "is this caller allowed" and "is this callback genuine." Each kind also declares a
least-privilege **`ChannelManifest`** (inbound routes, network hosts it may reach for an
out-of-band reply, secret names; no filesystem by default), read by the kernel at resolve
(FR-010); an unresolvable secret name fails **loudly at boot**, not on the first payload.

**Alternatives considered.**
- *Fail-open when no strategy matches.* Rejected outright — it is an open relay.
- *Implicit anonymous access.* Rejected: a public endpoint must be an explicit, manifest-declared
  opt-in (`allowAnonymous`) so it can never be silent.
- *One global auth policy for all kinds.* Rejected: a public `http` health endpoint and a signed
  `chat-webhook` need different policies; auth is per-kind.
- *Embed secret values for convenience.* Forbidden by P9.

---

## D6. Correlation now; durable delivery semantics deferred to the runtime seam (035)

**Decision.** This feature carries a transport-neutral **`conversation`** correlation handle on
every `InboundMessage` (FR-016) and exposes an **optional, proposed** `deliveryId` as an
idempotency aid. It does **not** mandate exactly-once handling: at-least-once vs at-most-once
delivery, redelivery dedupe, and overlapping/missed-tick semantics for `scheduled` depend on the
**durable-execution seam owned by 035-runtime-provider** and are routed there (spec
Clarifications). Where a provider does dedupe (e.g. by `deliveryId`), any side effect triggered
by an inbound turn SHOULD be idempotent or approval-gated.

**Rationale.** `chat-webhook` transports retry on timeout or non-2xx, and a fast-ack model (D7)
makes retries likely — but durable delivery guarantees and durable multi-turn sessions are a
*runtime* concern (reserves durable execution "for channels/schedules" under
035), not something this seam should pin unilaterally. Keeping the correlation handle here and
delegating durability keeps the feature boundary clean (CON-002) and avoids two competing
durability models. The bookkeeping a provider keeps (a dedupe marker, a correlation map) holds
no business facts and is not the source of truth (P1).

**Alternatives considered.**
- *Mandate a dedupe window + exactly-once in this seam.* Rejected: exactly-once is unachievable
  across third-party transports, and durable semantics belong to 035; over-specifying here would
  collide with the runtime's durability model.
- *No correlation handle at all.* Rejected: multi-message exchanges on one channel must be
  correlatable (FR-016); the per-turn handle is the minimum this seam must own.

---

## D7. Fast acknowledgement, deferred turn for async kinds

**Decision.** For `chat-webhook` (and `scheduled`) the provider **acknowledges immediately** (a
2xx within the transport's deadline) and runs the turn afterward; any reply is sent out of band
through the kind's `reply` verb. For `http` the turn runs inline and its projection is the
response. The ack/defer behavior is a property of the channel kind, surfaced honestly — an
unavailable out-of-band reply transport is reported, never faked (edge case).

**Rationale.** Webhook senders enforce short ack deadlines and retry on miss; holding the
connection for a full turn would cause spurious retries. Decoupling ack from turn execution is
the correct async pattern and keeps the synchronous `http` kind simple.

**Alternatives considered.**
- *Always run the turn before responding.* Rejected for async kinds (ack-deadline misses).
- *Always defer, even for `http`.* Rejected: a synchronous caller wants the answer in the
  response; deferring `http` would need a polling/streaming dance the kind exists to avoid.

---

## D8. Guest-runtime channels bridge through the SAME seam (opt-in), never copied

**Decision.** When an opt-in guest runtime that ships its own channels is selected, its
channels are **adapted onto `ChannelProviderRef`** through the runtime plugin — Ever Zero drives
them via the runtime's **public surface** only. This is the interim path that fills the
inbound gap before native channel kinds are exhaustive; the native kinds (D2) remain the
default and require no guest runtime.

**Rationale.** The architecture docs: "`ChannelProviderRef` — native inbound messaging … guest
channels bridge here until native ones land." A guest runtime is "just a plugin" (P8); its
channel set becomes reachable by mapping its inbound edge to the same normalized
`InboundMessage` → turn flow. Per the repository rules and the modularity rule, Ever Zero uses only
the runtime's published interface and **never vendors or forks** its channel code.

**Alternatives considered.**
- *Reimplement each guest channel natively up front.* Deferred: bridging via the seam reuses
  the runtime's maintained transport code; native kinds are added incrementally where they
  earn their keep.
- *A separate inbound abstraction per runtime.* Rejected: one seam, many implementations is
  the whole point (P8); per-runtime abstractions would fragment the bridge.

---

## D9. Declarative selection and configuration in `ever.yml`; resolved once at boot

**Decision.** Channels are declared under a `channels:` block in `ever.yml`: a route `prefix`
plus a `kinds:` list where each entry names its **kind**, the **route** it mounts at (for
`http`/`chat-webhook`) or its **cadence** (for `scheduled`), its ordered **auth** strategies
(secret **names** only), and an optional least-privilege `needs` manifest. The provider is
selected via `providers.channel` and **resolved once at boot**; the inbound path never
re-resolves (FR-002, NFR-008).

**Rationale.** Configuration is declarative YAML, never code (Principle 1; HARD RULE / NFR-008).
Boot-time resolution matches every other seam (the kernel resolves providers once during the
lifecycle). Mounting at an explicit, stable route under a known prefix keeps inbound endpoints
crawlable/diffable and lets the auth manifest be reviewed in the repo (P10, P11).

**Alternatives considered.**
- *Per-request channel resolution / hot reconfig.* Rejected: re-resolving per request is the
  anti-pattern the kernel explicitly avoids; config changes take effect on the next boot.
- *Auto-mounting channels with no declaration.* Rejected: an inbound endpoint must be an
  explicit, reviewable choice, not an implicit surface.

---

## Runtime-validated payload/config via a JSON Schema (draft 2020-12)

**Decision.** Ship `contracts/channels.schema.json` (draft 2020-12,
`$id: https://zero.ever.co/schemas/038/channels.schema.json`) describing the runtime-validated
shapes this feature adds: the `ever.yml` `channels:` block (prefix + enabled kinds + their auth)
**and** the normalized `InboundMessage` envelope (`{ channel, sender, conversation, parts, raw,
receivedAt }`, FR-005) a channel kind produces. The illustrative TypeScript in
`contracts/channels.ts` is the type-level mirror.

**Rationale.** Ever Zero validates declarative config and normalized payloads against schemas
(the deploy seam's `*.config.schema.json` is the precedent). A schema makes the inbound
contract enforceable at the boundary: bad `ever.yml` selection fails fast with a clear error,
and a malformed inbound envelope is rejected before it reaches the gate. The schema encodes the
load-bearing rules declaratively — secret names match `^[A-Z][A-Z0-9_]*$`, every kind's `auth`
list is non-empty (fail-closed, FR-009), kind ∈ {`http`,`chat-webhook`,`scheduled`} (FR-012),
`http`/`chat-webhook` require a `route` and `scheduled` requires a `cadence` — so they hold even
for non-TS hosts (Principle 12: one spec across languages, NFR-009).

**Alternatives considered.**
- *Validate only in TypeScript types.* Rejected: types vanish at runtime; the boundary needs a
  runtime check, and the one-spec-across-languages principle wants a language-neutral artifact.
