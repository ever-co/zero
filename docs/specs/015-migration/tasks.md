# Tasks: Migration & CMS import

**Plan**: ./plan.md

**Inputs**: [spec.md](./spec.md) · [plan.md](./plan.md) · [research.md](./research.md) · [data-model.md](./data-model.md) · [contracts/migration.contract.ts](./contracts/migration.contract.ts) · [quickstart.md](./quickstart.md)

Implements the design doc **Detect → Import → Map → Verify → Cut over** pipeline (§53) as: thin contracts in `@ever-zero/core/migration`, a migration orchestrator in `packages/runtime/src/migration`, per-framework readers + per-CMS importers as runtime plugins under `packages/plugins/` (research R6), and a `0 migrate` verb in `apps/cli`. Nothing migration writes into a data repo is code (NFR-001).

**Implementation status (verified against code):** The **CLI surface and detector gate shipped ahead of the deep pipeline** (research R8). Done today: the `0 migrate [<section>]` verb with `--import`/`--retain` and `0 eval --migration` (T005, marked done), their command-surface registration, the no-model framework-detection gate, the bare-`0` detected-app branch, and the authored contract surface (new tasks T060–T063 below capture these). All remaining Phase A–E tasks (the orchestrator, framework readers, CMS importers, parity scorer, cut-over controller, corpus fixture, and tests) are **open / `TODO(M2)`** — nothing is removed. Tasks below keep their original IDs; newly-documented shipped seams get NEW ids (T060+).

**Conventions**

- Tasks are numbered `T001`, `T002`, … in execution order.
- `[P]` marks a task that can run in parallel with its siblings — it touches a different file and shares no mutable state with other `[P]` tasks in the same group.
- Every task names the concrete file path it touches (all paths relative to the `ever/` monorepo root unless absolute).
- **TDD**: Phase B tests are written to FAIL first; no Phase C implementation task may start until its corresponding Phase B test exists and is red.
- **Invariants enforced everywhere**: the migration must generate no application code (NFR-001); data access → `SkillFile` + `ToolDecl`, never query code (FR-005/FR-006); component shapes → markup-free `KitSchema` (FR-003); carried env → `EnvRef` by name only (FR-007/NFR-002); mutation endpoints → author-confirmed tools, never auto-routes (research R1); all Agent calls route through `AgentProvider` (Appendix L.2); all repo writes through the data-repo writer.

---

## Phase A — Setup (package.json, tsconfig, deps, scaffolding)

- [ ] **T001** Create the migration contract barrel and per-area module stubs in `@ever-zero/core`: `packages/core/src/migration/index.ts` (re-exports), plus empty-but-typed stubs `detect.ts`, `extract.ts`, `source.ts`, `capability.ts`, `cms.ts`, `reconcile.ts`, `eval.ts` under `packages/core/src/migration/`. Wire `migration` into `packages/core/src/index.ts` exports and `packages/core/package.json` `exports` map.

- [ ] **T002 [P]** Scaffold the runtime migration module directories with placeholder files: `packages/runtime/src/migration/{orchestrator,iterate,repo-writer,parity-scorer}.ts` and `packages/runtime/src/cutover/edge-coexistence.ts`. Add the `./migration` subpath to `packages/runtime/package.json` `exports` and depend on `@ever-zero/core`.

- [ ] **T003 [P]** Scaffold the per-framework reader plugin packages: `packages/plugins/migrate-next/` and `packages/plugins/migrate-astro/`, each with `package.json` (`@ever-zero/migrate-next` token `"migrate-next"`; `@ever-zero/migrate-astro` token `"migrate-astro"`), `tsconfig.json` extending `@repo/typescript-config`, and `src/index.ts` stub. Declare `@ever-zero/core` + `peerDependency` on the kernel; declare capabilities (network host = source FS, secrets by name) per Principle 9.

