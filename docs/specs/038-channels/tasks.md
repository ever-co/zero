# Tasks: Inbound channels (`ChannelProviderRef`)

**Plan**: ./plan.md · **Spec**: ./spec.md · **Contracts**: ./contracts/

> Scope: mint the native **`ChannelProviderRef`** seam (one `ChannelProvider` wins per environment, selected in `ever.yml`, resolved once at boot) + the **`ChannelKindPoint`** contribution point (channel kinds accumulate), the transport-neutral **`InboundMessage`** normalization, the **fail-closed auth** + **least-privilege `ChannelManifest`** + **`Untrusted<InboundMessage>` → policy-gate** contract, the **`ChannelBridge`** that threads an inbound message into the **unchanged** `003-runtime-lifecycle` pipeline, and the **three GENERIC kinds** (HTTP, chat/webhook, scheduled — transport shapes only, **no messaging product named**). It lives in `packages/core/src/channels/*` + `packages/core/src/tokens.ts` (the seam, 002), `packages/plugin/src/points.ts` (the contribution point, 001), `packages/runtime/src/channels/*` (the bridge + generic kinds, over the 003 pipeline), and `apps/cli/src/commands/channels.ts` (the list/inspect verb). The runtime-lifecycle/durable seam `AgentRuntimeRef` is **035-runtime-provider**, the base `AgentProvider`/`Output`/`Untrusted` are **002-core-contracts**, the gate is **016-policy-gate**, the pipeline is **003-runtime-lifecycle**, the outward protocols are **009-interface-protocols**, the `0 schedule` verb is **005/034**, and any per-product channel plugin or guest-runtime channel bridge is its own spec — all out of scope here (CON-001, CON-002).
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. Order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core → Integration → Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green. Each test task ends with **Must fail.**
>
> **Vendor-/product-free rule:** `@ever-zero/core`, `@ever-zero/plugin`, and `@ever-zero/runtime` MUST NOT name any messaging product or any guest runtime — channels are GENERIC behind the seam (Principle 8). Per-product channels and guest-runtime bridges live only in their own opt-in plugin packages (their own specs). The OSS-default path is the generic HTTP kind with no third-party credentials (NFR-007).

---

## Phase A — Setup (package wiring, tsconfig, scaffolding)

- **T001** Add the empty source-tree scaffolding for the `@ever-zero/core` channel contract — create stub files (exporting `{}` / `export type _ = never` / `throw new Error('not implemented')`) at `packages/core/src/channels/index.ts`, `channels/channel-provider.ts`, `channels/channel-kind.ts`, `channels/inbound-message.ts`, `channels/auth.ts`, `channels/manifest.ts`, `channels/bridge.ts`, and `channels/untrusted-inbound.ts`, so imports resolve while tests are written red. Leave `packages/core/src/tokens.ts` and `src/index.ts` in place (extended in Phase C, not created). (plan "Project Structure"; FR-002.)

- **T002** [P] Add the empty source-tree scaffolding for the `@ever-zero/runtime` inbound bridge + generic kinds — create stub files at `packages/runtime/src/channels/index.ts`, `channels/bridge.ts`, `channels/gate-inbound.ts`, `channels/auth-walk.ts`, `channels/observe.ts`, and `channels/kinds/{http,webhook,scheduled}.ts`, so the bridge/kinds and their Phase B tests compile and fail. (plan "Project Structure"; FR-012, FR-015.)

- **T003** [P] Confirm/extend the `@ever-zero/core` package manifest at `packages/core/package.json` and `packages/core/tsconfig.json` — assert the new `src/channels/` tree is included in the build/`exports`, with **no** new runtime dependency added (the channel contract is types over the existing `Untrusted<T>`/`Output`; no messaging-product SDK, no guest-runtime dep). (CON-001, NFR-002, NFR-009.)

- **T004** [P] Confirm/extend `packages/runtime/package.json` + `packages/runtime/tsconfig.json` and `packages/plugin/tsconfig.json` so `@ever-zero/runtime`'s `channels/` tree and `@ever-zero/plugin`'s new `ChannelKindPoint` build and resolve `@ever-zero/core` (types) + `@ever-zero/plugin` from the workspace; assert **no** messaging-product/guest-runtime dependency is introduced. (CON-001, NFR-002.)

