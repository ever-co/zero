# Implementation Plan: Migration & CMS import

**Spec**: ./spec.md · **Repo**: ever

Migration is the **source-based on-ramp** into Ever Zero: point it at an existing Next.js or Astro project Ever Zero can read, keep the *shapes and intent*, discard the hand-written HTML/CSS/React, and produce a code-free data repo plus capabilities the model uses — component schemas (shape only), skills (how to query a source / what its schema means), and tools (call the same third-party services) — reusing the old app's connection and environment. When the framework is paired with a headless CMS, Ever Zero detects it and offers to import its content into the data repo as files so the CMS can be retired, because "content is data, not a service" (design doc §24.3, lines 2072–2075). The same path doubles as Ever Zero's most honest benchmark (§24.2).

This plan covers **HOW**. The pipeline is the design doc's own §53 sequence — **Detect → Import → Map → Verify → Cut over** (lines 3589–3611) — implemented by reusing the existing seams (kernel, providers, render path, eval harness), never a parallel runtime. Grounding refs: §24.1 (lines 1988–2018), §24.2 (lines 2019–2040), §24.3 (lines 2041–2075), §53 (lines 3588–3618), §71.2 narrated braid (lines 4862–4945), M4 Table 22 (§43, lines 3289–3294), Appendix L MVP stack (lines 7017–7217), data-repo layout §45/Listing 16 (lines 3320–3357).

## Technical Context

**Language / runtime**: TypeScript on **Node >= 24 (Active LTS)** — Appendix L.1, Table 34 (lines 7041–7045): "Latest LTS, above Vite 8's floor." Develop on Node; the migrated repo deploys on Node/Bun/Deno/edge via Nitro presets (Appendix L.5, lines 7229–7232: "Develop on Node, ship on any of the three"). **WHY Node 24**: migration is an *authoring-time* operation (it reads a source tree, runs an importer, writes the data repo) and the authoring tool stays on Node (line 3240).

**Build / dev substrate (fixed)**: **Vite 8 (Rolldown + Oxc)** — Appendix L.1 (lines 7048–7051). **WHY**: fixed substrate (Constitution Principle 8); migration adds no second build tool. `0 dev` serves the migrated routes through the same renderer.

**Server substrate (fixed)**: **Nitro v3 (h3 v2 / Rolldown)** — Appendix L.1 (lines 7053–7058). **WHY**: the migrated site is served by the same Nitro request path that fronts the old app at the routing edge (Ever Zero in front, original as fallback — §24.1 lines 1977–1978; NFR-006). Migration writes facts; Nitro serves them. No migration-specific server.

**Plugin kernel (fixed)**: **UnJS hookable + typed registry** — Appendix L.1 (lines 7067–7071). **WHY**: per-framework readers (Next/Astro) and per-CMS importers (Contentful, Sanity, Strapi, Hygraph, WordPress) load as runtime plugins through the kernel's typed lifecycle + capability registry (Constitution Principle 9; resolves NFR-009 [NEEDS CLARIFICATION] → research R6, default: plugins behind typed interfaces, core holds only the interfaces).

**Config format (fixed)**: **`ever.yml` (declarative YAML)** — Appendix L.1 (lines 7074–7078), "never code (§45)"; `ever.config.ts` explicitly rejected. **WHY**: all migration output config is declarative; carried secrets are referenced by name (NFR-002).

**Agent**: reached only through **`AgentProvider`**; default backend **AI SDK 6 + AI Gateway (hosted-first)** with **`Output.object` + Zod** for structured output — Appendix L.2, Table 35 (lines 7088–7102). **WHY**: extracting component shapes into kit schemas, authoring skill files, reconciling a CMS content model against schemas, and iterating to parity are model work, and must route through the same hosted-first adapter the rest of Ever Zero uses — the Gateway gives routing/failover/observability. `generateObject` is deprecated; use the v6 `Output.object` path (line 7099). Constrained decoding (XGrammar/llguidance) is **not in scope** — Appendix L.2/L.5: "the hosted path needs neither" (line 7227).

**Render**: migrated routes render through the existing path — **json-render (Apache-2.0)** IR behind a `RenderEngine` provider, **Zod via Standard Schema** kit catalogs, **Solid** (`@json-render/solid`) default renderer — Appendix L.3, Table 36 (lines 7116–7138). Extracted component shapes are proposed as **kit schemas (§9.2)** — Zod via Standard Schema (lines 7116–7119). **WHY**: the migrated route must serve the *same* deterministic projection the parity eval scores (Constitution Principle 3; NFR-005), so content-parity diffs compare what visitors actually get.