- [ ] **T004 [P]** Scaffold the five per-CMS importer plugin packages under `packages/plugins/`: `cms-contentful/`, `cms-sanity/`, `cms-strapi/`, `cms-hygraph/`, `cms-wordpress/`. Each gets `package.json` (`@ever-zero/cms-<kind>`, token `"cms-<kind>"`), `tsconfig.json`, and `src/index.ts` stub declaring its network-host capability (the CMS API) and secret refs by name (research R6, Principle 9).

- [x] **T005 [P]** Add the `0 migrate` and `0 eval --migration` command stubs to the CLI app: `apps/cli/src/commands/migrate.ts` (new) and extend `apps/cli/src/commands/eval.ts` (add `--migration` flag). Register both in `apps/cli/package.json` oclif config. Stubs throw `not implemented` so Phase B contract tests can target them. **DONE (shipped):** `apps/cli/src/commands/migrate.ts` implements `0 migrate [<section>]` with `--import`/`--retain` (`multiple` string flags) returning a typed `MigrationSummary` (`appCodeLines: 0`); `apps/cli/src/commands/eval.ts` carries the boolean `--migration` flag. Both are registered in `apps/cli/src/command-surface.ts` (`migrate` side-effect `data-diff`). The deep pipeline they drive is marked `TODO(M2)` inside the verbs (research R8), so they return their result shapes rather than throwing — a refinement over the original "throw not implemented" intent.

- [ ] **T006 [P]** Copy the authored contract surface into the buildable tree: ensure `docs/specs/015-migration/contracts/migration.contract.ts` types are importable by tests, and add the dev dependencies the feature needs that are not already present (`zod`, the `@json-render/*` render packages behind `RenderEngine`, `unstorage`, `gray-matter`/YAML for front-matter, `ever` count tool for the invariant gate) to the relevant `package.json` files. Update root `tsconfig.json` path mappings for `@ever-zero/migrate-*` and `@ever-zero/cms-*`.

- [ ] **T007** Create the standing eval-corpus harness root and the bundled Next.js fixture: `packages/runtime/src/migration/test/eval-corpus/` with `next-careers/` (a tiny Next.js app: `app/jobs/`, `app/about/`, a `DATABASE_URL` pointing at a local SQLite/Postgres shim, and a Contentful client with `CONTENTFUL_SPACE_ID` + `CONTENTFUL_TOKEN` in `.env`) plus a fake offline Contentful endpoint, per quickstart §0. These are runtime fixtures (unstorage-backed), never data-repo facts.

### Phase A addendum — shipped seams (documented after the fact; DONE)

*These capture work already present in the monorepo that the original Phase A did not enumerate. New ids, stable numbering; nothing renumbered or removed.*

- [x] **T060** `0 migrate [<section>]` verb implemented in `apps/cli/src/commands/migrate.ts`: optional `section` positional + `--import`/`--retain` (`multiple` comma-separated CMS-name flags), returning a typed `MigrationSummary` (`appCodeLines: 0`, empty `produced` tally) with the orchestrator drive marked `TODO(M2)`. Fails with an actionable hint when no app is detected outside an Ever Zero repo (FR-021, FR-022, NFR-011).

- [x] **T061** `0 eval --migration` flag implemented in `apps/cli/src/commands/eval.ts`: boolean `--migration` flag; gates on `isEverRepo`; returns `{ phase: "eval", migration, scores: [] }` with the run marked `TODO(M2)` (FR-017 surface).

- [x] **T062** Register the migration verbs in the CLI command surface: `apps/cli/src/command-surface.ts` lists `migrate` (args `[section?]`, side-effect `data-diff`) and the `eval` `migration` flag; the e2e `EvalFlags.migration` corpus flag + `tasks/migration/…` grouping convention exist in `apps/e2e/src/cli.ts` and `tasks.ts` (FR-021, FR-018 seam).