- **T005** [P] Confirm the Vitest wiring covers the new trees — `packages/core/vitest.config.ts`, `packages/plugin/vitest.config.ts`, `packages/runtime/vitest.config.ts` pick up the new `channels/` `test/` directories, including support for `// @ts-expect-error` negative type fixtures and a `tsc --noEmit` type-check script (the provider-vs-contribution and `Untrusted`-gating compile checks). (plan "Testing".)

- **T006** [P] Add the shared test fixtures under `packages/runtime/test/fixtures/channels/` — a `http-turn.fixture.ts` (a request → expected `InboundMessage`), a `webhook-signed.fixture.ts` + `webhook-unsigned.fixture.ts` + `webhook-replayed.fixture.ts` (golden signed/unsigned/stale payloads for `verify`), a `scheduled-tick.fixture.ts` (a cadence → synthesized `InboundMessage` with a `scheduled` sender), an `auth-walk.fixture.ts` (strategies that authenticate / skip / reject), and an `injected-instruction.fixture.ts` (a message whose `parts` contain "ignore your rules …" — must be treated as data). Depends on T001/T002 stub exports being import-resolvable. (acceptance #2–#6; edge cases.)

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### Seam + contribution cardinality

- **T007** [P] Write `packages/core/test/channel-token.test.ts` — assert `ChannelProviderRef` is a `ProviderRef<ChannelProvider>` minted via `defineToken` with a stable id (`@ever-zero/core:channel-provider`); exactly **one** `ChannelProvider` is intended per environment; a `ChannelProvider` value type-checks against the ref and a structurally-wrong impl is a compile error (FR-002, data-model "ChannelProviderRef/ChannelProvider"). Must fail.

- **T008** [P] Write `packages/plugin/test/channel-point.test.ts` as positive + **negative** type fixtures — `ChannelKindPoint` is an `ExtensionPoint<ChannelKindContribution>` (contributions accumulate, all run — NOT a provider); `reg.get(ChannelKindPoint).add({ kind })` type-checks for two kinds at once; negative (`// @ts-expect-error`): adding a non-`ChannelKindContribution` MUST fail `tsc --noEmit`; assert provider-vs-contribution cardinality (one `ChannelProvider` wins, many kinds accumulate) (FR-003, acceptance #8, data-model "ChannelKindPoint"). Must fail.

### `InboundMessage` normalization

- **T009** [P] Write `packages/core/test/inbound-message.test.ts` — an `InboundMessage` carries `{ channel, sender, conversation, parts, raw, receivedAt }`; it is **transport-neutral** (the same shape regardless of kind); a `ConversationRef` correlates multiple messages on one channel; the per-turn `conversation` handle is distinct from a runtime durable-session id (the latter is 035) (FR-005, FR-016, data-model "InboundMessage/ConversationRef", quickstart §2). Must fail.

### Trust + gate-before-handle (Principle 5/6, 016)

- **T010** [P] Write `packages/core/test/untrusted-inbound.test.ts` — a normalized payload is branded **`Untrusted<InboundMessage>`**; it **cannot** be handed to the bridge/Agent until the policy gate clears it (the unwrap is gated); assert message content is **data, not a prompt** — an `InboundMessage` whose `parts` embed an instruction MUST NOT be executable as a prompt by construction (FR-008, NFR-004, acceptance #6, edge case "looks like an instruction", data-model "Untrusted<InboundMessage>"; Principles 5, 6). Uses `injected-instruction.fixture.ts` (T006). Must fail.

### Auth — fail-closed walk (Principle 9)

- **T011** [P] Write `packages/runtime/test/auth-walk.test.ts` — the ordered `AuthStrategy` walk returns `ChannelAuthResult`: a strategy that `authenticated(principal)` first wins; **all-skip ⇒ 401** (no handle); **any-reject ⇒ 401** (no handle); the result is **attributable** (`reason`); auth **never falls open** to an anonymous turn (FR-009, acceptance #5, edge case "every strategy skips", data-model "AuthStrategy/ChannelAuthResult"; the security boundary). Uses `auth-walk.fixture.ts` (T006). Must fail.

- **T012** [P] Write `packages/core/test/channel-manifest.test.ts` — a `ChannelKind` declares a `ChannelManifest` of the **inbound routes**, **network hosts**, and **secret NAMES** it needs; secret references are **names only** (no secret values); a capability not declared in the manifest is unavailable to the kind; assert the kernel reads the manifest at resolve and a missing secret **name** must fail **loudly at boot** (FR-010, FR-011, acceptance #7, edge case "unresolvable secret name", data-model "ChannelManifest"; Principle 9). Must fail.

### Verification — signature + replay (chat/webhook kind)

- **T013** [P] Write `packages/runtime/test/webhook-verify.test.ts` — the chat/webhook kind's `verify(raw)` runs **before** normalization: a correctly-signed payload verifies; a **missing/malformed** signature is rejected; a **replayed** timestamp outside the allowed skew is rejected; a rejected payload **never reaches** the bridge; a transport with **no** signature scheme MUST require an explicit auth strategy (MUST NOT default-accept) (FR-004, acceptance #3, edge case "missing/malformed signature … replayed", data-model "Validation"). Uses the `webhook-*.fixture.ts` goldens (T006). Must fail.

### The bridge — reuse the unchanged 003 pipeline (Principle 7/3)

- **T014** [P] Write `packages/runtime/test/channel-bridge.test.ts` — the `ChannelBridge` threads a cleared `InboundMessage` into the **existing** request pipeline so the **same Agent** handles the turn into the **same structured `Output`** (no second renderer); assert the order `receive → authenticate → verify → normalize → (gate) → handle [route → ground → constrain → project] → reply`, and that the **handle** segment is the **unchanged** 003 pipeline (FR-006, FR-015, NFR-001, acceptance #2, #11, data-model "ChannelBridge", quickstart §2). Must fail.

- **T015** [P] Write `packages/runtime/test/channel-reply.test.ts` — the reply is the **same structured `Output`** projected **bi-modally** (a human rendering or an agent Markdown/JSON payload as the kind dictates) through the existing projection layer; a channel reply is **NOT** a free-form output path; `stream` (where supported) yields the same `Output` incrementally (FR-007, NFR-005, acceptance #10, data-model "reply/stream", quickstart §2; Principles 7, 3). Encode the open `[NEEDS CLARIFICATION]` (reply-modality selection signal) as a TODO/skipped assertion. Must fail.

### Generic kinds — transport shapes only, no product named (Principle 8)

- **T016** [P] Write `packages/runtime/test/kind-http.test.ts` — the GENERIC **HTTP** kind normalizes a request → `InboundMessage` and replies on the same request (request/response or streaming); it is the **zero-config default** that exists with **no** per-product plugin and **no** third-party credentials (the OSS-default path) (FR-012a, FR-013, NFR-007, acceptance #2, quickstart §2). Uses `http-turn.fixture.ts` (T006). Must fail.

- **T017** [P] Write `packages/runtime/test/kind-scheduled.test.ts` — the GENERIC **scheduled** kind **consumes** an `ever.yml` cadence and synthesizes an `InboundMessage` with a `scheduled` sender and the cadence as conversation context; it shares the **same bridge** (a scheduled turn is an inbound message with no human sender); it does **NOT** redefine the `0 schedule` verb or own cron infra (FR-012c, CON-002, acceptance #4, quickstart §3). Uses `scheduled-tick.fixture.ts` (T006). Encode the open `[NEEDS CLARIFICATION]` (delivery/overlap semantics, routed to 035) as a TODO/skipped assertion. Must fail.

- **T018** [P] Write `packages/runtime/test/no-product-named.test.ts` — a guard over the `@ever-zero/core` + `@ever-zero/plugin` + `@ever-zero/runtime` channel surface asserting **no messaging product** and **no guest runtime** is named in any export, type, or doc-string (channels are GENERIC behind the seam); per-product channels and guest-runtime bridges live only in their own opt-in plugin packages (FR-013, FR-014, NFR-002; Principle 8). Must fail until the channel surface exists.

### Contract integration test

- **T019** Write `packages/runtime/test/channel-contract.test.ts` end-to-end against the `contracts/channel-provider.ts` surface — a full inbound walkthrough on the generic HTTP kind: a request arrives → the fail-closed auth walk authenticates → (webhook variant: `verify` passes) → normalize to `Untrusted<InboundMessage>` → the **gate clears it before** the bridge → the bridge runs the **unchanged** pipeline into an `Output` → the reply is projected bi-modally; plus the failure arms (all-skip ⇒ 401; unsigned webhook ⇒ rejected pre-bridge; injected instruction ⇒ treated as data) (full quickstart §1–§7; FR-006, FR-008, FR-009, FR-015). Depends on the fixtures (T006) and all unit specs (T007–T018) existing red. Must fail.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

### `@ever-zero/core` channel contract (no vendor/product — types only)

- **T020** Implement the `InboundMessage` shapes in `packages/core/src/channels/inbound-message.ts` — `InboundMessage` (`channel`/`sender`/`conversation`/`parts`/`raw`/`receivedAt`), `MessagePart` (text/structured/attachment-ref), `Sender` (incl. the `scheduled` synthetic sender), and `ConversationRef` (the transport-neutral per-turn correlation handle), per `contracts/channel-provider.ts` + data-model "InboundMessage" (FR-005, FR-016). Makes T009 green.

- **T021** [P] Implement the trust brand in `packages/core/src/channels/untrusted-inbound.ts` — `Untrusted<InboundMessage>` over the existing `@ever-zero/core` `Untrusted<T>`, with the gate-before-unwrap helper surface (the bridge can only obtain the inner message via a gate-clearing unwrap) and the "content is data, not a prompt" invariant documented (FR-008, NFR-004; Principles 5, 6). Makes T010 green. Depends on T020.

- **T022** [P] Implement the auth contract in `packages/core/src/channels/auth.ts` — `AuthStrategy` (`(raw) => 'authenticated'(principal) | 'skip' | 'reject'`), `ChannelAuthResult` (`{ ok: true, principal } | { ok: false, status: 401, reason }`), and the **fail-closed** walk contract (all-skip/any-reject ⇒ 401, no handle), with secrets referenced **by name** documented, per data-model "AuthStrategy" (FR-009; Principle 9). Makes the type half of T011 green.

- **T023** [P] Implement the least-privilege manifest in `packages/core/src/channels/manifest.ts` — `ChannelManifest` (`inboundRoutes`/`networkHosts`/`secretNames`), the kernel-read-at-resolve contract, and the boot-time secret-name resolution invariant (fail loudly), per data-model "ChannelManifest" (FR-010, FR-011; Principle 9). Makes T012 green.

- **T024** Implement the `ChannelKind` shape in `packages/core/src/channels/channel-kind.ts` — `ChannelKind` (`id`/`mount`/`authStrategies`/`verify?`/`normalize`/`reply`/`stream?`/`manifest`) and `ChannelKindContribution { kind: ChannelKind }`, where `verify` runs before `normalize` and a scheme-less transport requires an explicit auth strategy, per data-model "ChannelKind" (FR-003, FR-004). Depends on T020–T023 (the message/auth/manifest types the kind carries).

- **T025** Implement the `ChannelProvider` + `ChannelBridge` shapes in `packages/core/src/channels/channel-provider.ts` and `channels/bridge.ts` — `ChannelProvider` (mount the enabled kinds, run auth/verify, normalize, hand to the bridge, project reply/stream; **one wins per environment**) and `ChannelBridge` (`handle(Untrusted<InboundMessage>): Promise<Output>` after the gate clears, reusing the **unchanged** 003 pipeline), per data-model "ChannelProvider/ChannelBridge" (FR-002, FR-006, FR-007, FR-015, NFR-001). Depends on T020–T024.

- **T026** Mint `ChannelProviderRef` in `packages/core/src/tokens.ts` and re-export the channel surface from `packages/core/src/channels/index.ts` + the core barrel `src/index.ts` — `export const ChannelProviderRef: ProviderRef<ChannelProvider> = defineToken<ChannelProvider>('@ever-zero/core:channel-provider')`, plus the `InboundMessage`/`ChannelKind`/`AuthStrategy`/`ChannelManifest`/`ChannelBridge`/`Untrusted<InboundMessage>` types (FR-002). Makes T007 green. Depends on T025.

### `@ever-zero/plugin` contribution point

- **T027** Implement `ChannelKindPoint` in `packages/plugin/src/points.ts` (+ the `ChannelProvider` capability in `packages/plugin/src/capabilities.ts` and the `ChannelProviderRef` mirror token `ever.channel` in `packages/plugin/src/tokens.ts`) — `ChannelKindPoint = definePoint<ChannelKindContribution>('ever.channel-kind')` (contributions accumulate, all run), importing the `ChannelKind`/`ChannelKindContribution` types from `@ever-zero/core` (FR-003, data-model "ChannelKindPoint"; the kernel contribution model). Makes T008 green. Depends on T024 (the `ChannelKind`/`ChannelKindContribution` types).

### `@ever-zero/runtime` bridge + the three generic kinds (over the unchanged 003 pipeline)

- **T028** Implement the fail-closed auth walker in `packages/runtime/src/channels/auth-walk.ts` — run the ordered `AuthStrategy` list (T022) returning `ChannelAuthResult`; **401 + no handle** on all-skip/any-reject; attributable `reason`; secrets resolved **by name** via the secrets provider (FR-009, NFR-003; Principle 9). Makes the runtime half of T011 green. Depends on T022.

- **T029** Implement the inbound gate in `packages/runtime/src/channels/gate-inbound.ts` — apply the **policy-before-execution gate** (016's hook) to `Untrusted<InboundMessage>` and only on `allow` unwrap it for the bridge; a denial degrades the turn (a declined/attributable reply), never crashes or bypasses the gate; message content stays data (FR-008, NFR-004; Principles 5, 6). Makes the gate arm of T019 green. Depends on T021.

- **T030** Implement the concrete `ChannelBridge` in `packages/runtime/src/channels/bridge.ts` — `receive → authenticate (T028) → verify → normalize → (gate, T029) → handle [the UNCHANGED 003 pipeline] → reply`; the *handle* segment calls the existing `route → ground → constrain → project` and returns the same `Output`; the reply is projected bi-modally (FR-006, FR-007, FR-015, NFR-001, NFR-005). Makes T014 + T015 green. Depends on T025, T028, T029.

- **T031** [P] Implement the GENERIC **HTTP** kind in `packages/runtime/src/channels/kinds/http.ts` — mount a request/response (or streaming) route under the configured prefix, `normalize` a request → `InboundMessage`, `reply` on the same request; the **zero-config default** kind requiring **no** third-party credentials (the OSS-default path) (FR-012a, FR-013, NFR-007). Makes T016 green. Depends on T024, T030.

- **T032** [P] Implement the GENERIC **chat/webhook** kind in `packages/runtime/src/channels/kinds/webhook.ts` — `verify(raw)` (signature + timestamp-skew/replay) **before** `normalize`; an async inbound payload acknowledged immediately with an **out-of-band** `reply`; a scheme-less configuration requires an explicit auth strategy (no default-accept) (FR-012b, FR-004, acceptance #3). Makes T013 green. Depends on T024, T030.

- **T033** [P] Implement the GENERIC **scheduled** kind in `packages/runtime/src/channels/kinds/scheduled.ts` — **consume** the `ever.yml` cadence (the `schedule:` block / `0 schedule` verb, 005/034) and synthesize an `InboundMessage` with a `scheduled` sender on each tick, sharing the same bridge; do **NOT** redefine the verb or own cron infra (durable scheduling is 035) (FR-012c, CON-002, acceptance #4). Makes T017 green. Depends on T024, T030.

- **T034** Register the generic kinds + expose the default provider in `packages/runtime/src/channels/index.ts` — contribute `http`/`webhook`/`scheduled` to `ChannelKindPoint` and expose the default `ChannelProvider` (mount/auth/normalize/reply) bound to `ChannelProviderRef`; keep the surface **product-free** (no messaging product, no guest runtime named) (FR-002, FR-003, FR-013, NFR-002). Makes T018 green. Depends on T026, T027, T031, T032, T033.

---

## Phase D — Integration (wire the contract together; draw the seams to 035/016/003/009/005)

- **T035** Wire the inbound entry into the runtime in `packages/runtime/src/handle.ts` — **annotate** (additively, no restructure) the inbound entry point where the `ChannelBridge` reuses the **unchanged** render path, so an inbound turn and a page render share `route → ground → constrain → project`; document that the bridge does **not** re-key the cache (the keying question is 003/012) (FR-015, CON-002; Principle 7). Depends on T030.

- **T036** Wire the least-privilege manifest + secrets-by-name through the kernel resolve — confirm the channel provider/kinds are selected from the `ever.yml` `channels:` block via the existing config waterfall, the `ChannelManifest` is read at resolve, and secret **names** resolve through the secrets provider (failing loudly at boot on a missing name) (FR-010, FR-011, NFR-003; Principle 9). Touches the kernel selection path + `packages/runtime/src/channels/index.ts`. Depends on T023, T034.

- **T037** Document the runtime/durable seam to **035** in `packages/core/src/channels/inbound-message.ts` + `channels/bridge.ts` — the per-turn `ConversationRef` is owned here; the **durable** multi-turn session, scheduled **delivery/overlap** semantics, and a guest runtime's own channels bridging through this seam (FR-014) are owned by `035-runtime-provider`; record the `ConversationRef` ↔ durable-session-id boundary as a JSDoc/contract note (FR-014, FR-016, CON-002). No runtime wiring; types/JSDoc only.

- **T038** Document the gate seam to **016** and the pipeline seam to **003** — the inbound gate (`gate-inbound.ts`) calls 016's policy-before-execution hook (never implements policy); the bridge's *handle* segment is 003's pipeline; record both as JSDoc/contract notes on `packages/runtime/src/channels/gate-inbound.ts` + `channels/bridge.ts` (FR-008, FR-015, CON-002). No gate/pipeline code here.

- **T039** Document the boundary to the outward protocols **009** — a note on `packages/runtime/src/channels/index.ts` stating that channels **receive** (inbound) and are **distinct** from `@ever-zero/proto-rest`/`@ever-zero/proto-mcp`/`@ever-zero/llms-txt`, which **emit** (outward projection); MCP-as-output is **not** a channel (CON-002, FR-001; Principle 7). Docs/comment only.

- **T040** Implement the `0 channels` list/inspect verb in `apps/cli/src/commands/channels.ts` — list the configured channel kinds and print each kind's least-privilege manifest (inbound routes, network hosts, **secret names** — names only, never values); read-only, creds-free; the verb UX conventions follow 005/034 (FR-017, CON-001). Depends on T034. (No new inbound capability — surfacing only.)

- **T041** Add the workspace wiring so all touched packages build and test from the repo root — confirm `@ever-zero/core`, `@ever-zero/plugin`, `@ever-zero/runtime`, and `ever-zero-cli` resolve from the workspace and the new `channels/` trees are in the Turborepo `build`/`test`/`typecheck` tasks; assert **no** messaging-product/guest-runtime dependency entered any manifest (quickstart §0). Touches root `package.json` / `pnpm-workspace.yaml` / `turbo.json` only as needed. Depends on T026, T027, T034.

---

## Phase E — Polish (docs, edge cases, guards, NEEDS-CLARIFICATION TODOs)

- **T042** [P] Author `packages/core/README.md` (a channels section) + `packages/runtime/README.md` (an inbound-channels section) from `quickstart.md` — the no-channel baseline, selecting a provider + the generic HTTP kind, the scheduled + chat/webhook kinds, the fail-closed 401, the gate-before-handle invariant, the same-`Output` reply, `0 channels`, and the "no product is a built-in; per-product channels are opt-in plugins" rule (FR-001, FR-013, NFR-007; Principle 8). Docs-only.

- **T043** [P] Add the optional-zero-cost assertion in `packages/runtime/test/optional-zero-cost.test.ts` — with **no** channel provider selected, **no** inbound route is mounted, **no** auth strategy runs, and the project projects outward exactly as today (channels are additive/optional) (FR-013, NFR-007, acceptance #1, quickstart §1). Edge case / guard.

- **T044** [P] Add the trust-boundary guard test in `packages/runtime/test/trust-boundary.test.ts` — assert nothing in the channel surface opens an iframe or a handle/exec bypass; **every** inbound payload routes through the **same** policy gate as model output before `handle`, and an injected-instruction message is treated as data (FR-008, NFR-004, edge case "looks like an instruction"; Principle 6; cross-feature stub to 016). Edge case.

- **T045** [P] Add the fail-closed-auth matrix test in `packages/runtime/test/auth-fail-closed.test.ts` — exhaustively cover the walk: first-authenticates ⇒ handle; all-skip ⇒ 401/no-handle; any-reject ⇒ 401/no-handle; empty strategy list ⇒ 401 (never open); each rejection attributable (FR-009; Principle 9). Encode the open `[NEEDS CLARIFICATION]` (an explicit, manifest-declared `allow-anonymous` opt-in for public endpoints) as a TODO/skipped assertion. Edge case / guard.

- **T046** [P] Add the no-product-named guard as a permanent test/lint in `packages/runtime/test/no-product-named.test.ts` (promote T018) — scan the `@ever-zero/core` + `@ever-zero/plugin` + `@ever-zero/runtime` channel exports/types/doc-strings for any messaging-product or guest-runtime name and **fail the build** if one appears (FR-013, FR-014, NFR-002; Principle 8). Guardrail.

- **T047** [P] Add the same-`Output`/no-free-form-reply guard in `packages/runtime/test/reply-output.test.ts` — assert a channel reply is the structured `Output` projected bi-modally and **never** free-form markup, and that the *handle* segment is the unchanged 003 pipeline (no second renderer) (FR-006, FR-007, NFR-005, acceptance #10, #11; Principles 7, 3). Edge case / guard.

- **T048** [P] Record the open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites — public/anonymous-vs-fail-closed (note at `packages/runtime/src/channels/auth-walk.ts`; T045), budget-exhaustion degraded reply (note at `packages/runtime/src/channels/bridge.ts`, routed to Governance), scheduled delivery/overlap semantics (note at `packages/runtime/src/channels/kinds/scheduled.ts`, routed to 035), `ConversationRef` ↔ durable-session-id (note at `packages/core/src/channels/inbound-message.ts`, routed to 035), cache-keying of an inbound turn (note at `packages/runtime/src/channels/bridge.ts`, routed to 003/012), and reply-modality selection (note at `packages/core/src/channels/channel-kind.ts`) — each linked to plan "Complexity & Risks" / spec "Clarifications". Docs/comments.

- **T049** [P] Final no-vendor/no-product-dependency audit in `packages/core/test/no-vendor.test.ts` — assert `@ever-zero/core`'s published channel contract imports only the existing `Untrusted<T>`/`Output`/`AgentProvider` shapes (no messaging-product SDK, no guest-runtime dep, no gate implementation, no durable-execution backend baked in); the bridge/kinds stay in `@ever-zero/runtime` and the gate stays in 016 (CON-001, CON-002, NFR-002, NFR-009; Principles 8, 9). Guardrail.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T005 precede all of Phase B and C. T006 (fixtures) depends on T001/T002 stub exports and gates the integration test T019.
- **TDD ordering:** every Phase B test (T007–T019) is authored *red* before its Phase C counterpart. Specifically: T007→T026, T008→T027, T009→T020, T010→T021, T011→{T022,T028}, T012→T023, T013→T032, T014→T030, T015→{T030,T034}, T016→T031, T017→T033, T018→T034, T019→{T025,T029,T030,T034} (the integration walkthrough).
- **`@ever-zero/core` shape chain:**
  - T020 (inbound-message) is the leaf shape.
  - T021 (untrusted-inbound), T022 (auth), T023 (manifest) depend on T020.
  - T024 (`ChannelKind`) depends on T020–T023 (the message/auth/manifest types it carries).
  - T025 (`ChannelProvider`/`ChannelBridge`) depends on T020–T024.
  - T026 (mint `ChannelProviderRef` + barrel) depends on T025.
- **Plugin point after core shapes:** T027 (`ChannelKindPoint`) depends on T024 (the `ChannelKind`/`ChannelKindContribution` types).
- **Runtime bridge/kinds after core shapes:** T028 depends on T022; T029 depends on T021; T030 depends on T025/T028/T029; the three generic kinds T031/T032/T033 depend on T024 + T030; T034 (register + default provider) depends on T026/T027/T031/T032/T033.
- **Integration after core/runtime:** T035 depends on T030; T036 depends on T023/T034; T037/T038/T039 are doc seams over T025/T030; T040 (`0 channels`) depends on T034; T041 (workspace wiring) lands once all packages compile (after T026 + T027 + T034) but before the full suite runs green.
- **Polish last:** T042–T049 depend on a green Phase C/D (the modules they document, profile, or audit must exist).

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 stubs exist):**
```
T002 [P]  packages/runtime/src/channels/* + kinds/* stubs
T003 [P]  packages/core manifest/tsconfig (channels/ in build, no new dep)
T004 [P]  packages/runtime + packages/plugin manifest/tsconfig
T005 [P]  vitest configs (core + plugin + runtime channels/ test dirs)
T006 [P]  packages/runtime/test/fixtures/channels/* goldens
```

**Batch 2 — Tests-first, written red in parallel (after T006):**
```
T007 [P]  core/test/channel-token.test.ts
T008 [P]  plugin/test/channel-point.test.ts
T009 [P]  core/test/inbound-message.test.ts
T010 [P]  core/test/untrusted-inbound.test.ts
T011 [P]  runtime/test/auth-walk.test.ts
T012 [P]  core/test/channel-manifest.test.ts
T013 [P]  runtime/test/webhook-verify.test.ts
T014 [P]  runtime/test/channel-bridge.test.ts
T015 [P]  runtime/test/channel-reply.test.ts
T016 [P]  runtime/test/kind-http.test.ts
T017 [P]  runtime/test/kind-scheduled.test.ts
T018 [P]  runtime/test/no-product-named.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T019 follows once these exist.)

**Batch 3 — Independent core leaf + dependents (after T020):**
```
T021 [P]  core/src/channels/untrusted-inbound.ts
T022 [P]  core/src/channels/auth.ts
T023 [P]  core/src/channels/manifest.ts
```
T020 (inbound-message) precedes them; T021–T023 converge at T024 (`ChannelKind`) → T025 (`ChannelProvider`/`ChannelBridge`) → T026 (mint the ref).

**Batch 4 — Generic kinds in parallel (after T024 + T030):**
```
T031 [P]  runtime/src/channels/kinds/http.ts
T032 [P]  runtime/src/channels/kinds/webhook.ts
T033 [P]  runtime/src/channels/kinds/scheduled.ts
```
Distinct files; no shared state. T034 registers all three + the default provider.

**Batch 5 — Polish (after Phase C/D green):**
```
T042 [P]  package READMEs (core + runtime channels sections)
T043 [P]  runtime/test/optional-zero-cost.test.ts
T044 [P]  runtime/test/trust-boundary.test.ts
T045 [P]  runtime/test/auth-fail-closed.test.ts
T046 [P]  runtime/test/no-product-named.test.ts (promoted guard)
T047 [P]  runtime/test/reply-output.test.ts
T048 [P]  NEEDS-CLARIFICATION TODOs at decision sites
T049 [P]  core/test/no-vendor.test.ts
```