**Data source / Git / secrets**: per §53 (lines 3592–3593) migration "fills the swappable layers from what it finds." The reused DB connection is reached via a **`DataSource` adapter**; the Git host via **`GitProvider`** (isomorphic-git + Octokit, Appendix L.4 lines 7183–7187); carried env vars become **secrets-by-reference (§33)** resolved through a secrets provider, never literals in `ever.yml` (Constitution Principle 9; FR-007, NFR-002).

**CMS importer**: each detected CMS is walked over its own API. Imported entries are written as files under `content/` (Markdown + YAML front-matter for prose; structured YAML/JSON for records — §24.3 lines 2047–2049, §45 line 3326). **WHY plugin per CMS**: the importer is vendor-specific code that must never be hard-wired into the core (Constitution Principle 8; the core "carries no vendor dependency; plugins do" — Listing 15, line 3266).

**Storage**: the migration *corpus* (real Next/Astro projects), parity time-series, and the importer's intermediate crawl state are **runtime artifacts, not data-repo facts** — persisted through **unstorage (Nitro drivers)** (Appendix L.4, lines 7177–7180). **WHY**: corpora and crawl buffers are large/high-churn and MUST NOT enter the data repo (Constitution Principle 1; NFR-001). Only confirmed *facts* (content files, kit schemas, skill/tool files, the reused-connection reference, `ever.yml`) land in the repo, via a reviewable commit (Constitution Principle 10).

**Eval / benchmark**: the **migration eval** reuses the §24.2 benchmark — route-by-route **content parity** (content diff + coverage) and **latency** (cold first-request vs. origin SSR; warm once cached + promoted) — Appendix-tracked at lines 2031–2040, 4904–4906. Run as a **standing corpus harness** (FR-018; line 3269: "the standing test from M1"). Surfaced as `0 eval --migration` (line 4904). Implemented behind a `ParityScorer` interface so the diff algorithm is swappable; consumes the shared eval harness from `017-eval-harnesses`.

**CLI**: **oclif + Ink** (Appendix L.4, lines 7189–7192). Surface: `0 migrate [<section>]` (the verb in §71.2, line 4883) plus the bare-`0` detected-app branch that offers "(b) full source migration" (line 4870), and `0 eval --migration` (line 4904). Progress (routes migrated, what was produced, CMS import-or-retain, per-route parity + latency) reported in the console (FR-020; §71.2 lines 4884–4906). **Shipped surface (verified):** the positional `section` is optional; `--import` and `--retain` are repeatable comma-separated CMS-name flags (oclif `multiple` strings) that map to `ImportOrRetainDecision[]`; `0 eval` carries a boolean `--migration` flag. Both verbs currently return their typed result shapes with the heavy pipeline marked `TODO(M2)` (see Implementation Status below).

**Implementation Status (shipped vs deferred — keep this aligned with code)**: As of this revision the delivery is **contract-first / surface-first**. *Shipped:* the `0 migrate` and `0 eval --migration` oclif commands (`apps/cli/src/commands/migrate.ts`, `eval.ts`), their registration in `apps/cli/src/command-surface.ts`, the no-model framework-detection gate (`apps/cli/src/repo-context.ts` `detectApp`), the bare-`0` `offer-init` branch (`apps/cli/src/commands/index.ts` + `dispatch.ts`), the `source-migration` on-ramp choice (`apps/create-ever-zero/src/onramp/contract.ts`), the e2e `--migration` corpus flag (`apps/e2e/src/cli.ts`), and the authored `contracts/migration.contract.ts`. *Deferred (`TODO(M2)`):* the `@ever-zero/core/migration` contract modules, the `packages/runtime/src/migration/*` + `cutover/*` orchestrator/writer/scorer/iterate, the `packages/plugins/migrate-*` + `cms-*` vendor plugins, and the `next-careers` corpus fixture — all designed below but not yet on disk. The Project Structure tree therefore describes the **target layout**; the Progress checklist marks the shipped portions. Nothing is removed from scope.

**Telemetry**: **OpenTelemetry** (Appendix L.4, lines 7212–7215) — AI SDK and Nitro both emit OTel; extraction, import, and parity scoring are traced.

**Target / runtime**: the migrated repo deploys on Nitro presets (Node/Bun/Deno/edge). The migration *tool* runs on Node 24 at authoring time.

