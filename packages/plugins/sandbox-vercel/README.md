# @ever-zero/plugin-sandbox-vercel

The **server-sandbox** execution host for Ever Zero's governed execution tier — an **ephemeral Vercel
Sandbox Firecracker microVM** behind the `@ever-zero/core` `ServerSandbox` seam
(`026-client-execution-tier` **FR-005**).

> **One plugin, one swappable host.** The `ServerSandbox` *seam* lives in `@ever-zero/core`
> (`policy/sandbox.ts`). This package **implements** it by wrapping
> [`@vercel/sandbox`](https://vercel.com/docs/vercel-sandbox); it does not redefine it (Constitution
> **P8**, NFR-005). The creds-free default is `@ever-zero/core`'s bounded `node:vm` sandbox
> (`createDefaultServerSandbox`) — this microVM backend is selected **only when provisioned**.

## What it does (FR-005)

It runs a **`GatePass`-cleared** artifact in an **ephemeral Firecracker microVM** with:

- an **egress firewall** locked to the active profile's allowlisted hosts (the seam's `egressAllow`
  → a `@vercel/sandbox` `NetworkPolicy`). **Fail-closed**: an empty allowlist maps to `deny-all` (no
  egress), never `allow-all`.
- a **hard timeout** (`Sandbox.create({ timeout })` + per-command `timeoutMs`); a SIGKILL timeout or an
  egress-firewall block is classified `terminated` — **reported, never trusted** (§58.2).
- **teardown after the run**: `sandbox.stop()` is always called (in a `finally`), so the microVM is torn
  down whether the run succeeded, failed, or was terminated.

It is the recommended host for **build steps, data transforms, and the eval harness**. The backend it
reports is `vercel-sandbox`. The gate has **already cleared** the input — every method consumes a
`GatePass` (FR-002).

## Provisioning (and typed-pending)

A real microVM run needs the **credential triple** `{ token, teamId, projectId }`, read from:

| env var              | purpose                              |
| -------------------- | ------------------------------------ |
| `VERCEL_TOKEN`       | Vercel API token (OIDC or PAT)       |
| `VERCEL_TEAM_ID`     | the team that owns the sandbox       |
| `VERCEL_PROJECT_ID`  | the project that owns the sandbox    |

When the triple is **incomplete**, `run()` throws the typed
`SandboxNotProvisionedError` (naming the missing keys) so the caller **degrades to the bounded
`node:vm` default** — it **never fakes a microVM run** (Constitution P6, NFR-005). The
`@vercel/sandbox` SDK is never even touched when unprovisioned.

## Select the active provider

```yaml
plugins:
  - "@ever-zero/plugin-sandbox-vercel"
sandbox: vercel
```

The active factory uses the kernel's `withClearedJs` accessor. It uploads the cleared file and runs Node on it. A missing accessor fails before creating a sandbox. The direct host still supports the command callback and the explicit liveness path. Use `createVercelSandboxProvider({ secrets })` to inject a resolver with `get(name)` in an embedding.

SDK 5 receives `image: "vercel/sandbox/node:26"` and `persistent: false`. Legacy Node runtime selectors such as `node24` map to managed images. Literal DNS names are accepted for egress. Unsupported CPU, memory and output caps fail before provisioning. The tighter of the host and run deadlines applies to creation and execution. A late instance is stopped without running the artifact.

## Usage

```ts
import { createVercelServerSandbox } from "@ever-zero/plugin-sandbox-vercel";
import { makeHost } from "@ever-zero/core";

const sandbox = createVercelServerSandbox({
  command: (pass) => ({ command: "node", args: ["build.js"] }), // the cleared artifact's run command
});

const result = await sandbox.run(gatePass, {
  egressAllow: [makeHost("registry.npmjs.org")], // the profile network allowlist → the egress firewall
  hardTimeoutMs: 60_000,
});
// → { ok: boolean, terminated: boolean }  (terminated iff the hard timeout / firewall fired)
```

The plugin exposes both `SandboxProviderRef` and `ServerSandboxVercelRef`.
The latter resolves the direct host and the kernel constructs the adapter once at
boot, and the `@vercel/sandbox` SDK loads lazily on the first provisioned run.

## Test

```bash
pnpm --filter @ever-zero/plugin-sandbox-vercel... build
pnpm --filter @ever-zero/plugin-sandbox-vercel test
```

- The **creds-free suite** (always runs) drives the **real** `ServerSandbox` seam logic via an injected
  fake `@vercel/sandbox` API — the egress-firewall mapping, `GatePass`-only acceptance, microVM
  **teardown**, the timeout/firewall → `terminated` classification, and the **typed-pending** behavior
  (no fake run when unprovisioned) are all exercised for real, no credentials needed.
- The **live legs** (`test/live/sandbox.live.test.ts`) hit the **real** Vercel platform and are gated:
  - **LIVE-1** (`it.skipIf(!hasCred("VERCEL_TOKEN"))`) — validates the real token against
    `GET https://api.vercel.com/v2/user`.
  - **LIVE-2** (gated on all three creds) — stands up a **real** Firecracker microVM and runs a benign
    command through this seam, asserting the bounded result + teardown.

> **Credentials:** without a non-empty `VERCEL_TOKEN` (and, for LIVE-2, `VERCEL_TEAM_ID` +
> `VERCEL_PROJECT_ID`) both live legs **skip** and the package stays green. The creds-free suite covers
> the host behavior on its own.
