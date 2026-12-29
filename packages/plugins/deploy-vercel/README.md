# `@ever-zero/deploy-vercel`

> **The `DeployTarget` for Vercel: a Build Output API tree, the request pipeline on Fluid
> Compute, Tier-1 mapped to ISR / the data cache — via the Nitro `vercel` preset (FR-004,
> §15.3 b).** Spec: `docs/specs/010-deploy-targets/` (the data-repo watch edge traces to
> `docs/specs/031-remote-watch-deploy/`). License: Apache-2.0. Private/`restricted` publish.

Where an Ever Zero site runs is a **packaging concern, not an architectural one** (spec 010). This
plugin provides the `vercel` target behind the `DeployTargetRef` token — **exactly one target
wins per environment**, selected in `ever.yml` and resolved once at boot by `@ever-zero/kernel`
(Constitution Principle 8: swap it, never fork the core). It is scoped `apply: "deploy"`, so
develop/build always run on Node and never apply Vercel packaging (FR-008/FR-017).

## What ships here (IMPLEMENTED)

- **`VercelDeployTarget`** (`vercelTarget()`) — packages the committed `BuildArtifact` into a
  real `.vercel/output/` **Build Output API** tree (`emitBuildOutput`: `config.json` + `static/`
  + the render function). **Tier mapping** (`VERCEL_TIERS`, frozen): Tier-0 →
  `vercel-static-output`; Tier-1 → `vercel-isr` with the data cache; pipeline →
  `fluid-compute` (full Node, reused instances, low cold-start) (§37 Table 19).
- **Real in-package Nitro bake** (`bakeVercelBundle` / `target.bake()`) — invokes `nitropack`
  with the `vercel` preset (`NITRO_VERCEL_PRESET`) to build the Build Output tree including the
  compiled Fluid-Compute handler, creds-free; the privileged upload stays env-gated (below).
- **The shared deploy entrypoint** — `runVercelDeploy(ctx)` plus the sequential `deploy`
  lifecycle hook (§31 Listing 14): `0 deploy` and the console's `/deploy` flow through one code
  path (FR-012).
- **Guards** (`vercelGuards`, `assertPresetAllowed`, `assertKnownTarget`, `DeployGuardError`) —
  the Nitro `bun` preset on Vercel is a **hard error** ("use Vercel's own path", Appendix L.5,
  NFR-008), and the FR-013 invariant refuses any artifact not marked `builtFromRepoOnly`.
- **Least-privilege needs** — `VERCEL_NEEDS` (frozen): network `api.vercel.com`, secret
  **name** `VERCEL_TOKEN` (resolved via the secrets provider, never `ever.yml` — Principle 9),
  filesystem `.vercel/output` (FR-014/FR-020).
- **Optional analytics enrichment** (`vercelAnalyticsIngest`, `normalizeVercelPoint`) — host
  analytics normalised into the same in-repo traffic summary; on a missing token or unreachable
  API it returns **no rows, never throws** — the committed log stays the authority
  (FR-011/FR-021, NFR-010).
- **The data-repo watch edge** (spec 031) — `createVercelWatchEdge` / `applyVercelAction` plus
  the shared diff classifier (`classifyWatchDiff`, `decideWatchAction`, `isRevalidate`,
  `isRebake`): a data-repo push is lowered to revalidate / re-bake / re-render actions.

## Select it in `ever.yml`

```yaml
# ever.yml — verified shape (docs/specs/010-deploy-targets/quickstart.md)
deploy:
  target: vercel
  cache: { driver: fs }
  secrets: [VERCEL_TOKEN]    # NAME only — resolved via the secrets provider (FR-014)
```

The Bun preset is rejected on this target by the shared guard; Vercel's own build path is the
only legal one (Appendix L.5).

## Public API surface (named exports — all verified in `src/index.ts`)

