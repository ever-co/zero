# Tasks: Deploy targets (Nitro presets)

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: the **DeployTarget** capability — the typed, vendor-free socket in `@ever-zero/core` (`packages/core/src/providers/deploy-target.ts`), the three first-party plugins `@ever-zero/deploy-node` / `@ever-zero/deploy-vercel` / `@ever-zero/deploy-cloudflare` (`packages/plugins/deploy-*`), the Bun/Deno **presets** reached without a dedicated package, and the deploy-side runtime seam (`packages/runtime/src/deploy/`) that hands the `BuildArtifact` to a target. Out of scope (other features): the kernel/registry/lifecycle bus (`001-plugin-kernel`), the CacheProvider's internal driver design (§10), the runtime prebaker itself, the managed ever.co target, a `deploy-docker` package, and the promote/rollback/alias/inspect/logs/env CLI verbs (§N.2, §44). This feature only *consumes* the kernel's `DeployTargetRef`/`deploy`-hook seam and *ships* the artifact.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish. Packages under `packages/plugins/*` extend `../../../tsconfig.base.json` (three levels up); `packages/core` and `packages/runtime` extend `../../tsconfig.base.json`.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green.
>
> ---
>
> **AS-SHIPPED ALIGNMENT (drift corrected; all original task text preserved below — additive only).**
> The implementation landed with two structural differences from the paths sketched in this file; the
> tasks are kept verbatim for traceability and marked `[x]`/`[~]` against the real code. Read the
> following remapping when a task names a path:
> - **Socket location:** the vendor-free `DeployTargetRef` token + structural `DeployTarget`
>   placeholder ship in **`@ever-zero/plugin`** (`packages/plugin/src/tokens.ts` + `capabilities.ts`),
>   not `packages/core/src/providers/deploy-target.ts`. The rich contract is **mirrored per plugin**
>   (`deploy-node/src/deploy-target.ts`, `deploy-vercel/src/contract.ts` as `DeployTargetContract`,
>   `deploy-cloudflare/src/contract.ts` as `DeployTarget`) with a `toSocket(...)` adapter + `TODO(M0)`.
>   Wherever a task says "`packages/core/src/providers/deploy-target.ts`", read "`@ever-zero/plugin` socket
>   + the per-plugin contract mirror".
> - **Test layout:** tests are **co-located** as `src/*.test.ts` (e.g. `deploy-node/src/target.test.ts`),
>   not a `test/` subdir. Wherever a task says "`packages/plugins/<pkg>/test/<x>.test.ts`", read
>   "`packages/plugins/<pkg>/src/<x>.test.ts`" (or the nearest equivalent co-located test).
> - **Runtime deploy seam:** there is no `packages/runtime/src/deploy/` directory; `BuildArtifact`
>   lives in the plugin contract mirrors and host-analytics normalisation is local per plugin
>   (`normalizeVercelPoint`, `normalizeZoneRow`) with a `TODO(M3)` to centralise in `@ever-zero/runtime`.
> - **Dependencies:** `nitropack ^2.x` (not v3); cloudflare preset constant `cloudflare-module`.
> See new tasks **T058–T064** at the end for the newly-documented seams (none removed).

---

## As-shipped task status (legend: [x] done · [~] partial / done-differently · [ ] open)

Status recorded against the reviewed code (docs-only pass; no task removed, no task text changed):