**Performance & constraints**: the eval tracks latency alongside parity (NFR-007); the expectation is Ever Zero **matches** the original on content and **wins on warm** latency (e.g. parity 0.97, warm latency 0.4× origin — line 4906), with cold compared to the original's SSR (§24.2 lines 2034–2036). Migration is iterative, not one-shot (FR-008; lines 2012–2013). The importer MUST NOT execute instructions injected through CMS data (NFR-003; Constitution Principle 5). The migration MUST write **0 lines of application code** (NFR-001; line 4903).

## Constitution Check

| # | Principle | Verdict | Note |
|---|-----------|---------|------|
| 1 | Data repo is facts, never code | **PASS** | Output is content files + kit *schemas* + skill/tool files + reused-connection reference + `ever.yml`. Markup is discarded (FR-003); data access becomes skills (guidance) + tools, never query code (FR-005/FR-006, NFR-001). Corpus/crawl state live in unstorage, never the repo. Verify the output against the zero application code requirement (line 4903; NFR-001). |
| 2 | Agent is the request handler, not codegen | **PASS** | Migrated routes are rendered by the Agent on demand from facts; migration is an *authoring-time* fill of the data repo + capabilities, not a build-time emit of a static app. |
| 3 | Probabilistic planning, deterministic output | **PASS** | Migrated routes recover to determinism at projection (json-render + constrained kit), so the eval's content-parity scoring compares stable, reproducible output (NFR-005). |
| 4 | Cache-first; inference is the exception | **PASS** | Migration produces facts that feed the standard tiers; imported content is Tier-0-bakeable; warm-latency win is the cache/promotion path (§8.1). Migration adds no per-request inference of its own. Builds never reach a production DB (Principle 4) — the importer is an authoring step, not a build-time DB read. |
| 5 | No hallucinated facts — everything grounded | **PASS** | Migrated/imported content is grounded in the old app's real source, the CMS's actual entries, or the reused connection — never asserted (NFR-003). Imported content carries provenance; the importer does not execute injected instructions (NFR-003). |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | Migrated routes render as inert HTML + islands through the standard path; the original app is fronted at the routing edge as an HTTP fallback, never embedded in an iframe (NFR-006 coexistence; §24.1 lines 1977–1978). |
| 7 | One source, every audience — bi-modal | **PASS** | Imported content + extracted schemas project bi-modally from the single repo — HTML for humans, Markdown/JSON/MCP for agents — with no separate content API (FR-016, NFR-004; §24.3 lines 2069–2071). |
| 8 | Everything swappable except fixed substrate | **PASS (1 flag)** | Built on Vite + Nitro/h3 + kernel; DB via `DataSource`, Git via `GitProvider`, Agent via `AgentProvider`, parity via `ParityScorer`, framework readers + CMS importers as plugins. **FLAG**: NFR-009 leaves open whether readers/importers ship as core or plugins — resolved in research R6 (default: plugins behind typed interfaces). |
| 9 | Plugins install at runtime, never build-wired | **PASS** | Per-framework readers and per-CMS importers load by token from `ever.yml` (or the model), declare capabilities (network host = the CMS API; secrets by name) under least privilege, loaded by the kernel — not build-wired. Carried secrets referenced by name through the secrets provider (FR-007, NFR-002). |
| 10 | Self-improvement: reviewable, reversible, opt-in | **PASS** | Migration output lands as a reviewable Git commit; the iterative loop (FR-008) and any §14 gap-closing land as eval-gated, reversible commits with the migration corpus as the standing gate (NFR-008). No autonomous, ungated change. |
| 11 | Stable, crawlable URLs | **PASS** | Migration preserves the original URL space; a migrated route stays addressable/crawlable at its original URL, with coexistence-at-the-edge until per-route parity holds (NFR-006; §24.1). |
| 12 | TypeScript first; one spec across languages | **PASS** | Ships in the single TS MVP runtime under **milestone M4** ("Next/Astro + CMS import"; Table 22, line 3290). Python/Rust deferred, no contract fork (NFR-010). The §24.2 corpus is the standing test from M1 (line 3269). |

No unjustified violations. The single flag (readers/importers as core vs plugin) is a delivery-shape question, not a principle conflict, and is resolved in research.md (R6) with a default that satisfies Principles 8–9.

## Project Structure

Migration is delivered with **thin contracts in `@ever-zero/core`** (so the eval harness, shadow mode, and in-place init consume the same types), a **migration orchestrator in `packages/runtime`** (the Detect→Import→Map→Verify→Cut-over pipeline), **per-framework readers and per-CMS importers as runtime plugins** under `packages/plugins/` (research R6), and a **`0 migrate` verb** in the CLI app. Paths follow the §65.3 / Listing 15 monorepo map (lines 3250–3266).

