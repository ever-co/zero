---
title: "Writing a runtime provider"
sidebar_position: 50
description: "A practical guide to implementing AgentRuntimeRef in a plugin — lifecycle, the request-path facet, the materialization hand-off, least privilege, and tests."
---

# Writing a runtime provider

A **runtime** is the thing *behind* the Agent: it owns a lifecycle, can hold durable conversations, can receive inbound messages, and can fire scheduled work. The native Ever Zero runtime is the default and needs zero configuration. This page is the how-to for the other case — packaging a different runtime as an **opt-in plugin** that provides the runtime seam, so a project can switch to it with one line in `ever.yml`.

It is the task-oriented companion to two reference documents, which you should read alongside it:

- the seam reference — `docs/architecture/runtime-provider-seam.md` (what the contract is and how it resolves at boot);
- the feature specification — `docs/specs/035-runtime-provider/` (the full requirements, acceptance scenarios, edge cases, and the illustrative contract in `contracts/runtime-provider.ts`).

Everything here is **native and generic** — a runtime provider names no external product; a runtime's specifics stay inside its own plugin package. The runtime seam itself (`AgentRuntimeRef` / `RuntimeProviderRef`, id `@ever-zero/core:agent-runtime`, captured in spec `035`) **ships today**: the `@ever-zero/core` contract, the token, the kernel resolution path, and the native default are all in place. Where the native runtime does not yet *implement* an optional facet (sessions/channels/schedules), that is called out inline; the contract surface for those facets ships regardless.

## Before you start: do you need a new runtime?

You almost certainly do **not** need a runtime provider to add a model vendor, a tool, a render kit, or a protocol — those plug in through their own narrower seams (`AgentProviderRef`, `ToolPoint`, `RenderKitPoint`, `ProtocolPoint`). A new runtime provider is the right tool only when you are attaching **a whole execution engine** with its own lifecycle and (optionally) its own sessions, inbound channels, or schedules.

| You want to add… | Use | Not this |
|---|---|---|
| A model vendor / a different per-turn generator | `AgentProviderRef` (the request-path seam) | a runtime provider |
| A tool, a skill, an outbound protocol | `ToolPoint` / `SkillPoint` / `ProtocolPoint` | a runtime provider |
| A deploy target | `DeployTargetRef` | a runtime provider |
| **A whole engine** — lifecycle, durable sessions, inbound channels, schedules | **`AgentRuntimeRef`** | — |

If you only have a per-turn generator, ship it as an `AgentProvider`. The native runtime will host it unchanged — that is an explicit, additive guarantee (035 FR-002/FR-015), and it is less code than a runtime provider.

## The two-seam picture (one paragraph)

Ever Zero splits the runtime into two seams. `AgentRuntimeRef` is the **primary attachment point** — it boots, tears down, and owns the long-lived objects. `AgentProvider` (`generate` / `stream` → a validated, `Untrusted` `Output`) is **one facet** of that runtime: the request-path facet, obtained from the active runtime via `requestFacet()`. The render pipeline still calls `generate`/`stream`; it simply gets that capability *from* whichever runtime is active, without knowing which one produced it (035 FR-001/FR-002/FR-003). So your job, writing a runtime provider, is to implement the lifecycle and *yield* a request-path facet when the pipeline asks for one.

## Step 1 — implement the `RuntimeProvider` contract

A runtime provider satisfies the `RuntimeProvider` contract: an honest `capabilities` descriptor, a lifecycle (`boot` → `attach` → `teardown`), a `requestFacet()` that returns an `AgentProvider`-shaped capability, optional facets (`sessions` / `channels` / `schedules`), and — for a code-shaped runtime only — a `requiredArtifacts()` declaration that *hands off* to the materialization layer. The contract ships in `@ever-zero/core` (`packages/core/src/runtime/`); the illustrative TypeScript also lives in `docs/specs/035-runtime-provider/contracts/runtime-provider.ts`.

