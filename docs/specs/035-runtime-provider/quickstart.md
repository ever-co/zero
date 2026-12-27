# Quickstart: Runtime Provider seam (`AgentRuntimeRef`)

**Spec**: ./spec.md · **Contracts**: ./contracts/ · **Repo**: ever

> A short, mostly **creds-free** walkthrough of the native runtime seam. You will: (1) boot a
> code-free project with no `runtime:` and watch the native runtime win and render end-to-end;
> (2) select an illustrative guest runtime with `runtime:` and watch it win at boot while the
> native one steps aside; (3) read the honest capabilities descriptor (the native runtime reports
> sessions/channels/schedules absent); (4) point `runtime:` at a missing plugin and see the
> fail-loud error; (5) confirm the request-path facet (`generate`/`stream` → validated `Output`)
> is unchanged regardless of which runtime is active. No external services, no secrets — selecting
> a *real* guest (which may need a model key) is the only creds-touching step and is clearly
> marked optional. Native phrasing throughout: no product names.

---

## 0. Prerequisites

- An Ever Zero project (or scaffold one: `0 init`). Node >= 24, pnpm.
- Nothing else for the creds-free path. The native runtime needs no key, no code, no extra config.

---

## 1. The native runtime is the default (zero config)

Omit `runtime:` entirely and the native Ever Zero runtime resolves — fully OSS, code-free, zero-config.
This is the whole baseline:

```yaml
# ever.yml — native runtime; nothing runtime-specific is required.
brand:
  voice: concise, candid
```

Boot and confirm what resolved:

```bash
0 dev              # boots; the native runtime wins the AgentRuntimeRef token and renders
0 check            # lists resolved providers; with no `runtime:` -> the native runtime
0 providers list   # (proposed verb) enumerate available runtimes + which is selected
```

You should see the native runtime occupying the runtime socket and the first request handled
exactly as today. No guest plugin is consulted.

> **Invariant in play (INV-2/INV-7).** A guest runtime binds *only* when it is selected by token
> **and** installed. Omit `runtime:` and you stay on the native default — there is no silent
> fallback to anything else.

---

## 2. Select a runtime by the `runtime:` token (the whole switch)

A runtime is winner-take-all per environment, selected by the `ever.yml` `runtime:` token,
resolved once at boot. The token is matched against a plugin's name tokens
(`@ever-zero/plugin-runtime-<x>` / `ever-plugin-runtime-<x>` / `<x>`). Shorthand is a bare string:

```yaml
# ever.yml — token-only selection. (Generic token 'acme' for illustration.)
runtime: acme
```

Or the object form with a runtime-scoped options block:

```yaml
# ever.yml — object form; the options block is runtime-defined.
runtime:
  token: acme
  options:
    mode: in-process     # a runtime-defined option; the seam mandates no keys
```

```bash
0 dev   # the selected runtime wins; the native runtime steps aside (FR-010)
```

Selecting a runtime never moves or rewrites a file in the data repo and never makes code a
requirement. Remove the `runtime:` line and you are back on the native runtime.

> **Secrets by name (P9).** If a runtime needs a secret, reference it by NAME under `secrets:`
> (e.g. `anthropic: ANTHROPIC_API_KEY`). The value lives in the host secret store / env, never in
> `ever.yml`. A name a runtime's least-privilege `needs` declares that is absent here is a boot
> error — never a silent skip, never an empty token (NFR-002).

---

## 3. A guest `RuntimeProvider` (illustrative skeleton)

A runtime implements the `RuntimeProvider` contract: a lifecycle (`boot`/`attach`/`teardown`), a
`requestFacet()` that returns an `AgentProvider`, an honest `capabilities` descriptor, and any
optional facets. Generic — no product names.

```ts
import type {
  RuntimeProvider, RuntimeCtx, RuntimeHandle, AgentProvider,
} from './contracts/runtime-provider';

export function makeRuntime(facet: AgentProvider): RuntimeProvider {
  return {
    capabilities: {
      request: true,
      sessions: { provided: false, reason: 'not implemented in this example' },
      channels: { provided: false },
      schedules: { provided: false },
    },
    async boot(ctx: RuntimeCtx): Promise<RuntimeHandle> {
      const key = ctx.secret('anthropic');        // P9: by NAME; may be undefined creds-free
      const kind = ctx.options.mode === 'service' ? 'service' : 'in-process';
      // ...start/connect the engine per ctx.options...
      return { kind, baseUrl: kind === 'service' ? 'http://127.0.0.1:0' : undefined };
    },
    async attach(_h) { /* wire optional channels/schedules */ },
    async teardown(_h) { /* idempotent tear-down */ },
    requestFacet(_h) { return facet; },           // the per-turn generate/stream capability
  };
}
```

