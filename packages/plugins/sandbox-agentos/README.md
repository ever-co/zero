# @ever-zero/plugin-sandbox-agentos

The **AgentOS server-sandbox backend** for Ever Zero (feature `054-server-sandbox-providers`): a
`SandboxProvider` over the **AgentOS in-process VM kernel** ([rivet-dev/agentos](https://github.com/rivet-dev/agentos),
Apache-2.0) — a virtual filesystem, process table, pipes, PTYs, and network stack, **deny-by-default**
for fs/net/process, with **nothing running on the host** — behind the existing `@ever-zero/core`
`ServerSandbox` seam (`§58.2`, Appendix F).

## What it provides

| Token | Type | Role |
| --- | --- | --- |
| `ever.sandbox` (`SandboxProviderRef`) | `SandboxProvider` | the **ACTIVE-provider** seam (054) — the factory the kernel's `resolve-sandbox.ts` binds when `sandbox: agentos` wins |
| `ever.sandbox.agentos` (`ServerSandboxAgentosRef`) | `ServerSandbox` | the **per-backend** token, mirroring `ever.sandbox.vercel` — coexists with the active-provider ref (FR-004) |

The reported backend is `'agentos'` — an **OSS opt-in** member of the open `ServerSandboxBackend`
union. It is **never a default**: `node:vm` stays the LOCKED creds-free OSS floor
(`DEFAULT_SERVER_SANDBOX_BACKEND`), and `'agentos'` is NOT in
`COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS` (`isCommercialOptInBackend('agentos') === false`).

## Selecting it

One declarative line (facts, never code — Principle 1):

```yaml
# ever.yml — self-hosted in-process kernel (the DEFAULT mode: creds-free, net-free)
sandbox: agentos
```

```yaml
# ever.yml — managed opt-in: non-secret host config + the access token BY NAME (never a value)
sandbox:
  provider: agentos
  config:
    host: agentos.example-managed-host.dev
  tokenName: AGENTOS_TOKEN
```

Boot resolution (kernel `lifecycle/resolve-sandbox.ts`, once at boot — the request path never
re-resolves): **plugin winner > `KernelOptions.sandboxProvider` > `createDefaultSandboxProvider()`**
(the `node:vm` floor). Switching backends is the one `sandbox:` line + the plugin — no core edit.

## Execution semantics

- **Gate-before-execution:** `run()` consumes only a `GatePass`; the boot resolver threads the heal
  loop's cleared-artifact accessor into this provider (`withClearedJs` → `codeFor`), so the kernel
  executes the CLEARED artifact's compiled JS — never an empty program and never raw output.
- **Egress:** `egressAllow` maps onto the kernel's deny-by-default outbound allowlist
  (`toAgentosAllowlist`); an EMPTY allowlist is a fail-closed **deny-all**; a blocked attempt is a
  TERMINATION.
- **Limits:** `hardTimeoutMs` + `SandboxLimits { timeoutMs, memoryMb, cpuMs, maxOutputBytes }` map
  onto kernel limits (`toAgentosLimits`); the kernel honors all four (advertised on
  `AGENTOS_SANDBOX_DESCRIPTOR.honoredLimits`); a breach is reported `{ ok: false, terminated: true }`
  — **reported, never trusted**.
- **Teardown:** every run gets a fresh `vm.createSession()` and `session.dispose()` runs in a
  `finally`. Optional `setup()`/`teardown()` warm/drop the lazily-loaded kernel surface (idempotent).

## Not provisioned ⇒ typed, never faked

The `@rivet-dev/agentos-core` SDK is an **optional peer**, loaded lazily on the first provisioned
run. With the SDK absent (self-hosted) or the managed host/token missing (managed), `run()` throws
the typed `SandboxNotProvisionedError` — the caller (the kernel's
`createSandboxDegradePolicy().runWithDegrade`) degrades to the bounded `node:vm` default with a
`degradedTo: 'node:vm'` marker. The host **never fakes a run** and **never attempts an install**.

## Manifest (053 census)

`package.json` ships `ever: { provides: ['ever.sandbox'], category: 'sandbox', kind: 'provider',
selectionKey: 'sandbox', needs: {} }` — readable without executing the plugin (§73.2), so the 053
plugin-management surface (and the "Sandbox" dashboard page contributed by `@ever-zero/plugin-ui`)
enumerates it. Self-hosted mode needs NOTHING; managed mode's needs are the host + the token
**by name only** (`AGENTOS_MANAGED_TOKEN_NAME`).

## Testing

`pnpm test` — the whole suite is creds-free + SDK-free: an injected fake `AgentosVm` (the
`@ever-zero/plugin-sandbox-vercel` `options.api` precedent) drives the real seam logic — session
lifecycle, egress/limit mapping, breach classification, typed not-provisioned, manifest parity,
and the vendor-neutral boundary. See `docs/specs/054-server-sandbox-providers/quickstart.md`.

## Live test (`test/live/agentos.live.test.ts`) — TODO(live)

A REAL `@rivet-dev/agentos-core` kernel run, gated + SKIP-green by default. The default suite injects a
FAKE `AgentosVm`, so the real `loadRealVm` dynamic-import → `vm.createSession()` → `session.exec()` path
(v8-ignored) is otherwise never exercised in-process. The live leg SKIPS green unless the real surface
is reachable:

- **Self-hosted gate:** the live leg RUNS only when the installed `@rivet-dev/agentos-core` exposes the
  VM surface the host adapts (`mod.vm ?? mod.default.vm` with a `createSession()`) — mirroring
  `loadRealVm`'s own provisioning check, so it skips (never a false failure) on an SDK build that ships a
  different surface. **TODO(live):** when the SDK's VM/`createSession` surface lands, this leg drives the
  real in-process kernel end-to-end.
- **Managed gate (env by name):** `AGENTOS_HOST` + `AGENTOS_TOKEN` (the token VALUE rides by name) —
  present ⇒ `run(GatePass)` reaches the managed kernel.
- **Exercised live:** the REAL host (NO injected `vm`) — `run(GatePass)` → `vm.createSession` → `exec` →
  `dispose`, backend `agentos`, the real kernel outcome (never fabricated).
- **Always-run (creds-free):** managed mode with the token absent fails `run()` with the typed
  `SandboxNotProvisionedError` (BY NAME only) so the caller degrades to the bounded `node:vm` default.