```ts
// Illustrative example of a runtime plugin's own code (not the shipped native impl).
// Native phrasing only.
import type {
  RuntimeProvider, RuntimeCtx, RuntimeHandle, AgentProvider,
} from './contracts/runtime-provider';

export function makeRuntime(facet: AgentProvider): RuntimeProvider {
  return {
    // Honest record of what this runtime provides (Step 4).
    capabilities: {
      request: true,                                  // always true
      sessions:  { provided: false },
      channels:  { provided: false },
      schedules: { provided: false },
    },

    // Lifecycle — runs in the kernel boot / server:setup / teardown phases.
    async boot(ctx: RuntimeCtx): Promise<RuntimeHandle> {
      const key  = ctx.secret('model');               // P9: by NAME; may be undefined creds-free
      const kind = ctx.options.mode === 'service' ? 'service' : 'in-process';
      // ...start or connect the engine per ctx.options...
      return { kind, baseUrl: kind === 'service' ? 'http://127.0.0.1:0' : undefined };
    },
    async attach(_h)   { /* wire optional channels/schedules onto the booted handle */ },
    async teardown(_h) { /* idempotent tear-down — safe to call once */ },

    // The request-path facet: an AgentProvider for ONE render turn.
    requestFacet(_h)   { return facet; },
  };
}
```

### `boot` returns a handle with a generic `kind`

`boot(ctx)` starts or connects the engine and returns a `RuntimeHandle`. Its `kind` describes the integration mechanism **generically**, never by naming a product:

| `kind` | Meaning | `baseUrl` |
|---|---|---|
| `in-process` | the engine runs inside this Node process | — |
| `service` | the engine is a separate HTTP service the host drives | set to the base URL |
| `loader` | the engine assembles one prompt from files and calls a model in-process | — |

One seam covers all three shapes precisely *because* the core never learns which one it got (035 NFR-005: no vendor edge leaks across the contract). Pick the `kind` that matches your engine and keep all engine-specific detail inside the plugin.

The `RuntimeCtx` the kernel passes to `boot` carries: `options` (the merged, deep-waterfall `runtime:` options block), `secret(name)` (resolve a secret **by name** — the value is never in `ever.yml`), and an optional `trace` span sink to contribute structural observability.

### `requestFacet` is the load-bearing detail

`requestFacet(handle)` returns an `AgentProvider`-shaped capability for one render turn. Two rules matter:

- **The shapes are unchanged.** `generate`/`stream`, `Prompt`, `GenOpts`, and the `Untrusted<Output>` result are exactly the existing `AgentProvider` contract owned by `@ever-zero/core`. You are not inventing a request shape; you are supplying one.
- **Output stays `Untrusted`.** Any render `Output` your facet returns must remain `Untrusted<…>` — it is never executed or projected until the policy gate clears it (035 FR-014, Principle 6). Your seam must introduce **no** path that marks runtime output trusted.

For a `service`- or `loader`-kind runtime, the facet typically adapts the engine's per-turn call into `generate`/`stream`. For an `in-process` engine you may already have a per-turn call to wrap. Either way, the pipeline calls `requestFacet()` and uses the result exactly as today.

## Step 2 — register the plugin and declare least privilege

Register the runtime exactly like every other provider — the same `provides: [{ ref, impl }]` ceremony — and pair it with a least-privilege `needs` declaration so the kernel grants **only** the resources your runtime actually uses (Principle 9, 035 FR-011/NFR-002).

```ts
import { definePlugin } from '@ever-zero/plugin';
import { AgentRuntimeRef } from '@ever-zero/core';        // token '@ever-zero/core:agent-runtime'

export default definePlugin({
  name: '@ever-zero/plugin-runtime-<name>',               // opt-in; NEVER a default
  apply: (cfg) => cfg.runtime != null,               // bind only when a runtime is selected
  provides: [
    { ref: AgentRuntimeRef, impl: (ctx) => makeRuntime(/* the request-path facet */) },
  ],
});
```

Declare the least-privilege `needs` in the package's `package.json` `ever` manifest (not on
`definePlugin` — `EverPlugin` has no `needs` field; the kernel reads it from the manifest,
per [Authoring an extension](./authoring-an-extension.md)):