`default` (the `definePlugin` plugin) · `runVercelDeploy` · `VercelDeployTarget` /
`vercelTarget` · `VERCEL_NEEDS` / `NITRO_VERCEL_PRESET` / `VERCEL_DEPLOY_URL_ENV` ·
`VERCEL_TIERS` / `isVercelStaticTier0` · the Build Output writer (`planBuildOutput`,
`writeBuildOutput`, `emitBuildOutput`, `staticPathFor`, `renderEntrySource`, `OUTPUT_DIR`,
`RENDER_FUNCTION`, `NITRO_VERCEL_HANDLER_EXPORT`, `DEFAULT_ISR_REVALIDATE_SECONDS`) · the bake
(`bakeVercelBundle`, `NITRO_VERCEL_BAKE_PRESET`, `VERCEL_FALLBACK_FUNCTION`,
`VERCEL_FUNCTION_ENTRY`) · guards (`assertPresetAllowed`, `assertNativeBinaryServable`,
`assertKnownTarget`, `vercelGuards`, `DeployGuardError`, `FIRST_PARTY_TARGETS`,
`VERCEL_TARGET`) · analytics (`vercelAnalyticsIngest`, `normalizeVercelPoint`,
`VERCEL_ANALYTICS_HOST`, `VERCEL_TOKEN_SECRET`) · the watch edge (`createVercelWatchEdge`,
`applyVercelAction`, `VERCEL_REVALIDATE_ROUTE`, `REVALIDATE_TOKEN_HEADER`,
`VERCEL_WATCH_SECRETS`, `VERCEL_INVALIDATION_DRIVER`, `classifyWatchDiff`, `decideWatchAction`,
`decideWatchActionFromClassification`, `isRevalidate`, `isRebake`,
`DEFAULT_STRUCTURAL_PATHS`) — plus the contract types (`DeployTargetContract`, `TierMapping`,
`CacheDriverChoice`, `DeployContext`, `DeployResult`, `DeployProvisioning`,
`NotProvisionedReason`, `BuildArtifact`, `TrafficSummary`, `TrafficIngestAdapter`,
`HostResourceNeeds`, `DeployGuards`, …).

## Honest seams (reported, never silently faked)

- **The upload is env-gated; the URL is never fabricated.** Emitting `.vercel/output/` is real
  and creds-free; the privileged upload (`vc deploy --prebuilt` / the deploy API) is the
  genuinely-deferred leg. Creds-free, `deploy()` returns a typed
  `provisioning: { status: "pending", reason: "upload-not-run" | "upload-failed" }`; a
  `provisioned` URL is reported **only** from the real post-upload `VERCEL_URL`
  (`VERCEL_DEPLOY_URL_ENV`) — no guessed `*.vercel.app` host, ever (NFR-006, Principle 11).
- **Live tests are cred-gated, green without creds.** `test/live/deploy.live.test.ts` hits the
  real `api.vercel.com` only when `VERCEL_TOKEN` is discoverable
  (`it.skipIf(!hasCred("VERCEL_TOKEN"))`); a fresh checkout skips them cleanly.
- **`TODO(M0)` socket adapter.** `DeployTargetRef` currently selects `@ever-zero/plugin`'s loose
  structural placeholder; the rich contract is mirrored locally in `src/contract.ts`
  (`DeployTargetContract`) and adapted at the `provides` seam (FR-019).
- **`TODO(CON-002)`** in `src/watch-edge.ts`: the Vercel Deploy-Hook budget (5/project on
  Hobby/Pro) constrains multi-environment watch setups.

## Boundaries (by design, not gaps)

- `0 promote` / `0 rollback` / `0 logs` (the `DeployTargetOps` verbs, spec
  `034-cli-ops-verbs`) live in `apps/cli`; this package ships the artifact (010 "Out of Scope").
- Cache **semantics** are the orthogonal `CacheProvider`; the target maps Tier-1 onto ISR / the
  data cache but only states a driver preference (NFR-003).
- The deploy reads committed data + committed traffic only — never a production DB (FR-013).

## Develop

```bash
pnpm build       # tsc -p tsconfig.json → dist/
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run (co-located src/*.test.ts + cred-gated test/live/)
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin`, `@ever-zero/runtime`, `nitropack`.

## License

[Apache-2.0](../../../LICENSE).

### Static document sites

Use `stageStaticDocuments(files, approvedPaths, newDirectory)` for the [public file table](../../../docs/specs/058-portable-web/static-files.md) from TypeScript or Rust. The directory must be new. The build contains public HTML, JSON and Markdown, explicit media types and no functions. Application deployments use the existing render and revalidation path with Node.js 26 functions.

### Versioned public files

Pass `createVercelPageEdge(60)` to [openPublicPage](../../../docs/specs/058-portable-web/page-cache.md). The optional binding emits project cache headers for revisioned files and purges the single page tag through the Functions SDK. The SDK is installed as `vercel-functions-sdk` to keep its major version separate from the storage driver's peer range. Run the publisher inside a function with a purge context. Retry a pending purge inside that same project.
