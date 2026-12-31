# `@ever-zero/deploy-node`

> **The `DeployTarget` for a standalone, long-running Node server via the Nitro `node-server`
> preset — and the package that owns the Bun/Deno preset switch: there is NO `deploy-bun` /
> `deploy-deno` package (FR-007).** Spec: `docs/specs/010-deploy-targets/` (the data-repo watch edge
> traces to `docs/specs/031-remote-watch-deploy/`). License: Apache-2.0. Private/`restricted` publish.

Where an Ever Zero site runs is a **packaging concern, not an architectural one** (spec 010). This
plugin provides the `node` target behind the `DeployTargetRef` token — **exactly one target wins
per environment**, selected in `ever.yml` and resolved once at boot by `@ever-zero/kernel`
(Constitution Principle 8: swap it, never fork the core). It is scoped `apply: "deploy"`, so
develop/build can never accidentally apply target packaging (FR-008/FR-017).

## Baked responses for agents

When the build provides `surfaces` and `routeAudiences`, the Nitro server can
serve a recorded response at its own path, such as `/llms-full.txt` or
`/api/openapi.json`. On a mapped page, a GET or HEAD request can select
JSON or Markdown with the `Accept` header. The server sets `Vary: Accept`
so caches keep those responses separate from the static HTML. An explicit
HTML preference keeps the browser version. Only responses present in the
build are available. The baked MCP response is GET discovery only.

A direct request matches the recorded path and query together. The build
can set `ignoreSearch: true` for a discovery document whose body never
depends on its query. Leave it unset for collections so an unknown filter
returns 404. A media type with `q=0` does not select a response.

## What ships here (IMPLEMENTED)

- **`NodeDeployTarget`** (`createNodeDeployTarget()`) — packages the committed `BuildArtifact`
  into a standalone, web-standard server runnable behind any reverse proxy (FR-006, §15.3 d).
  **Tier mapping** (`nodeTierMapping`): Tier-0 → a static dir (`node-static-dir`); Tier-1 + the
  semantic cache → **disk or Redis** (`resolveNodeCacheDriver`); pipeline →
  `long-running-process`. The driver is an orthogonal `CacheProvider` choice — the target only
  states a preference (NFR-003).
- **The four presets** (`buildNitroConfig`, exhaustive switch): `node-server` (default), `bun`,
  `deno-server`, `deno-deploy` — Bun & Deno are Nitro **presets of this package**, never sibling
  packages (`NODE_PRESETS`, FR-007, Appendix L.5). Develop on Node, ship on any.
- **Real Nitro bake** (`bakeNitroBundle` / the `bake` option) — invokes `nitropack` to build a
  spawnable `<outputDir>/server/index.mjs` on disk, creds-free. **Real local start**
  (`startLocalNitroServer` / the `start` option) — spawns the baked bundle, waits until it
  LISTENS, and returns the real bound URL (NFR-006).
- **The shared deploy entrypoint** — `runDeploy(target, ctx)` plus a `deploy` `CommandPoint`
  registration: `0 deploy` (CLI) and `/deploy` (Ink console) flow through ONE code path and can
  never drift (FR-012/FR-018). The plugin also taps the sequential `deploy` lifecycle hook
  (§31 Listing 14).
- **The OSS creds-free `DeployTargetOps` bridge** (`createNodeDeployTargetOps()`) — the plugin
  ALSO binds the CLI's verb-facing `DeployTargetOpsRef` (`@ever-zero/cli:deploy-target-ops`), so
  `0 deploy` / `0 promote` / `0 rollback` work **out-of-box, creds-free** with the node target
  installed (the REF-MISMATCH fix). `deploy()` bakes the render's committed Tier-0 heads into a
  REAL bundle and STARTS it locally, returning the bound `127.0.0.1:<port>` URL; its serve handler
  **404s unknown routes by EXACT head match** (no `?? heads['/']` mask, mirroring the Nitro
  node-server). `@ever-zero/deploy-node` is a bundled workspace dependency of the `0` binary so the OSS
  node target ships discoverable creds-free; vercel/cloudflare/aws stay opt-in.
- **Shared guards** (`deployGuards`, `assertKnownTarget`, `DeployGuardError`) — the
  bun-preset-on-Vercel rule and the NAPI-on-edge rule, enforced uniformly across every
  `deploy-*` plugin; an unknown/absent target names the `FIRST_PARTY_TARGETS`
  (`node`, `vercel`, `cloudflare`) instead of failing silently (NFR-008).
- **FR-013 invariant** — `deploy()` refuses any artifact not marked `builtFromRepoOnly`: a
  deploy is reproducible from the committed repo alone, never a production-DB read.
