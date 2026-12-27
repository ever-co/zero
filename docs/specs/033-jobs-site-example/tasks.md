# Tasks: Killer example — the self-updating jobs site

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/ · **Quickstart**: ./quickstart.md

> Scope: the **headline worked example** — the `examples/jobs-site/` Ever Zero **data repo** (facts, no code: `ever.yml`, the `jobs/` collection, the framework-owned `.ever/`), its end-to-end **acceptance fixture** (a Vitest harness that drives `0 ./jobs/` → live site → drop/edit/remove → invalidation → prebake/distillation), and the **one net-new inference-layer rule** this feature pins: *a folder of documents whose item schema is present or inferable resolves to a routed collection, not a RAG corpus* (§13.1, FR-007/FR-008). The importer (§24.3 / `008-git-providers` + extractor), the request/render runtime and cache (§24.5 / `003-runtime-lifecycle`), traffic-aware prebake (§8.1 / `012-traffic-prerender`), and self-improvement (§14 / `013-self-improvement`) are **composed, not re-implemented** (CON-001) — they live in other features and are stubbed/mocked at the seam here.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches, using the real paths from the plan's *Project Structure*. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core (the data repo + the inference rule + the harness) → Integration (compose the existing features) → Polish.
>
> **TDD rule:** every Phase B test/assertion file MUST be authored and committed *red* (failing against an empty/absent example repo and an unimplemented inference rule + harness) before its Phase C counterpart begins. Phase C makes them green.
>
> **CON-001 guardrail:** no task in this feature creates a parallel render, cache, or extraction path. Where a step needs runtime/cache/prebake/extraction behavior, it goes through the composing feature's seam (a real dependency once built, an injected fake in the harness until then) — never a bespoke handler. T041 audits this.
>
> **Status legend (added by the spec-alignment pass — no task removed):** `[x]` = shipped/verified in the implementation under `examples/jobs-site/` + `examples/jobs-site.test/`; `[~]` = partially done / fake-seam stands in until the owning feature lands (flag-gated swap pending); `[ ]` = not yet done. Status reflects the shipped tree at the time of the docs-alignment pass; the Phase D seam-swap tasks (T028–T032) remain `[~]` because the real composing features are still being built and the harness uses injected fakes (CON-001).

---

## Phase A — Setup (acceptance-fixture package, harness deps, data-repo scaffolding)

- **T001** `[x]` Create the acceptance-fixture package manifest at `examples/jobs-site.test/package.json` — name `@ever-zero/example-jobs-site` (private, `"private": true`), `type: module`, a `test`/`typecheck` script, and devDependencies on `vitest`, `zod`/Standard-Schema (item-schema validation), and the composing-feature workspace packages as **type-only / workspace** deps (`@ever-zero/runtime`, `@ever-zero/traffic-prerender`, `@ever-zero/self-improvement`, the importer/DataSource, the kit). This package holds the harness + tests; the `examples/jobs-site/` data repo itself stays code-free (FR-020, FR-023, plan "Testing"). NO vendor dependency hard-wired (FR-022, CON-001). **Shipped (drift note):** the manifest depends on `@ever-zero/core` + `@ever-zero/runtime` (`workspace:*`) + `yaml`, with `vitest`/`tsx`/`typescript`/`@types/node` as dev deps, and a `start` script (`tsx src/run.ts`) in addition to `test`/`typecheck`. The `@ever-zero/runtime` edge is consumed type-only (the `Audience`-mirror guard, T044); `zod` was not needed (the JSON-Schema/YAML mirror + harness validation suffice). The remaining composing-feature packages (`traffic-prerender`, `self-improvement`, importer/kit) are stood in by injected fakes until they land (CON-001; see T028–T032).

- **T002** `[x]` [P] Add `examples/jobs-site.test/tsconfig.json` extending the repo `tsconfig.base` with `strict: true` and type-only project refs to the composing packages, so the harness imports the §24.3/§24.5/§8.1/§14 seams as types without a build edge (CON-001, plan "Key dependencies"). **Shipped:** extends `../../tsconfig.base.json`, `noEmit: true`, `types: ["node"]`, `include: ["src", "test", "vitest.config.ts"]` (strictness inherited from base; the `@ever-zero/runtime` type edge is a workspace import, not a project ref).

- **T003** `[x]` [P] Add `examples/jobs-site.test/vitest.config.ts` wiring Vitest over `examples/jobs-site.test/test/`, enabling snapshot resolution into `examples/jobs-site/.ever/evals/` (the golden-snapshot location, FR-021, quickstart §8) and a fixtures root at `examples/jobs-site.test/fixtures/`. **Shipped** (the golden snapshot is committed at `examples/jobs-site/.ever/evals/golden.test.ts.snap`).