| Task | Status | Evidence / note |
|---|---|---|
| T001 | [~] | Socket shipped in `@ever-zero/plugin` (`tokens.ts` `DeployTargetRef='ever.deploy'` + `capabilities.ts` placeholder), not `@ever-zero/core`. No vendor dep on the socket. TODO(M0) to migrate. |
| T002–T004 | [~] | Three plugin `package.json` exist (`@ever-zero/deploy-{node,vercel,cloudflare}`, type module, exports, vitest). Deviations: `nitropack ^2.x` not v3; **no `ever` manifest field** with `provides`/`needs` (declared as code constants instead) — see new **T058**. |
| T005–T006 | [~] | tsconfig + vitest wiring present (`build`/`typecheck`/`test` scripts). Tests co-located in `src/`, not `test/`. |
| T007–T009 | [x] | Real modules shipped (flat `src/` layout): node `{index,target,cache,guard,deploy-target,presets/*}`, vercel `{index,target,build-output,tiers,analytics,guard,contract}`, cloudflare `{index,target,tiers,cache-kv,zone-analytics,wasm-fallback,contract}`. |
| T010 | [~] | No `packages/runtime/src/deploy/` seam; `BuildArtifact` lives in plugin contracts; normaliser is local per plugin with TODO(M3). See new **T059**. |
| T011 | [~] | Fixtures embedded in co-located tests rather than a shared `test/fixtures/` dir. |
| T012 | [~] | Socket contract exercised via `index.test.ts` / `units.test.ts`; rich-contract conformance via the per-plugin mirrors + `satisfies`. Negative `@ts-expect-error` socket fixture is a follow-up (new **T060**). |
| T013 | [x] | `deploy-node/src/target.test.ts` — node tiers + standalone server descriptor. |
| T014 | [x] | `deploy-vercel/src/{units,index}.test.ts` — `VERCEL_TIERS`. |
| T015 | [x] | `deploy-vercel/src/{deploy,units}.test.ts` — `.vercel/output/{config.json,static/,functions/}` via `build-output.ts`. |
| T016 | [x] | `deploy-cloudflare/src/deploy-cloudflare.test.ts` — `CLOUDFLARE_TIERS` + Worker package + KV. |
| T017 | [x] | `deploy-node/src/presets.test.ts` — bun/deno presets reachable; no `deploy-bun`/`deploy-deno`. |
| T018 | [x] | `deploy-vercel/src/{units,deploy}.test.ts` + `guard.ts` — bun-on-vercel hard error. |
| T019 | [x] | `deploy-cloudflare/src/deploy-cloudflare.test.ts` + `wasm-fallback.ts` — WASM select / `NoWasmFallbackError`. |
| T020 | [x] | `zone-analytics.ts` `isWorkersDevDomain` fallback + `requiresCustomDomain:true`; covered by cloudflare tests. |
| T021 | [~] | Normalisation tested locally per plugin (`normalizeVercelPoint`/`normalizeZoneRow`); the runtime `traffic-normalize` module is deferred (TODO M3, new **T059**). |
| T022 | [x] | `deploy-node` `assertKnownTarget` + `FIRST_PARTY_TARGETS` friendly "no/unknown target" error. |
| T023 | [x] | `deploy-vercel` resolves `VERCEL_TOKEN` by name via `ctx.secrets.resolve`; never from ever.yml. |
| T024 | [x] | `builtFromRepoOnly` guard in every target refuses a non-repo-only artifact (no DB handle). |
| T025 | [~] | Determinism enforced as invariants (unique static paths, frozen mappings, shared projection); standalone parameterised cross-target golden-snapshot harness is a follow-up (new **T061**). |
| T026 | [~] | Shared ship-only entrypoint shipped (`runDeploy`/`runVercelDeploy` + `deploy` CommandPoint); a dedicated e2e file across both surfaces is partial. |
| T027 | [~] | Real interfaces shipped in the per-plugin mirrors (rich `DeployTarget`/`TierMapping`/`DeployContext`/…); the `@ever-zero/core` re-export is the M0 target. |
| T028–T031 | [x] | `deploy-node` target + cache + presets + plugin entry (`definePlugin`, `provides`, `deploy` hook, `apply:"deploy"`, `runDeploy`). |
| T032–T036 | [x] | `deploy-vercel` tiers + `build-output.ts` (Build Output API writer) + `guard.ts` + `analytics.ts` + plugin entry. |
| T037–T041 | [x] | `deploy-cloudflare` tiers + `cache-kv.ts` + `wasm-fallback.ts` + `zone-analytics.ts` + `target.ts` (`packageWorker`) + plugin entry. |
| T042–T043 | [~] | `BuildArtifact` in plugin contracts (not `runtime/src/deploy/artifact.ts`); host-analytics normaliser local per plugin (TODO M3). New **T059** tracks centralisation. |
| T044 | [~] | All targets route through the prebaked Tier-0 + shared projection; the explicit cross-target convergence test is the T061 follow-up. |
| T045 | [ ] | Schema-driven `ever.yml` `deploy:` validation not yet wired; equivalent rules enforced in `guard.ts`/`wasm-fallback.ts`. (Original task remains open.) |
| T046–T048 | [x] | `deploy` hook tap (sequential) + `DeployTargetRef` provide ("one wins") + single shared entrypoint for `0 deploy` / `/deploy` (`source` field). |
| T049 | [x] | Three plugins resolve from the pnpm workspace; `packages/plugins` has no `deploy-bun`/`deploy-deno`. |
| T050 | [ ] | Per-package READMEs not yet authored. |
| T051–T054 | [~] | develop-on-node / switch-target / cache-portability / stable-url behaviors hold in code; some as dedicated tests, others as invariants — see new **T062**. |
| T055 | [~] | No-vendor posture holds (socket imports no vendor SDK); a dedicated `no-vendor.test.ts` is a follow-up (new **T060**). |
| T056 | [ ] | Negative-type CI hook (`@ts-expect-error` lock) not yet added (new **T060**). |
| T057 | [x] | `[NEEDS CLARIFICATION]` items recorded at decision sites (research "Open clarifications"). |

> New tasks T058–T064 (added this pass) capture the genuinely-new seams + follow-ups. No task was deleted.

## Phase A — Setup (package.json, tsconfig, deps, scaffolding)

- **T001** `[~ as-shipped]` Add the core-owned provider socket scaffolding in `@ever-zero/core` — create stub files at `packages/core/src/providers/deploy-target.ts` (re-exporting the `DeployTarget` interface + `DeployTargetRef` token shape from `contracts/deploy-target.ts`, each a typed stub) and wire a `deploy-target` re-export line into `packages/core/src/index.ts` so `DeployTargetRef` is importable. The core carries NO vendor dependency — assert no Vercel/Cloudflare/Nitro SDK appears in `packages/core/package.json` (NFR-007, §65.3 Listing 15).

- **T002** [P] Create the `@ever-zero/deploy-node` package manifest at `packages/plugins/deploy-node/package.json` — name `@ever-zero/deploy-node`, `type: module`, `exports` → `./src/index.ts`; deps `nitropack` (v3) + `unstorage`; `@ever-zero/core` + `@ever-zero/plugin` + `@ever-zero/kernel` as workspace/type deps only; `vitest` devDep; `ever` manifest field declaring `provides: [DeployTargetRef]` and least-privilege `needs` (`filesystem`; optional redis `network` host) (FR-003, FR-006, FR-014, data-model `HostResourceNeeds`).

- **T003** [P] Create the `@ever-zero/deploy-vercel` package manifest at `packages/plugins/deploy-vercel/package.json` — name `@ever-zero/deploy-vercel`, `type: module`, `exports` → `./src/index.ts`; deps for the Vercel Build Output API tooling (Ref 23) + `nitropack` v3; `@ever-zero/core`/`@ever-zero/plugin`/`@ever-zero/kernel` workspace/type deps; `vitest` devDep; `ever` manifest `provides: [DeployTargetRef]`, `needs: { network: ["api.vercel.com"], secrets: ["VERCEL_TOKEN"], filesystem: [".vercel/output"] }` (FR-003, FR-004, FR-014).

