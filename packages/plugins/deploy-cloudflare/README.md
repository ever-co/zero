# `@ever-zero/deploy-cloudflare`

> **The `DeployTarget` for Cloudflare Workers: Tier-0 from Static Assets, Tier-1 + the semantic
> cache in Workers KV — via the Nitro `cloudflare-module` preset (FR-005, §15.3 c, the
> OpenNext/Workers approach).** Spec: `docs/specs/010-deploy-targets/` (the data-repo watch edge
> traces to `docs/specs/031-remote-watch-deploy/`). License: Apache-2.0. Private/`restricted` publish.

Where an Ever Zero site runs is a **packaging concern, not an architectural one** (spec 010). This
plugin provides the `cloudflare` target behind the `DeployTargetRef` token — **exactly one
target wins per environment**, selected in `ever.yml` and resolved once at boot by
`@ever-zero/kernel` (Constitution Principle 8: swap it, never fork the core). It is scoped
`apply: "deploy"`; the vendor edge (Nitro CF preset, Wrangler-class tooling, KV) lives ONLY
here — the core stays vendor-free (NFR-007).

## What ships here (IMPLEMENTED)

- **The cloudflare target** (`cloudflareTarget` / `createCloudflareDeployTarget()`) — packages
  the committed `BuildArtifact` as a **Worker** (`packageWorker`). **Tier mapping**
  (`CLOUDFLARE_TIERS`): Tier-0 → `cf-static-assets`; Tier-1 → `cf-workers-kv` holding the
  semantic cache; pipeline → `cf-worker` (§37 Table 19).
- **Real Worker EMIT, creds-free** (`bakeWorkerArtifact`, on by default) — builds the Worker
  bundle + Static Assets tree to disk via the stock Nitro `cloudflare-module` preset
  (`CLOUDFLARE_NITRO_PRESET`) under `.ever/output/cloudflare` (`CLOUDFLARE_OUTPUT_DIR`), and
  writes a self-describing `ever-deploy.json` manifest (`writeCloudflareDeployManifest`) the
  publish leg reads — KV binding, assets dir, WASM substitutions, committed provenance.
- **Workers-KV cache wiring** (`kvMount`, `CLOUDFLARE_CACHE_DRIVER = "cf-kv"`,
  `DEFAULT_KV_BINDING = "EVER_CACHE"`) — the unstorage `cloudflare-kv-binding` mount Tier-1 +
  the semantic cache bind to. The target selects the driver; cache **semantics** stay in the
  orthogonal `CacheProvider` (NFR-003).
- **WASM fallback for NAPI-only deps** (`selectWasmFallbacks`, `wasmFallbackFor`,
  `assertNativeBinaryServable`, `NoWasmFallbackError`, `WASM_FALLBACKS`) — runs **before**
  packaging: a native dep without a WASM build is refused loudly, never crashing the Worker at
  runtime (FR-020, NFR-008, Appendix L.5).
- **Zone-analytics enrichment with an honest fallback** (`cloudflareTrafficIngest`,
  `isWorkersDevDomain`, `normalizeZoneRow`) — on a custom domain with a
  `CF_ZONE_ANALYTICS_TOKEN`, CF zone analytics enrich the in-repo traffic summary; on
  `*.workers.dev` or a missing token it returns **no rows, never throws** — the committed log
  stays the authority for prebake (FR-011/FR-021, NFR-010).
- **Least-privilege needs** — `CLOUDFLARE_NEEDS`: network `api.cloudflare.com`, secret
  **names** `CF_API_TOKEN` / `CF_ZONE_ANALYTICS_TOKEN` (resolved via the secrets provider,
  never `ever.yml` — Principle 9), filesystem `.ever/output/cloudflare` (FR-014/FR-020).
- **The data-repo watch edge** (spec 031) — `createCloudflareWatchEdge` /
  `applyCloudflareAction` plus the shared diff classifier (`classifyWatchDiff`,
  `decideWatchAction`, `isRevalidate`, `isRebake`).

The plugin taps the sequential `deploy` lifecycle hook (§31 Listing 14), so `0 deploy` and the
console's `/deploy` share one code path (FR-012); the FR-013 invariant refuses any artifact not
marked `builtFromRepoOnly`.

## Select it in `ever.yml`

```yaml
# ever.yml — verified shape (docs/specs/010-deploy-targets/quickstart.md)
deploy:
  target: cloudflare
  cache: { driver: cf-kv }
  secrets: [CF_API_TOKEN, CF_ZONE_ANALYTICS_TOKEN]   # NAMES only (FR-014)
```

## Public API surface (named exports — all verified in `src/index.ts`)