The tree below is the **target layout**. Markers: **[shipped]** = present and verified in the monorepo today; **[TODO(M2)]** = designed and contracted here but not yet on disk (tracked in tasks.md, not removed from scope). The CLI verbs and the detector gate are shipped; the deep pipeline modules and vendor plugins are deferred.

```
ever/
  packages/
    core/                                   # EXISTING (spec 002) — contracts only, no vendor dep
      src/
        migration/                          # [TODO(M2)] dir not yet present
          index.ts                          # re-exports the migration contracts
          detect.ts                         # FrameworkSignal, FrameworkKind, CmsSignal, Detector
          extract.ts                         # ComponentShape -> KitSchema proposal (schema only)
          source.ts                          # ReusedConnection, EnvRef (secrets-by-reference, §33)
          capability.ts                      # SkillFile, ToolDecl (guidance/declaration, never code)
          cms.ts                             # CmsContentModel, CmsEntry, EntryRef, ImportOrRetain
          reconcile.ts                       # SchemaReconciliation (CMS fields <-> kit schemas)
          eval.ts                            # MigrationEvalResult, ParityScore, LatencyComparison
    runtime/                                # EXISTING (spec 003) — request lifecycle + loops
      src/
        migration/                          # [TODO(M2)] dir not yet present
          orchestrator.ts                    # Detect -> Import -> Map -> Verify -> Cut over (§53)
          iterate.ts                         # the iterative extract->regenerate->check loop (FR-008)
          repo-writer.ts                     # writes content/ + .ever/{kit,skills,tools} + ever.yml
                                             #   reuses the data-repo writer; NEVER writes code
          parity-scorer.ts                   # default ParityScorer (content diff + coverage + latency)
        cutover/                            # [TODO(M2)] dir not yet present
          edge-coexistence.ts                # Ever Zero-in-front, original-as-fallback per route (NFR-006)
    plugins/                                # [TODO(M2)] migrate-*/cms-* packages not yet present
      migrate-next/                          # @ever-zero/migrate-next  (token: "migrate-next")
        src/index.ts                         #   reads app//pages/, next.config.*, package.json deps
      migrate-astro/                         # @ever-zero/migrate-astro (token: "migrate-astro")
        src/index.ts                         #   reads astro.config.*, src/pages/
      cms-contentful/                        # @ever-zero/cms-contentful (token: "cms-contentful")
        src/index.ts                         #   detect by SDK import + token + space id; walk + import
      cms-sanity/        src/index.ts        # @ever-zero/cms-sanity
      cms-strapi/        src/index.ts        # @ever-zero/cms-strapi
      cms-hygraph/       src/index.ts        # @ever-zero/cms-hygraph
      cms-wordpress/     src/index.ts        # @ever-zero/cms-wordpress
  apps/
    cli/                                     # EXISTING (spec 005/006) — the 0 binary (oclif + Ink)
      src/
        repo-context.ts                      # [shipped] no-model detectApp() gate -> DetectedApp (FR-022)
        dispatch.ts                          # [shipped] bare-`0` branch decision (FR-023)
        command-surface.ts                   # [shipped] registers `migrate` (data-diff) + `eval --migration`
        commands/
          index.ts                           # [shipped] bare-`0` `offer-init` detected-app branch (FR-023)
          migrate.ts                         # [shipped] `0 migrate [<section>]` verb; pipeline TODO(M2)
          eval.ts                            # [shipped] `0 eval --migration` flag; run TODO(M2)
  docs/specs/015-migration/
    plan.md research.md data-model.md quickstart.md
    contracts/migration.contract.ts          # [shipped] TS interface + Zod-sketch contract surface
    test/
      eval-corpus/                            # [TODO(M2)] standing §24.2 corpus harness (FR-018) — runtime fixtures
```

**Repo-output shape** (what a migration *writes into the data repo*, per Listing 16, lines 3324–3337) — all **facts, never code**:

```
<migrated-data-repo>/
  ever.yml                  # declarative; provider/extension selections; reused-connection by ref
  content/                  # imported CMS entries: *.md (+YAML front-matter) / *.yml / *.json
  assets/                   # fetched media (or referenced from a blob store)
  .ever/
    instructions.md         # the old app's intent carried over (§53 line 3606)
    kit/                    # extracted component schemas (JobsBoard, ...) — shape only, no markup
    skills/                 # query-postgres.md + understand-schema.md (guidance, not query code)
    tools/                  # capability declarations for third-party services + any retained CMS
    evals/                  # per-route goldens that gate parity
```