- **T004** [P] Create the `@ever-zero/deploy-cloudflare` package manifest at `packages/plugins/deploy-cloudflare/package.json` — name `@ever-zero/deploy-cloudflare`, `type: module`, `exports` → `./src/index.ts`; deps for the OpenNext/Workers + Wrangler-class tooling + KV (Refs 11/22) + `unstorage` (CF-KV driver) + `nitropack` v3; `@ever-zero/core`/`@ever-zero/plugin`/`@ever-zero/kernel` workspace/type deps; `vitest` devDep; `ever` manifest `provides: [DeployTargetRef]`, `needs: { network: ["api.cloudflare.com"], secrets: ["CF_API_TOKEN","CF_ZONE_ANALYTICS_TOKEN"], filesystem: [...] }` (FR-003, FR-005, FR-011, FR-014).

- **T005** [P] Add `packages/plugins/deploy-node/tsconfig.json`, `packages/plugins/deploy-vercel/tsconfig.json`, and `packages/plugins/deploy-cloudflare/tsconfig.json` — each extends `../../../tsconfig.base.json` with `strict: true` and project references to `../../core` and `../../plugin` (types only), so the plugins import the `DeployTarget` socket as a type and carry no vendor edge into core (NFR-007, D8 of `001-plugin-kernel`).

- **T006** [P] Add `vitest.config.ts` to each of `packages/plugins/deploy-node/`, `packages/plugins/deploy-vercel/`, `packages/plugins/deploy-cloudflare/` wiring Vitest over each package's `test/` directory, plus a `packages/runtime/vitest.config.ts` entry covering `src/deploy/` (and a shared `tsc --noEmit` typecheck script per package).

- **T007** [P] Add the empty source-tree scaffolding for `@ever-zero/deploy-node` — stub files (each `throw new Error('not implemented')` / typed `{}`) at `packages/plugins/deploy-node/src/index.ts`, `target.ts`, `cache.ts`, `presets/node.ts`, `presets/bun.ts`, `presets/deno.ts` so imports resolve while tests are written red (plan Project Structure).

- **T008** [P] Add the empty source-tree scaffolding for `@ever-zero/deploy-vercel` — stub files at `packages/plugins/deploy-vercel/src/index.ts`, `target.ts`, `build-output.ts`, `tiers.ts`, `analytics.ts`, `guard.ts` (plan Project Structure).

- **T009** [P] Add the empty source-tree scaffolding for `@ever-zero/deploy-cloudflare` — stub files at `packages/plugins/deploy-cloudflare/src/index.ts`, `target.ts`, `tiers.ts`, `cache-kv.ts`, `zone-analytics.ts`, `wasm-fallback.ts` (plan Project Structure).

- **T010** [P] Add the runtime deploy-seam scaffolding in `@ever-zero/runtime` — stub files at `packages/runtime/src/deploy/artifact.ts` (the `BuildArtifact` contract) and `packages/runtime/src/deploy/traffic-normalize.ts` (host-analytics → in-repo `TrafficSummary` normaliser), each a typed stub. Prebake/traffic ownership stays in the runtime; targets only READ the artifact (§8.1, §N.2, FR-010).

- **T011** Add the shared cross-target test fixtures under `packages/plugins/deploy-node/test/fixtures/` (re-exported by sibling plugins via relative import or a tiny `@ever-zero/deploy-fixtures` workspace stub) — a committed mini data repo + `.ever/` `TrafficSummary` fixture, a prebuilt `BuildArtifact` fixture with a fixed `(dataVersion, trafficVersion)` and two `tier0Routes`, and `ever.yml` selection fixtures for each of `node` / `vercel` / `cloudflare` / `runtime: bun` / the illegal `bun@vercel` combo. Depends on T001 (socket types) + T010 (`BuildArtifact` stub) being import-resolvable.

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### Core socket contract tests

- **T012** [P] Write `packages/core/test/deploy-target.contract.test.ts` — assert the `DeployTarget` interface shape from `contracts/deploy-target.ts` (`name`/`tiers`/`cacheDriver`/`needs`/optional `trafficIngest`/`deploy(ctx): Promise<DeployResult>`) type-checks against a minimal in-test implementation, and that `DeployTargetRef` is a `ProviderRef<DeployTarget>` token resolvable "exactly one wins"; a **negative** `// @ts-expect-error` fixture proves a target missing `deploy()` or with a wrong-kind `tier0` fails `tsc --noEmit` (FR-001, FR-002, data-model "Provider socket", NFR-007). Must fail (stub).

### Tier-mapping unit tests

- **T013** [P] Write `packages/plugins/deploy-node/test/target.test.ts` — the node target's `tiers` is `{ tier0:'node-static-dir', tier1:'redis'|'disk', pipeline:'long-running-process' }` and `cacheDriver` ∈ `{fs,redis}`; `deploy(ctx)` produces a standalone long-running web-standard server descriptor runnable behind any reverse proxy, Tier-0 from the static dir, Tier-1 from Redis/disk (FR-006, acceptance #4, data-model TierMapping table, §37 Table 19). Must fail.

- **T014** [P] Write `packages/plugins/deploy-vercel/test/tiers.test.ts` — the vercel target's `tiers` is `{ tier0:'vercel-static-output', tier1:{kind:'vercel-isr',usesDataCache:true}, pipeline:'fluid-compute' }`; prebaked Tier-0 routes map to static output and Tier-1 maps to ISR / the data cache (FR-004, acceptance #2, data-model TierMapping table, §15.3 b, Ref 23). Must fail.