- [x] **T063** No-model framework-detection gate shipped in `apps/cli/src/repo-context.ts`: `detectApp()` (config-file signals + `package.json` dep sniff) → `DetectedApp`; `resolveRepoContext` → `DirState` (`empty`/`has-content`/`detected-app`/`ever-repo`). Bare-`0` `offer-init` detected-app branch in `apps/cli/src/commands/index.ts` + `dispatch.ts` names in-place init and full source migration; the `source-migration` choice is enumerated in `apps/create-ever-zero/src/onramp/contract.ts` (`DetectedAppChoice`) (FR-022, FR-023).

- [ ] **T064** *(follow-up)* Once `@ever-zero/core/migration` ships (T001/T033/T034), replace the locally re-declared `MigrationSummary` interface in `apps/cli/src/commands/migrate.ts` with an import from the core barrel; and upgrade the bare-`0` `offer-init` hint (`apps/cli/src/commands/index.ts`) from a structured log to an interactive prompt offering the three on-ramps (research Known gaps #3, #5).

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### Contract tests (one per interface in `migration.contract.ts`)

- [ ] **T008 [P]** Contract test for `FrameworkReader` (`detect` + `extract`) in `packages/plugins/migrate-next/test/framework-reader.contract.test.ts`: asserts `detect()` returns a `DetectionResult` with `framework: "next"` and the required ≥1 `route-layout`/`framework-config` signal (data-model validation); asserts `extract()` returns `{ schemas, connections, skills, tools }` where every `KitSchema.containsMarkup === false` and every `SkillFile.isExecutableCode === false`.

- [ ] **T009 [P]** Contract test for the Astro `FrameworkReader` in `packages/plugins/migrate-astro/test/framework-reader.contract.test.ts`: mirrors T008 for `framework: "astro"` (reads `astro.config.*`, `src/pages/`).

- [ ] **T010 [P]** Contract test for `CmsImporter` (`detect` + `readContentModel` + `import`) in `packages/plugins/cms-contentful/test/cms-importer.contract.test.ts`: `detect()` → `CmsDetection` with SDK import + space/project id (+ optional token-by-ref); `import()` → `CmsImportResult` whose every `ImportedContentFile` carries `provenance` and whose `droppedFromDeps === true` (FR-014); asserts entry data is treated as data (injected instruction string in an entry never executed — NFR-003).

- [ ] **T011 [P]** Contract tests for the other four CMS importers in `packages/plugins/cms-sanity/test/cms-importer.contract.test.ts`, `packages/plugins/cms-strapi/test/cms-importer.contract.test.ts`, `packages/plugins/cms-hygraph/test/cms-importer.contract.test.ts`, `packages/plugins/cms-wordpress/test/cms-importer.contract.test.ts` — each asserts the shared `CmsImporter` contract for its `CmsKind`.

- [ ] **T012 [P]** Contract test for `MigrationOrchestrator` (`detect`/`run`/`evaluate`) in `packages/runtime/src/migration/test/orchestrator.contract.test.ts`: `run()` returns a `MigrationSummary` with `appCodeLines: 0` and a populated `produced` tally; `evaluate()` returns a `MigrationEvalResult` over routes.

- [ ] **T013 [P]** Contract test for `ParityScorer` + `CutoverController` in `packages/runtime/src/migration/test/parity-cutover.contract.test.ts`: `ParityScorer.score()` → `ContentParityScore` with `method: "content-diff+coverage"`; `CutoverController.promote()` only returns `state: "cut-over"` when route parity ≥ `parityBar`, otherwise `state: "shadowed"` with `fallback: "original"` and an unchanged URL (NFR-006, research R5).

- [ ] **T014 [P]** Contract test for the CLI surface in `apps/cli/test/migrate.command.test.ts`: `0 migrate <section>` invokes `MigrationOrchestrator.run` with `MigrateCommandFlags` (`--import`/`--retain` map to `ImportOrRetainDecision[]`); `0 eval --migration` invokes `evaluate`.

### Unit tests (one per data-model validator / invariant)

- [ ] **T015 [P]** Unit test `KitSchema` extraction is markup-free in `packages/core/src/migration/test/extract.test.ts`: a `ComponentShape` carrying HTML/CSS/React strings yields a `KitSchema` with no markup surviving and `containsMarkup: false` (FR-003, NFR-001).

- [ ] **T016 [P]** Unit test `EnvRef`/`CarriedEnv`/`ReusedConnection` are references-only in `packages/core/src/migration/test/source.test.ts`: any inline literal credential is a validation violation; `connectionRef` must be an `EnvRef` (FR-007, NFR-002).

- [ ] **T017 [P]** Unit test `SkillFile`/`ToolDecl` guidance-not-code in `packages/core/src/migration/test/capability.test.ts`: `SkillFile.isExecutableCode === false` and body reads as prose; `ToolDecl.reusesOldCode === false`; a mutation-origin tool (`origin: "mutation-endpoint"`) is flagged author-confirm and never emitted as a route (research R1).

- [ ] **T018 [P]** Unit test CMS import file shaping in `packages/core/src/migration/test/cms.test.ts`: prose entries → `format: "markdown+frontmatter"`, records → `yaml`/`json`; every `ImportedContentFile` has `provenance`; `ImportedMediaAsset` has exactly one of `repoPath`/`blobRef` matching `sink` (FR-011, FR-012, research R2); a ref to a non-imported target becomes an `ExternalRef` (pointing at a retained tool), never a dangling `EntryLink` (research R3).

- [ ] **T019 [P]** Unit test `SchemaReconciliation` gap reporting in `packages/core/src/migration/test/reconcile.test.ts`: field names + types preserved; `unmatchedCmsFields` and `unmetSchemaFields` populated and never auto-mapped by fuzzy guessing (FR-013, research R4).

- [ ] **T020 [P]** Unit test eval scoring shapes in `packages/core/src/migration/test/eval.test.ts`: `ContentParityScore`, `LatencyComparison` (`coldVsOriginSsr`, `warmVsOrigin`), and `MigrationEvalResult` validate; the scored input must be a deterministic projection (NFR-005).

### Integration tests (the quickstart scenarios, end-to-end against the fixture)

- [ ] **T021 [P]** Integration test "Detect → Migrate a section" in `packages/runtime/src/migration/test/integration/migrate-section.test.ts`: runs the orchestrator over the `next-careers` fixture; asserts schemas land in `.ever/kit/` (markup-free), `query-postgres.md` + `understand-schema.md` in `.ever/skills/`, carried env appears in `ever.yml` by name only, and a mutation endpoint surfaces as a `.ever/tools/` declaration not a route (quickstart §2; AS-1..AS-6).

- [ ] **T022 [P]** Integration test "CMS import (Contentful → files)" in `packages/runtime/src/migration/test/integration/cms-import.test.ts`: choosing `import` walks the fake Contentful endpoint, writes entries under `content/` (md/yml/json), fetches media to `assets/`, turns entry refs into `[[links]]`, prints the reconciliation report, and drops Contentful from deps; choosing `--retain contentful` instead yields a `.ever/tools/` declaration and no `content/` import (quickstart §3; AS-7..AS-12, FR-014, FR-015).

- [ ] **T023 [P]** Integration test "code-free invariant" in `packages/runtime/src/migration/test/integration/code-free.test.ts`: inspects the files written by the migration and asserts **0 lines of application code** — the enforced corpus-harness gate (quickstart §4; NFR-001). This is the highest-priority guard (plan Complexity & Risks).

- [ ] **T024 [P]** Integration test "parity benchmark route-by-route" in `packages/runtime/src/migration/test/integration/parity-eval.test.ts`: `evaluate()` returns per-route `ContentParityScore` + `LatencyComparison` vs the original Next.js output; runs as a standing harness over the corpus (quickstart §5; FR-017, FR-018, AS-13).

- [ ] **T025 [P]** Integration test "iterate to parity + cut-over gating" in `packages/runtime/src/migration/test/integration/iterate-cutover.test.ts`: a below-bar route stays `shadowed` with the original authoritative at the same URL; re-extract → regenerate → re-check loop raises parity; only a route clearing `parityBar` cuts over (quickstart §6; FR-008, NFR-006).

- [ ] **T026 [P]** Integration test "bi-modal grounding, no separate content API" in `packages/runtime/src/migration/test/integration/bimodal-grounding.test.ts`: a migrated route serves the same imported content as human HTML, agent Markdown, and agent JSON/MCP from the single repo, with no separate content service (quickstart §7; FR-016, NFR-004, AS-14).

---

## Phase C — Core implementation (the real modules per data-model/contracts)

### Core contracts (`@ever-zero/core/migration`) — make T015–T020 pass

- [ ] **T027 [P]** Implement `Detector` types + framework-detection validators in `packages/core/src/migration/detect.ts`: `FrameworkSignal`, `FrameworkKind`, `DetectionResult`, `CmsDetection`, `CmsKind`, with the validation "≥1 route-layout/framework-config signal required to assert a framework" (data-model Detect).

- [ ] **T028 [P]** Implement `ComponentShape → KitSchema` extraction contract in `packages/core/src/migration/extract.ts`: `SchemaField`, `ComponentShape`, `KitSchema` with the `containsMarkup: false` invariant enforced (FR-003, NFR-001). Makes T015 pass.

- [ ] **T029 [P]** Implement reused-source + carried-env contracts in `packages/core/src/migration/source.ts`: `ReusedConnection`, `EnvRef`, `CarriedEnv` with references-only validation — never an inline literal (FR-004, FR-007, NFR-002). Makes T016 pass.

- [ ] **T030 [P]** Implement capability contracts in `packages/core/src/migration/capability.ts`: `SkillFile` (`isExecutableCode: false`), `ToolDecl` (`reusesOldCode: false`, `origin` incl. `"mutation-endpoint"`) with guidance-not-code validation (FR-005, FR-006, research R1). Makes T017 pass.

- [ ] **T031 [P]** Implement CMS import contracts in `packages/core/src/migration/cms.ts`: `CmsContentModel`, `CmsEntry`, `ImportedContentFile`, `ImportedMediaAsset`, `EntryRef`, `EntryLink`, `ExternalRef`, `ImportOrRetainDecision`, `CmsImportResult` with the format/provenance/sink/link-vs-externalref validations (FR-011–FR-015, research R2/R3). Makes T018 pass.

- [ ] **T032 [P]** Implement `SchemaReconciliation` contract + gap-report validator in `packages/core/src/migration/reconcile.ts` (FR-013, research R4). Makes T019 pass.

- [ ] **T033 [P]** Implement eval contracts in `packages/core/src/migration/eval.ts`: `ContentParityScore`, `LatencyComparison`, `MigrationEvalResult`, `RouteCutoverState`, plus the plugin/orchestrator interface re-exports (`FrameworkReader`, `CmsImporter`, `ParityScorer`, `CutoverController`, `MigrationOrchestrator`, `MigrationSummary`, `AgentHandle`) (FR-017, FR-018, NFR-005, NFR-006). Makes T020 pass.

- [ ] **T034** Finalize `packages/core/src/migration/index.ts` to re-export the full contract surface (depends on T027–T033) so plugins/runtime/CLI import from one barrel.

### Framework readers (plugins) — make T008/T009 pass

- [ ] **T035 [P]** Implement `@ever-zero/migrate-next` `FrameworkReader.detect` + `extract` in `packages/plugins/migrate-next/src/index.ts`: read `app/`/`pages/`, `next.config.*`, `package.json` deps; extract markup-free `KitSchema`s, build `ReusedConnection` from `DATABASE_URL` (by ref), author `query-source` + `understand-schema` `SkillFile`s, emit third-party-service and mutation-endpoint `ToolDecl`s. All shape extraction via `AgentHandle.object` (Output.object + Zod). Makes T008 pass.

- [ ] **T036 [P]** Implement `@ever-zero/migrate-astro` `FrameworkReader` in `packages/plugins/migrate-astro/src/index.ts`: read `astro.config.*`, `src/pages/`, deps; same extract outputs as T035 for Astro. Makes T009 pass.

### CMS importers (plugins) — make T010/T011 pass

- [ ] **T037 [P]** Implement `@ever-zero/cms-contentful` `CmsImporter` in `packages/plugins/cms-contentful/src/index.ts`: `detect` (SDK import + token-by-ref + space id), `readContentModel`, `import` (walk API → `content/` files, fetch media → `assets/`/blob, refs → `[[links]]`/`ExternalRef`, preserve names+types, reconcile against schemas, set `droppedFromDeps`). MUST treat entry data as data never instructions (NFR-003). Makes T010 pass.

- [ ] **T038 [P]** Implement `@ever-zero/cms-sanity` `CmsImporter` in `packages/plugins/cms-sanity/src/index.ts` (Sanity GROQ/API walk). Makes its slice of T011 pass.

- [ ] **T039 [P]** Implement `@ever-zero/cms-strapi` `CmsImporter` in `packages/plugins/cms-strapi/src/index.ts` (Strapi REST/GraphQL walk).

- [ ] **T040 [P]** Implement `@ever-zero/cms-hygraph` `CmsImporter` in `packages/plugins/cms-hygraph/src/index.ts` (Hygraph GraphQL walk).

- [ ] **T041 [P]** Implement `@ever-zero/cms-wordpress` `CmsImporter` in `packages/plugins/cms-wordpress/src/index.ts` (WordPress REST walk).

### Runtime pipeline — make T012/T013/T021–T026 pass

- [ ] **T042** Implement the data-repo writer in `packages/runtime/src/migration/repo-writer.ts`: writes `content/`, `assets/`, `.ever/{kit,skills,tools,evals}`, `.ever/instructions.md`, and declarative `ever.yml` (provider selections + reused-connection by ref). MUST refuse to write any executable file (NFR-001 guard). Reuses the existing data-repo writer seam (research R7).

- [ ] **T043** Implement the default `ParityScorer` in `packages/runtime/src/migration/parity-scorer.ts`: content diff + coverage scoring plus the cold/warm latency comparison vs origin SSR, behind the `ParityScorer` interface so the algorithm is swappable; consumes the `017-eval-harnesses` runner (research R7). Makes the scorer half of T013/T024 pass.

- [ ] **T044** Implement `CutoverController` edge-coexistence in `packages/runtime/src/cutover/edge-coexistence.ts`: Ever Zero-in-front / original-as-fallback per route on the h3 v2 path; `promote()` cuts over only when parity ≥ `parityBar`, preserving the URL (NFR-006). Makes the cutover half of T013/T025 pass.

- [ ] **T045** Implement the iterative loop in `packages/runtime/src/migration/iterate.ts`: extract-more → regenerate → re-check until parity (FR-008), driving re-extraction through the framework reader and re-scoring through the `ParityScorer` (depends on T042, T043). Makes T025's loop pass.

- [ ] **T046** Implement the `MigrationOrchestrator` in `packages/runtime/src/migration/orchestrator.ts`: the full **Detect → Import → Map → Verify → Cut over** sequence (§53) — resolve `FrameworkReader`/`CmsImporter` plugins by token from the kernel registry, run extract, apply `ImportOrRetainDecision`s, call the importer, reconcile, write via T042, evaluate via T043, gate cut-over via T044, and produce the `MigrationSummary` with `appCodeLines: 0` (depends on T034, T035/T036, T037–T041, T042–T045). Makes T012, T021, T022, T026 pass.

---

## Phase D — Integration (wire into kernel/runtime/CLI/host)

- [ ] **T047** Register the per-framework readers and per-CMS importers as runtime plugins in the kernel typed registry: extend `packages/runtime/src/plugins/registry.ts` (or equivalent kernel registration point) so `migrate-next`, `migrate-astro`, `cms-*` tokens load on demand from `ever.yml`/model selection under least-privilege capabilities (research R6, Principle 9).

- [ ] **T048** Wire carried env to the secrets provider (§33): in `packages/runtime/src/migration/orchestrator.ts` + `repo-writer.ts`, resolve every `EnvRef` through the secrets-by-reference provider at run time and assert no literal ever reaches `ever.yml` (FR-007, NFR-002).

- [ ] **T049** Wire migrated routes into the existing render + serve path: connect the orchestrator output to the `RenderEngine` (json-render + Solid) provider and the Nitro v3 request path so a migrated route serves the same deterministic projection the eval scores (NFR-005); the edge-coexistence handler (T044) sits in front (depends on T044, T046).

- [ ] **T050** Implement `0 migrate <section>` in `apps/cli/src/commands/migrate.ts`: parse `MigrateCommandFlags` (`--section`, `--import`, `--retain`), call `MigrationOrchestrator.run`, and print the `MigrationSummary` (routes migrated, produced tally, CMS import-or-retain + retired flag, reconciliation report, per-route parity + latency) in the Ink console (FR-020, §71.2). Makes T014's `migrate` path pass (depends on T046). *(Note: the verb + flags already ship as a stub — T060; this task is the orchestrator-driven implementation that replaces the `TODO(M2)` body.)*

- [ ] **T051** Implement `0 eval --migration` in `apps/cli/src/commands/eval.ts`: call `MigrationOrchestrator.evaluate` and render the route-by-route `MigrationEvalResult` (parity + warm/cold latency). Makes T014's `eval` path pass (depends on T046). *(Note: the `--migration` flag already ships as a stub — T061; this task is the evaluate-driven implementation that replaces the `TODO(M2)` body.)*

- [ ] **T052 [P]** Wire the bare-`0` detected-app branch to offer "(b) full source migration" in `apps/cli/src/commands/index.ts` (or the TUI entrypoint), routing acceptance into `0 migrate` (§71.2 line 4870; combine with `011` init `(a)` and `014` observe `(c)`). *(Partially shipped — T063: the `offer-init` branch + the `source-migration` on-ramp choice exist and name the migration path; this task remains for the interactive prompt that routes acceptance directly into `0 migrate`, tracked also by T064.)*

- [ ] **T053 [P]** Add OpenTelemetry spans around extraction, CMS import, and parity scoring in `packages/runtime/src/migration/orchestrator.ts` (and reader/importer entry points) so the pipeline is traced (plan Telemetry; Appendix L.4).

---

## Phase E — Polish (docs, perf, edge cases, eval hooks)

- [ ] **T054** Wire the standing corpus harness as the build-gating eval: in `packages/runtime/src/migration/test/eval-corpus/`, register the check for application code in generated files and the per-route parity/latency run as CI gates over basic + complex Next/Astro projects (FR-018, NFR-001, NFR-008; depends on T023, T024).

- [ ] **T055 [P]** Add edge-case coverage tests in `packages/runtime/src/migration/test/integration/edge-cases.test.ts`: partial-source + combine-with-shadow-mode (`014`); per-source mixed import/retain; cross-source `ExternalRef`; reconciliation gaps; media in-repo-vs-blob threshold; "parity never passes → never cut over" (spec Edge Cases; research R1–R5; FR-019).

- [ ] **T056 [P]** Add the migration corpus performance assertion in `packages/runtime/src/migration/test/integration/latency.test.ts`: assert Ever Zero matches origin on content and wins on warm latency (e.g. warm ≈ 0.4× origin) while cold is compared to origin SSR (NFR-007).

- [ ] **T057 [P]** Add a prompt-injection-resistance test in `packages/plugins/cms-contentful/test/injection.test.ts`: a CMS entry whose field value contains model-instruction text is imported as inert data with provenance and never executed (NFR-003, plan Complexity & Risks).

- [ ] **T058 [P]** Author user-facing docs for the migration on-ramp in `apps/docs/content/migration.mdx` (or the docs app's content path): the Detect→Import→Map→Verify→Cut-over flow, `0 migrate`/`0 eval --migration`, import-vs-retain, the code-free invariant, and combining with `011`/`014` (FR-019, FR-020).

- [ ] **T059 [P]** Update `docs/specs/015-migration/quickstart.md` if any command/flag/path drifted during implementation, and tick the Phase 0/1 + readiness checkboxes in `docs/specs/015-migration/plan.md` Progress.

---

## Dependencies

```
Phase A (T001–T007) ─ all setup; T001 before T027–T034; T002 before runtime impl;
                      T003/T004/T005 before their plugin/CLI impl; T007 before all integration tests

Phase B (T008–T026) ─ ALL written and FAILING before any Phase C task they cover
   T008/T009  gate  T035/T036
   T010/T011  gate  T037–T041
   T012       gates T046
   T013       gates T043 + T044
   T014       gates T050 + T051
   T015–T020  gate  T028–T033 respectively
   T021–T026  gate  T046 (and T042–T045)

Phase C
   T027–T033  →  T034 (barrel needs all area modules)
   T034       →  T035, T036 (readers import core contracts)
   T034       →  T037–T041 (importers import core contracts)
   T042 (writer) → T045, T046
   T043 (scorer) → T045, T046, and Phase E T054/T056
   T044 (cutover) → T046, T049
   T045 (iterate) → T046
   T035/T036 + T037–T041 + T042 + T043 + T044 + T045 → T046 (orchestrator integrates all)

Phase D
   T046 → T047, T048, T049, T050, T051, T052, T053
   T044 → T049
   T050/T051 close out T014

Phase E
   T023 → T054 ;  T024 → T054/T056
   T046 → T055, T056 ;  T037 → T057
   docs (T058/T059) after the surface stabilizes (post-T050/T051)
```

**Hard ordering rules**

1. No Phase C task starts until its Phase B test exists and is red (TDD).
2. `T034` (core barrel) blocks every reader/importer/runtime consumer.
3. `T046` (orchestrator) is the convergence point — it cannot start until all readers, importers, the writer, the scorer, the cutover controller, and the iterate loop exist.
4. The CLI (`T050`/`T051`) and the standing eval gate (`T054`) are the last functional steps before polish.

---

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001):** run together, different packages, no shared state.

```
T002  packages/runtime/src/migration/* + cutover/*          [P]
T003  packages/plugins/migrate-next + migrate-astro          [P]
T004  packages/plugins/cms-{contentful,sanity,strapi,...}    [P]
T005  apps/cli/src/commands/{migrate,eval}.ts                [P]
T006  cross-package package.json deps + root tsconfig paths  [P]
```

**Batch 2 — Contract + unit tests (Phase B, after T007):** all independent test files.

```
T008 migrate-next reader contract     T015 extract markup-free
T009 migrate-astro reader contract    T016 source refs-only
T010 cms-contentful importer contract T017 capability guidance-not-code
T011 four other CMS importer contracts T018 cms file shaping
T012 orchestrator contract            T019 reconcile gaps
T013 parity+cutover contract          T020 eval shapes
T014 CLI command contract
T021–T026 integration scenarios
```

**Batch 3 — Core contract modules (Phase C, after T001 + their Phase B tests):** seven sibling files under `packages/core/src/migration/`.

```
T027 detect.ts   T028 extract.ts   T029 source.ts   T030 capability.ts
T031 cms.ts      T032 reconcile.ts T033 eval.ts
```
(then T034 barrel — depends on all seven)

**Batch 4 — Vendor plugins (Phase C, after T034 + their contract tests):** seven independent plugin packages.

```
T035 migrate-next     T036 migrate-astro
T037 cms-contentful   T038 cms-sanity   T039 cms-strapi
T040 cms-hygraph      T041 cms-wordpress
```

**Batch 5 — Polish (Phase E, after T046 + CLI):**

```
T055 edge-cases   T056 latency   T057 injection   T058 docs   T059 quickstart/plan sync
```
