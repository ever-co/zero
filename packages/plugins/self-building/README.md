# `@ever-zero/plugin-self-building`

> **The offline demand-driven route-synthesis pipeline (spec `028-self-building-routes`).**
> Genesis → rollup of the `.ever/demand/` ledger → cluster → grounding-check → propose-route or
> log-content-gap → eval gate → reviewable commit. Builds **on** the runtime's serve-time demand
> harvest; emits **data, never component code** (Constitution Principle 1) — self-improvement lands
> as reviewable, reversible commits (Principle 10). License: Apache-2.0. Private/`restricted` publish.

This package owns the **offline half** of self-building. The runtime owns the serve-time `harvest`
(`@ever-zero/runtime`, `packages/runtime/src/demand/`); this plugin owns everything after it. Everything
it writes to `.ever/` is **facts, never code**. It carries no vendor dependency — the eval harness,
grounding path, preview machinery, and git data-plane arrive as **injected seams**; its `ever`
manifest declares `net: []` and `secrets: []`: the default pass is **creds-free**.

## The pipeline (`SelfBuildingPipeline`, `src/pipeline.ts`)

`createSynthesisPipeline(deps)` assembles the spec-028 `SynthesisPipeline`; `runSynthesis()` runs
one full offline turn. Stage by stage (each a real module):

1. **Genesis** — `runGenesis` (`src/genesis/genesis.ts`) derives the seed IA from minimal seed data
   via `deriveSeedIA` (`src/genesis/seed-ia.ts`) and commits the **initial route manifest** to `.ever/`.
2. **Rollup** — `rollupFromSpool` / `foldEvents` (`src/ledger/rollup.ts`) drain the runtime's demand
   spool, **PII-scrub** every event (`DefaultPiiScrubber`, `src/ledger/scrub.ts`), fold onto the
   prior ledger, and commit the versioned `.ever/demand/` ledger.
3. **Cluster** — `clusterLedger` (`src/synthesis/cluster.ts`) coalesces semantically related misses
   (default: token-Jaccard); `gateAnomaly` (`src/synthesis/anomaly.ts`) rate-gates manufactured
   demand **before** a cluster may drive creation — blocked clusters surface as gaps, never routes.
4. **Grounding-check** — `groundCheckCluster` (`src/synthesis/ground-check.ts`) asks the decisive
   question against the **real** grounding data: can it answer this faithfully?
5. **Propose or gap** — `proposeOrGap` (`src/synthesis/propose.ts`): viable → a `RouteProposal`
   (URL + intent + grounding query + layout); unviable → a logged `ContentGap` — the
   anti-thin-page guardrail. Never a fabricated page.
6. **Gate** — `gateProposal` (`src/gate/gate.ts`): one **immutable preview URL per proposal** plus
   the four evals (faithfulness, policy, a11y, link integrity). Route **creation** is held to a
   stricter faithfulness bar than other shape dimensions (`faithfulnessBarFor`,
   `src/gate/autonomy.ts`); a just-under-the-bar proposal **degrades to a content gap**.
7. **Commit** — `commitGate` (`src/gate/commit.ts`) lands an admitted proposal as a reviewable,
   reversible route-manifest **data diff** in `.ever/` — `reviewed-pr` by default for route
   creation (`reviewModeFor`), autonomous only where evals are trusted.

The full gate→commit behavior is asserted in `test/gate-commit.test.ts`; the end-to-end pass in
`test/pipeline-e2e.test.ts`.

## Consumes / emits

- **Consumes:** the serve-time demand spool the runtime fills (404s/route-misses, no-result
  searches, missing MCP resources, low-faithfulness renders) plus the committed `.ever/` store
  (`EverStore`: route manifest, demand ledger, content-gap log).
- **Emits:** `.ever/` **data** — the demand ledger, content gaps, and route-manifest diffs.
  `autonomous` mode writes `.ever/routes/manifest.json`; `reviewed-pr` stages an un-merged
  `.ever/proposals/*.json`. Component code is never written (Principle 1).

## How it is selected and run

- `0 add self-building` — the catalog (`@ever-zero/catalog`) resolves the alias to
  `@ever-zero/plugin-self-building` and wires it into `ever.yml` `plugins:` as a reviewable data diff.
- `0 synthesize` — the plugin contributes the offline pass on `CommandPoint` as a **manual
  trigger**; the kernel injects the resolved seams and the command runs one loop turn
  (`assertPipelineDeps` validates the wiring with a clear error first).
- **Scheduled** — `register(reg)` also registers the pass on the kernel's `LoopPoint` as the
  self-improvement loop stage `self-building:synthesis` (`SYNTHESIS_LOOP_STAGE_NAME`), via
  `registerSynthesisLoop` / `synthesisLoopRegistration`. Idempotent: an empty spool commits nothing.

