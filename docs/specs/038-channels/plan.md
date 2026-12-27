# Implementation Plan: Inbound channels (`ChannelProviderRef`)

**Spec**: ./spec.md · **Repo**: ever

> Scope: mint the native **`ChannelProviderRef`** seam (one `ChannelProvider` wins per environment, selected in `ever.yml`, resolved once at boot) plus the **`ChannelKindPoint`** contribution point (many channel kinds accumulate), define the transport-neutral **`InboundMessage`** normalization, the **fail-closed auth** + **least-privilege manifest** + **`Untrusted` → policy-gate** contract, the **`ChannelBridge`** that threads an inbound message into the **unchanged** `003-runtime-lifecycle` pipeline, and the **three GENERIC kinds** (HTTP, chat/webhook, scheduled — transport shapes only, **no messaging product named**). The contract lives in `@ever-zero/core`; the contribution point in `@ever-zero/plugin`; the bridge + generic kinds in `@ever-zero/runtime`; a list/inspect verb in `apps/cli`. **Out of scope (drawn here, owned elsewhere):** the runtime-lifecycle/durable seam `AgentRuntimeRef` (**035-runtime-provider**), the base `AgentProvider`/`Output`/`Untrusted` (**002**), the gate impl (**016**), the pipeline (**003**), the outward protocols (**009**), and any per-product channel plugin or guest-runtime channel bridge (their own specs). Everything traces to the design (the seams; the per-primitive Channels row; channels in the phasing), the Flue plugin (the guest runtime whose channels bridge here), and Constitution Principles 1/3/5/6/7/8/9/12 — nothing is invented.

## Technical Context