Register it like any other provider — same `provides: [{ ref, impl }]` ceremony as every existing
seam, with a least-privilege `needs` declaration (P9):

```ts
import { definePlugin } from '@ever-zero/plugin';
import { AgentRuntimeRef } from '@ever-zero/core';   // token 'ever.runtime'

export default definePlugin({
  name: '@ever-zero/plugin-runtime-acme',            // opt-in; never a default
  apply: (cfg) => cfg.runtime != null,          // only when selected (INV-2/INV-7)
  needs: {                                       // least-privilege; the kernel grants only these
    network: ['api.anthropic.com'],             // egress allow-list; default deny-all
    secrets: ['anthropic'],                      // by NAME; must be in ever.yml `secrets:`
    filesystem: [{ path: '.acme/**', mode: 'rw' }],   // runtime-state dir only
  },
  provides: [
    { ref: AgentRuntimeRef, impl: (ctx) => makeRuntime(/* the request-path facet */) },
  ],
});
```

---

## 4. Read the honest capabilities descriptor

Every runtime reports which facets it provides — the request-path facet is always present;
sessions/channels/schedules are honest provided/not-provided. The native runtime reports the three
optional facets absent today:

```bash
0 check --runtime    # (proposed) prints the active runtime's capabilities descriptor
```

```jsonc
// the native runtime's capabilities (illustrative)
{
  "request":   true,
  "sessions":  { "provided": false },
  "channels":  { "provided": false },
  "schedules": { "provided": false }
}
```

> **Honest-seams rule (INV-6).** An unsupported facet surfaces as `{ "provided": false }` — never
> a thrown error, never a silent no-op. A runtime that *does* support sessions reports
> `{ "provided": true }` and exposes `openSession`/`resumeSession`/`closeSession` with a declared
> `durable` flag (FR-005).

---

## 5. Point `runtime:` at a missing plugin — fail loud

Select a runtime whose plugin is not installed and boot fails with an actionable, token-named
error — it does NOT silently fall back to the native runtime (which would mask the
misconfiguration):

```yaml
# ever.yml — select a runtime that isn't installed.
runtime: not-installed
```

```bash
0 dev
# error: runtime 'not-installed' selected in ever.yml but no plugin provides it.
#        install @ever-zero/plugin-runtime-not-installed or remove the `runtime:` selection.
```

This is the working decision for CL-3 (fail loud, no silent fallback). The same path surfaces a
clear conflict if two runtimes are both selected — exactly one must win (INV-1).

---

## 6. The request-path facet is unchanged regardless of runtime

Whichever runtime is active, the per-turn behavior is the existing `AgentProvider`
(`generate`/`stream` → validated `Output`). For the native runtime, `requestFacet()` returns the
default `AgentProvider` (007) unchanged, so the hot path is byte-identical (NFR-001):

```bash
# A golden render with no `runtime:` matches the current baseline byte-for-byte.
pnpm test --filter @ever-zero/runtime    # includes the native-facet byte-identity test
```

And the runtime seam introduces no path that bypasses the policy gate: any render `Output` stays
`Untrusted<…>` until the §58 gate clears it (INV-5, FR-014), exactly as today.

---

## 7. (Optional, creds-touching) Select a real guest runtime

This is the only step that may need a credential. The example uses `acme` as a placeholder.
Substitute the token of the runtime plugin you installed and supply its secret **by name**.

```yaml
# ever.yml
runtime: acme
secrets:
  anthropic: ANTHROPIC_API_KEY              # value lives in your env, never here
```

```bash
export ANTHROPIC_API_KEY=...                # or your host's secret store
0 dev                                       # boots the runtime once at boot; serves cache-first
```

If the selected token's plugin is not installed, resolution fails loud (Step 5) — never a silent
fallback to a different (possibly commercial) engine.

---

## 8. What you proved

| Step | Demonstrated | Invariant |
|---|---|---|
| 1 | native runtime is the default with zero config | INV-2, OSS-only default |
| 2 | one `ever.yml` `runtime:` token selects a runtime; secrets by name | FR-001, FR-016, P9 |
| 3 | a `RuntimeProvider` is lifecycle + `requestFacet()` + capabilities + optional facets | FR-001, FR-005..008, FR-013 |
| 4 | capabilities are honest — native reports sessions/channels/schedules absent | INV-6, FR-013 |
| 5 | a missing/conflicting runtime fails loud; no silent fallback | INV-1, INV-7, CL-3 |
| 6 | the request-path facet is unchanged; output stays `Untrusted` until gated | INV-4, INV-5 |
| 7 | selecting a real guest is one install + one token + one named secret | FR-004, P9 |

The native runtime is the default; a guest is purely additive opt-in, selected by one `runtime:`
token, resolved once at boot under least privilege with secrets by name — and the request path
(`generate`/`stream` → `Untrusted<Output>`) is byte-identical whichever runtime wins.