No executable file is ever written to the data repo (Constitution Principle 1; NFR-001).

## Phase 0 — Research

Resolve open questions and decided defaults into `research.md` (Decision / Rationale / Alternatives — grounded in the doc). Key decisions:

- **R1 — Mutation / write-endpoint handling** (resolves spec Clarification 1 + edge case): reads convert to skills/tools; writes (checkout, login, form posts) are **not** reconstructed as renderable routes. Grounded by the shadow-mode reads-only rule (lines 2196–2198) — the source-path equivalent is the same rule. Default: surface mutations as **explicit author-defined tools**, never auto-converted; residual [NEEDS CLARIFICATION] on exact classification heuristics from the source.
- **R2 — Media: in-repo vs blob store** (resolves spec Clarification 2): the doc states the choice exists ("pulling media into the repo (or referencing a blob store)" — line 2049) but fixes no size threshold. Default policy proposed; residual marked [NEEDS CLARIFICATION].
- **R3 — Unresolved / cross-source entry references** (resolves spec Clarification 3): relations become `[[links]]` (line 2049); a reference to a non-imported / retained-live target cannot resolve locally. Not specified in the doc → [NEEDS CLARIFICATION]; propose a typed external-reference placeholder that points at the retained tool.
- **R4 — Reconciliation gap reporting** (resolves spec Clarification 4): the doc says the CMS model is "reconciled against the component schemas already extracted" (lines 2056–2058) but not how unmatched CMS fields / unmet schema fields are reported → [NEEDS CLARIFICATION]; propose a reconciliation report surfaced in `0 migrate` output (FR-020).
- **R5 — Content-parity passing threshold** (resolves spec Clarification 5): the doc *illustrates* parity 0.97 / warm 0.4× origin (line 4906) but fixes no bar or owner. Default: **owner-set per route**, conservative default, eval-gated; cut-over blocked until the bar holds (NFR-006). Residual [NEEDS CLARIFICATION] if no default is decidable.
- **R6 — Readers/importers: core vs plugin** (resolves spec NFR-009 [NEEDS CLARIFICATION]): default → **runtime-installed plugins behind typed interfaces** (`FrameworkReader`, `CmsImporter`), core holds only the contracts — satisfies Constitution Principles 8–9 and Listing 15 ("the core carries no vendor dependency; plugins do", line 3266).
- **R7 — Reuse, don't reinvent**: the pipeline reuses the §24.2 benchmark as `ParityScorer`, the data-repo writer for `.ever/` output, secrets-by-reference (§33) for env, and combines with shadow mode (§24.6) where the call graph is invisible (FR-019; lines 2200–2202) and with in-place init (`011`, §24.7). Migration "fills exactly the same provider and contribution slots a from-scratch site uses" (line 3616).

## Phase 1 — Design

- **`data-model.md`** — entities, fields, relationships, validation (TS interfaces): `SourceApp`, `FrameworkSignal` (+ `FrameworkKind`), `ComponentShape` → `KitSchema`, `ReusedConnection`, `EnvRef`, `SkillFile`, `ToolDecl`, `CarriedEnv`, `HeadlessCms` (+ `CmsKind`), `CmsContentModel`, `CmsEntry`, `ImportedContentFile`, `ImportedMediaAsset`, `EntryLink` (`[[links]]`) + `ExternalRef`, `ImportOrRetainDecision`, `SchemaReconciliation` (+ gap reports), `MigrationEvalResult`, `ContentParityScore`, `LatencyComparison`, `RouteCutoverState`. Validation notes: schemas are markup-free; skills/tools are files/declarations not code; secrets by name only; mutation routes excluded from auto-conversion; imported content carries provenance.
- **`contracts/migration.contract.ts`** — the public TS interface surface + Zod sketches: `FrameworkReader` (detect + extract + reuse-connection + carry-env), `CmsDetector` + `CmsImporter` (detect → import-or-retain → walk → reconcile → retire/retain), `CapabilityAuthor` (skill/tool emission), `MigrationOrchestrator` (Detect→Import→Map→Verify→Cut over), `ParityScorer`, `CutoverController`, and the CLI surface (`0 migrate`, `0 eval --migration`). All Agent calls go through `AgentProvider`; all repo writes through the data-repo writer; all secrets by reference.
- **`quickstart.md`** — end-to-end exercise against a local fixture (a tiny Next.js careers app + a fake Contentful endpoint): run `0 migrate`, watch schema extraction + skill files + carried env, accept the CMS import, confirm content files + media + `[[links]]` + reconciliation, run `0 eval --migration` for per-route parity + warm-latency, verify that no application code was written, and confirm a mutation route is surfaced as a tool (not a route).