- **T004** `[x]` [P] Scaffold the example **data repo** skeleton (empty/placeholder, facts only) — create `examples/jobs-site/ever.yml`, `examples/jobs-site/jobs/.ever.yml`, `examples/jobs-site/jobs/job.schema.yaml`, the `examples/jobs-site/jobs/_incoming/` dir, and the framework-owned `examples/jobs-site/.ever/{instructions.md,kit/.gitkeep,demand/.gitkeep,evals/.gitkeep}` as **stubs** so the harness can resolve the repo while tests are written red. No application/rendering code in this tree (FR-020, plan "Project Structure"). Depends on nothing; gates the fixtures. **Shipped** (all files present; `.ever/demand/summary.json` is authored, not a bare `.gitkeep`).

- **T005** `[x]` [P] Add the harness scaffolding (typed stubs that `throw new Error('not implemented')`) at `examples/jobs-site.test/src/run-example.ts` (`runExample(repoPath)`), `examples/jobs-site.test/src/inference.ts` (the §13.1 `jobsInferencePolicy.infer` implementation surface), `examples/jobs-site.test/src/seams/{runtime,prebake,self-improvement,importer}.ts` (the injectable fakes for the composing features), and `examples/jobs-site.test/src/index.ts`, so Phase B tests compile and fail. These fakes stand in for the out-of-scope runtimes (CON-001). **Shipped** (also includes `src/contracts.ts` — the local in-lock-step mirror of `./contracts/*` the harness imports — and `src/extract-record.ts`).

- **T006** `[x]` Author the shared sample/fixture data used across the suite under `examples/jobs-site.test/fixtures/` and the example repo — (a) two zero-config front-matter Markdown jobs at `examples/jobs-site/jobs/backend-engineer.md` and `examples/jobs-site/jobs/design-lead.md` (§13.1, quickstart §1); (b) source PDFs `examples/jobs-site/jobs/_incoming/senior-rust.pdf` (clear title/location, **ambiguous salary** for the low-confidence path) and `staff-sre.pdf` (quickstart §1, §3); (c) the "drop-a-file" input `examples/jobs-site.test/fixtures/principal-pm.pdf` (quickstart §4); (d) an off-target `examples/jobs-site.test/fixtures/office-policy.pdf` for the edge-case test; (e) the expected extraction outputs as JSON under `examples/jobs-site.test/fixtures/expected/`. Depends on T004 (repo skeleton) and T010 (the job item schema) being import-resolvable.

---

## Phase B — Tests first (acceptance/contract/unit — written to FAIL before impl, TDD)

> These encode the `quickstart.md` walkthrough (each step is an assertion, FR-023) plus the contract shapes in `./contracts/`. All must be red against the empty repo (T004), the unimplemented inference rule (T005), and the throwing harness stubs (T005) before Phase C.

### Inference-rule tests (the §13.1 net-new behavior)

