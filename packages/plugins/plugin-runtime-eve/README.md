# @ever-zero/plugin-runtime-eve

> Status: complete. Config/needs/manifest (U2), the materialization hand-off and the honest
> per-mode capabilities (U3), the service layer — health-gated supervision (`subprocess`),
> attach/remote, and the lazy-loaded `eve/client` adapter (U4) — and the request-path facet — the
> `AgentProvider` over `eve/client` whose every `Output` is born **`Untrusted`** (U5), and the
> channels/schedules/connections facets — Eve's eight inbound channels as `ChannelDescriptor`s bridged
> onto the placeholder 038 bridge, declared schedules surfaced honestly per mode (CL-4), and the
> declared MCP/OpenAPI connections mapped (U6), and the runtime + plugin wiring — `EveRuntimeProvider`
> implementing the landed `RuntimeProvider` (boot/attach/teardown dispatching to `service/*` by run mode
> resolved once at boot, `requestFacet` over `eve/client`, the sessions/channels/schedules facets, and
> the 035 materialization hand-off) registered behind the `@ever-zero/core` `AgentRuntimeRef` token (U7), and
> the integration layer — observability spans against the host `SpanSink` (no secret value in a span),
> the boot-time 037 materialization hand-off (declare `EVE_REQUIRED_ARTIFACTS` → receive stub artifacts
> into `codegen.outDir`, never `.ever/`), the typed reload directive per run mode (CL-6), the request
> path proven end-to-end (facts → Eve session → `Untrusted` `Output` → the §58 gate), the swap seam
> (selecting Eve replaces native behind one token, no core edit), the `ever.yml` `eve:` options block
> threaded through `apps/cli` to the kernel as per-plugin options, and the cred-gated `test/live/` leg
> (U8) — and the polish/docs/standing guards (U9) — have landed. **All seams are implemented**; the
> green suite stays creds-free + offline (the live leg skips cleanly with no model credential / no
> `eve` installed) and the standing guards pin the boundary (no-vendor-leak, native-default,
> honest-seams) and track every clarification (CL-1…CL-6) at its decision site. Opt-in only — never a
> default.

The **OPT-IN** `RuntimeProvider` plugin that **PROVIDES** the `@ever-zero/core` `AgentRuntimeRef` seam
(token id `@ever-zero/core:agent-runtime`, from `035-runtime-provider`) by **INTEGRATING Eve** — Vercel's
Apache-2.0 durable-agent framework — as an Ever Zero runtime.

Ever Zero **integrates** Eve through Eve's **public surface only**: the `eve` / `eve/client` package and the
stable `/eve/v1` HTTP protocol. Ever Zero **never vendors, forks, copies, or imports Eve internals.** Eve is
an external OSS project; this plugin is the integration boundary, and **all Eve specifics are confined
to this package — no Eve type ever crosses `@ever-zero/core`** (NFR-005).

This is the `@ever-zero/deploy-vercel` / `@ever-zero/plugin-sandbox-vercel` precedent: an external product is
named **only** in this integration package's code/docs, framed strictly as an integration. The native
Ever Zero runtime (`@ever-zero/runtime-native`) stays the **zero-config default** (OSS-only-defaults rule); Eve
loads **only** when `ever.yml` selects its token.

## Opt in

```yaml
# ever.yml — select the Eve runtime (one of three accepted tokens)
providers:
  agent: eve            # or: @ever-zero/plugin-runtime-eve | ever-plugin-runtime-eve

runtime:
  eve:
    mode: subprocess    # subprocess (default) | attach | remote
    sandbox: just-bash  # OSS default; docker/microsandbox; vercel is opt-in-within-opt-in
    commit_generated: false
    eveVersion: "<pinned>"
    codegen:
      outDir: .ever-build/eve   # gitignored build dir — NEVER under .ever/

secrets:                # BY NAME only — values never appear in ever.yml (P9)
  model: AI_GATEWAY_API_KEY
  baseUrl: EVE_BASE_URL          # attach/remote
  routeAuth: EVE_ROUTE_AUTH_TOKEN
```

Omit `providers.agent` (or select any non-Eve token) and the native runtime stays the default.

## How it integrates

- **One runtime wins per environment** (§32), resolved **once at boot**. Selecting Eve replaces the
  native runtime with **no edit** to `@ever-zero/core` / `@ever-zero/kernel` / any other plugin (Constitution P8).
- **Run modes** (`runtime.eve.mode`):
  - `subprocess` (default): the plugin runs `eve build` + `eve start` and **supervises** the child Eve
    service, gating "ready" on the real `/eve/v1` health route, reaping the child on teardown.
  - `attach`: connects `eve/client` to an already-running Eve at `EVE_BASE_URL` (by name) and **spawns
    nothing**; an unreachable URL **fails loud** (no fabricated URL).
  - `remote`: an explicit alias of `attach` for a hosted/shared Eve.
- **Code-free data repo (P1):** Eve's `agent/` tree is a **build artifact** produced by the `037`
  generation layer from facts — this plugin **declares** the required-artifacts manifest and **generates
  nothing**, commits nothing. An existing user `agent/` artifact is used as-is; only the gap is requested.
- **Output stays Untrusted (P6):** every turn result is born `Untrusted` and clears the §58 policy gate
  downstream; Eve stream content is fed as **data, never re-injected as a prompt**.
- **Least privilege (P9):** secrets are referenced **by name**; the egress/filesystem grant is the
  minimum the selected mode needs (the build cache, never the data repo).

## The Eve surface, behind a narrow shadow

`eve` / `eve/client` is an **optional peer** (not installed in CI). The plugin defines a **narrow local
type-shadow** of the slice of Eve's public surface it drives (`src/service/eve-client.ts`) and
**lazy-loads** the real client via `await import("eve/client")` behind that interface. The package
compiles and the creds-free suite runs **offline** without Eve installed; when the dynamic import fails
(dep absent / unmet peer / Node < 24) the loader surfaces a **typed, actionable diagnostic** — never a
generic crash, never a shim of Eve internals.

## Testing

The green suite is **creds-free + offline**: a scripted FAKE `eve/client` emits a `/eve/v1` NDJSON
stream + health, a loopback service handle stands in for `eve start`, a fake `037` materialization
provider + `036` layout drive the manifest/hand-off, and secrets resolve by name. A cred-gated
`test/live/` drives a **real** `eve start` only when a model credential is discoverable (`it.skipIf`).

## Scope boundaries

Owned elsewhere: the runtime seam itself (`035`), the generation engine (`037` — this plugin declares
the manifest + reload wiring only), the layout seam (`036`), the channels seam (`038`), the §58 policy
gate (`016`). This package only **provides** the runtime and **integrates** Eve behind it.