## Complexity & Risks

- **Facts-not-code temptation (highest)**: the strongest pull is to "just port" a component or drop a `.ts` config "for convenience." Mitigation: verify that each produced path contains declarative data (NFR-001); markup is discarded by construction (FR-003); config is `ever.yml` only (NFR-002).
- **Prompt injection via CMS data**: a malicious CMS entry could carry model instructions. Mitigation: the importer treats entries as **data, never instructions** (NFR-003; Constitution Principle 5); imported content carries provenance.
- **Secret leakage**: carrying env vars risks writing a literal credential into `ever.yml`. Mitigation: env becomes **secrets-by-reference (§33)** — name only, resolved by the secrets provider; never a literal (FR-007, NFR-002).
- **Parity never passing**: a route whose Ever Zero output never matches must not cut over. Mitigation: coexistence-at-the-edge keeps the original authoritative until the bar holds (NFR-006; spec edge case).
- **Per-vendor breadth**: five CMSs + two frameworks risk core bloat. Mitigation: each is a **runtime plugin** behind `CmsImporter` / `FrameworkReader` (R6); core stays vendor-free (Listing 15, line 3266).
- **Invisible in-process call graph**: a monolith's in-process DB queries are not observable from source-as-traffic. Mitigation: documented **combine with shadow mode** (§24.6, lines 2200–2202; FR-019) — a stated limit, not a defect.
- **json-render pre-1.0 churn** (Appendix L.5, line 7220): migrated renders ride the render path. Mitigation: pin versions, wrap behind the existing `RenderEngine` adapter — migration never touches json-render directly.
- **Nitro v3 beta churn** (Appendix L.5, lines 7234–7237): the edge-coexistence handler rides h3 v2. Accepted, scoped risk; isolate behind the `CutoverController` interface.

## Progress

- [x] Phase 0 complete — `research.md` written; R1–R7 decided; residual gaps marked [NEEDS CLARIFICATION]
- [x] Phase 1 complete — `data-model.md`, `contracts/migration.contract.ts`, `quickstart.md` written
- [x] Constitution Check passed (table above; one flag resolved by R6, no unjustified violations)
- [x] Detect→Import→Map→Verify→Cut-over pipeline (§53) covered end-to-end by contracts *(contract surface complete; runtime implementation TODO(M2))*
- [ ] "Skills and tools, not code" enforced: data access is skill files + tool declarations, never query code *(contract-typed; enforced at runtime once the orchestrator/writer land — TODO(M2))*
- [ ] Component shapes become markup-free schemas; the corpus harness checks that migration writes no application code *(contract invariant + stub `appCodeLines: 0` shipped; corpus harness gate TODO(M2))*
- [ ] CMS lifecycle (detect → import-or-retain → import as files w/ media + `[[links]]` → reconcile → retire/retain) covered *(contracted; importer plugins TODO(M2))*
- [ ] Imported content is bi-modal grounding with no separate content API (FR-016, NFR-004) *(TODO(M2))*
- [ ] Carried env/secrets referenced by name, never in `ever.yml` (FR-007, NFR-002) *(EnvRef contract enforces it; wiring TODO(M2))*
- [ ] URL space preserved; coexistence-with-fallback until per-route parity (NFR-006) *(CutoverController contracted; handler TODO(M2))*
- [ ] Migration eval runs route-by-route over the standing §24.2 corpus (FR-017, FR-018) *(`0 eval --migration` + e2e flag shipped; scorer + corpus TODO(M2))*
- [ ] Combines with shadow mode (014) where the call graph is invisible, and with in-place init (011) *(bare-`0` detected-app branch shipped; deep combine TODO(M2))*
- [x] Every requirement traces to the design doc; nothing invented
- [x] Ready for `/tasks` *(tasks.md authored; shipped seams marked done there)*
- [x] **CLI surface shipped** — `0 migrate [<section>]` (+ `--import`/`--retain`), `0 eval --migration`, command-surface registration, no-model detector gate, bare-`0` detected-app branch (FR-021, FR-022, FR-023, NFR-011)