- **T007** `[x]` [P] Write `examples/jobs-site.test/test/inference-flip.test.ts` against `contracts/inference-rule.ts` — a folder of **only PDFs** with **no** `use: collection` marker but an inferable uniform item schema resolves to `role: 'collection'` (NOT `'rag'`), `source: 'inferred'`, `route: '/jobs/:id'` (FR-007, §13.1 flip, acceptance #2, quickstart §2); front-matter Markdown is `'collection'` zero-config (FR-002, §13.1); a folder of mixed/unrelated prose with no inferable schema falls back to `'rag'` (§13.1 default). Encode the `[NEEDS CLARIFICATION]` `inferableFloor` as a TODO/`it.todo`. Must fail (stub throws).

- **T008** `[x]` [P] Write `examples/jobs-site.test/test/inference-overridable.test.ts` — the inference decision is **written back as overridable data**: `inference.recordedMarker.use === 'collection'`, `recordedMarker.itemSchema` defined, `recordedMarker.route === '/jobs/:id'`, and an explicit `FolderMarker.use` in `jobs/.ever.yml` **overrides** the inferred role (FR-008, §13.1 "Markers override inference", data-model "FolderRoleInference", quickstart §2). Must fail.

### Item-schema & extraction-record contract tests

- **T009** `[x]` [P] Write `examples/jobs-site.test/test/job-schema.test.ts` validating fixtures against `contracts/job-item.schema.json` — a complete job record validates; required fields (`title`,`location`,`team`,`seniority`,`description`,`applyUrl`) are enforced; `seniority` is enum-constrained; `salary`/`postedAt` are nullable-optional; `additionalProperties:false` rejects extras (FR-002, FR-003, data-model "JobItemSchema"). Assert the same schema is the extraction target **and** the kit-fill shape (one schema, no second copy). Must fail until `job.schema.yaml` ⇄ JSON-Schema are wired (T010).

- **T010** `[x]` [P] Write `examples/jobs-site.test/test/extraction-record.test.ts` against `contracts/extraction-record.ts` — `gateByConfidence(fields, confidence, policy)` auto-writes fields `>= autoWriteThreshold`, adds fields `< reviewFloor` to `needsReview`, and writes-but-flags the band between (FR-004, NFR-005, data-model "ExtractedJobRecord"); every extracted field carries `provenance.sourceDocument` (FR-018, Principle 5); one record per source document, `source: 'extracted'` (FR-003). Encode the `[NEEDS CLARIFICATION]` (render-time behavior for unreviewed `needsReview`) as `it.todo`. Must fail.

### Routes / projection / invalidation contract tests

- **T011** `[x]` [P] Write `examples/jobs-site.test/test/invalidation.test.ts` against `contracts/jobs-routes.contract.ts` `invalidateOnPush` — a `{kind:'jobs-content', changedRecordIds}` push sets `recomputedJobsDataVersion: true`, `tag: 'jobs'`, `invalidatedRoutes` ⊆ `['/jobs','/jobs/:id']` and **nothing else**, `rebuildRequired: false` (FR-009, FR-010, acceptance #4, quickstart §4); a `{kind:'ever-artifact'}` push (self-improvement write-back) sets `recomputedJobsDataVersion: false`, `tag: null`, `invalidatedRoutes: []` (FR-015, acceptance #7, quickstart §7). Must fail.

- **T012** `[x]` [P] Write `examples/jobs-site.test/test/projection-bimodal.test.ts` — one `JobsPlan` projects to `human-html`, `agent-md`, `agent-json`, and `mcp` from the **same** plan id (no separately authored feed), with matching `planId` across audiences (FR-017, acceptance #8, quickstart §6). Must fail.

- **T013** `[x]` [P] Write `examples/jobs-site.test/test/canonical-shared.test.ts` — a `crawler`/`anon` request resolves to the **canonical shared render** with `structuredData: 'JobPosting'`; a personalized (visitor-class) render lives in a per-`(route, visitorClass)` namespace and **never displaces** the canonical one; no identity claim (`email|name|sub`) appears in the cache key (FR-019, NFR-007, acceptance #10, quickstart §9, data-model "VisitorClass"). Must fail.

### Code-free repo & vendor-independence guard tests

- **T014** `[x]` [P] Write `examples/jobs-site.test/test/zero-code.test.ts` — walk `examples/jobs-site/` and assert it contains **only** `ever.yml`, the `jobs/` content files, and the `.ever/` framework folder, with **zero** lines of application/rendering code and no `package.json`/`src/` in the data repo (`site.appCodeLineCount === 0`, FR-020, NFR-001, acceptance #9, quickstart §1). Must fail until the repo is populated correctly.

- **T015** `[x]` [P] Write `examples/jobs-site.test/test/vendor-independence.test.ts` — assert every provider the example relies on (Git host, AgentProvider/model, render engine, cache, deploy target, document extractor) is referenced **by token in `examples/jobs-site/ever.yml`** and that swapping a token requires no code change in the data repo (FR-022, Principles 8 & 9, plan "Vendor independence"). Must fail.

### End-to-end acceptance walkthrough (the FR-023 fixture)

- **T016** `[x]` Write the end-to-end acceptance test `examples/jobs-site.test/test/jobs-site.e2e.test.ts` driving the full `quickstart.md` walkthrough via `runExample('examples/jobs-site')` — §1 `0 ./jobs/` yields `/jobs` + `/jobs/:id`, 4 records (2 md + 2 extracted), zero app code; §3 confidence-gated extraction of `senior-rust.pdf` (title auto-written, salary in `needsReview`, diff has flagged fields); §4 drop `principal-pm.pdf` → only `/jobs`+`/jobs/:id` invalidated, `rebuildRequired:false`, card appears; §5 edit `backend-engineer` salary → `/jobs/:id` updates, unaffected routes untouched; remove a file → its route stops resolving; §6 bi-modal projection same `planId`; §7 sustained traffic → prebake to Tier-0 + distil to Tier-2 (eval-gated, revertible), `.ever/` write-back invalidates nothing; §8 golden snapshot; §9 canonical crawler render (FR-001/003/004/009/010/011/012/013/014/015/016/017/019, acceptances #1,#3,#4,#5,#6,#7,#8,#10). Depends on the fixtures (T006) and all unit/contract specs (T007–T015) existing red.

---

## Phase C — Core (the data repo, the §13.1 inference rule, and the acceptance harness)

### The example data repo (facts, no code)

- **T017** `[x]` Author `examples/jobs-site/ever.yml` — global settings as **data**: models per render tier (by token), cache provider, Git host, render engine, deploy target, and the document extractor **all selected by token** (no vendor hard-wired); brand/voice; route base. This is the file T015 asserts against (FR-022, §13.1, plan "Project Structure"). Makes the ever.yml side of T015 green.

- **T018** `[x]` [P] Author the `jobs/` collection marker `examples/jobs-site/jobs/.ever.yml` — `use: collection`, `route: /jobs/:id`, `item schema: ./job.schema.yaml`, and an optional `describe:` (§13.1 markers; the recorded/overridable form of the inference decision). Makes the marker-override side of T008 green.

- **T019** `[x]` [P] Author the job item schema `examples/jobs-site/jobs/job.schema.yaml` as the YAML mirror of `contracts/job-item.schema.json` — `{title, location, team, seniority(enum), salary?(nullable obj), description, applyUrl, postedAt?}` — the single schema used as **both** the PDF extraction target and the kit-fill shape (FR-002/FR-003/FR-016, data-model "JobItemSchema"). Makes T009 green. Depends on T006 (the contract JSON already exists in `contracts/`).

- **T020** `[x]` [P] Author the two zero-config Markdown jobs `examples/jobs-site/jobs/backend-engineer.md` and `examples/jobs-site/jobs/design-lead.md` with valid front-matter matching the item schema (no extraction, `source: 'markdown'`) (§13.1, FR-002, quickstart §1/§5). Depends on T019 (schema). Contributes to T016.

- **T021** `[x]` [P] Author `examples/jobs-site/.ever/instructions.md` — the agent's grounding/voice instructions for the jobs site (the framework-owned, committed, reviewable grounding doc; **not** application code) (plan "Project Structure", FR-018). Keeps T014 green (it lives under `.ever/`, the allowed framework folder).

### The net-new §13.1 inference rule (the one load-bearing behavior)

- **T022** `[x]` Implement the folder-role inference policy in `examples/jobs-site.test/src/inference.ts` per `contracts/inference-rule.ts` — `jobsInferencePolicy.infer(contents)` returning `FolderRoleInference`: front-matter Markdown → `'collection'`; documents (pdf/prose) with `marker.itemSchema` present **or** `schemaInferability >= inferableFloor` → `'collection'` via schema-first extraction; otherwise → `'rag'`; a `FolderMarker.use` always overrides; and the decision is emitted as a **recordedMarker** (overridable data) (FR-007, FR-008, §13.1, CON-002). Makes T007 + T008 green. Carry the `inferableFloor` `[NEEDS CLARIFICATION]` as a documented constant + TODO. Depends on T005 (stub), T018/T019 (marker + schema fixtures).

### The acceptance harness (composes the existing features through seams)

- **T023** `[x]` Implement the injectable composing-feature seams in `examples/jobs-site.test/src/seams/` — `runtime.ts` (the §24.5 standard pipeline fake: resolve → ground → cache probe → Tier-2 fill → project → cache, returning `JobsPlan`/`Projection`), `importer.ts` (the §24.3 extraction fake honoring `gateByConfidence` + provenance, one record per doc), `prebake.ts` (the §8.1 demand→Tier-0 fake reading `.ever/demand/`), `self-improvement.ts` (the §14 distil-to-Tier-2 fake emitting an eval-gated, revertible `DistilledTemplateProposal`). Each fake **mirrors the owning feature's contract** and is swapped for the real package once built — NOT a parallel implementation (CON-001). Depends on T005, and the contracts in `./contracts/`. **Shipped (drift note):** the importer fake now drives a separate, swappable `Extractor` seam (`src/seams/extractor.ts`, see new T042) rather than carrying an inline heuristic; the runtime fake also carries the `Audience`-mirror compile guard (new T044).

- **T024** `[x]` Implement the confidence-gating + extraction-record assembly in `examples/jobs-site.test/src/seams/importer.ts` (and a small `extract-record.ts` helper) per `contracts/extraction-record.ts` — `gateByConfidence` (auto-write ≥ threshold, flag < reviewFloor, write-and-flag the band), provenance stamping, `needsReview` population, media/`[[links]]` pass-through, and the reviewable `ExtractionRun.diff` (FR-003/004/005/006/018). Makes T010 green. Depends on T023.

- **T025** `[x]` Implement the invalidation contract in `examples/jobs-site.test/src/seams/runtime.ts` per `contracts/jobs-routes.contract.ts` `invalidateOnPush` — a `jobs-content` push recomputes the `jobs/` `dataVersion` and tag-drops **only** `/jobs` + the affected `/jobs/:id` (no rebuild); an `ever-artifact` push recomputes nothing and invalidates no content route (FR-009/010/015, §10, §8.1). Makes T011 green. Depends on T023.

- **T026** `[x]` Implement bi-modal projection + canonical-vs-personalized policy in `examples/jobs-site.test/src/seams/runtime.ts` per the route contract — one `JobsPlan` → `Projection` for `human-html`/`agent-md`/`agent-json`/`mcp` with a shared `planId`; `RenderPolicy.canonicalShared` returns the shared render with `JobPosting` for crawler/anon; `personalizedNamespace` keys per `(route, visitorClass)` and never leaks identity into the key (FR-017/019, NFR-007, §24.5, §56). Makes T012 + T013 green. Depends on T023, T025.

- **T027** `[x]` Implement the top-level harness `examples/jobs-site.test/src/run-example.ts` — `runExample(repoPath)` loads the data repo, runs folder-role inference (T022), drives the importer seam to produce the 4 records (2 md + 2 extracted), and returns a `site` object exposing `routes`, `collection.records`, `appCodeLineCount`, `inference.forFolder`, `recordFrom`, `get(route, {audience,visitorClass})`, `onPush(scope)`, `editRecord`, `simulateTraffic`, `runSelfImprovement`, `project`, `dataVersion`, and `read('.ever/…')` exactly as `quickstart.md` calls them. Wires inference + all four seams. Makes T014 (with T017/T020/T021) and T016 green. Depends on T022–T026. **Shipped (drift note):** the `site` surface also exposes `addDocument(pdfPath)` (the "drop a file in" path), `removeRecord(id)` (after removal the detail route resolves to zero records), and `runSelfImprovement({ evalsPassed? })` (the optional flag exercises the eval-gate failure path); `lastExtraction` is surfaced for the diff assertions; id assignment is collision-safe (appends the source-document stem on a title collision — the carried Clarification #4 rule).

---

## Phase D — Integration (wire the real composing features; prove the fixture end-to-end)

- **T028** `[~]` Swap the §24.3 **importer** seam for the real DataSource/extractor of `008-git-providers` + the extraction backend in `examples/jobs-site.test/src/seams/importer.ts` (behind a config flag so the fake remains the default until that feature lands) — confirm the example supplies only the *item schema* + sample data and the extractor is shared, not re-implemented (CON-001, plan "Key dependencies", FR-003/004). Updates `examples/jobs-site.test/src/seams/importer.ts`. **Status:** the swap point is shipped and typed — the importer drives a swappable `Extractor` seam (T042) whose model-backed adapter (`createLlmExtractor`) is the declared, fail-loud injection point for the real §24.3 backend; the deterministic default stands in until `008-git-providers` + the extraction backend land (CON-001). Final swap pending that feature.

- **T029** `[~]` Swap the §24.5 **runtime/cache** seam for the real `003-runtime-lifecycle` request pipeline + two-layer cache in `examples/jobs-site.test/src/seams/runtime.ts` (flag-gated) — `/jobs` + `/jobs/:id` flow through resolve → ground → cache probe → Tier-2 fill of the `JobsBoard`/card kit (`004-render-ir`) → project → cache, with tag invalidation à la `revalidateTag` (CON-001, §24.5, §10, FR-016). Updates `examples/jobs-site.test/src/seams/runtime.ts`.

- **T030** `[~]` [P] Swap the §8.1 **prebake** seam for the real `012-traffic-prerender` engine in `examples/jobs-site.test/src/seams/prebake.ts` — hot `/jobs/:id` bake to Tier-0 driven by the in-repo `examples/jobs-site/.ever/demand/` summary (committed, diffable), not a vendor dashboard (FR-012, §8.1). Updates the seam + writes a sample demand rollup fixture under `examples/jobs-site/.ever/demand/`.

- **T031** `[~]` [P] Swap the §14 **self-improvement** seam for the real `013-self-improvement` loop in `examples/jobs-site.test/src/seams/self-improvement.ts` — distil the repeated job-card shape into a Tier-2 `DistilledTemplateProposal`, gate it on the golden-snapshot evals, and land it as a reviewable, **revertible** commit; a `.ever/` write-back must not invalidate content routes (FR-013/014/015, §14, Principle 10). Updates the seam.

- **T032** `[~]` Wire the §009 **interface-protocols** bi-modal projection (REST/MCP/llms.txt) into `examples/jobs-site.test/src/seams/runtime.ts` so the agent projections (`agent-md`/`agent-json`/`mcp`) come from the same `JobsPlan` as the human HTML, and `0 add mcp` exposes the jobs data as MCP resources/tools at runtime (FR-017, §24.5, §41E/§41F, Principle 9). Updates the projection seam.

- **T033** `[x]` Register the example + fixture in the workspace so it builds and tests from the repo root — add `examples/jobs-site.test` to the root workspace config and the Turborepo/build pipeline (`test`, `typecheck` tasks), and confirm `examples/jobs-site/` is published as a **data repo** (no build target) while `@ever-zero/example-jobs-site` runs the suite (quickstart §0, FR-023). Touches root `package.json` / `pnpm-workspace.yaml` / `turbo.json`. **Status (verified):** `pnpm-workspace.yaml` includes `examples/*`, so both `examples/jobs-site` and `@ever-zero/example-jobs-site` are workspace members. `turbo.json` DOES exist at the repo root and the root `package.json` `test` = `turbo run test --concurrency=1`; `turbo run test --dry-run=json` lists `@ever-zero/example-jobs-site`, so the suite IS wired into the turbo test pipeline and runs from the workspace root. The data repo (`examples/jobs-site`) has no build/test target (it is code-free — no `package.json`), exactly as required. The functional goal (the suite runs from the workspace root) is satisfied; the only remaining `[~]` work is the T028–T032 real-composing-feature seam swaps, tracked in those tasks, not here.

---

## Phase E — Polish (golden snapshots, docs, edge cases, audits)

- **T034** `[x]` [P] Pin the deterministic **golden snapshots** for `/jobs` and a `/jobs/:id` projection under `examples/jobs-site/.ever/evals/` via `examples/jobs-site.test/test/golden.test.ts` (snapshot committed at `examples/jobs-site/.ever/evals/golden.test.ts.snap`) — for a fixed `(intent, dataVersion, seed)` the projection is reproducible and `toMatchSnapshot()` (FR-021, NFR-003, §24.5, quickstart §8). These snapshots are also the eval gate T031's distilled template must pass.

- **T035** `[x]` [P] Author `examples/jobs-site/README.md` from `quickstart.md` — narrate the walkthrough (point `0` at the folder → live site; drop/edit/remove → card updates with no rebuild/deploy; leave it running → it improves into a revertible commit) and state explicitly "**zero lines of application code**" (FR-020, §66.1). Docs-only; lives in the data repo (allowed — prose, not code).

- **T036** `[x]` [P] Author the **secondary** personalization example `examples/jobs-site-personalized/ever.yml` + `examples/jobs-site-personalized/.ever/instructions.md` — adds an AuthProvider + visitor-class policy over the **same** `jobs/` data, cached per `(route, visitorClass)`; add `examples/jobs-site.test/test/personalization.test.ts` asserting a similar visitor reuses the cached render (`cacheHit`) while identity (`email|name|sub`) never enters the cache key, and the canonical shared render is never displaced (FR-024, FR-019, §56, Appendix F, acceptance #11, quickstart §10). Gated/secondary.

- **T037** `[x]` [P] Add the **off-target document** edge-case test `examples/jobs-site.test/test/off-target-doc.test.ts` — `office-policy.pdf` (T006) in the jobs folder yields uniformly low extraction confidence; carry the `[NEEDS CLARIFICATION]` (exclude vs log-as-content-gap vs surface-for-reclassification) as an `it.todo` linked to the spec's Clarifications (spec Edge Cases, plan "Complexity & Risks"). Edge case.

- **T038** `[x]` [P] Add the **id/slug collision** edge-case test `examples/jobs-site.test/test/id-collision.test.ts` — two documents extracting to the same title (two "Senior Rust Engineer") must produce **deterministic, collision-safe, unique** `/jobs/:id` slugs (Principle 11); carry the unspecified collision rule as an `it.todo` (spec Edge Cases, data-model "JobRecord"). Edge case.

- **T039** `[x]` [P] Add the **`dataVersion` scoping** assertion `examples/jobs-site.test/test/dataversion-scope.test.ts` — a push that touches **only** a `.ever/` artifact (e.g. the demand rollup) must NOT recompute the `jobs/` content `dataVersion` nor invalidate content routes (FR-015); note the exact content-vs-`.ever/` hash boundary is owned by §10/`003-runtime-lifecycle` and carried here as an integration assumption (`it.todo`/comment) (spec Edge Cases, plan "Complexity & Risks"). Edge case / guardrail.

- **T040** `[x]` [P] Record the six open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites, each linked to the spec's *Clarifications* and routed to Governance / the owning feature — off-target document handling (`off-target-doc.test.ts`, T037), unreviewed low-confidence render behavior (`examples/jobs-site.test/src/seams/runtime.ts`, T026), OCR scope for scanned PDFs (`examples/jobs-site.test/src/seams/importer.ts`, T024), deterministic id/slug collision rule (`id-collision.test.ts`, T038), `dataVersion` content-vs-`.ever/` boundary (`dataversion-scope.test.ts`, T039), and the "within seconds" NFR-008 latency SLA (`jobs-site.e2e.test.ts`, T016). Docs/comments.

- **T041** `[x]` [P] Final **CON-001 composition audit** — add `examples/jobs-site.test/test/no-parallel-path.test.ts` (or a lint rule) asserting the example introduces **no** bespoke render/cache/extraction path: every render/cache/prebake/extraction call routes through a composing-feature seam, the `examples/jobs-site/` tree stays code-free (FR-020), and no vendor SDK is imported by the data repo (CON-001, FR-022, Principles 1/8/9, plan "Complexity & Risks: Risk of becoming a parallel implementation"). Guardrail.

### Additive seams (NEW tasks — documented after the fact by the spec-alignment pass; no prior task removed)

> These tasks were added to record additive surface that shipped beyond the original T001–T041 plan. They keep the numbering stable (existing tasks unchanged) and trace to the new FR-025 / NFR-009 / NFR-010. All are `[x]` (already shipped in `examples/jobs-site.test/`).

- **T042** `[x]` Implement the swappable **`Extractor` engine seam** at `examples/jobs-site.test/src/seams/extractor.ts` — a typed `Extractor` interface (`id`, `extract(text) → { fields, confidence }`) with a deterministic, vendor-free default (`deterministicExtractor`, `id: "deterministic-v1"`; confidence is a function of *how* a value was found — structured/labelled → high, missing/fuzzy → low) and a declared, **fail-loud** model-backed swap point (`createLlmExtractor`, which throws until a §24.3 backend is injected). The importer (`importer.ts`) drives the seam and applies the confidence gate downstream unchanged. Vendor-free + reproducible (FR-025, NFR-009, §24.3, Constitution Principles 3/4/8/9, CON-001).

- **T043** `[x]` [P] Write the extractor-seam tests at `examples/jobs-site.test/test/extractor.test.ts` — the deterministic adapter is reproducible (same input → same fields + confidence), a structured doc yields high confidence, a fuzzy/missing value yields low confidence (so the gate flags it), the importer drives the seam and an injected `Extractor` overrides the engine, and `createLlmExtractor` is an honest fail-loud seam (no silent heuristic) (FR-025, NFR-009, CON-001).

- **T044** `[x]` Add the **composition drift guard** in `examples/jobs-site.test/src/seams/runtime.ts` — a type-only import of `Audience` from `@ever-zero/runtime` plus a bidirectional `extends` compile-time assertion proving the example's local `Audience` is exactly the runtime's, so the seam cannot silently drift from the owning feature (NFR-010, CON-001).

- **T045** `[x]` [P] Add the runnable end-to-end demo at `examples/jobs-site.test/src/run.ts` (`pnpm start` / `tsx src/run.ts`), modeled on `examples/hello-ever/src/run.ts` — drives `runExample` through the §41F walkthrough and prints each step (inference flip, confidence-gated extraction, drop-a-file, bi-modal projection, self-improvement, canonical render). Docs/demo only; the data repo stays code-free (FR-020). Export the harness public surface from `examples/jobs-site.test/src/index.ts` (incl. `deterministicExtractor`, `createLlmExtractor`, `Extractor`, `ExtractionResult`).

- **T046** `[x]` Add `examples/jobs-site.test/src/contracts.ts` — the local, in-lock-step mirror of `docs/specs/033-jobs-site-example/contracts/*` the harness imports (the JSON Schema stays the single source for the data shape; this mirror keeps the TS interface shapes one copy). Includes the shipped `JobsPlan` carrying `planId` + `records` (the bi-modal one-plan guarantee, FR-017) reconciled into `contracts/jobs-routes.contract.ts` by this docs pass.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T005 precede all of Phase B and C. T006 (fixtures + sample data) depends on T004 (repo skeleton) and T010-side schema, and gates the e2e test T016 and the data-repo authoring (T019–T021).
- **TDD ordering:** every Phase B test (T007–T016) is authored *red* before its Phase C counterpart. Specifically: T007/T008→T022; T009→T019; T010→T024; T011→T025; T012/T013→T026; T014→{T017,T020,T021,T027}; T015→T017; T016→T027.
- **Inference rule:** T022 (the §13.1 policy) depends on T005 (stub) + T018/T019 (marker + schema) and is the one net-new behavior; it gates the inference assertions in T016.
- **Data repo before guards:** T017 (ever.yml) makes T015 + the ever.yml part of T014 green; T019 (schema) blocks T020 (md jobs) and T024 (extraction validates against it); T020/T021 + T017 together satisfy T014 (zero-code walk).
- **Harness chain:**
  - T023 (the four seams) blocks T024, T025, T026, T027.
  - T024 (importer/confidence) + T025 (invalidation) + T026 (projection/policy) all block T027 (the `runExample` orchestrator that wires them).
  - T027 makes the end-to-end T016 green.
- **Integration after core:** T028–T032 swap each fake seam for the real composing feature once that feature exists (flag-gated, so the suite stays green meanwhile); T033 (workspace wiring) can land once the harness compiles (after T027) but before the full suite runs in CI.
- **Polish last:** T034–T041 depend on a green Phase C/D (the snapshots, docs, secondary example, edge cases, and audits all need the harness + data repo to exist).
- **Additive seams (T042–T046):** T042 (the `Extractor` seam) is driven by T024's importer and tested by T043; T044 (the `Audience` drift guard) lives in the T026 runtime seam; T045 (the runnable demo) depends on T027 (`runExample`); T046 (the local contracts mirror) underlies T005/T023 and was reconciled into `contracts/jobs-routes.contract.ts` (the `JobsPlan.planId`/`records` fields) by the spec-alignment pass. None of these removed or renumbered T001–T041.

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 manifest exists):**
```
T002 [P]  examples/jobs-site.test/tsconfig.json
T003 [P]  examples/jobs-site.test/vitest.config.ts
T004 [P]  examples/jobs-site/* data-repo skeleton (stubs)
T005 [P]  examples/jobs-site.test/src/* harness + seam stubs
```
Different files, no shared state — run together. (T006 follows once T004 + the contract schema exist.)

**Batch 2 — Tests-first, written red in parallel (after T005 + T006):**
```
T007 [P]  test/inference-flip.test.ts
T008 [P]  test/inference-overridable.test.ts
T009 [P]  test/job-schema.test.ts
T010 [P]  test/extraction-record.test.ts
T011 [P]  test/invalidation.test.ts
T012 [P]  test/projection-bimodal.test.ts
T013 [P]  test/canonical-shared.test.ts
T014 [P]  test/zero-code.test.ts
T015 [P]  test/vendor-independence.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T016, the e2e walkthrough, follows once these exist red.)

**Batch 3 — Data-repo authoring in parallel (after T017 ever.yml + T019 schema):**
```
T018 [P]  jobs/.ever.yml         (collection marker)
T020 [P]  jobs/{backend-engineer,design-lead}.md
T021 [P]  .ever/instructions.md
```
Distinct files in the facts-only data repo; no shared state.

**Batch 4 — Integration seam swaps in parallel (after T027 + the owning feature exists):**
```
T030 [P]  seams/prebake.ts          ← 012-traffic-prerender
T031 [P]  seams/self-improvement.ts ← 013-self-improvement
```
(T028 importer and T029 runtime touch the same two seam files the unit tests pin, so sequence them with the harness; T030/T031 are independent.)

**Batch 5 — Polish (after Phase C/D green):**
```
T034 [P]  .ever/evals golden snapshots
T035 [P]  examples/jobs-site/README.md
T036 [P]  examples/jobs-site-personalized/* + personalization test
T037 [P]  test/off-target-doc.test.ts
T038 [P]  test/id-collision.test.ts
T039 [P]  test/dataversion-scope.test.ts
T040 [P]  NEEDS-CLARIFICATION TODOs
T041 [P]  test/no-parallel-path.test.ts (CON-001 audit)
```
