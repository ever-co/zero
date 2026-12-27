# Contract: the deploy verb surface (ship-only)

The `deploy` step this feature owns is the **packaging-and-ship** phase — and **only** that
phase. It runs as the `deploy` lifecycle hook (kind: **sequential**) and is invoked **identically**
by the one-shot CLI verb and the agentic console action, both resolving the **same single**
`DeployTarget` (§31 Listing 14; §N.2 "Deploy" row; §44; FR-012).

> Out of scope (separate CLI verbs, NOT this feature): `promote`, `rollback`, `alias`, `inspect`,
> `logs`, `env`, `link` (§N.2, §44, spec "Out of Scope").

## Surface

| Surface | Invocation | Behavior |
|---|---|---|
| One-shot CLI verb | `0 deploy` | Resolves `DeployTargetRef` from `ever.yml`, packages the `BuildArtifact` for that host, maps tiers to the host's primitives, ships, prints the host URL. |
| Agentic console action | `/deploy` (Ink console) | Calls the **same** deploy entrypoint with `source: "console"`; identical resolution and packaging. No second code path. |

Both paths pass through one shared entrypoint so CLI and console can never drift.

> **As-shipped:** the shared entrypoint is `runDeploy(target, ctx)` exported from
> `packages/plugins/deploy-node/src/index.ts` (with `runVercelDeploy(ctx)` in `deploy-vercel`). The
> `deploy-node` plugin registers a `deploy` command on the kernel's `CommandPoint` (`reg.get(CommandPoint).add({ name: "deploy", run })`) and every `deploy-*` plugin taps the sequential `deploy`
> lifecycle hook and is scoped with `apply: "deploy"` so develop/build never apply target packaging.
> `DeployContext.source` is `"cli" | "console"` and selects the surface; resolution + packaging are
> identical. The kernel resolves `DeployTargetRef` ("exactly one wins") and the winner's `deploy(ctx)`
> ships the artifact. When no target is configured the friendly error names `node, vercel, cloudflare`
> (via `FIRST_PARTY_TARGETS` / `assertKnownTarget`).

## Behavioral contract (acceptance-traceable)

1. **No target configured** → report "no deploy target configured" and **name** the available
   first-party targets (`node`, `vercel`, `cloudflare`); do **not** fail silently.
   (Acceptance #1, FR-002.)
2. **`vercel`** → emit a Build Output API bundle: prebaked Tier-0 as static output, request
   pipeline on Fluid Compute, Tier-1 → ISR / data cache. (Acceptance #2, FR-004.)
3. **`cloudflare`** → package as a Worker: Tier-0 from Static Assets, Tier-1 + semantic cache in
   Workers KV. (Acceptance #3, FR-005.)
4. **`node`** → produce a standalone long-running web-standard server behind any reverse proxy,
   cache on disk/Redis. (Acceptance #4, FR-006.)
5. **Identical output across targets** → for a fixed `(intent, data-version, seed)`, the same
   request yields the same projected response on two targets, differing only in how served.
   (Acceptance #5, FR-009, NFR-002.)
6. **Portable prebake** → the committed traffic hot set is prebaked into Tier-0 on **every**
   target; the signal lives in the runtime and travels with the repo. (Acceptance #6, FR-010.)
7. **`runtime: bun` / `deno`** → package via the corresponding Nitro **preset**; **no**
   `deploy-bun` / `deploy-deno` package is required. (Acceptance #7, FR-007.)
8. **Develop on Node** → local dev + build run on Node regardless of the target's ship runtime.
   (Acceptance #8, FR-008.)
9. **Secrets by name** → any host token is referenced by name and resolved through the secrets
   provider; never read from `ever.yml`. (Acceptance #9, FR-014, Principle 9.)
10. **No DB at deploy** → the deploy build reads only committed data + committed traffic; it
    MUST NOT reach a production database. (FR-013, Principle 4.)

## Guards (must fail loudly, not silently)

- **`bun` preset on `vercel`** → hard error; use Vercel's own path. (Appendix L.5, NFR-008.)
- **NAPI-only dependency on a Workers/edge target** → require the WASM fallback; never fail the
  deploy by trying to load a NAPI binary on Workers. (Spec edge case, NFR-008, Appendix L.5.)
- **Unknown / ambiguous target token** → clear error naming the available targets. (Spec edge
  case "More than one target configured".)
- **Switching targets** → MUST NOT require any change to data, protocol, or kit, and MUST NOT
  forfeit traffic-aware prebake or the self-improvement loop. (FR-010, spec "Switching targets".)