- **T015** [P] Write `packages/plugins/deploy-vercel/test/build-output.test.ts` — `deploy(ctx)` emits a Build Output API bundle whose layout is `.vercel/output/{config.json, static/, functions/}`, the prebaked Tier-0 `BuildArtifact.tier0Routes` land under `static/`, and the request pipeline is declared on Fluid Compute (FR-004, acceptance #2, Ref 23, quickstart §3). Must fail.

- **T016** [P] Write `packages/plugins/deploy-cloudflare/test/tiers.test.ts` — the cloudflare target's `tiers` is `{ tier0:'cf-static-assets', tier1:{kind:'cf-workers-kv',holdsSemanticCache:true}, pipeline:'cf-worker' }`; the app packages as a Worker, Tier-0 serves from Static Assets, Tier-1 + the semantic cache live in Workers KV via the `cf-kv` unstorage driver (FR-005, acceptance #3, data-model TierMapping table, §15.3 c, Refs 11/22). Must fail.

### Preset tests (Bun/Deno reachable without a package)

- **T017** [P] Write `packages/plugins/deploy-node/test/presets.test.ts` — selecting `runtime: bun` / `deno-server` / `deno-deploy` resolves a `DeployPreset` packaged via the corresponding stock Nitro preset *inside* `deploy-node`, and **no** `deploy-bun` / `deploy-deno` package is required (assert `packages/plugins` contains no `deploy-bun`/`deploy-deno`); the default preset is `node-server` (FR-007, acceptance #7, data-model `DeployPreset`, quickstart §5, §72.6). Must fail.

### Guard tests (must fail loudly)

- **T018** [P] Write `packages/plugins/deploy-vercel/test/guard.test.ts` — `assertPresetAllowed('vercel','bun')` throws a clear hard error ("use Vercel's own path"); `assertPresetAllowed('vercel','node-server')` passes (NFR-008, acceptance edge "Vercel + Bun", contract `DeployGuards`, Appendix L.5, quickstart §8). Must fail.

- **T019** [P] Write `packages/plugins/deploy-cloudflare/test/wasm-fallback.test.ts` — `assertNativeBinaryServable('cloudflare', dep)` selects the WASM build of a NAPI-only dependency for the Workers runtime and never fails the deploy by attempting to load a native binary on Workers; a NAPI-only dep with **no** WASM fallback throws a clear error (NFR-008, acceptance edge "Native-binary on edge/Workers", contract `DeployGuards`, Appendix L.5). Must fail.

### Traffic / prebake portability tests

- **T020** [P] Write `packages/plugins/deploy-cloudflare/test/zone-analytics.test.ts` — the `TrafficIngestAdapter` with `hostSource:'cf-zone-analytics'` has `requiresCustomDomain: true`; on a `*.workers.dev` deploy (no custom domain / token) it falls back to the in-repo committed log and prebake still works; with a custom domain + `CF_ZONE_ANALYTICS_TOKEN` it `ingest()`s and normalises into the SAME `TrafficSummary` shape (FR-011, acceptance #6, edge case `*.workers.dev`, §8.1, §15.3 c, data-model `TrafficIngestAdapter`). Must fail.

- **T021** [P] Write `packages/runtime/test/deploy/traffic-normalize.test.ts` — `traffic-normalize.ts` maps a host analytics payload (Vercel / CF) into the in-repo `TrafficSummary["routes"][number]` shape, leaving `source:'in-repo-log'` as the default authority; the runtime owns the merge + prebake decision, the target never does (FR-010, FR-011, §8.1, data-model "Traffic"). Must fail.

### No-target & secrets behavioral tests

- **T022** [P] Write `packages/plugins/deploy-node/test/no-target.test.ts` (or a shared deploy-entrypoint test) — deploying with `ever.yml` selecting **no** target reports "no deploy target configured" and **names** the first-party targets `node`, `vercel`, `cloudflare`, rather than failing silently (FR-002, acceptance #1, contract `deploy-cli-surface.md` row 1, quickstart §1). Must fail.

- **T023** [P] Write `packages/plugins/deploy-vercel/test/secrets.test.ts` — a host token (`VERCEL_TOKEN`) is referenced **by name** in `DeployContext.secrets.resolve(name)` and resolved through the secrets provider; no secret **value** is ever read from the `ever.yml` selection block, and a literal secret value in `ever.yml` is rejected (FR-014, NFR-005, acceptance #9, Principle 9, config schema `secrets` pattern). Must fail.

### Reproducibility (no DB at build) test

- **T024** [P] Write `packages/plugins/deploy-node/test/no-db-at-build.test.ts` — `deploy(ctx)` consumes only `ctx.artifact` (whose `builtFromRepoOnly: true`) + `ctx.traffic` (the committed summary) and MUST NOT open any production-DB handle at deploy time; assert the deploy path exposes no DB connector and the artifact's `dataVersion`/`trafficVersion` provenance is preserved (FR-013, Principle 4, §8.1 "No build-to-database coupling", data-model `BuildArtifact`). Must fail.

### Cross-target determinism harness (integration)

- **T025** Write `packages/plugins/deploy-node/test/cross-target-determinism.test.ts` — the parameterised golden-snapshot harness: for a fixed `(intent, data-version, seed)` from the T011 fixtures, deploy the same `BuildArtifact` to `node` and `cloudflare` (and `vercel`) and assert the **projected response content is byte-identical** across targets, treating store/serve mechanics (ISR/KV/disk) as out-of-band (FR-009, NFR-002, acceptance #5, Principle 3, quickstart §6, plan Complexity "Determinism across heterogeneous caches"). Depends on T011 fixtures + T012–T024 existing red.

### End-to-end deploy-surface integration test

- **T026** Write `packages/plugins/deploy-node/test/deploy-entrypoint.e2e.test.ts` exercising the shared ship-only deploy entrypoint against `contracts/deploy-cli-surface.md` — `0 deploy` (`source:'cli'`) and `/deploy` (`source:'console'`) both resolve the single `DeployTargetRef`, package the `BuildArtifact`, map tiers, ship, and return a `DeployResult { url, target, tierMapping }` with a stable crawlable URL; both paths run the **same** code (no second path), switching `deploy.target` requires no data/protocol/kit change (FR-012, NFR-006, acceptance #5/#8, "Switching targets" edge, quickstart §9). Depends on T011 + T013–T025 existing red.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

### `@ever-zero/core` socket (no vendor dependency — implement first)

- **T027** Implement the `DeployTarget` socket in `packages/core/src/providers/deploy-target.ts` — the real `DeployTarget` / `TierMapping` / `CacheDriverChoice` / `DeployPreset` / `HostResourceNeeds` / `BuildArtifact` / `TrafficSummary` / `TrafficIngestAdapter` / `DeployContext` / `DeployResult` / `DeployGuards` interfaces and the `DeployTargetRef: ProviderRef<DeployTarget>` token, mirroring `contracts/deploy-target.ts` exactly; re-export the token from `packages/core/src/index.ts`. Makes T012 green. No vendor import (NFR-007).

### `@ever-zero/deploy-node` (standalone server + Bun/Deno presets)

- **T028** Implement the node tier mapping + target object in `packages/plugins/deploy-node/src/target.ts` — `name:'node'`, `tiers:{ tier0:'node-static-dir', tier1:'redis'|'disk', pipeline:'long-running-process' }`, `needs` (fs + optional redis host), and a `deploy(ctx)` that maps the build output onto the Nitro `node-server` preset producing a standalone long-running web-standard h3 server (FR-006, §37 Table 19, §15.3 d). Makes T013 green. Depends on T027.

- **T029** [P] Implement the cache-driver wiring in `packages/plugins/deploy-node/src/cache.ts` — select the unstorage `fs` (disk) / `redis` driver per deploy via the orthogonal `CacheProvider` handle; the target picks the driver but does NOT own cache semantics (NFR-003, §72.6, §10). Depends on T027.

- **T030** [P] Implement the Nitro preset selectors in `packages/plugins/deploy-node/src/presets/node.ts`, `presets/bun.ts`, `presets/deno.ts` — map a `DeployPreset` (`node-server` default, `bun`, `deno-server`, `deno-deploy`) onto the stock Nitro preset config, surfaced *inside* `deploy-node` with no separate package (FR-007, §72.6, Appendix L.5). Makes T017 green. Depends on T027.

- **T031** Implement the `@ever-zero/deploy-node` plugin entry in `packages/plugins/deploy-node/src/index.ts` — `definePlugin` that `provides: [{ ref: DeployTargetRef, impl }]` and taps the `deploy` hook (kind: sequential), wiring `target.ts` + `cache.ts` + `presets/*`; also house the shared ship-only deploy entrypoint and the "no target configured → name node/vercel/cloudflare" friendly report (FR-002, FR-012, acceptance #1, contract `deploy-cli-surface.md`). Makes T022 green. Depends on T028–T030.

### `@ever-zero/deploy-vercel` (Build Output API + Fluid Compute + ISR)

- **T032** [P] Implement the vercel tier mapping in `packages/plugins/deploy-vercel/src/tiers.ts` — `tier0:'vercel-static-output'`, `tier1:{kind:'vercel-isr',usesDataCache:true}`, `pipeline:'fluid-compute'` (FR-004, §15.3 b, §37 Table 19). Makes T014 green. Depends on T027.

- **T033** Implement the Build Output API writer in `packages/plugins/deploy-vercel/src/build-output.ts` — write `.vercel/output/{config.json, static/, functions/}`, place prebaked Tier-0 `BuildArtifact.tier0Routes` as static output, declare the request pipeline on Fluid Compute, map Tier-1 → ISR / data cache (FR-004, Ref 23, quickstart §3). Makes T015 green. Depends on T027, T032.

- **T034** [P] Implement the preset/incompatibility guard in `packages/plugins/deploy-vercel/src/guard.ts` — `assertPresetAllowed('vercel', preset)` throws a clear hard error on the `bun` preset ("use Vercel's own path") and on an unknown/ambiguous target token (NFR-008, contract `DeployGuards`, Appendix L.5). Makes T018 green. Depends on T027.

- **T035** [P] Implement the optional Vercel-analytics ingest in `packages/plugins/deploy-vercel/src/analytics.ts` — a `TrafficIngestAdapter { hostSource:'vercel-analytics' }` that normalises into the in-repo `TrafficSummary` shape via the runtime normaliser, the in-repo log remaining the default (FR-011, §8.1). Depends on T027, T044 (normaliser).

- **T036** Implement the `@ever-zero/deploy-vercel` plugin entry in `packages/plugins/deploy-vercel/src/target.ts` + `src/index.ts` — `name:'vercel'`, `tiers` from `tiers.ts`, `needs` (api.vercel.com + `VERCEL_TOKEN` by name + fs), optional `trafficIngest`, and a `deploy(ctx)` that runs the guard then the build-output writer; `definePlugin` provides `DeployTargetRef` and taps the `deploy` hook. Makes T023 green. Depends on T032–T035.

### `@ever-zero/deploy-cloudflare` (Workers + Static Assets + KV)

- **T037** [P] Implement the cloudflare tier mapping in `packages/plugins/deploy-cloudflare/src/tiers.ts` — `tier0:'cf-static-assets'`, `tier1:{kind:'cf-workers-kv',holdsSemanticCache:true}`, `pipeline:'cf-worker'` (FR-005, §15.3 c, §37 Table 19). Makes T016 green. Depends on T027.

- **T038** [P] Implement the Workers-KV cache wiring in `packages/plugins/deploy-cloudflare/src/cache-kv.ts` — the unstorage `cf-kv` driver holding Tier-1 + the semantic cache (FR-005, NFR-003, §72.6, Ref 22). Depends on T027.

- **T039** [P] Implement the WASM-fallback selector in `packages/plugins/deploy-cloudflare/src/wasm-fallback.ts` — `assertNativeBinaryServable('cloudflare', dep)` selecting the WASM build of any NAPI-only dependency for the Workers runtime, and throwing a clear error when no WASM fallback exists (NFR-008, contract `DeployGuards`, Appendix L.5). Makes T019 green. Depends on T027.

- **T040** [P] Implement the zone-analytics ingest in `packages/plugins/deploy-cloudflare/src/zone-analytics.ts` — a `TrafficIngestAdapter { hostSource:'cf-zone-analytics', requiresCustomDomain:true }` that ingests CF zone analytics at deploy on a custom domain (+ `CF_ZONE_ANALYTICS_TOKEN`) and normalises into the in-repo `TrafficSummary`, and **falls back to the in-repo committed log** on `*.workers.dev` so prebake keeps working (FR-011, edge case `*.workers.dev`, §8.1, §15.3 c). Makes T020 green. Depends on T027, T044 (normaliser).

- **T041** Implement the `@ever-zero/deploy-cloudflare` plugin entry in `packages/plugins/deploy-cloudflare/src/target.ts` + `src/index.ts` — `name:'cloudflare'`, packages the app as a Worker (OpenNext/Workers approach), `needs` (api.cloudflare.com + `CF_API_TOKEN`/`CF_ZONE_ANALYTICS_TOKEN` by name + fs), `tiers` + `cache-kv` + `trafficIngest`, and a `deploy(ctx)` that runs the WASM-fallback guard then packages the Worker; `definePlugin` provides `DeployTargetRef` and taps the `deploy` hook (FR-005, Refs 11/22). Depends on T037–T040.

### Runtime deploy seam

- **T042** Implement the `BuildArtifact` contract in `packages/runtime/src/deploy/artifact.ts` — the deployable snapshot (`tier0Routes`, `runtimeBundleRef`, `dataVersion`, `trafficVersion`, `builtFromRepoOnly: true`) produced by the build/prebaker from committed data + traffic only; consumed read-only by every target (FR-013, §N.2, data-model `BuildArtifact`). Makes T024's artifact assertions resolvable. Depends on T027.

- **T043** Implement the host-analytics normaliser in `packages/runtime/src/deploy/traffic-normalize.ts` — map a Vercel/CF analytics payload into the in-repo `TrafficSummary["routes"][number]` shape; the runtime owns the merge + prebake decision and `source:'in-repo-log'` stays the default authority (FR-010, FR-011, §8.1). Makes T021 green; consumed by T035/T040. Depends on T027.

### Determinism + entrypoint convergence

- **T044** Implement the cross-target determinism guarantee at the projection seam consumed by `deploy()` — ensure every target's `deploy(ctx)` serves the same `(intent, data-version, seed)` projection content regardless of Tier-1 store, by routing all targets through the artifact's prebaked Tier-0 + the same projection path (no host primitive may alter content) (FR-009, NFR-002, Principle 3). Touches `packages/plugins/deploy-node/src/target.ts`, `deploy-vercel/src/build-output.ts`, `deploy-cloudflare/src/target.ts`. Makes T025 green. Depends on T031, T036, T041.

---

## Phase D — Integration (wire into kernel/runtime/CLI/host)

- **T045** Wire the deploy selection schema into config validation — load `docs/specs/010-deploy-targets/contracts/deploy-target.config.schema.json` (or a bundled copy) and validate the `ever.yml` `deploy:` block before resolution: required `target`, enum `runtime`/`cache.driver`, `secrets` names matching `^[A-Z][A-Z0-9_]*$`, and the `allOf` guard rejecting `runtime: bun` on `target: vercel` (FR-002, FR-007, FR-014, NFR-008, config schema). Touches the deploy selection reader (shared entrypoint in `packages/plugins/deploy-node/src/index.ts`) and validates against the schema.

- **T046** Wire the `deploy` lifecycle hook so the kernel resolves `DeployTargetRef` "exactly one wins" and invokes the resolved target's `deploy(ctx)` sequentially, threading the least-privilege `HostResourceNeeds` grant and the secrets-by-name resolver into `DeployContext` (FR-002, FR-012, FR-014, NFR-005, §31 Listing 14). Touches each plugin's `src/index.ts` `deploy`-hook registration and the shared entrypoint; consumes the `001-plugin-kernel` registry/grants seam (no kernel code here).

- **T047** Wire the runtime → target artifact hand-off so `0 build` produces the `BuildArtifact` (`packages/runtime/src/deploy/artifact.ts`) and the deploy step consumes it read-only, with the prebaked Tier-0 hot set traveling with the repo and identical on every target; the target never re-runs the prebake decision (FR-010, FR-013, §8.1, §N.2). Touches `packages/runtime/src/deploy/artifact.ts` consumers in each `deploy-*/src/target.ts`.

- **T048** Wire both deploy surfaces to the single entrypoint so `0 deploy` (`source:'cli'`) and the Ink console `/deploy` (`source:'console'`) call the same ship-only code path with no drift, returning the `DeployResult` and printing the stable host URL (FR-012, NFR-006, contract `deploy-cli-surface.md`). Touches `packages/plugins/deploy-node/src/index.ts` (shared entrypoint export) — promote/rollback/alias/inspect/logs/env stay out of scope.

- **T049** Add the workspace wiring so all three plugins + the runtime deploy seam build and test from the repo root — register `packages/plugins/deploy-node`, `deploy-vercel`, `deploy-cloudflare` in the root workspace config and the Turborepo/build pipeline (`build`, `test`, `typecheck`), confirming `@ever-zero/deploy-node`/`-vercel`/`-cloudflare` resolve from the workspace and `packages/plugins` contains **no** `deploy-bun`/`deploy-deno` (FR-007, quickstart §0/§5/"Done when"). Touches root `package.json` / `pnpm-workspace.yaml` / `turbo.json`.

---

## Phase E — Polish (docs, perf, edge cases, eval hooks)

- **T050** [P] Author `packages/plugins/deploy-node/README.md`, `deploy-vercel/README.md`, and `deploy-cloudflare/README.md` from `quickstart.md` — the per-target tier/cache mapping, the secrets-by-name selection, the Bun/Deno preset note (no extra package), and the verification walkthrough (acceptance #1–#9). Docs-only.

- **T051** [P] Add the "develop on Node, ship on any" assertion in `packages/plugins/deploy-node/test/develop-on-node.test.ts` — local dev + `0 build` run on Node regardless of the selected target's ship runtime; only the deploy step applies target-specific packaging (FR-008, acceptance #8, Appendix L.5, quickstart §0). Edge case.

- **T052** [P] Add the switching-targets edge-case test in `packages/plugins/deploy-node/test/switch-target.test.ts` — changing only `deploy.target` in `ever.yml` requires NO change to data/protocol/kit and does NOT forfeit traffic-aware prebake or the self-improvement loop (those travel with the repo); the diff is reviewable + reversible (FR-010, spec "Switching targets", Principle 10, quickstart §9). Edge case.

- **T053** [P] Add the cache-portability assertion in `packages/plugins/deploy-node/test/cache-portability.test.ts` — swapping the deploy target does NOT change cache semantics; the two-layer exact+semantic cache is portable across `memory`/`fs`/`redis`/`cf-kv` drivers, the driver being an orthogonal per-deploy choice (NFR-003, §72.6, §10). Edge case.

- **T054** [P] Add the URL-contract assertion in `packages/plugins/deploy-cloudflare/test/stable-urls.test.ts` — every target's `DeployResult.url` preserves addressable, shareable, crawlable URLs and indexable HTML projection; no target may degrade the URL contract (NFR-006, Principle 11). Edge case.

- **T055** [P] Add the no-vendor-in-core audit — a `packages/core/test/no-vendor.test.ts` (or lint rule) asserting `@ever-zero/core` imports no Vercel / Cloudflare / Wrangler / Nitro / unstorage package, so the `DeployTarget` socket carries zero vendor edge (NFR-007, Principle 8, plan Progress "DeployTarget interface lives in @ever-zero/core with zero vendor dependency"). Guardrail.

- **T056** [P] Add a negative-type CI hook — a `typecheck` script (root + per package) running `tsc --noEmit` that **fails the build if the `// @ts-expect-error` socket fixtures in T012 stop erroring**, locking in compile-time `DeployTarget` conformance (FR-001, NFR-007). Touches `packages/core/package.json` scripts + CI config.

- **T057** [P] Record the open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites — per-environment target selection semantics (deploy selection reader, T045/T031), Bun/Deno preset ownership (`deploy-node` `runtime:` field vs top-level, `packages/plugins/deploy-node/src/presets/`, T030), ever.co + Docker/k8s MVP scope (deferred-target seam note, T049), and the host-analytics normalisation contract (`packages/runtime/src/deploy/traffic-normalize.ts`, T043) — each linked to `research.md` / plan Complexity "routed to Governance". Docs/comments.

---

## Phase F — Newly-documented seams & follow-ups (added during the docs↔code alignment pass)

> These tasks describe seams the code already grew (T058 documents the additive entrypoint/guard
> seams as DONE) plus genuine follow-ups surfaced by the review. None replaces an earlier task.

- **T058** `[x as-shipped]` Document/confirm the additive plugin seams that shipped beyond the original plan: (a) each `deploy-*` is `definePlugin({ apply: "deploy", provides:[{ref:DeployTargetRef,impl}], hooks:{ deploy } })` (FR-017); (b) `deploy-node` registers a `deploy` `CommandPoint` and exports `runDeploy(target, ctx)` as the single shared entrypoint (`deploy-vercel` exports `runVercelDeploy(ctx)`) (FR-018, FR-012); (c) the bun-on-vercel guard `assertPresetAllowed`, the `assertKnownTarget` unknown-target guard, and the cloudflare `assertNativeBinaryServable` WASM-fallback selector (`WASM_FALLBACKS`/`NoWasmFallbackError`/`selectWasmFallbacks`) all fail loudly (FR-020, NFR-008). Verified present in `deploy-{node,vercel,cloudflare}/src/{index,guard,wasm-fallback}.ts`.

- **T059** [ ] Centralise the host-analytics normaliser in `@ever-zero/runtime` (replace the local `normalizeVercelPoint` / `normalizeZoneRow` with a shared `traffic-normalize` consumed by both plugins) and introduce the `BuildArtifact` contract in the runtime deploy seam, so the runtime owns the merge + prebake decision in one place (FR-010, FR-011; collapses the per-plugin TODO(M3)). Until then the local normalisers + `builtFromRepoOnly` provenance are the source of truth.

- **T060** [ ] Add the compile-time conformance guardrails: a negative `// @ts-expect-error` socket fixture that fails `tsc --noEmit` if a `DeployTarget` impl drops `deploy()` or uses a wrong-kind `tier0`, and a `no-vendor` audit asserting the socket side (`@ever-zero/plugin` token/placeholder, and `@ever-zero/core` once migrated) imports no Vercel/Cloudflare/Wrangler/Nitro/unstorage package (FR-001, NFR-007, NFR-009). Supersedes the intent of T055/T056 against the as-shipped socket location.

- **T061** [ ] Add the standalone parameterised cross-target golden-snapshot harness: deploy ONE `BuildArtifact` to `node` + `cloudflare` (+ `vercel`) and assert byte-identical projected content for a fixed `(intent, data-version, seed)`, treating ISR/KV/disk store mechanics as out-of-band (FR-009, NFR-002). Today determinism is enforced as inline invariants (unique Tier-0 static paths, frozen tier mappings, shared projection); this lifts it to one explicit test (cf. T025/T044).

- **T062** [ ] Promote the as-invariant behaviors to explicit tests where missing: develop-on-Node (build never applies target packaging; `apply:"deploy"` proves it), switch-target (changing only `deploy.target` requires no data/protocol/kit change), cache-portability across `memory|fs|redis|cf-kv`, and stable/crawlable `DeployResult.url` per target (FR-008, FR-010, NFR-003, NFR-006). Aligns with T051–T054 at the co-located `src/*.test.ts` layout.

- **T063** [ ] Add an `ever` manifest field (`provides`/`needs`) to each `deploy-*/package.json` mirroring the exported `VERCEL_NEEDS`/`CLOUDFLARE_NEEDS`/node `needs` constants, for parity with the `git-*` plugins and any tooling that scans package.json for least-privilege grants (FR-014, FR-020, NFR-005). The kernel already resolves `provides` from `definePlugin(...)`; this is manifest parity.

- **T064** [ ] Bump `nitropack` from `^2.x` to v3 (h3 v2 / Rolldown) across `deploy-{node,vercel,cloudflare}` once v3 is GA, and re-confirm the preset constants (`node-server`/`bun`/`deno-server`/`deno-deploy`, vercel, `cloudflare-module`) against the v3 surface; preset selection is already wrapped per plugin to absorb the churn (plan "Nitro v3 is in beta"). Then wire the `deploy-target.config.schema.json` into `ever.yml` validation (the open T045).

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T010 precede all of Phase B and C. T011 (fixtures) depends on T001 (socket stub) + T010 (`BuildArtifact` stub) and gates the integration tests T025/T026.
- **TDD ordering:** every Phase B test (T012–T026) is authored *red* before its Phase C counterpart. Specifically: T012→T027, T013→T028, T014→T032, T015→T033, T016→T037, T017→T030, T018→T034, T019→T039, T020→T040, T021→T043, T022→T031, T023→T036, T024→{T042}, T025→T044, T026→{T031,T036,T041,T048}.
- **Core socket before plugins:** T027 (the `DeployTarget` socket + `DeployTargetRef`) blocks every Phase-C plugin/runtime task (T028–T044) — the plugins import the socket as a type.
- **`@ever-zero/deploy-node` chain:** T028 (target) + T029 (cache) + T030 (presets) block T031 (plugin entry + shared deploy entrypoint).
- **`@ever-zero/deploy-vercel` chain:** T032 (tiers) blocks T033 (build-output) and T036; T034 (guard) + T035 (analytics) block T036 (plugin entry). T035 depends on T043 (normaliser).
- **`@ever-zero/deploy-cloudflare` chain:** T037 (tiers) + T038 (cache-kv) + T039 (wasm-fallback) + T040 (zone-analytics) block T041 (plugin entry). T040 depends on T043 (normaliser).
- **Runtime seam:** T042 (artifact) + T043 (normaliser) are independent of the plugin entries but T043 feeds T035/T040; both depend only on T027.
- **Determinism + entrypoint:** T044 depends on all three plugin entries (T031, T036, T041) — it converges them through one projection path.
- **Integration after core:** T045–T048 depend on T031/T036/T041 + T042/T043; T049 (workspace wiring) can land once all packages compile (after T027 + the three entries) but before the full suite runs green.
- **Polish last:** T050–T057 depend on a green Phase C/D (the modules they document, profile, or audit must exist).

## Parallel Execution Examples

**Batch 1 — Plugin manifests + scaffolding (after T001 core socket stub exists):**
```
T002 [P]  packages/plugins/deploy-node/package.json
T003 [P]  packages/plugins/deploy-vercel/package.json
T004 [P]  packages/plugins/deploy-cloudflare/package.json
T005 [P]  three plugin tsconfig.json (extend ../../../tsconfig.base.json)
T006 [P]  three plugin vitest.config.ts + runtime vitest config
T007 [P]  packages/plugins/deploy-node/src/* stubs
T008 [P]  packages/plugins/deploy-vercel/src/* stubs
T009 [P]  packages/plugins/deploy-cloudflare/src/* stubs
T010 [P]  packages/runtime/src/deploy/* stubs
```
Different files, no shared state — run together. (T011 fixtures follow once T001 + T010 resolve.)

**Batch 2 — Tests-first, written red in parallel (after T010 + T011):**
```
T012 [P]  core/test/deploy-target.contract.test.ts
T013 [P]  deploy-node/test/target.test.ts
T014 [P]  deploy-vercel/test/tiers.test.ts
T015 [P]  deploy-vercel/test/build-output.test.ts
T016 [P]  deploy-cloudflare/test/tiers.test.ts
T017 [P]  deploy-node/test/presets.test.ts
T018 [P]  deploy-vercel/test/guard.test.ts
T019 [P]  deploy-cloudflare/test/wasm-fallback.test.ts
T020 [P]  deploy-cloudflare/test/zone-analytics.test.ts
T021 [P]  runtime/test/deploy/traffic-normalize.test.ts
T022 [P]  deploy-node/test/no-target.test.ts
T023 [P]  deploy-vercel/test/secrets.test.ts
T024 [P]  deploy-node/test/no-db-at-build.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T025/T026 integration tests follow once these exist.)

**Batch 3 — Independent plugin core modules (after T027 socket lands):**
```
T029 [P]  deploy-node/src/cache.ts
T030 [P]  deploy-node/src/presets/{node,bun,deno}.ts
T032 [P]  deploy-vercel/src/tiers.ts
T034 [P]  deploy-vercel/src/guard.ts
T037 [P]  deploy-cloudflare/src/tiers.ts
T038 [P]  deploy-cloudflare/src/cache-kv.ts
T039 [P]  deploy-cloudflare/src/wasm-fallback.ts
T042 [P]  runtime/src/deploy/artifact.ts
T043 [P]  runtime/src/deploy/traffic-normalize.ts
```
No shared file; they converge only at the plugin entries (T031/T036/T041) and T044.

**Batch 4 — Polish (after Phase C/D green):**
```
T050 [P]  three package READMEs
T051 [P]  deploy-node/test/develop-on-node.test.ts
T052 [P]  deploy-node/test/switch-target.test.ts
T053 [P]  deploy-node/test/cache-portability.test.ts
T054 [P]  deploy-cloudflare/test/stable-urls.test.ts
T055 [P]  core/test/no-vendor.test.ts
T056 [P]  negative-type CI hook
T057 [P]  NEEDS-CLARIFICATION TODOs
```