## Public API surface (named exports, `src/index.ts`)

- **Pipeline:** `SelfBuildingPipeline`, `createSynthesisPipeline`, `assertPipelineDeps`,
  `synthesisLoopStage`, `synthesisLoopRegistration`, `registerSynthesisLoop`,
  `SYNTHESIS_LOOP_STAGE_NAME` (+ `PipelineDeps`).
- **Policy/config:** `DEFAULT_CONFIG`, `resolveConfig`, `validateConfig`, `SelfBuildingConfigError`,
  and the named defaults `DEFAULT_FAITHFULNESS_FLOOR` (0.7),
  `DEFAULT_ROUTE_CREATION_FAITHFULNESS_BAR` (0.8), `DEFAULT_MIN_DEMAND`,
  `DEFAULT_MIN_DISTINCT_EXEMPLARS`, `DEFAULT_SPIKE_DAMPING_FACTOR`, `DEFAULT_BURST_FRACTION_THRESHOLD`.
- **Store seam:** `InMemoryEverStore`, plus `FsEverStore` / `nodeFsEverStore` (re-exported from
  `@ever-zero/runtime`, which owns the `.ever/` shapes).
- **Stages:** `runGenesis`, `deriveSeedIA`, `slugify`; `foldEvents`, `rollupFromSpool`,
  `DefaultPiiScrubber`, `PII_REDACTION_RULES`; `clusterLedger`, `jaccardSimilarity`, `gateAnomaly`;
  `groundCheckCluster`; `proposeOrGap`, `gapFromCheck`, `urlForIntent`; `gateProposal`,
  `faithfulnessBarFor`, `reviewModeFor`; `commitGate`, `entryFromGate`.
- **Manifest + shape:** `findRoute`, `upsertRoute`, `retireRoute`, `activeRoutes`,
  `routesByOrigin`, `synthesizedRoutes`; `createShapeProposer`, `asShapeChange`,
  `SHAPE_DIMENSIONS`; the creds-free proposers `proposeRendering`, `proposeIaLinking`,
  `proposeComposition`, `proposeIsland`; `foldTraffic`, `trafficRollupFromSpool`.
- **Seams (typed swap-points + defaults):** `tokenJaccardBackend`, `exactUrlResolver`,
  `noindexUntilThresholdPolicy`, `engagementThresholdPolicy`, `promoteManifestIndexing`,
  `directManifestWriter`, `createFsManifestWriter`, `createGitPullRequestManifestWriter`,
  `DEFAULT_SEAMS`, `resolveSeams`, `LoopPoint`.
- **Opt-in, creds-gated model backends** (REST over `fetch`, no SDK vendored):
  `createOpenAIEmbedder`, `createEmbeddingCosineBackend`, `createSemanticNearDuplicateResolver`,
  `cosineSimilarity`; `createOpenAIEvalHarness`, `createCorpusGroundingPath`.
- **Contracts:** `isRouteProposal`, `isContentGap`, `UNMET_SIGNALS`, `normalizeIntent`, plus the
  typed shapes (`DemandLedger`, `DemandCluster`, `GroundingCheck`, `RouteProposal`, `ContentGap`,
  `RouteManifest`, `GateResult`, …) and the plugin `default` export + `VERSION`.

## Honest seams (TODO-gated)

- A **typed kernel loop-stage registration point** (013) — until it lands, the command/loop context
  arrives as `unknown` and is narrowed by `assertPipelineDeps` (`TODO(M1)`).
- The shared 028 contract in `@ever-zero/core` — both the runtime mirror and this package's re-export
  collapse to one import when it publishes (`TODO(M0)`).
- A richer genesis IA (faceted indexes, semantic grouping) and a semantic-graph `ia-linking`
  backend (`TODO(M1)`); the exact anomaly thresholds + faithfulness bars are owned by the
  security/eval passes — today's values are conservative, overridable defaults (`TODO(M2)`).

## Boundaries (by design, not gaps)

- The **serve-time demand harvest** (`harvest`, the spool, the `UnmetSignal` builders) lives in
  `@ever-zero/runtime`, not here; the pipeline's `harvest()` only delegates to the injected spool.
- The eval harness (017), preview machinery, grounding path, and git providers are **consumed**
  as injected seams, never built here.

## Develop

```bash
pnpm build       # tsc -p tsconfig.json
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run        (test/*.test.ts; live creds-gated suite under test/live/)
pnpm test:watch  # vitest
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin`, `@ever-zero/runtime` (workspace) — intentionally nothing
else. Spec: `docs/specs/028-self-building-routes/`.

## License

[Apache-2.0](../../../LICENSE).
