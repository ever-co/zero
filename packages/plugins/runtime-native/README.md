# `@ever-zero/runtime-native`

> **The native, vendor-free `RuntimeProvider` for EXPLICIT selection behind the `AgentRuntimeRef`
> seam (the `@ever-zero/core:agent-runtime` token).** It wraps the default `AgentProvider` via
> `createNativeRuntime` (reused from `@ever-zero/core`, never duplicated) so the request-path facet is
> the **EXACT agent** (byte-identical hot path) and the capabilities are **honestly** request-only.
> Spec: `docs/specs/035-runtime-provider/`. License: Apache-2.0. Private/`restricted` publish.

Where the engine runs is a **swappable field of the application, not the request handler**
(Constitution P2). Exactly **one runtime wins per environment**, selected by the `ever.yml`
`runtime:` token and **resolved once at boot** (P8: swap it, never fork the core). The **native
runtime is the OSS default** — it needs no key, no code, no extra config — and this package lets
that default be **named outright** (`runtime: native`) with no behavioral difference.

## What ships here (IMPLEMENTED)

- **`makeNativeRuntime(agent)`** — builds the native `RuntimeProvider` around an explicit default
  `AgentProvider`. It **delegates straight to `@ever-zero/core`'s `createNativeRuntime`** (no duplicated
  logic): `requestFacet(handle)` returns the **EXACT** `agent` (identity, not a copy — NFR-001),
  capabilities are request-only, and the lifecycle (`boot`/`attach`/`teardown`) is idempotent
  no-op-safe (NFR-008).
- **The default plugin** (`definePlugin`) — `provides` the **`@ever-zero/core` `AgentRuntimeRef`** token
  (id `@ever-zero/core:agent-runtime`) with the native runtime, as a `singleton` (resolved once at boot,
  §75.3). This is the same provide ceremony `@ever-zero/provider-ai-sdk` uses for `AgentProviderRef`.
- **The agent-injection seam** (`nativeRuntimeFromContext` / `agentFromContext`) — obtains the
  kernel-injected default agent off the plugin context (`ctx.agent` / `ctx.boot.agent`) and **fails
  LOUD when none is available**, never fabricating a fake agent (see *Agent injection* below).

## Honest capabilities (reported, never silently faked)

The request-path facet is always present; sessions/channels/schedules are **honestly absent** on the
native runtime today (FR-013, INV-6):

```jsonc
{
  "request":   true,
  "sessions":  { "provided": false, "reason": "native runtime: no durable sessions today" },
  "channels":  { "provided": false, "reason": "native runtime: no inbound channels today" },
  "schedules": { "provided": false, "reason": "native runtime: no schedules today" }
}
```

An unsupported facet surfaces as a typed `{ provided: false }` — never a thrown error, never a
silent no-op. The runtime is **facts-shaped**: it declares no `requiredArtifacts` (it never needs
generated code in the data repo, P1).

## Select it in `ever.yml`

Omit `runtime:` entirely and the kernel resolves the native runtime (zero-config default). To name
it explicitly:

```yaml
# ever.yml — name the native runtime outright (no behavioral difference vs. omitting it).
runtime: native            # or: @ever-zero/runtime-native / ever-plugin-runtime-native / native
```

One runtime wins; **swap, never fork** (P8). Selecting a guest runtime replaces this with no edit to
this plugin or `@ever-zero/core`. No host secrets, no network, no filesystem grants are required
(`ever.needs` are all empty — least privilege, P9/NFR-002).

## The request-path facet is unchanged regardless of runtime

Whichever runtime is active, the per-turn behavior is the existing `AgentProvider`
(`generate`/`stream` → validated `Output`). For the native runtime, `requestFacet()` returns the
default `AgentProvider` **unchanged**, so the hot path is byte-identical (NFR-001), and the render
`Output` stays `Untrusted<…>` until the §58 policy gate clears it (FR-014) — this seam introduces no
path that marks runtime output trusted.

## Agent injection (how the factory obtains the default agent)

- A plugin factory **cannot resolve another provider** through today's `PluginContext` (there is no
  `ctx.resolve(ref)`). The native runtime wraps the resolved default `AgentProvider`, so the
  **kernel's runtime resolution injects that default onto the factory context** (`ctx.agent` /
  `ctx.boot.agent`) — see `@ever-zero/kernel` `resolve-runtime.ts` `resolveRegistration`. Explicit
  `runtime: native` selection therefore boots with the **exact** default agent (verified end-to-end
  in the kernel `runtime-resolve` suite). As a **defensive guarantee**, the factory still **throws a
  typed, actionable error** if no agent is injected (e.g. a host booting this plugin outside the
  kernel path) — it never returns a runtime backed by a fabricated agent, which would mask a
  misconfiguration and could bypass the policy gate.

## Public API surface (named exports — all verified in `src/index.ts`)

`default` (the `definePlugin` plugin) · `plugin` / `nativeRuntimeProvider` / `PLUGIN_NAME` ·
`makeNativeRuntime` · `nativeRuntimeFromContext` / `agentFromContext` · `NATIVE_RUNTIME_TOKEN_ID` ·
`createNativeRuntime` (re-exported from `@ever-zero/core`) · `AgentRuntimeRef` · `VERSION` — plus the
contract types (`RuntimeProvider`, `AgentRuntime`, `RuntimeHandle`, `RuntimeCtx`,
`RuntimeCapabilities`, `CapabilityState`, `NativeRuntimeContext`).

## Develop

```bash
pnpm build       # tsc -p tsconfig.json → dist/
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run (co-located src/*.test.ts; creds-free, deterministic)
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin`.

## License

[Apache-2.0](../../../LICENSE).
