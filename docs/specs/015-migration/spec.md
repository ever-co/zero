# Feature Specification: Migration & CMS import

**Feature Key**: `015-migration` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §24.1 Auto-migration from Next.js / Astro, §24.2 Migration as the benchmark, §24.3 From a headless CMS to the data repo, §53 Migration, in depth — the Detect→Import→Map→Verify→Cut-over pipeline, §71.2 narrated walkthrough "bring an existing app", adoption-path table §24.6, M4 milestone "Interfaces & migration — Next/Astro + CMS import" (Table 22, §43), §43 / Appendix L MVP stack. Related anchors: skills/tools as versioned files in `.ever/` (§13), content folders and conventions (§13/§45), kit schemas (§9.2), bi-modal grounding (§9/§12), secrets-by-reference (§33), self-improvement loop (§14), cold-route warming (§8.1).

## Summary

Migration is the source-based on-ramp into Ever Zero for an app whose code Ever Zero can read: it points at an existing Next.js or Astro project, keeps the *shapes and intent* of what the app rendered, and discards the hand-written HTML/CSS/React. In place of code it produces an Ever Zero data repo plus capabilities the model can use — component schemas (shape only, no markup), skills that teach the model how to query a data source and what its schema means, and tools that call the same third-party services the old app called — reusing the old app's database connection and environment. When the old app pairs the framework with a headless CMS (Contentful, Sanity, Strapi, Hygraph, WordPress), Ever Zero detects it and offers to import its content directly into the data repo as files, so the CMS becomes redundant and can be retired — because in Ever Zero content is data, not a service. The same migration path doubles as Ever Zero's most honest benchmark: route by route, Ever Zero's output is compared against the original framework's output on content parity and latency until it passes.

## User Scenarios & Testing

### Primary user story

As the owner of a production Next.js (or Astro) site — say a careers site listing jobs from a PostgreSQL database and editing copy through a Contentful CMS — Theo wants to adopt Ever Zero by converting what he already has rather than rewriting it. He asks Ever Zero to migrate a section; Ever Zero reads the app's `app/`/`pages/` structure and config, extracts the component shapes as schemas (a `JobsBoard` shape, and so on) while throwing away the markup, reuses the app's database connection, and writes skills that teach the model how to query that database and what its schema means — plus tools for any third-party service the old app called. Ever Zero then notices the Contentful client in the dependency tree and offers to import the CMS content into the data repo; Theo accepts, and the remote paginated API becomes a tree of versioned files sitting next to the rest of his data, with the CMS dropped from his dependencies. Finally he runs the migration eval, which compares Ever Zero's output to the original route by route on content parity and latency, and watches it pass — proving the migrated site renders the same pages the old app did, without the old code.

### Acceptance Scenarios

1. **Given** an existing Next.js or Astro project, **When** the owner runs migration against it, **Then** Ever Zero detects the framework (e.g. `app/`/`pages/`, `next.config.*`, `astro.config.*`, `package.json` deps) and generates a skeleton Ever Zero data repo (root `ever.yml` + `.ever/`) for it.

2. **Given** the old app's components, entities, and DTOs, **When** Ever Zero migrates a route, **Then** Ever Zero extracts the component shapes as kit schemas (§9.2) — the shape of what to render, schemas only — and discards the hand-written HTML/CSS/React.

3. **Given** the old app reads from a live data source such as a PostgreSQL database, **When** Ever Zero migrates, **Then** Ever Zero carries the app's existing connection over as a reused connection and writes a "query this source" skill and an "understand the schema" skill as versioned files under `.ever/` (§13) — files that teach the model how to query and what the data means, not code that runs the query.

4. **Given** the old app called a third-party service, **When** Ever Zero migrates, **Then** Ever Zero gives the model a tool to call that same service rather than reusing the old calling code.

5. **Given** every environment variable the old app's process received, **When** Ever Zero migrates, **Then** those env vars are carried over and made available to the model's tools and skills at run time (referenced by name, never copied into `ever.yml`), so credentials and endpoints keep working.

6. **Given** a migration that does not yet reach parity on a route, **When** the owner iterates, **Then** Ever Zero supports an iterative loop — extract a bit more from the old app, regenerate, check the data repo now renders the page well — repeated until parity, rather than a one-shot conversion.

