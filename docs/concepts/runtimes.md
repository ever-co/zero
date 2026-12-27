---
title: Runtimes
sidebar_position: 51
description: "Pluggable runtimes behind AgentRuntimeRef — the engine that owns the Agent's lifecycle, sessions, channels, and schedules. The native runtime is the default; additional runtimes are opt-in plugins."
---

# Runtimes

In Ever Zero, **the model is the application; the *runtime* is everything around it** — the engine
that owns the [Agent's](./the-agent.md) lifecycle, holds durable sessions, accepts inbound
messages, and fires schedules, while the framework wraps it in routing, grounding, render
tiers, projection, and deploy. That runtime is a **swappable seam**: one implementation wins
per environment, selected by token in `ever.yml` and resolved once at boot.

The **native Ever Zero runtime is the default**. A fresh, code-free project boots and renders on it
with zero runtime wiring. Additional runtimes are **opt-in plugins** — never a default — each
shipping one implementation of the runtime seam behind the same contract.

This page describes the seam in native terms. The full specification lives in
`docs/specs/035-runtime-provider/`.

## What a runtime is — versus the request-path provider

Ever Zero already has a request-path interface: the **`AgentProvider`** (`generate` / `stream` → a
validated, typed [`Output`](./policy-gate-and-sandbox.md), owned by `@ever-zero/core`). That is the
right seam for a *single render turn* — but it is **not** where a whole runtime attaches. A
runtime owns concerns that do not fit a per-turn `generate(prompt, opts)` call:

- a **lifecycle** — boot, attach, run, teardown;
- durable **sessions** that span many turns and can outlive a single request;
- inbound **channels** (messaging that arrives at the engine);
- **schedules** (time-triggered work).

So the runtime seam — **`AgentRuntimeRef`** (alias `RuntimeProviderRef`) — is the **primary
runtime attachment point**, and the per-turn `AgentProvider` is re-framed as its
**request-path facet**: a runtime *yields* an `AgentProvider`-shaped capability for one turn,
obtained from the active runtime rather than resolved on its own.

This re-framing is **strictly additive**. The existing `AgentProvider` contract and the
default adapter are unchanged and continue to win the request path; a plugin that provides only
an `AgentProvider` keeps working, hosted by the native runtime as its request facet.

| Seam | Token | Scope | Lifetime |
|---|---|---|---|
| Runtime | `AgentRuntimeRef` (`@ever-zero/core:agent-runtime`) | the whole engine — lifecycle, sessions, channels, schedules | one wins per environment, resolved once at boot |
| Request-path facet | `AgentProvider` | one render turn (`generate` / `stream` → `Output`) | obtained *from* the active runtime |

> The runtime seam ships in `@ever-zero/core`, minted exactly like every existing
> ref via `defineToken<T>`. The canonical token is `AgentRuntimeRef`
> (id `@ever-zero/core:agent-runtime`); `RuntimeProviderRef` is an alias for the same socket. A
> cosmetic `ever.runtime` mirror is re-exported through `@ever-zero/plugin` for surface-consistency
> with the other selection tokens, but plugins provide — and the kernel resolves — the
> `@ever-zero/core` token (exactly as `@ever-zero/provider-ai-sdk` re-exports `AgentProviderRef` from
> `@ever-zero/core`). Both the rich runtime seam and the request-path `AgentProvider` it yields ship
> today; minting `AgentRuntimeRef` was strictly additive and left `AgentProvider` unchanged.

## The native runtime is the default (Principle 8, OSS-only)

When `ever.yml` names no runtime, the **native Ever Zero runtime** is resolved as the default. Its
request-path facet is the existing default `AgentProvider`, so the hot path is byte-identical to
today — the seam adds **no per-request cost** for a project that does not opt into anything
([Principle 2](./the-constitution.md); the runtime is decided once at boot, like every provider
in [Plugins & the Kernel](./plugins-and-the-kernel.md)).

This honors the standing rules: the default path is **fully OSS and code-free**, and every
additional runtime is **opt-in only**. A runtime is "just a plugin" — even a sophisticated one
does not become privileged; swapping it never touches the core or any other plugin
([Principle 8](./the-constitution.md)).

## Additional runtimes are opt-in plugins

An additional runtime ships as a separate package (e.g. `@ever-zero/plugin-runtime-<name>`,
private / `restricted` publish), provides an `AgentRuntimeRef` implementation, and is selected
by token in `ever.yml`:

```yaml
# ever.yml — select a runtime by token (omit it entirely → the native runtime wins).
# Shorthand: a bare token string.
runtime: "@ever-zero/plugin-runtime-<name>"   # one runtime wins per environment

# Or the object form, with a runtime-scoped options block:
runtime:
  token: "@ever-zero/plugin-runtime-<name>"
  options:                                # optional, runtime-defined, declarative
    mode: in-process

# Any secret a runtime needs is referenced BY NAME at the top level — never the value.
secrets:
  apiKey: SOME_RUNTIME_API_KEY            # name only (Principle 9); value lives in your env
```

The kernel receives this through the existing **declarative-selection waterfall** — it never
opens `ever.yml` itself, and the runtime is resolved **once at boot** under least privilege.
Selection rules follow the kernel's provider model exactly:

- **Exactly one runtime wins** per environment.
- A **selected-but-missing** runtime **fails loud** with an actionable error naming the token
  — it does **not** silently fall back to native and mask the misconfiguration.
- **Two competing implementations** with no selection is a deterministic conflict the kernel
  surfaces, never a silent pick — resolved by an explicit `ever.yml` selection.
- Secrets are referenced **by name** and resolved through the secrets provider; a blank or
  whitespace credential is treated as **absent**, never sent as an empty token
  ([Principle 9](./the-constitution.md)).

> The concrete runtime plugins are **separate features** that *provide* this seam — they are
> out of scope for the seam itself. The first of them is the
> Flue plugin.

## The runtime contract

An `AgentRuntimeRef` implementation satisfies a lifecycle, yields the request-path facet, and
may expose optional, **honest** facets. The shipped contract lives in `@ever-zero/core`
(`packages/core/src/runtime/`); the condensed view below is illustrative — for the full version
see `docs/specs/035-runtime-provider/contracts/runtime-provider.ts`:

```ts
// Condensed view of the shipped contract — native phrasing, no product names.
interface RuntimeProvider {
  readonly capabilities: RuntimeCapabilities;     // honest: what it does / does not provide

  boot(ctx: RuntimeCtx): Promise<RuntimeHandle>;  // start/connect the engine (at boot)
  attach(h: RuntimeHandle): Promise<void>;        // wire optional facets onto a booted handle
  teardown(h: RuntimeHandle): Promise<void>;      // idempotent, safe to call once

  requestFacet(h: RuntimeHandle): AgentProvider;  // the per-turn generate/stream capability

  sessions?: SessionFacet;                         // present iff capabilities.sessions.provided
  channels?: ChannelFacet;                         // present iff capabilities.channels.provided
  schedules?: ScheduleFacet;                       // present iff capabilities.schedules.provided

  requiredArtifacts?(target: ArtifactTarget): RequiredArtifactsManifest; // hand-off only
}
```

For the native runtime, `requestFacet()` returns the existing default `AgentProvider`
unchanged — which is why the native hot path stays byte-identical.

### The runtime handle — three integration mechanisms, named generically

`boot()` returns a handle whose `kind` distinguishes *how* the engine is integrated, described
in generic terms rather than by any product:

| `kind` | Meaning |
|---|---|
| `in-process` | the engine runs inside this Node process |
| `service` | the engine is a separate HTTP service, driven over a `baseUrl` |
| `loader` | the engine assembles one prompt from files and calls a model in-process |

These three mechanisms cover the ways a runtime can be wrapped: run it in-process, supervise a
running service and drive it over HTTP, or assemble a system prompt from a directory of files
and call a model directly.

### Honest capabilities

A runtime publishes a **capabilities descriptor** so callers can ask what it actually supports.
The request-path facet is always present; sessions, channels, and schedules are optional and
each reports `provided` or **explicitly not provided** — an unsupported capability is a typed,
attributable "not provided," never faked or silently no-oped:

```ts
interface RuntimeCapabilities {
  readonly request: true;            // every runtime exposes the request-path facet
  readonly sessions: CapabilityState;
  readonly channels: CapabilityState;
  readonly schedules: CapabilityState;
}
type CapabilityState =
  | { readonly provided: true;  readonly detail?: Record<string, unknown> }
  | { readonly provided: false; readonly reason?: string };
```

## Runtime capabilities

| Capability | What it is | Native runtime today | Notes |
|---|---|---|---|
| **Request path** | `generate` / `stream` → validated `Output` for one turn | yes — the existing `AgentProvider` | always present; the runtime's request facet |
| **Sessions** | first-class, optionally-durable conversations spanning many turns | reported **absent** (no durable sessions today) | the `SessionFacet` shape ships in the contract; a runtime declares `durable`, and resume/ACL semantics are the runtime's own concern |
| **Channels** | inbound messaging that arrives at the engine | reported **absent** — Ever Zero projects outward only | the `ChannelFacet` shape ships; the native inbound-channel seam is a separate roadmap item, and a runtime may bridge/serve channels through this facet |
| **Schedules** | time-triggered work (cron-style) | reported **absent** (a schedule can be declared in `ever.yml`; execution is infra-gated) | the `ScheduleFacet` shape ships; a runtime may surface its own schedules through this facet |

Per-turn `generate` / `stream` always rides **inside** a session when the runtime owns
sessions; a runtime that does not support sessions reports that capability absent rather than
faking one.

## Code-shaped runtimes never force code into the data repo (Principle 1)

Some runtimes author their unit as **declarative facts**; others author it as **code**. This
makes **no** difference to the [data repo](./the-data-repo.md): code is **never required**
there. When a selected runtime's unit is code, it declares a **required-artifacts manifest**,
and the seam **hands off** production to the separate generation/materialization layer
(`MaterializationProviderRef`, a sibling feature). That layer generates the artifacts from
facts, eval-gates them, and caches them — using the same discipline Ever Zero already uses to render
the web.

The invariants hold throughout:

- generated code is a **build artifact** (cached outside the repo; optionally committed as a
  clearly-marked, reviewable artifact like a lockfile), **never the source of truth**, and
  **never required** ([Principle 1](./the-constitution.md));
- if the materialization layer is not enabled, the seam reports a **typed `pending` status**
  (which artifacts, which target) — it never fabricates artifacts and never requires committing
  code;
- output stays `Untrusted` until the policy gate clears it (below).

The runtime seam owns the *hand-off* only; it never generates code itself.

## Safety is a property of the host, not the runtime

Every runtime, native or opt-in, sits inside the same trust model
([Principle 6](./the-constitution.md), [Policy gate & sandbox](./policy-gate-and-sandbox.md)):

- render `Output` produced through any runtime stays **`Untrusted`** until the **policy gate**
  clears it — the runtime seam introduces **no** path that marks output trusted or bypasses
  the gate;
- a runtime declares the resources it needs (network hosts, named secrets, filesystem scope)
  under **least privilege**, and the kernel grants only those — the data repo is read-only by
  default;
- secrets are **by name** and resolved through the secrets provider, injected into a runtime's
  environment only at the boundary that needs them, never stored in `ever.yml` or echoed into
  a trace;
- a runtime does **not**, by itself, enforce session ownership or tenant isolation — the host
  (and, when hosted, the platform front door) authenticates the caller and maps tenancy before
  a session is created.

The runtime also contributes its lifecycle and per-turn work to the framework's
**observability** traces (which runtime is active, boot, session lifecycle, the request-path
subtree), composing with the pipeline's structural spans.

## Why a seam, not a fork

Modeling the runtime as one swappable seam keeps the boundary that
[Plugins & the Kernel](./plugins-and-the-kernel.md) draws everywhere else: **the core owns the
interface; a plugin owns the choice.** A project gets a working native runtime for free, can
later adopt a different engine by naming it in `ever.yml` — without rewriting its data repo,
touching `@ever-zero/core`, or losing the request-path behavior that already works — and never pays
for a capability it did not opt into. Swap the runtime; never fork the core
([Principle 8](./the-constitution.md)).

## Summary

- The **runtime** is the engine around the Agent — lifecycle, sessions, channels, schedules —
  modeled as one swappable seam, **`AgentRuntimeRef`** (id `@ever-zero/core:agent-runtime`), with the
  per-turn `AgentProvider` as its **request-path facet**.
- The **native runtime is the default** (OSS, code-free, zero-config, zero added hot-path
  cost); **additional runtimes are opt-in plugins**, selected by token, resolved once at boot,
  exactly one winning per environment.
- A **code-shaped** runtime never forces code into the data repo — it hands off to the
  generation/materialization layer; generated code is a gated build artifact, never a fact.
- Every runtime lives inside the same trust model: untrusted-by-default output, gate before
  execute, least-privilege resources, secrets by name.
