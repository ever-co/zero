---
title: "The runtime provider seam"
sidebar_position: 50
description: "How AgentRuntimeRef attaches a whole runtime at boot, with AgentProvider as its request-path facet."
---

Ever Zero runs the Agent that renders each response, but the Agent is not the whole story. *Behind* the Agent sits a **runtime**: the thing that owns a lifecycle, holds durable conversations, receives inbound messages, and fires scheduled work. The runtime provider seam is the single, swappable interface that runtime attaches through.

This page describes the seam — `AgentRuntimeRef` (a.k.a. `RuntimeProviderRef`) — and how a runtime resolves at boot. It is the architecture companion to the feature specification in `docs/specs/035-runtime-provider/` (read that spec for the full requirements, acceptance scenarios, and the illustrative contract in `contracts/runtime-provider.ts`). Everything here traces to that spec; design substance and grounding live in the design. The seam — the `@ever-zero/core` contract, the `AgentRuntimeRef` token, the kernel resolution path, the request-path-facet wiring in `@ever-zero/runtime`, and the native runtime as the default — **ships today**; where the native runtime does not yet *implement* an optional facet (sessions/channels/schedules), that is called out inline.

## Two seams, not one

Ever Zero already has a request-path interface: the **`AgentProvider`** (`generate` / `stream` → a validated, structured `Output`), owned by `@ever-zero/core`. That interface is exactly right for one render turn — a request comes in, the engine produces a typed plan, the plan is projected. It is the wrong shape, though, for an entire runtime:

- a runtime **boots** and **tears down** — a per-turn `generate(p, o?)` call has no lifecycle;
- a runtime may own **durable sessions** that span many turns (and may outlive the process);
- a runtime may expose **inbound channels** (messaging) and **schedules** (time-triggered work);
- none of those fit inside a single request/response call.

So the seam is split in two. `AgentRuntimeRef` is the **primary attachment point** for a runtime; `AgentProvider` is **one facet** of that runtime — the request-path facet — obtained from the active runtime rather than resolved on its own (035 FR-001/FR-002). The render pipeline still calls `generate`/`stream`; it just gets that capability *from* whichever runtime is active, without knowing which one produced it (FR-003).

| Concern | Seam | Lifetime | Owner |
|---|---|---|---|
| One render turn (`generate`/`stream` → `Output`) | `AgentProvider` (request-path facet) | per request | the active runtime, via `requestFacet()` |
| Boot / attach / teardown, sessions, channels, schedules | `AgentRuntimeRef` / `RuntimeProviderRef` (id `@ever-zero/core:agent-runtime`) | per environment, resolved once at boot | `@ever-zero/core` contract + `@ever-zero/kernel` resolution |

This split is **strictly additive** (FR-015). Minting `AgentRuntimeRef` does not rename or break `AgentProviderRef`, `GroundingProviderRef`, `DecodeBackendRef`, or any existing token. A plugin that provides only an `AgentProvider` keeps working — the native runtime hosts it (more on that below).

## Why a swappable runtime at all

Three Constitution principles make this the right shape:

- **Principle 2 — the Agent is the request handler.** Generation happens at request time; the *model* (and now the *runtime* around it) is a swappable field of the application, not the handler itself. The runtime seam is where "everything around the model" plugs in.
- **Principle 8 — everything is a swappable plugin except the fixed substrate** (Vite, Nitro/h3, the kernel). The Constitution names "the agent framework" outright as one of the swappable interfaces. `AgentRuntimeRef` is that interface.
- **Principle 9 — plugins install at runtime, least privilege, selected by token in `ever.yml`, secrets by name.** A runtime is selected and resolved exactly like every other provider.

The result: a project gets a working **native runtime by default with zero configuration**, and can later opt into a different runtime by naming it in `ever.yml` — without rewriting the data repo, touching the core, or losing the request-path behavior that already works.

## The `AgentRuntimeRef` contract

`AgentRuntimeRef` resolves to a single `RuntimeProvider` per environment. Conceptually it satisfies:

- a **lifecycle** — `boot(ctx)` → a handle, `attach(handle)` to wire optional facets, `teardown(handle)` (idempotent);
- a way to obtain the **request-path facet** — `requestFacet(handle)` returns an `AgentProvider`-shaped capability for one render turn;
- optional, **honest** facets — `sessions`, `channels`, `schedules` — each present only if the runtime actually provides it;
- a **capabilities** descriptor — an introspectable record of what the runtime does and does not provide;
- for a code-shaped runtime, a **required-artifacts** declaration that *hands off* to the materialization layer (the seam never generates code itself).

The illustrative TypeScript lives in `docs/specs/035-runtime-provider/contracts/runtime-provider.ts`; the shipped contract lives in `@ever-zero/core` (`packages/core/src/runtime/`). A condensed view of the contract surface:

```ts
// Condensed view of the shipped contract (full version in @ever-zero/core).
// The token is minted in @ever-zero/core and re-exported (as a cosmetic mirror) through @ever-zero/plugin.
interface RuntimeProvider {
  // Honest, introspectable record of which facets this runtime provides.
  readonly capabilities: RuntimeCapabilities;

  // Lifecycle — runs in the kernel's boot / server:setup / teardown phases.
  boot(ctx: RuntimeCtx): Promise<RuntimeHandle>;
  attach(h: RuntimeHandle): Promise<void>;
  teardown(h: RuntimeHandle): Promise<void>;

  // The request-path facet: an AgentProvider-shaped capability for ONE render turn.
  // For the native runtime this returns the EXISTING default AgentProvider, unchanged.
  requestFacet(h: RuntimeHandle): AgentProvider;

  // Optional facets — present iff the matching capability is provided.
  sessions?: SessionFacet;    // durable, multi-turn conversations
  channels?: ChannelFacet;    // inbound messaging
  schedules?: ScheduleFacet;  // time-triggered work

  // Code-shaped runtimes only: declare needed artifacts; production is handed off,
  // never done here (see "Code-shaped runtimes" below).
  requiredArtifacts?(target: ArtifactTarget): RequiredArtifactsManifest;
}
```

### `requestFacet` is the load-bearing detail

For the **native Ever Zero runtime**, `requestFacet(handle)` returns the *existing* default `AgentProvider` unchanged. That is the invariant that keeps the hot path honest: when no runtime is selected, the request path is **byte-identical** to today, with no added per-request cost or indirection (035 FR-002/FR-003, NFR-001). The runtime is decided once at boot; the request path never re-decides it.

The streaming and output shapes are unchanged from the existing `AgentProvider`. In particular, any render `Output` a runtime returns stays `Untrusted<…>` — it is never executed or projected until the policy gate clears it (FR-014, Principle 6). The seam introduces no path that marks runtime output trusted.

### The boot handle and integration kind

`boot` returns a `RuntimeHandle` whose `kind` describes the integration mechanism **generically**, without naming any product:

| `kind` | Meaning |
|---|---|
| `in-process` | the engine runs inside this Node process |
| `service` | the engine is a separate HTTP service, driven over a `baseUrl` |
| `loader` | the engine assembles one prompt from files and calls a model in-process |

This is how one seam covers very different runtime shapes — an in-process library, a supervised HTTP service, or a prompt-assembling loader — without the core knowing or caring which it is (NFR-005: no vendor edge leaks across the contract).

## How a runtime resolves at boot

Runtime selection is **declarative** (FR-016). It is expressed in `ever.yml` as a `runtime:` token plus an optional, runtime-scoped options block — never as executable config. As with every provider, the kernel never opens `ever.yml` itself; the host/CLI parses it and passes a declarative selection into the kernel through the existing config waterfall.

```yaml
# ever.yml — selecting a runtime is one reviewable, reversible diff.
# Omit this block entirely and the NATIVE runtime wins (the default).
runtime:
  token: "@ever-zero/plugin-runtime-<name>"  # matched against the plugin's name tokens
  options:                              # optional, runtime-scoped, threaded to boot
    mode: "in-process"
  # secrets are referenced BY NAME only (P9) — values never live in ever.yml
```

The kernel resolves the active runtime **once at boot**, in lifecycle order, alongside the other providers:

1. **load** plugins → **config** (deep-merge waterfall) → **select** (read the `runtime:` token and the rest of the declarative selection).
2. **resolve** the `AgentRuntimeRef` token to exactly one winning `RuntimeProvider`. Exactly one runtime wins per environment.
3. grant the runtime **only** the resources it declared under least privilege (network hosts, named secrets, filesystem scope); resolve secrets **by name** through the secrets provider (FR-011, NFR-002).
4. call the runtime's **`boot`**, then **`attach`** during `server:setup` to wire any optional facets; the request-path facet is now available for the pipeline.
5. on shutdown, **`teardown`** is called once (idempotent).

The seam is **resolved once, then static**. The request path never re-decides which runtime is active per request (FR-009, NFR-008).

### Resolution rules and failure modes

The seam is deliberately strict about the boundaries — honest seams, never silent ones:

- **Greenfield / no selection.** Omit `runtime:` and the **native Ever Zero runtime** is resolved as the default. A fresh, code-free repo boots and renders with zero runtime wiring (FR-001/FR-010).
- **One winner.** Exactly one runtime wins per environment. If the selection is ambiguous (two runtime plugins both selected, or two impls of the same token), the kernel surfaces a clear **conflict** rather than silently picking one (FR-010).
- **Selected-but-missing → fail loud.** If `ever.yml` names a runtime token whose plugin is not installed, boot **fails loud** with an actionable error naming the missing token. It does **not** silently fall back to the native runtime — that would mask the misconfiguration (FR-004; see spec clarification CL-3, where fail-loud is the working decision).
- **Missing secret → fail loud, by name.** If a required secret is absent at boot, resolution fails with a by-name, least-privilege error (which named secret, which grant). A blank/whitespace credential is treated as **absent**, never sent as an empty token, never echoed (NFR-002).
- **Swapping never touches the core.** Selecting a guest runtime makes the native one step aside without modifying `@ever-zero/core`, `@ever-zero/kernel`, `@ever-zero/runtime`, or any other plugin (FR-010, NFR-003).

## `AgentProvider` as the request facet

It is worth restating the relationship precisely, because it is the crux of the design.

- `AgentProvider` is **unchanged** (`generate`/`stream` → validated `Output`, owned by `@ever-zero/core`). The default AI-based adapter and the existing contract continue to win the request path (FR-002).
- A runtime exposes that capability via **`requestFacet(handle)`**. The render pipeline obtains an `AgentProvider`-shaped capability *from the active runtime* and uses it exactly as before — it does not know, and does not need to know, which runtime produced it (FR-003).
- For the **native runtime**, `requestFacet` hands back the existing default `AgentProvider` directly, so there is no new layer on the hot path (NFR-001).
- A **session** scopes the request facet to a durable conversation: one render request is one turn inside the session, and the session's `facet` is the same `AgentProvider` shape (FR-005).

In short: the runtime owns the lifecycle and the long-lived objects; `AgentProvider` owns the single turn. The runtime simply *yields* the turn-handler when the pipeline asks for it.

## Honest, optional capabilities

A runtime must be **introspectable and honest** about what it provides (FR-013). The request-path facet is always present; `sessions`, `channels`, and `schedules` are optional, and each reports its state as a typed `provided: true` (with optional detail) or `provided: false` (with an optional reason). An unsupported capability is a typed "not provided" — never faked, never silently no-oped.

| Facet | What it is | Native Ever Zero runtime today |
|---|---|---|
| Request-path (`AgentProvider`) | one render turn → validated `Output` | **always provided** |
| Sessions | durable, multi-turn conversation objects (create/resume/close) | runtime-dependent; declared via `durable` |
| Channels | inbound messaging (verbs incl. WS) | **not provided** — the native runtime's own facet stays not-provided; inbound channels are served by the separate, now-shipped `ChannelProviderRef` seam (spec 038) |
| Schedules | time-triggered work | runtime-dependent, bridged onto Ever Zero's schedule mechanism |

Where Ever Zero has (or grows) its own native channel/schedule seams, a runtime's facets **bridge** onto them; until then a runtime may serve them directly through its own facet (the working assumption in spec clarification CL-4). Sessions/channels/schedules themselves are detailed in their own specs (channels: `docs/specs/038-channels/`).

## Code-shaped runtimes: hand off, never generate

Some runtimes author their unit as **code** (typed modules) rather than declarative facts. This must **not** turn the data repo into a codebase — the HARD RULE is that Ever Zero never *requires* code in the data repo (Principle 1).

The seam resolves this with a clean hand-off:

1. A code-shaped runtime declares a **required-artifacts manifest** — *what* artifacts it needs and where (e.g. a generated typed tool module), tagged by kind (`agent` / `tool` / `channel` / `export`).
2. The **materialization layer** (`MaterializationProviderRef`, a sibling feature — see `docs/specs/037-generation-layer/`) consumes that manifest to **produce**, **eval-gate**, and **cache** the artifacts. This seam never generates code itself (FR-008, CON-002).
3. Any generated artifact is a **build artifact**, never a fact — cached outside the repo by default, optionally committed as a clearly-marked generated artifact (like a lockfile), and `Untrusted` until the policy gate clears it.
4. If the materialization layer is **not enabled**, the seam reports the gap as a typed **`pending`** status (which artifacts, which target). It does **not** fabricate artifacts and does **not** require committing code to the facts repo.

So a `loader`-kind or `service`-kind runtime that wants a typed tool module gets it through the framework's generation discipline — the same route → ground → constrain → project + cache + eval-gate pipeline Ever Zero uses to render web responses — rather than forcing `.ts` into the data repo.

## Packaging and boundaries

- **The seam is core.** The contract lives in `@ever-zero/core`; the token is minted there with `defineToken<RuntimeProvider>('@ever-zero/core:agent-runtime')` — following the `@ever-zero/core:` id convention of `AgentProviderRef`/`GroundingProviderRef`/`DecodeBackendRef` — and is what plugins provide and the kernel resolves. The canonical name is `AgentRuntimeRef`; `RuntimeProviderRef` is an alias of the same socket. `@ever-zero/plugin` re-exports a **cosmetic `ever.runtime` mirror** for surface-consistency with the other selection tokens, but it is not the socket plugins bind (exactly as `@ever-zero/provider-ai-sdk` provides `@ever-zero/core`'s `AgentProviderRef`, not the `ever.agent` mirror). The kernel resolution path lives in `@ever-zero/kernel`. This mirrors how every existing ref is minted (CON-001).
- **The native runtime is the always-present default** — no separate plugin is needed to get a default, and it is fully OSS (NFR-004).
- **Each guest runtime is a separate, opt-in package** under `packages/plugins/` (`@ever-zero/plugin-runtime-<name>`), selected by token, resolved once at boot under least privilege. Never a default.
- **The core stays vendor-agnostic.** No guest-runtime type, package, or protocol may leak across the `AgentRuntimeRef` contract; each runtime's specifics are confined to its own plugin package (NFR-005). The core never depends on a runtime plugin.

What this seam deliberately does **not** own (each is a sibling feature, cited by path so this page stays accurate):

- the concrete guest-runtime plugins that *provide* the seam (the first such plugin proposal is validated against this seam);
- the generation / materialization engine — `docs/specs/037-generation-layer/`;
- native multi-layout recognition / `.ever/`-default discovery (`ProjectLayoutRef`) — `docs/specs/036-agent-layout-recognition/`;
- the native inbound-channel seam (`ChannelProviderRef`, now shipped) — `docs/specs/038-channels/`; this runtime seam doesn't own it, though a runtime's channel facet may bridge onto it;
- the policy gate, cache tiers, and durable-execution internals — owned elsewhere and merely consulted by runtimes.

## Summary

- `AgentRuntimeRef` / `RuntimeProviderRef` (id `@ever-zero/core:agent-runtime`) is the **primary runtime seam** — lifecycle, sessions, channels, schedules.
- `AgentProvider` is the runtime's **request-path facet**, obtained via `requestFacet()`; it is unchanged, and for the native runtime the hot path is byte-identical.
- A runtime is **selected by token in `ever.yml` (`runtime:`)**, resolved **once at boot**, granted only its declared resources under least privilege, with secrets by name.
- The **native Ever Zero runtime is the default**; guest runtimes are **opt-in plugins**, exactly one winning per environment; swapping never touches the core.
- Capabilities are **honest** — unsupported facets surface as a typed "not provided."
- Code-shaped runtimes **hand off** artifact production to the materialization layer; the data repo is never required to hold code, and generated artifacts stay `Untrusted` until the policy gate clears them.

For the full requirement set, acceptance scenarios, edge cases, and the illustrative contract, see `docs/specs/035-runtime-provider/`.