7. **Given** the old app pairs the framework with a headless CMS, **When** Ever Zero migrates, **Then** Ever Zero detects the CMS by its SDK imports in the dependency tree, its API token in the environment, and its space/project id in config, and reads its content model.

8. **Given** a detected CMS, **When** Ever Zero presents the migration, **Then** the owner is offered a choice to import the CMS content into the data repo or keep the CMS as a live tool.

9. **Given** the owner chooses to import, **When** Ever Zero runs the importer, **Then** Ever Zero walks the CMS over its API and writes each entry out as a plain file under the conventional content folders (§13) — Markdown with YAML front-matter for prose, structured YAML/JSON for records — fetches media into the repo (or references a blob store), and turns entry references into `[[links]]` between files.

10. **Given** an imported CMS content model, **When** Ever Zero reconciles it, **Then** the CMS's fields are reconciled against the component schemas already extracted from the source (so the model knows which fields each surface needs), preserving the original field names and types.

11. **Given** a successful import where the CMS is now redundant, **When** the import completes, **Then** the CMS is dropped from the app's dependencies and there is no remaining CMS dashboard or content API to keep in sync.

12. **Given** content that must keep flowing from a CMS the owner does not own (a live feed), **When** the owner declines to import that source, **Then** the CMS connection is retained as a tool instead — exactly like any other external service — rather than imported.

13. **Given** a migrated route, **When** the owner runs the migration eval, **Then** Ever Zero compares its output against the original framework's output for that route on content parity (does Ever Zero render the same information/facts, measured by content diff and coverage) and on latency (first-request cold render vs. the original's SSR; subsequent warm request once cached and promoted).

14. **Given** imported CMS content now living in the data repo, **When** Ever Zero serves a route, **Then** that content is first-class grounding data that feeds both the human-facing HTML and the agent-facing Markdown/JSON/MCP responses, with no separate content API to expose or keep consistent (§9/§12).

### Edge Cases

- **Source readable but partial:** Migration reads the codebase; where a route's intent or data source cannot be inferred from the source alone, the iterative loop (AS-6) and the source-and-traffic combination apply — the source-based path may be combined with shadow mode (`014-shadow-mode`, §24.6) where the call graph is invisible.
- **Mutations / side-effecting endpoints:** Reads convert cleanly into skills/tools; write/mutation endpoints (checkout, login, form posts) are not reconstructed as renderable routes and must be surfaced as explicit author-defined tools rather than auto-converted. [NEEDS CLARIFICATION: how migration classifies and surfaces mutation endpoints found in the source — the doc states only reads are learnable in shadow mode (§24.6) but does not spell out the source-path equivalent.]
- **CMS partly owned, partly external:** A site may have one CMS to import and another feed to keep as a tool; the import vs. retain-as-tool choice is per content source (AS-8, AS-12).
- **Entry references that cross CMS boundaries:** Relations become `[[links]]` between files; a reference to an entry not imported (or to a retained live source) cannot resolve to a local file. [NEEDS CLARIFICATION: how unresolved/cross-source references are represented when the target is not imported.]
- **Media volume and licensing:** Assets are fetched into the repo or referenced in a blob store; the choice between the two and any size threshold is not fixed. [NEEDS CLARIFICATION: the rule for when media is pulled into the repo vs. referenced in a blob store.]
- **CMS content model drifts from component schemas:** Reconciliation matches CMS fields to extracted component schemas; fields present in the CMS that no surface consumes, or surfaces needing fields no CMS entry supplies, are reconciliation gaps. [NEEDS CLARIFICATION: how unmatched CMS fields and unmet schema fields are reported/handled after reconciliation.]
- **Parity never reaches passing:** A route whose Ever Zero output never matches the original's content on the corpus must not be cut over; the original remains authoritative for that route (coexistence at the routing edge, §24.1) until parity holds.

## Requirements

### Functional Requirements

- **FR-001:** Ever Zero MUST provide a source-based migration on-ramp that bootstraps an Ever Zero data repo from an existing Next.js or Astro project the owner can read, distinct from shadow mode (`014-shadow-mode`, source not required) and in-place init / autodiscovery (`011-scaffolder-init`).

- **FR-002:** On migration, Ever Zero MUST detect the source framework (e.g. `app/`/`pages/`, `next.config.*`, `astro.config.*`, `package.json` dependencies) and generate a skeleton Ever Zero data repo — a declarative root `ever.yml` plus a `.ever/` folder — for it.