```jsonc
// package.json — the kernel grants only what the manifest declares
{
  "name": "@ever-zero/plugin-runtime-<name>",
  "ever": {
    "provides": ["AgentRuntimeRef"],
    "needs": {
      "network": ["api.example.invalid"],              // egress allow-list; default deny-all
      "secrets": ["model"],                            // by NAME; must appear in ever.yml `secrets:`
      "filesystem": [{ "path": ".<name>/**", "mode": "rw" }] // runtime-state dir only; repo read-only
    }
  }
}
```

Least-privilege rules to honor (all from the contract's `RuntimeNeeds`):

- **Allow-list, not deny-list.** Every field defaults to the empty / most-restricted set. `network` defaults to deny-all; declare the exact egress hosts. `filesystem` is read-only over the data repo by default; declare only your runtime's own state directory as `rw`.
- **Secrets by name only.** List secret **names**; the kernel resolves them through the secrets provider. A blank or whitespace credential is treated as **absent** — never sent as an empty token, never echoed (035 NFR-002). If a name your `needs` declares is missing at boot, resolution **fails loud**, by name; do not paper over it.
- **One winner.** Exactly one runtime wins per environment. The kernel resolves `AgentRuntimeRef` once at boot; if two runtime plugins are both selected it surfaces a clear conflict rather than silently picking one (035 FR-010).

### How it gets selected in `ever.yml`

Selection is declarative — a `runtime:` token plus an optional, runtime-scoped options block. Omit the block entirely and the **native runtime** wins (the default). The kernel never opens `ever.yml` itself; the host/CLI parses it and passes a declarative selection through the config waterfall.

```yaml
# ever.yml — selecting a runtime is one reviewable, reversible diff.
runtime:
  token: "@ever-zero/plugin-runtime-<name>"  # matched against the plugin's name tokens
  options:                             # optional, runtime-scoped, threaded to boot
    mode: in-process
secrets:
  model: MODEL_API_KEY                 # by NAME; the value lives in env / the host store
```

## Step 3 — report capabilities honestly

A runtime must be **introspectable and honest** about what it provides (035 FR-013). The request-path facet is always present (`request: true`); `sessions`, `channels`, and `schedules` are optional, and each reports a typed state — `{ provided: true, detail? }` or `{ provided: false, reason? }`. An unsupported facet is a typed "not provided"; it is **never** faked and **never** a silent no-op.

```jsonc
// A runtime that supports only the request path (the common starting point).
{
  "request":   true,
  "sessions":  { "provided": false },
  "channels":  { "provided": false },
  "schedules": { "provided": false }
}
```

Implement an optional facet only if your engine truly provides it:

| Facet | Provide it when your engine… | Contract surface |
|---|---|---|
| `sessions` | owns durable, multi-turn conversation objects | `openSession` / `resumeSession` / `closeSession`; each `Session` declares a `durable` flag and carries the request facet scoped to it |
| `channels` | accepts inbound messages | `list()` of channel descriptors, each with inbound verb(s) incl. `WS` |
| `schedules` | runs time-triggered work | `list()` of schedule descriptors (`name`, `cron`) |

Where Ever Zero has (or grows) its own native channel/schedule seams, a runtime's facets **bridge** onto them; until then a runtime may serve them through its own facet (the working assumption in spec clarification CL-4). The native runtime has **no** inbound channels today; a native channel seam is a separate feature (`docs/specs/038-channels/`). Resume and multi-tenant ACL semantics for sessions are the runtime's own concern (CL-2).

## The generation-layer contract: hand off, never generate

Some runtimes author their unit as **code** (typed modules) rather than declarative facts. This must **not** turn the data repo into a codebase — the HARD RULE is that Ever Zero never *requires* code in the data repo (Principle 1). A runtime provider therefore **never generates code itself**. Instead it declares what it needs and hands off to the materialization layer.

The contract you implement is small and one-directional:

1. **Declare a required-artifacts manifest.** Implement `requiredArtifacts(target)` to return the concrete files your runtime needs and, for each, a `kind` (`agent` / `tool` / `channel` / `export`) and the `path` where the runtime expects it. That is the entire surface a runtime provider contributes to code generation.

   ```ts
   // Illustrative. A code-shaped runtime only declares; it does not generate.
   requiredArtifacts(target) {
     return {
       target,
       artifacts: [
         { path: 'agents/main.ts',     kind: 'agent' },
         { path: 'tools/search.ts',    kind: 'tool'  },
       ],
     };
   }
   ```

2. **The materialization layer produces them.** `MaterializationProviderRef` (a sibling seam — see `docs/architecture/materialization-layer.md` and `docs/specs/037-generation-layer/`) consumes your manifest and runs the same six-stage pipeline Ever Zero uses to render web responses: *select target → gather facts → generate → eval-gate → cache → materialize*. Deterministic templating is used where a 1:1 map exists (e.g. a model choice or instructions in `ever.yml`); constrained AI generation is the exception, reserved for the cases a template cannot cover (e.g. a tool expressed as data, or learned in the `0` CLI chat, that your runtime needs as a typed module). Your plugin does not implement any of those stages.

3. **Generated artifacts are build artifacts, never facts.** Anything produced is cached outside the repo by default (configurable via `runtime.codegen.outDir`), optionally committed as a clearly-marked generated file (like a lockfile, `commit: true`), and is **regenerated when the source facts change**. It is `Untrusted` until the policy gate clears it; a golden eval is required before a commit.

4. **Report the gap honestly when materialization is off.** If a code-shaped runtime is selected but the materialization layer is not enabled, the seam reports a typed `pending` status (which artifacts, which target). It must **not** fabricate artifacts and must **not** require committing code to the facts repo.

So a `service`- or `loader`-kind runtime that wants a typed module gets it through the framework's generation discipline — never by forcing `.ts` into the data repo. A facts-shaped runtime needs none of this and returns `not-applicable`.

```yaml
# ever.yml — generation output controls a code-shaped runtime inherits (illustrative).
runtime:
  token: "@ever-zero/plugin-runtime-<name>"
  codegen:
    commit: false                 # cache-only by default
    outDir: ".ever-build"         # gitignored build cache, never under .ever/
```

## Lifecycle: where each method runs

The kernel resolves and drives a runtime in lifecycle order. You implement the methods; the kernel calls them:

1. **load → config → select** — plugins load, config deep-merges, and the `runtime:` token is read as part of the declarative selection.
2. **resolve** — `AgentRuntimeRef` resolves to exactly one winning `RuntimeProvider`; the kernel grants only your declared `needs` and resolves secrets by name.
3. **boot** — your `boot(ctx)` runs; it returns the `RuntimeHandle`.
4. **server:setup → attach** — your `attach(handle)` runs to wire optional facets; the request-path facet is now available to the pipeline.
5. **request path** — on each render the pipeline obtains your `requestFacet(handle)` and calls `generate`/`stream`. The runtime is **resolved once, then static** — the request path never re-decides which runtime is active (035 FR-009/NFR-008).
6. **teardown** — on shutdown your `teardown(handle)` runs **once**; make it idempotent.

A practical consequence: `boot` is the only place to acquire engine connections and secrets; `requestFacet` should be cheap and side-effect-free (it runs on the hot path). For the native runtime, `requestFacet` returns the existing default `AgentProvider` unchanged, so the hot path is byte-identical — a useful bar to hold your own facet against.

## Testing a runtime provider

Test the runtime as a real provider resolved through the kernel — not a mock wired past it. The acceptance scenarios in `docs/specs/035-runtime-provider/spec.md` and the walkthrough in that spec's `quickstart.md` enumerate the behaviors; the checklist below is the practical core.

| What to assert | Why |
|---|---|
| **Resolves when selected.** With your `runtime:` token in `ever.yml` and the plugin installed, your runtime wins the `AgentRuntimeRef` socket and renders end-to-end. | FR-001/FR-010 |
| **Native default untouched.** With no `runtime:`, the native runtime wins; your plugin is not consulted. | FR-002/FR-010 |
| **Request facet unchanged.** `requestFacet()` returns an `AgentProvider` whose `generate`/`stream` produce a valid `Output`; a golden render matches the baseline. | FR-002/FR-003 |
| **Output stays `Untrusted`.** No render path marks runtime output trusted; the policy gate is still required before execution/projection. | FR-014, Principle 6 |
| **Capabilities are honest.** The descriptor reports each optional facet's true state; an unsupported facet is `{ provided: false }`, never a throw or a no-op. | FR-013 |
| **Lifecycle is correct.** `boot` then `attach` run at boot; `teardown` runs once and is idempotent (call it twice in a test). | FR-009/NFR-008 |
| **Least privilege holds.** The runtime functions with only its declared `needs`; an undeclared host/secret/path is denied. | FR-011/NFR-002 |
| **Missing secret / missing plugin fails loud.** A required secret absent at boot, or a `runtime:` token whose plugin is not installed, produces an actionable by-name error — never a silent fallback. | FR-004/NFR-002 |
| **Code-shaped: hand-off, not generation.** `requiredArtifacts()` returns the manifest; with materialization disabled the status is `pending` (no fabricated files, no code forced into the repo). | FR-008/CON-002 |

Run the suite the same way as the rest of the repo:

```bash
pnpm build
pnpm typecheck
pnpm test            # resolve the runtime through the kernel; assert the table above
```

Keep the default suite **creds-free**: the lifecycle, resolution, capabilities, fail-loud, and hand-off behaviors all run with no external service and no secret. A test that exercises a *real* engine (which may need a model key by name) should be clearly marked and gated on that credential being present — never the default path.

## Packaging and boundaries

- **The seam is core; your runtime is a plugin.** The contract lives in `@ever-zero/core` (the token `AgentRuntimeRef` is minted there with `defineToken<RuntimeProvider>('@ever-zero/core:agent-runtime')` — the socket your plugin provides; `RuntimeProviderRef` is an alias of the same socket, and `@ever-zero/plugin` re-exports a cosmetic `ever.runtime` mirror for surface-consistency only). Your runtime ships as a separate package under `packages/plugins/` named `@ever-zero/plugin-runtime-<name>`.
- **Opt-in, never a default.** The native runtime is the always-present, fully-OSS default. A runtime provider is selected by token, resolved once at boot, and must never become a default (OSS-only-defaults rule).
- **Keep the core vendor-agnostic.** No engine type, package, or protocol may leak across the `AgentRuntimeRef` contract; confine all engine specifics to your plugin (035 NFR-005). The core never depends on a runtime plugin.
- **Additive, never remove.** Providing a runtime adds capability; it changes no existing token and breaks no existing plugin. An `AgentProvider`-only plugin keeps working, hosted by the native runtime.

## Summary

- A runtime provider attaches **a whole engine** behind `AgentRuntimeRef` (id `@ever-zero/core:agent-runtime`); if you only have a per-turn generator, ship an `AgentProvider` instead.
- Implement the `RuntimeProvider` contract — `capabilities` + `boot`/`attach`/`teardown` + `requestFacet()` (+ optional `sessions`/`channels`/`schedules`) — and return a `RuntimeHandle` with a **generic** `kind`.
- Register it like any provider with `provides: [{ ref, impl }]` and a **least-privilege** `needs` declaration; selection is one `runtime:` token in `ever.yml`, secrets **by name**.
- Report capabilities **honestly**; render `Output` stays **`Untrusted`** until the policy gate clears it.
- For a code-shaped runtime, **hand off** to the materialization layer via `requiredArtifacts()` — never generate code in the plugin, and never require code in the data repo.
- Test the runtime **resolved through the kernel**, creds-free by default, asserting resolution, the unchanged request facet, honest capabilities, idempotent lifecycle, least privilege, fail-loud, and the materialization hand-off.

For the full requirement set, acceptance scenarios, edge cases, and the illustrative contract, see `docs/specs/035-runtime-provider/`; for the seam reference, `docs/architecture/runtime-provider-seam.md`; for the generation layer, `docs/architecture/materialization-layer.md` and `docs/specs/037-generation-layer/`.