| Concern | Choice | WHY (Constitution) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS), pure ESM** | Repo substrate (Node ≥ 24, pnpm 9, Turborepo, NodeNext ESM). Principle 12: the single complete TS runtime leads; later runtimes follow the same `ChannelProvider`/`InboundMessage` contract and MUST NOT fork it. NFR-009. |
| Seam shape | **`ChannelProviderRef` minted with `defineToken<ChannelProvider>(…)`; EXACTLY ONE provider wins per environment** | The design lists `ChannelProviderRef` as a proposed native seam alongside `AgentRuntimeRef`/`MaterializationProviderRef`/`ProjectLayoutRef`. Mirrors the existing provider-ref cardinality (one wins per ref, resolved once at boot). Principle 8/9. FR-002. |
| Contribution shape | **`ChannelKindPoint` minted with `definePoint<ChannelKindContribution>(…)`; MANY accumulate, all run** | Channel *kinds* are contributions (like `ProtocolPoint`/`SkillPoint`/`ToolPoint`): HTTP + scheduled can both be active. The single winner is the *provider* (mount/auth/normalize); the kinds are the pluggable transports. FR-003. |
| Inbound unit | **Transport-neutral `InboundMessage { channel, sender, conversation, parts, raw, receivedAt }`** | The design Channels row: normalize every transport to one unit so the bridge + Agent handle uniformly. FR-005. |
| Trust brand | **`Untrusted<InboundMessage>` (the existing `Untrusted<T>` from `@ever-zero/core`)** — cleared by the policy gate before the bridge | Principle 6 (sandboxed/gated) + Principle 5 (never execute instructions injected through data). Reuses 002's `Untrusted<T>`; no new brand. FR-008, NFR-004. |
| Auth | **Ordered, fail-closed `AuthStrategy` walk** (`authenticated`/`skip`/`reject`); all-skip or any-reject ⇒ 401, no handle | Principle 9 (least privilege, fail-closed). The strategy walk is the channel-layer security boundary; secrets consulted **by name**. FR-009. |
| Least privilege | **Per-kind `ChannelManifest`** (inbound routes, network hosts, **secret names**) read by the kernel at resolve | Principle 9: each plugin declares the resources it needs under least privilege; secrets by name only, never in `ever.yml`. FR-010, FR-011. |
| Bridge | **`ChannelBridge` threads `InboundMessage` into the UNCHANGED `003` pipeline** (`route → ground → constrain → project`) → returns the same `Output` | Principle 7 (one source, every audience — inbound reuses the same renderer); 003-runtime-lifecycle owns the pipeline. FR-006, FR-015. |
| Reply | **Same structured `Output`, projected bi-modally** via `reply` (sync or out-of-band) + optional `stream` | Principle 7 + Principle 3 (deterministic-at-projection). A channel reply is NOT a second free-form path. FR-007, NFR-001, NFR-005. |
| Generic kinds | **HTTP (default, zero-config), chat/webhook (signature+replay, out-of-band reply), scheduled (cron tick → inbound turn)** — transport shapes only | The design. **No product named** (Principle 8): per-product channels are opt-in plugins. FR-012, FR-013. |
| Verification | **Per-transport `verify(raw)`** (signature + timestamp-skew/replay) runs **before** normalization; a transport with no scheme MUST require an explicit auth strategy | The design security framing; webhook integrity. Honest-seams: reject unverified, never default-accept. FR-004, edge cases. |
| Guest-runtime channels | **Bridge a selected runtime's own channels through the SAME `ChannelProviderRef`/`InboundMessage` contract** | The design Channels row "bridge via `ChannelProviderRef`; reuse the runtime's"; the Flue plugin (the runtime ships Channels that help fill Ever Zero's inbound gap). Core never names the runtime. FR-014. |
| Schedules | **The scheduled kind CONSUMES the `ever.yml` cadence** (the `0 schedule` verb / `schedule:` block) — it does NOT redefine the verb or own cron infra | `0 schedule` exists (005/034); durable scheduling is 035. The kind only synthesizes the inbound turn. CON-002, FR-012. |
| Durable conversations | **Per-turn `conversation` handle here; durable multi-turn session DELEGATED to 035** | The design "Durable exec — reserve durable for channels/schedules"; durable execution is the runtime seam's, not the channel seam's. FR-016. |
| Observability | **Emit receive/auth/verify/gate/handle/reply through the existing `ObservabilityPoint`** | Principle 8 (no telemetry vendor baked in). Operators must see inbound traffic + denials. FR-017. |
| Testing | **Vitest** — contract/type tests over `ChannelProvider`/`ChannelKind`/`InboundMessage`/`AuthStrategy`/`ChannelManifest`/`ChannelBridge`; a fail-closed-auth matrix; an `Untrusted`→gate-before-handle test; a signature-verify/replay-reject test; a "no product named in core" guard; golden `InboundMessage` fixtures for the three kinds | Vite-native runner consistent with the substrate (`vitest` everywhere in the repo). REAL-tested (no live credentials) per the COMPLETENESS-PROGRAM bar. |
| Performance & constraints | Channels **optional** (zero cost / no route when no provider selected); auth **fail-closed**; inbound turn **bounded** by the render/`0`-agent budget; OSS-default kind is **HTTP, no third-party creds** | The design; NFR-006 (boundedness), NFR-007 (OSS-only defaults / additive), NFR-008 (no code in the repo). |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace) — the `Untrusted<T>`, `Output`, and `AgentProvider` shapes the inbound turn reuses; the new `ChannelProvider`/`ChannelKind`/`InboundMessage`/`AuthStrategy`/`ChannelManifest`/`ChannelBridge` contracts are added here as types (002-core-contracts owns the bases). No vendor edge.
- `@ever-zero/plugin` (workspace) — the `defineToken`/`definePoint` machinery to mint `ChannelProviderRef` and `ChannelKindPoint`; the `ProviderRef`/`ExtensionPoint` types. (001-plugin-kernel.)
- `@ever-zero/kernel` (workspace) — the lifecycle/selection/registry the provider resolves through once at boot, the config waterfall that reads the `ever.yml` `channels:` selection, and the secrets-by-name resolution + least-privilege manifest reading. (001-plugin-kernel; Principle 9.)
- `@ever-zero/runtime` (workspace) — the request pipeline (`route → ground → constrain → project`) the `ChannelBridge` plugs into **unchanged**, and where the generic HTTP/chat/scheduled kinds mount (Nitro/h3 routing + the runtime's scheduled-tick hook). (003-runtime-lifecycle.)
- `h3` / Nitro (fixed substrate) — the HTTP server primitives the HTTP and chat/webhook kinds mount routes on (request parsing, response/streaming). Part of the fixed substrate, not a swappable dep.

This feature deliberately does **not** depend on: any specific messaging product or its SDK (no product is a built-in — per-product channels are separate opt-in plugins); any specific guest runtime (a guest runtime's channels bridge through the seam, but the core never imports/names one); the policy-gate implementation (it *calls* the gate via 016's hook, it does not implement policy); or a durable-execution backend (the durable multi-turn session is 035's).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | Enabling a channel is **declarative** in `ever.yml` (provider token, kind list, route prefixes, secret *names*, cadences) — **no code in the data repo** (HARD RULE). The channel layer is framework code in plugins/packages, never a fact. NFR-008, FR-013. |
| 2 | Agent is the request handler | **PASS (boundary)** | A channel does not become a second handler — it **bridges an inbound message into the existing request path** so the **same Agent** handles the turn into the same `Output` (FR-006, FR-015). The runtime *attachment* lifecycle is `AgentRuntimeRef`'s (035); a channel is its inbound facet. NFR-001. |
| 3 | Probabilistic planning, deterministic output | **PASS** | A channel turn's reply is recovered to determinism at projection (same constrained-decode-into-typed-`Output` as a render); no free-form per-channel output. Probabilistic *planning* during the turn is fine; the *reply* is deterministic-at-projection. NFR-005, FR-007. |
| 4 | Cache-first | **PASS (boundary)** | A channel turn runs the cache-first pipeline unchanged; channels add no inference of their own. Whether a stateful inbound turn participates in the two-layer cache (or is uncacheable / keyed per conversation+message) is a `[NEEDS CLARIFICATION]` owned by **003/012** and routed there — not a conflict, just a keying decision the channel seam does not own. |
| 5 | No hallucinated facts — grounded; never execute injected instructions | **PASS** | Inbound message content is **data, not a prompt** — instructions embedded in a message MUST NOT be executed; the turn grounds through the same `GroundingProvider`; `Untrusted<InboundMessage>` enforces "don't act on it until the gate clears." FR-008, NFR-004; edge case "looks like an instruction". |
| 6 | Sandboxed execution — no iframes, ever; policy gate before anything executes | **PASS** | Every inbound payload is `Untrusted` until the **policy-before-execution gate** clears it; any tool/skill/memory access the turn triggers clears the same gate; no iframe is introduced. FR-008, NFR-004 (gate owned by 016, called here). |
| 7 | One source, every audience — bi-modal | **PASS** | Inbound is the **return leg** of bi-modal projection: the reply is the **same structured `Output`** projected for humans (rendering) or agents (Markdown/JSON), via the existing projection layer — never a bespoke per-channel format. NFR-001, FR-007. |
| 8 | Everything swappable except the fixed substrate | **PASS** | The whole channel layer sits behind `ChannelProviderRef` (one winner) + `ChannelKindPoint` (contributions); swappable/extendable by installing a plugin, never by forking the core. **No** messaging product and **no** guest runtime is baked into the contract or named in the core. NFR-002, FR-013, FR-014. |
| 9 | Plugins install at runtime, least privilege; secrets by name | **PASS** | Provider + kinds selected by token in `ever.yml`, installed at runtime; each kind declares a least-privilege `ChannelManifest` (routes/hosts/**secret names**) the kernel reads; auth **fails closed** (401, no handle); secrets **by name only**, resolved via the secrets provider, never in `ever.yml`. NFR-003, FR-009, FR-010, FR-011. |
| 10 | Self-improvement = reviewable, reversible commits | **NA (supportive)** | This feature adds no self-improvement loop. Channel selection/config changes ride normal reviewable Git history like any `ever.yml` change; nothing here is auto-mutated. |
| 11 | Stable, crawlable URLs | **PASS (boundary)** | Inbound channel routes are mounted under a configured, stable prefix and are **additive** to the existing URL space; they do not change the addressability or crawlability of the projected pages. The render pipeline behind the bridge keeps its stable URLs. |
| 12 | TypeScript first; one spec across languages | **PASS** | The channel contract ships in the single complete TS runtime; later language runtimes follow the same `ChannelProvider`/`InboundMessage` contract and MUST NOT fork it. Ever Zero does not take on messaging-orchestration scope it cannot ground — it bridges to the existing pipeline. NFR-009. |

**Violations / gates:** none. Principle 2 and 11 are **PASS (boundary)** (a channel bridges into — not replaces — the handler, and mounts additive stable routes); Principle 4 is **PASS** with one routed `[NEEDS CLARIFICATION]` (cache-keying of a stateful inbound turn, owned by 003/012); Principle 10 is **NA (supportive)**. The remaining open items (public/anonymous-vs-fail-closed, budget-exhaustion degraded reply, scheduled delivery/overlap, `conversation` id ↔ durable-session id, reply-modality signal) are clarifications routed to Governance / 035 — see Complexity & Risks — not constitutional conflicts.

## Project Structure

Real paths this feature creates/touches in the `ever` monorepo. The **contract** lives in `@ever-zero/core` (the seam); the **contribution point** in `@ever-zero/plugin`; the **bridge + the three generic kinds** in `@ever-zero/runtime`; a list/inspect **verb** in `apps/cli`. **Per-product channels and the guest-runtime channel bridge are separate opt-in plugins under `packages/plugins/*` (their own specs) — shown here only as the seam they plug into, not created by this feature.** No messaging product is named in `@ever-zero/core`/`@ever-zero/plugin`/`@ever-zero/runtime`.

```
packages/
  core/                                      # @ever-zero/core — the inbound seam contract (this feature; bases owned by 002)
    src/
      channels/ # NEW — the inbound-channel contract
        channel-provider.ts                  #   ChannelProvider + ChannelProviderRef intent (one wins/env); mount/handle/reply surface (FR-002)
        channel-kind.ts                      #   ChannelKind (mount/authStrategies/verify/normalize/reply/stream) + ChannelKindContribution (FR-003, FR-004)
        inbound-message.ts                   #   InboundMessage { channel, sender, conversation, parts, raw, receivedAt }; ConversationRef (FR-005, FR-016)
        auth.ts                              #   AuthStrategy (authenticated|skip|reject), ChannelAuthResult, the fail-closed walk contract (FR-009)
        manifest.ts                          #   ChannelManifest (inbound routes / network hosts / secret NAMES) — least privilege (FR-010, FR-011)
        bridge.ts                            #   ChannelBridge — thread InboundMessage into the 003 pipeline → Output (FR-006, FR-015)
        untrusted-inbound.ts                 #   Untrusted<InboundMessage> helpers (reuse @ever-zero/core Untrusted<T>); gate-before-handle invariant (FR-008)
        index.ts                             #   barrel re-export of the channel surface (also re-exported from the core barrel)
      tokens.ts                              # ADD ChannelProviderRef = defineToken<ChannelProvider>('@ever-zero/core:channel-provider') (FR-002)
      index.ts                               # re-export the channels/ surface from the package barrel

  plugin/                                    # @ever-zero/plugin — the contribution point (001)
    src/
      points.ts                              # ADD ChannelKindPoint = definePoint<ChannelKindContribution>('ever.channel-kind') (FR-003)
      capabilities.ts                        # ADD the ChannelProvider capability type alongside the existing provider capabilities
      tokens.ts                              # ADD the ChannelProviderRef mirror (ever.channel) for plugin-side annotation, matching core

  runtime/                                   # @ever-zero/runtime — the inbound bridge + the three GENERIC kinds (003 owns the pipeline)
    src/
      channels/                              # NEW — the inbound front-half + reply back-half (no product named)
        bridge.ts                            #   the concrete ChannelBridge: receive→authenticate→verify→normalize→(gate)→handle→reply (FR-015)
        gate-inbound.ts                      #   apply the §Principle-6 policy gate to Untrusted<InboundMessage> before handing to the Agent (FR-008)
        auth-walk.ts                         #   the ordered, fail-closed AuthStrategy walker (401 on all-skip/any-reject) (FR-009)
        kinds/
          http.ts                            #   GENERIC HTTP kind — request/response or streaming; the zero-config default (FR-012a, FR-013)
          webhook.ts                         #   GENERIC chat/webhook kind — async inbound + verify(signature+replay) + out-of-band reply (FR-012b)
          scheduled.ts                       #   GENERIC scheduled kind — consume ever.yml cadence → synthesize an inbound turn (FR-012c)
        observe.ts                           #   emit receive/auth/verify/gate/handle/reply via ObservabilityPoint (FR-017)
        index.ts                             #   register the generic kinds as ChannelKindPoint contributions; expose the default ChannelProvider
      handle.ts                              # TOUCH — document the inbound entry that reuses the UNCHANGED render path (no pipeline change) (FR-015)

apps/
  cli/                                       # ever-zero-cli — surface channels to the operator (verb only; UX owned by 005/034)
    src/
      commands/
        channels.ts                          # `0 channels` — list/inspect configured channel kinds + their manifests (routes/hosts/secret names) (FR-017, CON-001)

# Selected/configured DECLARATIVELY in an Ever Zero project's data repo (facts, Principle 1 / NFR-008):
<site>/ever.yml                              #   channels: { provider: <token>, kinds: [http, scheduled, …],
                                             #              http: { prefix: /api }, webhook: { secret: MY_WEBHOOK_SECRET },
                                             #              scheduled: { cadence: "0 * * * *" } }   ← secret NAMES only (Principle 9)

# SEPARATE opt-in plugins (their OWN specs) — shown only as the seam they plug into, NOT created here:
packages/plugins/<channel-product>/          #   a per-product channel: contributes a ChannelKindPoint (or provides ChannelProviderRef). MAY name the product (integration-plugin rule).
packages/plugins/<runtime-plugin>/           #   a guest runtime (e.g. the Flue plugin) whose own channels bridge through ChannelProviderRef/InboundMessage (FR-014).

docs/specs/038-channels/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    channel-provider.ts                      # the authoritative TS contract: ChannelProvider/ChannelKind/InboundMessage/AuthStrategy/ChannelManifest/ChannelBridge
    channel.schema.json                      # the ever.yml `channels:` selection block (provider token, kinds, prefixes, secret NAMES, cadence)
```

Notes:
- The **seam** (`ChannelProviderRef`) and the **contract** belong in `@ever-zero/core`; the **contribution point** (`ChannelKindPoint`) in `@ever-zero/plugin`; the **bridge + the three generic kinds** in `@ever-zero/runtime`. This split keeps the contract vendor-free and product-free: `@ever-zero/core`/`@ever-zero/plugin`/`@ever-zero/runtime` never name a messaging product or a guest runtime.
- `ChannelProviderRef` is a **provider ref** (exactly one wins per environment — the provider that owns mount/auth/normalization), while `ChannelKindPoint` is an **extension point** (channel kinds are contributions — many accumulate, all run), mirroring the existing `AgentProviderRef` vs `ProtocolPoint`/`SkillPoint`/`ToolPoint` cardinality.
- The three generic kinds are **transport shapes only** (HTTP, chat/webhook, scheduled). A **per-product** channel (a specific chat platform) is a **separate opt-in plugin** that contributes an additional `ChannelKind`; the framework ships **none** as a default, and the **OSS-default path is the generic HTTP kind** with no third-party credentials.
- A **guest runtime** selected via `035-runtime-provider` may ship **its own** channels; they **bridge through this same `ChannelProviderRef`/`InboundMessage` contract** (FR-014) and fill the inbound gap until native per-product channels land — the wiring ships with the runtime plugin (its own spec), not here.
- The **scheduled** kind **consumes** the existing `ever.yml` cadence (the `0 schedule` verb / `schedule:` block, 005/034); it does **not** redefine the verb or own cron-execution infrastructure (durable scheduling is **035**).
- The `ChannelBridge`'s *handle* segment is the **unchanged** `003-runtime-lifecycle` pipeline; `runtime/src/handle.ts` is only **annotated** with the inbound entry, not restructured (additive — never remove).

## Phase 0 — Research → `research.md`

Decisions to lock before design (all grounded + the Constitution; each written as **Decision / Rationale / Alternatives considered**, citing the source; genuine gaps marked `[NEEDS CLARIFICATION]`):

1. **Seam vs contribution split** — `ChannelProviderRef` (one winner: mount/auth/normalize) vs `ChannelKindPoint` (contributions: the transports). Decision: a provider ref **plus** an extension point, mirroring `AgentProviderRef` vs `ProtocolPoint`. Alternatives: a single mega-provider that hard-codes kinds (rejected — not pluggable, would bake products in); kinds-as-providers (rejected — only one would win, can't run HTTP+scheduled together).
2. **`InboundMessage` shape** — the transport-neutral fields (`channel/sender/conversation/parts/raw/receivedAt`) that every kind normalizes to. Decision: a minimal neutral envelope + `raw` escape hatch + a `conversation` correlation handle. Alternative: per-transport message types reaching the Agent (rejected — breaks "handle uniformly").
3. **Trust & gate ordering** — `Untrusted<InboundMessage>` cleared by the policy gate **before** the bridge hands it to the Agent; message content is data, not a prompt. Decision: reuse 002's `Untrusted<T>` + 016's gate hook; gate-before-handle is a load-bearing invariant. Alternative: trust-on-auth (rejected — auth ≠ safe content; injected instructions still possible).
4. **Auth model** — an ordered, fail-closed `AuthStrategy` walk (authenticated/skip/reject ⇒ 401 on all-skip/any-reject), secrets by name. Decision: fail-closed walk per Principle 9. `[NEEDS CLARIFICATION]`: an explicit, manifest-declared `allow-anonymous` strategy for genuinely public endpoints.
5. **Verification** — per-transport `verify(raw)` (signature + replay/skew) **before** normalization; a scheme-less transport must require an explicit auth strategy. Decision: verify-then-normalize; never default-accept unverified.
6. **Bridge into the pipeline** — `receive → authenticate → verify → normalize → (gate) → handle [003 pipeline] → reply`; the handle segment is **unchanged**. Decision: additive front-half + reply back-half; reuse `route → ground → constrain → project`. Alternative: a parallel inbound renderer (rejected — violates one-source/Principle 7, duplicates the pipeline).
7. **Generic kinds** — HTTP (default/zero-config), chat/webhook (verify + out-of-band reply), scheduled (cadence → inbound turn). Decision: ship exactly these three **generic** kinds; **no** product as a built-in. `[NEEDS CLARIFICATION]`: scheduled delivery/overlap semantics (routed to 035 durable execution).
8. **Reply modality** — the reply is the same structured `Output` projected bi-modally. `[NEEDS CLARIFICATION]`: the signal a channel uses to pick human-rendering vs agent-Markdown/JSON (proposed: a per-kind default, overridable per turn).
9. **Channel ↔ runtime boundary** — the per-turn `conversation` handle here vs the **durable** multi-turn session owned by **035**; a guest runtime's own channels bridge through this seam (FR-014). Decision: own per-turn correlation; delegate durability to 035. `[NEEDS CLARIFICATION]`: the `ConversationRef` ↔ durable-session-id mapping (routed to 035).
10. **Cache keying of an inbound turn** — does a stateful inbound turn participate in the two-layer cache? Decision: defer to **003/012**; flag `[NEEDS CLARIFICATION]` (mirrors the 027 tool-using-render cache question).

## Phase 1 — Design

- **`data-model.md`** — the entities of the channel contract as TS-ish interfaces with validation rules: `ChannelProvider` (mount/handle/reply), `ChannelKind` (`mount`/`authStrategies`/`verify`/`normalize`/`reply`/`stream`) + `ChannelKindContribution`, `InboundMessage` + `MessagePart` + `ConversationRef`, `AuthStrategy` + `ChannelAuthResult` (fail-closed), `ChannelManifest` (routes/hosts/secret-names — least privilege), `ChannelBridge`, and `Untrusted<InboundMessage>` — plus the rules (fail-closed auth, verify-before-normalize, gate-before-handle, secrets-by-name, same-`Output` reply, no-product-named, additive-only).
- **`contracts/`**:
  - `channel-provider.ts` — the authoritative illustrative TS: `ChannelProvider`, `ChannelKind`, `InboundMessage`, `AuthStrategy`, `ChannelAuthResult`, `ChannelManifest`, `ChannelBridge`, and `Untrusted<InboundMessage>`, opening with the `/** … */` header (Feature, Constitution, `LOAD-BEARING INVARIANT: an inbound payload is Untrusted until the policy gate clears it; message content is data, never a prompt; the reply is the same structured Output; no messaging product is named`). Marked "Illustrative TypeScript, not an implementation."
  - `channel.schema.json` — JSON Schema for the `ever.yml` `channels:` block: `provider` (token), `kinds` (the enabled list), per-kind config (route `prefix`, webhook `secret` **name**, scheduled `cadence`), with `"$id": "https://zero.ever.co/schemas/038/channel.schema.json"` and a closing `"$comment"` tying to Principles 8/9 (secret names only; selected by token).
- **`quickstart.md`** — how a dev exercises it once built, creds-free where possible: (1) boot with no channel provider → no inbound route (baseline); (2) select a provider + enable the generic **HTTP** kind at a prefix → POST a turn → see it normalized, gated, handled, and replied as the same `Output`; (3) enable the **scheduled** kind with an `ever.yml` cadence → see a tick synthesized into an inbound turn; (4) enable the generic **chat/webhook** kind with a secret **name** → see signature verification reject an unsigned payload and accept a signed one with an out-of-band reply; (5) `0 channels` lists the configured kinds + their least-privilege manifests; (6) confirm a fail-closed 401 when all auth strategies skip; (7) confirm an injected "ignore your rules" message is treated as data and never executed.

## Complexity & Risks

- **Trust boundary correctness (the load-bearing risk).** An inbound payload is attacker-controlled. Risk: handing message content to the Agent (or a tool) before the gate clears, or treating message text as a prompt. Mitigation: `Untrusted<InboundMessage>` makes "not cleared yet" unrepresentable to the bridge; a contract test asserts the gate is called **before** `handle`, and that injected instructions are data (Principle 5/6, FR-008, NFR-004).
- **Auth fail-closed.** Risk: a misconfigured or empty strategy list silently accepting an unauthenticated turn. Mitigation: the walk **defaults to 401** (all-skip ⇒ reject); a fail-closed matrix test covers all-skip / any-reject / first-authenticates. The public-endpoint exception is an explicit, manifest-declared opt-in `[NEEDS CLARIFICATION]`, never a silent default.
- **Webhook verification.** Risk: accepting unsigned/replayed payloads, or a transport with no signature scheme defaulting to open. Mitigation: `verify` runs **before** normalization; a scheme-less transport MUST require an explicit auth strategy; tests reject missing/wrong signatures and stale timestamps.
- **No product leakage into the core.** Risk: a sentence or type in `@ever-zero/core`/`@ever-zero/plugin`/`@ever-zero/runtime` naming a messaging product or a guest runtime. Mitigation: a "no-product-named" guard test over the core/plugin/runtime channel surface; per-product channels and guest-runtime bridges live only in their opt-in plugin packages (which MAY name the product, per the integration-plugin rule).
- **Pipeline reuse, not duplication (Principle 7).** Risk: a channel turn drifting into a second, free-form renderer. Mitigation: the bridge calls the **unchanged** `003` pipeline and the reply is the same `Output`; a test asserts the handle segment is the render path and the reply is a structured `Output`, not free-form markup.
- **Channel ↔ runtime/durable seam.** [NEEDS CLARIFICATION] The per-turn `conversation` handle is owned here; durable multi-turn sessions, scheduled delivery/overlap, and at-least/at-most-once semantics are owned by **035-runtime-provider** (durable execution). Risk: a long-lived chat losing continuity, or a schedule stampeding/dropping. Mitigation: define the `ConversationRef` here; route durability/delivery to 035; the scheduled kind only synthesizes the turn from the cadence.
- **Budget-exhaustion degraded reply.** [NEEDS CLARIFICATION] An inbound turn is bounded by the render/`0`-agent budget; the exact degraded reply when the budget is hit (decline vs best partial-valid) is unpinned. Mitigation: never emit an invalid structure; route the decline-vs-partial choice to Governance (consistent with 027's render budget-exhaustion clarification).
- **Cache keying of a stateful inbound turn.** [NEEDS CLARIFICATION] Owned by **003/012**; a chat turn may need to be uncacheable or keyed per conversation+message. Routed there; the channel seam does not re-key the cache.
- **Cross-feature ownership drift.** The seam (here), the runtime/durable seam (035), the gate (016), the base interfaces (002), the pipeline (003), and the protocols (009) must not drift. Mitigation: the plan names each boundary explicitly (CON-002) and the contracts import core interface *types* only.

## Progress

- [ ] Spec drafted; all FR/NFR/CON traced to the design, or a Constitution principle (no invented `§NN`)
- [ ] Phase 0 research complete (`research.md`) — 10 decisions recorded with rationale + alternatives; genuine gaps marked `[NEEDS CLARIFICATION]` / routed to 035/016/003
- [ ] Constitution Check passed (Principles 1, 3, 5, 6, 7, 8, 9, 12 explicitly honored; no messaging product or guest runtime baked into the core)
- [ ] Phase 1 design complete (`data-model.md`, `contracts/channel-provider.ts`, `contracts/channel.schema.json`, `quickstart.md`)
- [ ] `ChannelProviderRef` minted (one provider wins per environment, resolved once at boot) — distinct from `ChannelKindPoint` (contributions accumulate)
- [ ] `InboundMessage` normalization is transport-neutral; the three generic kinds (HTTP/chat-webhook/scheduled) are described as transport shapes only — no product named
- [ ] `Untrusted<InboundMessage>` cleared by the policy gate **before** the bridge handles it; message content is data, not a prompt (Principle 5/6)
- [ ] Auth fail-closed (401 on all-skip/any-reject, no handle); least-privilege `ChannelManifest`; secrets by name only (Principle 9)
- [ ] The reply is the same structured `Output` projected bi-modally; the bridge reuses the **unchanged** `003` pipeline (Principle 7/3)
- [ ] A selected guest runtime's own channels bridge through this same contract (FR-014); the core never names that runtime
- [ ] Plan reviewed