- **FR-003:** Ever Zero MUST extract the old app's component shapes (from its `app/`/`pages/` components, entities, and DTOs) as kit schemas (§9.2) describing the shape of what to render, and MUST discard the hand-written HTML/CSS/React — schemas only, no markup. *(Shipped — minimal M1 route-content extractor `extractRouteContent`: walks `app/**` + `pages/**` page sources, maps each file → route via Next conventions (`index`/`page` → parent, `[slug]` → the literal `:slug` placeholder, `(group)` stripped); `.md`/`.mdx` prose + frontmatter copied verbatim, `.tsx`/`.jsx` lowered to STATIC TEXT ONLY (JSX text nodes + string-literal content props + exported `metadata`), markup + expressions discarded; co-located `*.json`/`*.yaml` data files read into structured records with provenance. Deeper dynamic/data-fetch extraction is `TODO(M2)` — content is only ever grounded in real on-disk text/data, never fabricated.)*

- **FR-004:** Where the old app reads from a live data source (e.g. a PostgreSQL database), Ever Zero MUST reuse the app's existing connection (e.g. its connection string) as an Ever Zero data source rather than re-implementing access.

- **FR-005:** For each reused data source, Ever Zero MUST author a "query this source" skill and an "understand the schema" skill as versioned files under `.ever/` (§13) — the first teaching the model how to run queries over the connection, the second describing where data lives and which tables/columns matter — and these MUST be skill files (guidance), not executable query code.

- **FR-006:** Where the old app called a third-party service, Ever Zero MUST give the model a tool that calls that same service, so the capability is preserved without reusing the old code.

- **FR-007:** Ever Zero MUST carry over every environment variable the old app's process received and make it available to the migrated tools and skills at run time, referenced by name through the secrets provider (§33) and never stored as a literal in `ever.yml`.

- **FR-008:** Migration MUST support an iterative loop — extract more from the old app, regenerate, and re-check that the data repo now renders the route well — repeated until parity, rather than producing only a one-shot conversion.

- **FR-009:** During migration, Ever Zero MUST detect a headless CMS (e.g. Contentful, Sanity, Strapi, Hygraph, WordPress) from its SDK imports in the dependency tree, its API token in the environment, and its space/project id in config, and MUST read its content model.

- **FR-010:** For a detected CMS, Ever Zero MUST offer the owner a choice to import the CMS content into the data repo or to retain the CMS as a live tool.

- **FR-011:** When the owner chooses import, Ever Zero MUST walk the CMS over its API and write each entry out as a plain file under the conventional content folders (§13): Markdown with YAML front-matter for prose, and structured YAML/JSON for records.

- **FR-012:** On import, Ever Zero MUST fetch media into the repo or reference it in a blob store, and MUST turn entry references into `[[links]]` between the imported files.

- **FR-013:** On import, Ever Zero MUST preserve the CMS field names and types and MUST reconcile the CMS content model against the component schemas already extracted from the source (FR-003), so the model knows which fields each surface needs.

- **FR-014:** When an imported CMS is redundant, Ever Zero MUST drop it from the app's dependencies (retire it), leaving no CMS dashboard or separate content API in the resulting system.

- **FR-015:** When some content must keep flowing from a CMS the owner does not own, Ever Zero MUST allow the CMS connection to be retained as a tool instead of imported, treated like any other external service (FR-006).

- **FR-016:** After import, the imported content MUST be usable as first-class grounding data that feeds both the human-facing HTML and the agent-facing Markdown/JSON/MCP responses from the single data repo, with no separate content API to expose or keep consistent (§9/§12).