- **The data-repo watch edge** (spec 031) — `createNodeWatchEdge` / `applyNodeAction` plus the
  shared diff classifier (`classifyWatchDiff`, `decideWatchAction`, `isRevalidate`, `isRebake`):
  a data-repo push is classified and lowered to revalidate / re-bake / re-render actions.

## Select it in `ever.yml`

```yaml
# ever.yml — verified shape (docs/specs/010-deploy-targets/quickstart.md)
deploy:
  target: node
  cache: { driver: redis }   # or fs — the unstorage driver backing Tier-1
```

Bun/Deno are reached as a preset of this same target — no extra package:

```yaml
deploy:
  target: node
  runtime: bun               # Nitro preset — deno-server / deno-deploy likewise
  cache: { driver: redis }
```

No host secrets are required (`needs.secrets: []`); the Redis network grant is declared only
when the cache driver is `redis` (least privilege, FR-014/FR-020).

## Public API surface (named exports — all verified in `src/index.ts`)

`default` (the `definePlugin` plugin) · `runDeploy` · `NodeDeployTarget` /
`createNodeDeployTarget` · `buildNitroConfig` · `staticPathFor` · `bakeNitroBundle` ·
`startLocalNitroServer` / `findFreePort` / `parseListeningUrl` · `resolveNodeCacheDriver` ·
`deployGuards` / `DeployGuardError` / `assertKnownTarget` / `FIRST_PARTY_TARGETS` /
`NODE_PRESETS` / `DEFAULT_WASM_FALLBACK_DEPS` / `deriveWasmFallbackDeps` /
`manifestAdvertisesWasmFallback` · `nodeServerPreset` / `nodeTierMapping` / `bunPreset` / `denoServerPreset` /
`denoDeployPreset` · the watch edge (`createNodeWatchEdge`, `applyNodeAction`,
`NODE_REVALIDATE_ROUTE`, `NODE_WATCH_SECRETS`, `NODE_INVALIDATION_DRIVERS`, `classifyWatchDiff`,
`decideWatchAction`, `decideWatchActionFromClassification`, `isRevalidate`, `isRebake`,
`DEFAULT_STRUCTURAL_PATHS`) · `VERSION` — plus the contract types (`DeployTarget`,
`DeployContext`, `DeployResult`, `DeployPreset`, `TierMapping`, `CacheDriverChoice`,
`HostResourceNeeds`, `BuildArtifact`, `TrafficSummary`, `TrafficIngestAdapter`, `DeployGuards`,
`PackagedBundle`, `BakedBundle`, `LocalServerHandle`, …).

## Honest seams (reported, never silently faked)

- **Remote launch is env-gated.** Packaging + bake + local start are real and creds-free; the
  privileged remote launch (process supervision on a live host) runs only through the
  `EVER_NODE_DEPLOY_HOOK` operator hook. Without it, `ship()` is a deterministic hand-off that
  returns the configured `serveUrl` — and a local start of a non-runnable stub fails LOUDLY
  (`serverEntryIsReal` guard) rather than pretending to serve.
- **`TODO(M3)` socket adapter.** `DeployTargetRef` currently selects `@ever-zero/plugin`'s loose
  structural `DeployTarget` placeholder; the rich contract is mirrored locally in
  `src/deploy-target.ts` and adapted at the `provides` seam (FR-019). The adapter collapses once
  `@ever-zero/core` owns the rich contract.
- **`TODO(M3)` WASM allow-list.** The known-WASM-fallback dep set in `src/guard.ts` is a static,
  conservative list until the build emits a dependency manifest.

## Boundaries (by design, not gaps)

- The node target has **no host-analytics ingest** — the in-repo committed traffic log is
  already the default signal and travels with the repo (FR-010, §8.1).
- The `DeployTargetOps` verbs (`0 deploy` / `0 promote` / `0 rollback` / `0 logs`, spec
  `034-cli-ops-verbs`) are DRIVEN from `apps/cli`; this package now ALSO supplies the OSS,
  creds-free node IMPL behind `DeployTargetOpsRef` (`createNodeDeployTargetOps`) so they resolve
  out-of-box (the REF-MISMATCH fix) — `apps/cli` still owns the verb shape + the immutable-render
  contract (Principle 8). promote/rollback re-point an existing render (no rebuild).
- Cache **semantics** (the two-layer exact + semantic cache) are the orthogonal `CacheProvider`;
  this target only selects a driver.

## Develop

```bash
pnpm build       # tsc -p tsconfig.json → dist/
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run (co-located src/*.test.ts)
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin`, `@ever-zero/runtime`, `nitropack`.

## License

[Apache-2.0](../../../LICENSE).