`default` (the `definePlugin` plugin) · `cloudflareTarget` / `createCloudflareDeployTarget` ·
`CLOUDFLARE_TARGET_NAME` / `CLOUDFLARE_NEEDS` / `CLOUDFLARE_NITRO_PRESET` /
`CLOUDFLARE_OUTPUT_DIR` / `CLOUDFLARE_API_HOST` / `CLOUDFLARE_API_TOKEN_ENV` /
`CLOUDFLARE_DEPLOY_URL_ENV` · `packageWorker` / `resolveDeployUrl` / `resolveProvisioning` ·
the EMIT seam (`bakeWorkerArtifact`, `workerStaticPathFor`, `writeCloudflareDeployManifest`,
`CLOUDFLARE_DEPLOY_MANIFEST`) · `CLOUDFLARE_TIERS` · the KV wiring (`CLOUDFLARE_CACHE_DRIVER`,
`kvMount`, `DEFAULT_KV_BINDING`) · the WASM guard (`assertNativeBinaryServable`,
`selectWasmFallbacks`, `wasmFallbackFor`, `NoWasmFallbackError`, `WASM_FALLBACKS`) · zone
analytics (`cloudflareTrafficIngest`, `isWorkersDevDomain`, `normalizeZoneRow`,
`adaptiveGroupToRow`, `ZONE_ANALYTICS_SECRET`, `ZONE_ANALYTICS_QUERY`, `CF_GRAPHQL_ENDPOINT`,
`CF_ZONE_ID_ENV`, `ZONE_ANALYTICS_LOOKBACK_DAYS`, `ZONE_ANALYTICS_ROW_LIMIT`) · the watch edge
(`createCloudflareWatchEdge`, `applyCloudflareAction`, `CLOUDFLARE_REVALIDATE_ROUTE`,
`CLOUDFLARE_WATCH_SECRETS`, `CLOUDFLARE_INVALIDATION_DRIVER`, `CLOUDFLARE_WATCH_KV_BINDING`,
`classifyWatchDiff`, `decideWatchAction`, `decideWatchActionFromClassification`,
`isRevalidate`, `isRebake`, `DEFAULT_STRUCTURAL_PATHS`) — plus the contract types
(`DeployTarget`, `DeployContext`, `DeployResult`, `DeployProvisioning`,
`NotProvisionedReason`, `TierMapping`, `CacheDriverChoice`, `HostResourceNeeds`,
`BuildArtifact`, `TrafficSummary`, `TrafficIngestAdapter`, `WorkerPackage`,
`WorkerPublishOutcome`, `BakedWorker`, …).

## Honest seams (reported, never silently faked)

- **EMIT is creds-free; PUBLISH is env-gated.** The Worker artifact tree is always really built
  to disk. The privileged `wrangler deploy` upload runs only when `CF_API_TOKEN` is present —
  the token is then resolved **by name** and handed to the `CLOUDFLARE_PUBLISH_HOOK` operator
  hook (whose `url=` line is the genuine live URL). Without the token, `publishWorker` returns
  a typed `NotProvisioned` outcome and **nothing touches `api.cloudflare.com`**.
- **The URL is never fabricated.** A `provisioned` URL comes only from a real publish, the
  exported `CLOUDFLARE_DEPLOY_URL`, or an addressable operator-configured host; a bare
  environment label is reported as `pending` (`publish-not-run` / `publish-failed`) — never the
  old `https://<label>.workers.dev` guess (NFR-006, Principle 11).
- **Live tests are cred-gated, green without creds** (`src/deploy-cf.live.test.ts` +
  `src/live-creds.ts`): the real-API leg skips cleanly on a creds-free checkout.
- **`TODO(M0)` socket adapter** (`src/index.ts`, `src/contract.ts`): the rich contract is
  mirrored locally and adapted onto `@ever-zero/plugin`'s loose placeholder (FR-019). **`TODO(M3)`**
  (`src/zone-analytics.ts`): centralise the host-analytics normaliser in `@ever-zero/runtime`.

## Boundaries (by design, not gaps)

- `0 promote` / `0 rollback` / `0 logs` (the `DeployTargetOps` verbs, spec
  `034-cli-ops-verbs`) live in `apps/cli`; this package ships the artifact (010 "Out of Scope").
- The deploy reads committed data + committed traffic only — never a production DB (FR-013);
  prebake travels with the repo and keeps working on `*.workers.dev` (FR-010).

## Develop

```bash
pnpm build       # tsc -p tsconfig.json → dist/
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run (co-located src/*.test.ts; live tests cred-gated)
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin`, `@ever-zero/kernel`, `@ever-zero/runtime`, `nitropack`,
`unstorage`.

## License

[Apache-2.0](../../../LICENSE).

### Versioned public files

Pass `createCloudflarePageEdge({ zoneId, token })` to [openPublicPage](../../../docs/specs/058-portable-web/page-cache.md). Supply a server-side function for `token` with cache purge permission for that zone. Only revisioned public files receive cache tags. Configure the matching cache rule, verify preview bypass and retry pending purges separately from publication.