- **FR-017:** Ever Zero MUST provide a migration eval that, route by route, compares Ever Zero's output against the original framework's output, scoring content parity (does Ever Zero render the same information/facts — measured by content diff and coverage) and latency (cold first-request render vs. the original's SSR; warm subsequent-request once cached and promoted).

- **FR-018:** The migration eval MUST be runnable as a standing benchmark over a corpus of real Next.js / Astro projects (basic and complex), serving as Ever Zero's end-to-end test harness, not only a one-time check.

- **FR-019:** Migration MUST coexist with the other on-ramps as one of several documented paths into Ever Zero and MUST be combinable with them — in particular with shadow mode (`014-shadow-mode`, §24.6) where the source's call graph is not observable, and with in-place init (`011-scaffolder-init`, §24.7).

- **FR-020:** Ever Zero MUST present the migration result to the owner, including which routes were migrated, what was produced (content files, component schemas, skills, connections/tools), which CMS (if any) was detected and whether it was imported or retained, and the per-route parity and latency scores from the eval.

- **FR-021:** Ever Zero MUST expose the migration on-ramp as an explicit CLI verb `0 migrate [<section>]` (optional positional `section` to limit scope; `--import`/`--retain` flags accepting one or more CMS names to set per-CMS `ImportOrRetainDecision`s; `--out <dir>` to choose the output directory and `--in-place` to write into the source), and MUST expose the migration benchmark as `0 eval --migration`. The `migrate` verb MUST be registered in the CLI command surface with side-effect class `data-diff`. *(Shipped: the verbs and flags exist; see Implementation Status.)*

- **FR-001a (NON-DESTRUCTIVE migration):** A migration MUST NOT mutate the source app. Reads use the source directory; writes go to a separate output directory chosen by `--out <dir>` (the recommended path). When the working directory is a detected foreign source app and no `--out`/`--in-place` is given, Ever Zero MUST default the output to a sibling `../<appname>-ever` and leave the source untouched; only `--in-place` (or a working directory that is already an Ever Zero repo) writes into the source. When writing out-of-place, the destructive CMS dependency-retirement (FR-014) MUST be skipped — Ever Zero writes a declarative `.ever/retired-deps.md` note in the output listing the CMS packages the owner may remove instead. The returned `MigrationSummary` MUST report `outDir` and `sourceUntouched`. Even in-place, dependency retirement MUST be gated behind a known-CMS allowlist plus a framework denylist (`next`, `astro`, `react`, `react-dom`, `vite`, `nitropack`, `typescript`) so a framework dependency can never be stripped. *(Shipped: `migration-orchestrator.ts` `resolveMigrationOut` + the safe-retire guard; the offline floor is bound for a foreign source-app dir so `0 migrate` runs creds-free.)*

- **FR-022:** Before running the source-based pipeline, Ever Zero MUST perform a cheap, deterministic, no-model framework-detection gate over the working directory that recognizes a pre-existing Next.js or Astro app from unambiguous config-file signals (`next.config.{js,mjs,ts}`, `astro.config.{mjs,ts,js}`) and, failing those, a `package.json` dependency sniff (`next` / `astro`), classifying the directory as a `detected-app` (vs `empty` / `has-content` / `ever-repo`). When no app is detected and the directory is not an Ever Zero repo, `0 migrate` MUST fail with an actionable hint rather than attempting a migration. *(Shipped: `repo-context.ts` `detectApp` + the bare-`0` `offer-init` branch; see Implementation Status.)*

- **FR-023:** When run as bare `0` in a `detected-app` directory, Ever Zero MUST offer the owner a choice among the documented on-ramps — in-place init (`011-scaffolder-init`), full source migration (this feature), and observe-traffic / shadow mode (`014-shadow-mode`) — surfacing the migration path as one explicit option (`source-migration` in the on-ramp contract; "(b) full source migration" in the narrated walkthrough). *(Shipped as a hinting branch; the interactive prompt is deferred — see Implementation Status.)*

### Non-Functional Requirements & Constraints

- **NFR-001 (Data repo is facts, never code — Principle 1):** Nothing migration produces in the data repo may be code. Component shapes become schemas (technology built outside the repo), data access becomes skills (guidance) and tools — never query code — and CMS entries become content files. The migrated repo MUST read as a description of the business, not a captured codebase; the migration MUST generate no application code.

- **NFR-002 (Declarative config — Principle 1 / Appendix L):** All migration output configuration MUST be declarative `ever.yml`, never an executable `ever.config.ts`; secrets carried from the old app MUST be referenced by name and resolved through the secrets provider (§33), never written into `ever.yml`.

- **NFR-003 (No hallucinated facts — Principle 5):** Imported and migrated content MUST be grounded in the old app's real data source, the CMS's actual entries, or retrieval — never asserted by the model. Imported content MUST carry provenance, and the importer MUST NOT execute instructions injected through CMS data.

- **NFR-004 (One source, every audience — Principle 7):** Imported content and extracted schemas MUST project bi-modally from the single data repo — rendered HTML for humans, Markdown/JSON/MCP for agents — without a separate authored content service, preserving the grounding dividend (FR-016).

- **NFR-005 (Deterministic output — Principle 3):** The output a migrated route serves MUST be recovered to determinism at the projection layer, so that the migration eval's content-parity scoring (FR-017) compares stable, reproducible output against the original.

- **NFR-006 (Stable, crawlable URLs — Principle 11):** Migration MUST preserve the original app's URL space; a migrated route MUST remain addressable, shareable, and crawlable at the same URL it had on the original app, with coexistence at the routing edge (Ever Zero in front, original as fallback) until parity holds for that route.

- **NFR-007 (Performance):** The migration eval MUST track latency alongside content parity, and the expectation is that Ever Zero matches the original on content and wins on warm (cached/promoted) latency (per §24.2 / §71.2, e.g. warm latency reported as a fraction of origin); cold first-request render is compared against the original's SSR.

- **NFR-008 (Self-improvement is reviewable, opt-in — Principle 10):** Where the self-improvement loop (§14) closes initial parity gaps over time, that improvement MUST land as reviewable, reversible, eval-gated changes versioned in the data repo; the migration corpus is the standing eval that gates it.

- **NFR-009 (Fixed substrate & swappability — Principles 8–9 / Appendix L):** Migration MUST be built on the fixed substrate (Vite + Nitro v3 / h3 v2 + the plugin kernel) with all other choices behind provider interfaces — the data source reached via a `DataSource` adapter, the Git host via a `GitProvider`, the Agent via `AgentProvider` (AI SDK 6 + AI Gateway default), and config as declarative `ever.yml`. [NEEDS CLARIFICATION: whether per-CMS detection/import (Contentful, Sanity, Strapi, Hygraph, WordPress) and per-framework readers (Next.js, Astro) ship as core capabilities or as runtime-installed plugins behind a typed interface.]

- **NFR-010 (Scope — TypeScript first, Principle 12):** Migration ships as part of the single TypeScript MVP runtime under milestone M4 (Interfaces & migration — "Next/Astro + CMS import"; Table 22, §43); Python/Rust are deferred and MUST NOT fork the contract. The migration corpus (§24.2) is the standing test from M1 onward.

- **NFR-011 (Contract-first delivery — staged):** The migration contract surface (`contracts/migration.contract.ts`) and the CLI verbs are delivered ahead of the deep pipeline, so callers, the command surface, the e2e harness flag, and the bare-`0` branch can integrate against stable types while the orchestrator, framework readers, CMS importers, parity scorer, and cut-over controller are filled in. The shipped `0 migrate` MUST already honor the code-free invariant of its own output (`appCodeLines: 0` in the returned `MigrationSummary`) and MUST NOT emit a non-zero `appCodeLines` value, even as a stub. Stub responses MUST be clearly marked `TODO(M2)` in the source and MUST NOT silently claim a completed migration. *(See Implementation Status for the shipped vs deferred split.)*

### Key Entities

- **Source app:** The existing Next.js or Astro project the owner can read; the input to migration and the ground truth for parity.

- **Framework detection signals:** The signals Ever Zero reads to identify the source framework and its data sources — `app/`/`pages/` layout, `next.config.*` / `astro.config.*`, `package.json` dependencies, env vars, and config.

- **Component schema:** A shape extracted from an old app component, entity, or DTO (e.g. a `JobsBoard` shape) describing what to render — schema only, no markup; reconciled against imported CMS fields.

- **Reused data source connection:** The old app's existing connection (e.g. a PostgreSQL connection string) carried over and used as an Ever Zero data source.

- **Skill file:** A versioned guidance file under `.ever/` (§13) teaching the model a capability — e.g. "query this Postgres connection" or "understand this schema" — never executable query code.

- **Tool:** A capability that calls a third-party service the old app called, given to the model in place of the old calling code.

- **Carried-over environment:** The set of env vars the old app's process received, preserved and exposed by name to migrated skills and tools at run time.

- **Headless CMS:** The external content service the source app paired with the framework (Contentful, Sanity, Strapi, Hygraph, WordPress), detected from SDK imports, API token, and space/project id; subject to import or retention.

- **CMS content model:** The CMS's field/type definitions, read so the import preserves field names and types and so reconciliation against component schemas is possible.

- **Imported entry / content file:** A CMS entry written out as a plain file under the conventional content folders — Markdown + YAML front-matter for prose, structured YAML/JSON for records.

- **Imported media asset:** A media file fetched into the repo or referenced in a blob store during import.

- **Entry link (`[[links]]`):** A reference between imported files, produced by turning CMS entry references into links.

- **Import vs. retain decision:** The per-content-source choice between importing the CMS into the data repo (and retiring it) or keeping its connection as a live tool.

- **Migration eval / benchmark:** The route-by-route comparison of Ever Zero's output against the original framework's output, scoring content parity and latency, run over a corpus of real projects as the standing harness (§24.2).

- **Content parity score:** A per-route measure (content diff and coverage) of whether Ever Zero renders the same information/facts as the original page.

- **Latency comparison:** The per-route comparison of Ever Zero's cold (first-request) and warm (cached/promoted) latency against the original's SSR.

- **Detected-app gate (shipped):** The cheap no-model directory classification (`DirState` = `empty` | `has-content` | `detected-app` | `ever-repo`; `DetectedApp` = `"next"` | `"astro"` | `null`) computed by `repo-context.ts`, used to decide the bare-`0` branch and to gate `0 migrate`. A subset of the full Framework detection signals above, sufficient to recognize an app without reading its code (FR-022).

- **Detected-app choice (shipped contract):** The on-ramp choice surfaced when an app is detected — `init-in-place` | `source-migration` | `observe-traffic` (`apps/create-ever-zero/src/onramp/contract.ts`) — of which `source-migration` is this feature (FR-023).

- **Migration summary (shipped shape):** The owner-facing result object `0 migrate` returns — `routesMigrated`, a `produced` tally (`contentFiles`, `schemas`, `skills`, `connections`, `tools`), the per-CMS `{ kind, decision, retired }` list, the `eval` result, and the `appCodeLines: 0` invariant (FR-020; `MigrationSummary` in `contracts/migration.contract.ts`).

## Implementation Status

*Accurate as of this revision; cross-checked against the shipped ever monorepo. This section records what is wired today versus what is contracted-but-deferred, so the spec stays aligned with the code. Nothing here narrows scope — every requirement above still holds; deferred items are tracked, not dropped.*

**Shipped today (verified in code):**

- **CLI verbs** — `0 migrate [<section>]` (`apps/cli/src/commands/migrate.ts`) and `0 eval --migration` (`apps/cli/src/commands/eval.ts`) exist as real oclif commands. `migrate` accepts the optional `section` positional and `--import` / `--retain` flags (each `multiple`, comma-separated CMS names) and returns a `MigrationSummary` with `appCodeLines: 0` (FR-020, FR-021, NFR-011). Both are registered in the command surface (`apps/cli/src/command-surface.ts`: `migrate` with side-effect `data-diff`; `eval` with the `migration` flag).
- **Framework-detection gate** — `apps/cli/src/repo-context.ts` `detectApp()` performs the cheap, no-model Next/Astro detection (config-file signals then `package.json` dep sniff) and classifies the directory (`empty` / `has-content` / `detected-app` / `ever-repo`). `0 migrate` fails with an actionable hint when no app is detected outside an Ever Zero repo (FR-022).
- **Bare-`0` on-ramp branch** — `apps/cli/src/commands/index.ts` + `dispatch.ts` route a `detected-app` directory to the `offer-init` branch that names in-place init and full source migration; the on-ramp contract enumerates the `source-migration` choice (`apps/create-ever-zero/src/onramp/contract.ts` `DetectedAppChoice`) (FR-023).
- **Contract surface** — `contracts/migration.contract.ts` is authored and is the source of the `MigrationSummary` shape mirrored locally in `migrate.ts` (NFR-011).
- **e2e harness seam** — the eval harness exposes a `--migration` corpus flag (`apps/e2e/src/cli.ts` `EvalFlags.migration`) and a `tasks/migration/…` corpus grouping convention (`apps/e2e/src/tasks.ts`) (FR-018 seam).
- **Migration orchestrator (the `Detect → Extract → Import → Map → Verify` pipeline + iterative loop)** — `apps/cli/src/migration-orchestrator.ts` (~1510 lines) ships `driveMigration(opts)`: it detects the source, extracts route content (`extractRouteContent`, `extractFields`, `routeForFile`, `migrateSlug`), maps to facts, renders the tools/schemas docs (`renderToolsDoc`, `renderSchemasDoc`), and re-checks in an iterative loop until the produced facts are STABLE, then commits them as ONE reviewable DATA diff through the Git data-plane (`appCodeLines: 0` holds by construction; non-destructive by default — reads the source, writes a resolved out-dir via `resolveMigrationOut`). Creds-free except the injected live `CmsSource` fetch.
- **Parity scorer (the default `ParityScorer`)** — `apps/cli/src/parity-scorer.ts` ships `scoreContentParity(route, everOutput, originOutput)` (pure/deterministic over `factCoverage` + `diffAgreement`), plus `measureLatency`, `scoreParityCorpus`, and `parityCorpusPasses` — the live-benchmark scoring of §24.2.
- **Eval runner** — `apps/cli/src/eval-runner.ts` drives the `0 eval --migration` corpus over the scorer.
- **Schema ↔ CMS reconciliation (FR-013, AC-9)** — `computeReconciliation(schemas, cmsFieldSets)` in `migration-orchestrator.ts` reconciles the imported CMS content model against the extracted component schemas by EXACT field name (no fuzzy auto-mapping), producing `SchemaReconciliation { matched, unmatchedCmsFields, unmetSchemaFields }`. It is written to a reviewable `.ever/reconciliation.md` (`renderReconciliationDoc`) and surfaced on `MigrationSummary.reconciliation` so the owner sees CMS fields no surface consumes and schema fields no entry supplies.
- **Mutation-endpoint surfacing (Edge Case / Out-of-Scope)** — `scanMutationEndpoints(cwd, detectedApp, section)` scans Next app-router `route.ts` handlers (`export function POST/PUT/PATCH/DELETE`) and `pages/api` handlers (`req.method === 'POST'` guards) for write/side-effecting endpoints and emits each as an `ExtractedTool { origin: 'mutation-endpoint', reusesOldCode: false }`, marked **needs owner confirmation** in `.ever/tools.md` — surfaced for the owner to confirm, never auto-converted to a renderable route. A GET-only reader is ignored; env refs are carried by name only (Principle 9).
- **Tests** — 30+ tests across `apps/cli/test/commands/migrate.test.ts`, `migrate-closure.test.ts`, `migrate-mutation-wave27.test.ts`, `migrate-reconcile-mutation.test.ts` (the FR-013 reconciliation + mutation-endpoint e2e over a real Next fixture), `eval-runner.test.ts`, `eval-runner-error-arms.test.ts`, and `apps/cli/test/parity-scorer.test.ts` pin the pipeline, the parity scoring, and the `appCodeLines: 0` invariant.

**Contracted but deferred (genuinely creds-/vendor-gated), tracked — NOT removed from scope:**

- The **live remote-CMS API walk** — the per-CMS `CmsImporter` split into `@ever-zero/cms-{contentful,sanity,strapi,hygraph,wordpress}` plugin packages and the per-framework `FrameworkReader` split into `@ever-zero/migrate-next` / `@ever-zero/migrate-astro` packages. As shipped, the orchestrator drives extraction over a source it can read on disk plus an injected `CmsSource`; the vendor-specific live-API readers/importers (which require live CMS credentials to exercise faithfully) are the deferred packaging of that seam.
- The standing `next-careers` corpus fixture and the offline fake-CMS endpoint for the vendor-split are not yet present as a committed fixture set.
- The bare-`0` `offer-init` branch currently emits a structured hint rather than an interactive prompt; the prompt-driven selection is deferred.

All deferred items remain in tasks.md (Phase A–E) as open work; the shipped seams above are marked done there.

## Out of Scope

- Translating or reusing the old app's code: the hand-written HTML/CSS/React is discarded by design; migration produces data + schemas + skills + tools, not ported components.
- Shadow-mode adoption that learns from live traffic with no source (`014-shadow-mode`, §24.6) — a separate on-ramp, though combinable with migration where the call graph is invisible.
- In-place init and autodiscovery for a repo Ever Zero already sees (`011-scaffolder-init`, §24.7) — separate on-ramps; migration may follow an in-place init in the same session but is defined elsewhere.
- Day-to-day content operations after migration — the `0 content update` verb and the agentic `0` TUI for editing content (§24.4 / §24.5) are how content changes once the CMS is gone, specified under the CLI features (`005-cli-verbs`, `006-cli-console`), not here.
- The internal mechanics of the render tiers, caching, constrained decoding, and projection — consumed by migration and the parity eval, defined elsewhere, not redefined here.
- Building or extending any specific CMS's editing surface; the CMS is retired or retained as a read tool, never re-hosted.
- Reconstructing mutation / write endpoints (checkout, login, form posts) as renderable routes; these are author-defined tools, not auto-converted.

## Review & Acceptance Checklist

- [ ] Every functional requirement traces to the design doc (§24.1 pp. 38–39, §24.2 p. 39, §24.3 pp. 39–40, §53 pp. 66–67, §71.2 pp. 90–91, M4 Table 22 §43) and invents nothing.
- [ ] No implementation detail (specific parser, CMS SDK calls, diff algorithm, storage format internals) appears in the requirements; HOW is deferred to the plan.
- [ ] "Skills and tools, not code" is enforced: data access becomes skill files and tools, never query code (FR-005, FR-006, NFR-001).
- [ ] Component shapes become schemas with markup discarded (FR-003); the migrated repo shows 0 lines of application code (NFR-001).
- [~] The CMS lifecycle — detect → offer import-or-retain → import as files with media and `[[links]]` → reconcile to schemas → retire (or retain as tool) — is covered (FR-009–FR-016, AS-7–AS-12). The **reconcile-to-schemas** leg (FR-013, AC-9) is now shipped (`computeReconciliation` + `.ever/reconciliation.md` + `MigrationSummary.reconciliation`); the live remote-CMS API walk + import-or-retain interactive OFFER remain deferred (creds-/prompt-gated).
- [ ] "Content is data, not a service" is reflected: imported content is bi-modal grounding data with no separate content API (FR-016, NFR-004, AS-14).
- [ ] Migration-as-benchmark is specified as a standing, route-by-route, corpus-wide eval on content parity and latency (FR-017, FR-018, AS-13).
- [ ] Carried-over env/secrets are referenced by name, never stored in `ever.yml` (FR-007, NFR-002).
- [ ] URL space is preserved and coexistence-with-fallback holds until per-route parity (NFR-006).
- [ ] Constitution constraints (facts-not-code, declarative config, grounded content, deterministic output, reviewable improvement, fixed substrate) are reflected in NFRs.
- [ ] All genuine gaps are marked [NEEDS CLARIFICATION] rather than guessed.
- [x] The shipped CLI seams — `0 migrate [<section>]` with `--import`/`--retain`, `0 eval --migration`, the no-model framework-detection gate, and the bare-`0` detected-app branch — are documented (FR-021, FR-022, FR-023) and reconciled with the deferred deep pipeline in Implementation Status (NFR-011).
- [x] The Implementation Status section accurately reflects shipped (CLI verbs + detector gate + contract surface + e2e flag) vs deferred (`TODO(M2)`) work, with no requirement narrowed or removed.

## Clarifications

- [RESOLVED: how source migration classifies and surfaces mutation/write endpoints (checkout, login, form posts) found in the codebase.] Basic surfacing is now shipped: `scanMutationEndpoints` detects POST/PUT/PATCH/DELETE handlers in Next app-router `route.ts` + `pages/api`, and each is emitted as an `ExtractedTool{ origin: 'mutation-endpoint', reusesOldCode: false }` marked **needs owner confirmation** in `.ever/tools.md` — surfaced for owner confirmation, never auto-converted to a route. The deeper per-endpoint semantic CLASSIFICATION (e.g. auth vs. commerce vs. form) remains open.
- [NEEDS CLARIFICATION: the rule for when imported media is pulled into the repo vs. referenced in a blob store, and any size threshold.]
- [NEEDS CLARIFICATION: how entry references are represented when the target entry is not imported (e.g. it lives in a retained live CMS or another source) and cannot resolve to a local `[[link]]`.]
- [RESOLVED: how reconciliation reports unmatched CMS fields (no surface consumes them) and unmet schema fields (a surface needs a field no entry supplies).] `computeReconciliation` matches EXACTLY on field name (no fuzzy auto-mapping) and reports both gap lists on `MigrationSummary.reconciliation` (`unmatchedCmsFields` / `unmetSchemaFields`) plus a reviewable `.ever/reconciliation.md`. Gaps are REPORTED for the owner to resolve, never silently bridged.
- [NEEDS CLARIFICATION: the content-parity passing threshold that gates per-route cut-over for source migration — the doc reports example scores (e.g. parity 0.97, warm latency 0.4× origin) but does not fix the bar or who sets it.]
- [NEEDS CLARIFICATION: whether per-CMS importers and per-framework source readers ship as core capabilities or as runtime-installed plugins behind a typed interface (relates to Principles 8–9).]
