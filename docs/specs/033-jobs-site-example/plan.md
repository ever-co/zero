# Implementation Plan: Killer example — the self-updating jobs site

**Spec**: ./spec.md · **Repo**: ever

> Scope: the **headline worked example** (`examples/jobs-site/`) — a folder of job info (front-matter
> Markdown or PDFs) → a live, self-updating jobs website — plus the **one inference-layer rule it
> makes load-bearing**: a folder of documents whose item schema is present or inferable resolves to a
> routed collection, not just a RAG corpus (§13.1). This feature **composes** already-specified
> machinery (the importer §24.3, the request/render runtime §24.5, traffic-aware prebake §8.1,
> self-improvement §14) and does **not** introduce a parallel render or cache path (CON-001).
> Everything traces to the design doc (§41F, §24.3, §13.1, §8.1, §10, §14, §24.5, §56) and the
> research brief; nothing is invented. The login-personalization wow (§56) is secondary and gated.

## Technical Context

| Concern | Choice | WHY (design doc / Appendix L.1) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)** | Appendix L.1: single complete TypeScript runtime; the example is part of that runtime's `examples/` and is exercised by the same Vitest harness. Constitution Principle 12. |
| What this feature *is* | **A reference example + acceptance fixture + one inference rule** — not a new runtime subsystem | §41F is a *worked example* ("F · The self-updating jobs site"); §66.1/§66.2 frame it as the second headline wow. The only net-new behavior is the §13.1 inference flip; everything else is composition (CON-001). |
| Import path | **Schema-first extraction (§24.3 "From documents")** via the DataSource/importer capability | §24.3: "the collection's item schema is the JSON target, the model extracts one record per document, fields are confidence-gated … A folder of job PDFs becomes a `jobs/` collection of versioned files." The extractor itself is `008-git-providers` + the extraction backend; the example *uses* it. |
| Extraction shape | **Confidence-gated, per-document → one versioned file per job; media pulled in; refs → `[[links]]`** | §24.3 verbatim. High-confidence auto-written; low-confidence flagged in the diff for review (Constitution Principle 5). |
| Folder-role inference | **§13.1 zero-config inference**: `.md`+front-matter → routed collection; **PDFs/prose → routed collection iff an item schema is present or inferable**, else RAG corpus | §13.1: "prose/PDFs → a rag corpus by default, **or a routed collection if an item schema is present or inferable** (e.g. a folder of job PDFs becomes a routed `jobs/` collection via schema-first extraction, §24.3)." This is the small, load-bearing flip this feature pins. |
| Routing | **`jobs/` collection → `/jobs` index + `/jobs/:id` detail** | §24.5 the `/jobs` walkthrough; §13.1 `route:` marker. Stable, crawlable URLs (Constitution Principle 11). |
| Request / render | **The standard pipeline**: resolve → ground → cache probe → (miss) Tier-2 fill of `JobsBoard`/card via constrained decoding → project → cache | §24.5 "A request to /jobs, end to end" verbatim. No bespoke path (CON-001, Constitution Principles 3 & 4). |
| Invalidation | **`dataVersion` recompute → tag-based invalidation (à la `revalidateTag`) of only `/jobs` + `/jobs/:id`** | §10 Listing 3 + "Invalidation": "A push to the data repo recomputes `dataVersion` and invalidates affected keys (tag-based, like ISR's `revalidateTag`)." §41F: "a data push recomputes `dataVersion` and tag-invalidates only the affected `/jobs` keys." |
| Update model | **No rebuild, no deploy** — affected routes re-render on demand (or re-bake if Tier-0) | §41F; §24.4 "renders pick it up with no rebuild"; §24.5 "the site updates with no redeploy." Constitution Principle 4 (builds reproducible from the repo). |
| Self-improvement | **Prebake hot `/jobs/:id` → Tier-0; distil job-card shape → Tier-2 template; summary back to repo as a reviewable Git diff** | §8.1 (prebake the demand head; the summary is a committed diff) + §14 (distillation lands as a reviewable, reversible commit). Constitution Principle 10. |
| Determinism | **Constrained decoding into the typed kit; golden snapshot of `/jobs` and a `/jobs/:id` per `(intent, dataVersion, seed)`** | §24.5 "valid by construction"; Constitution Principle 3. The example doubles as a golden-snapshot fixture. |
| Bi-modal projection | **One plan → HTML (human) + Markdown/JSON/MCP (agent)**; `0 add mcp` exposes the jobs data | §24.5 "Project & cache"; §41E/§41F; Constitution Principle 7. |
| Personalization (secondary) | **Visitor class / cohort, cached per `(route, class)`; identity request-scoped** | §56; Appendix F. Gated out of the core (FR-024); the canonical shared render still serves crawlers/anon (§10 "Shared vs. per-user"). |
| Vendor independence | **Every provider (Git host, model, render engine, cache, deploy target, extractor) selected by token in `ever.yml`** | Constitution Principles 8 & 9; the example must run against a swapped model/host with only config changes (FR-022). |
| Testing | **Vitest** end-to-end fixture: sample `jobs/` (MD + PDFs) → expected extraction → live site → drop/edit/remove → invalidation → prebake/distillation; golden snapshots for projections | Vite-native runner consistent with the substrate (Appendix L.1). The example *is* a cross-feature integration test (FR-023). [NEEDS CLARIFICATION (now realized): design doc names no specific runner; Vitest chosen for substrate consistency and **shipped** as `examples/jobs-site.test/vitest.config.ts` + `package.json` `"test": "vitest run"`. The harness also ships a runnable `pnpm start` demo (`src/run.ts`).] |
| Extraction engine (swappable seam) | **A typed `Extractor` seam** (`src/seams/extractor.ts`): a deterministic, vendor-free default (`deterministicExtractor`) + a declared, fail-loud model-backed swap point (`createLlmExtractor`) | §24.3 ("the model extracts one record per document") + Constitution Principles 8 & 9 (everything swappable). SHIPPED additively so the extraction *engine* is itself token/interface-swappable (the importer applies the confidence gate downstream unchanged). The deterministic default keeps the fixture reproducible without a model or live creds (CON-001, FR-022/FR-025, NFR-005/NFR-009). |

**Key dependencies (cross-feature, with WHY):**

- `003-runtime-lifecycle` — the request pipeline, render tiers, and two-layer cache that serve `/jobs` and invalidate by tag. The example calls this; it does not reimplement it (CON-001, §24.5, §10).
- `012-traffic-prerender` — the demand-aware prebake engine that bakes hot `/jobs/:id` to Tier-0 from the in-repo demand summary (§8.1, FR-012).
- `013-self-improvement` — the loop that distils the job-card shape into a Tier-2 template and lands it as a reviewable, eval-gated, reversible commit (§14, FR-013/FR-014).
- `008-git-providers` (DataSource + importer) and the **extraction backend** — schema-first, confidence-gated extraction of one record per document into versioned files (§24.3, FR-003/FR-004). The example supplies the *item schema* and the sample data; the extractor is shared.
- `004-render-ir` + the kit — the `JobsBoard`/job-card components the Tier-2 fill targets via constrained decoding (§24.5, FR-016).
- `009-interface-protocols` — the bi-modal projection (REST/MCP/llms.txt) of the same jobs plan (§24.5, FR-017).
- The §13.1 **folder-role inference** — owned by the data-repo/convention layer; this feature specifies and exercises the "documents-with-inferable-schema → routed collection" rule (FR-007/FR-008, CON-002).

This feature deliberately adds **no** new runtime package. Its net-new artifacts are: the `examples/jobs-site/` data repo + walkthrough fixture, and the inference-rule specification/exercise (a small, load-bearing change in the inference layer that lives in the data-repo/convention machinery, not here).

**Additive seams shipped in the harness (documented, not removed):** beyond composing the existing
features, the shipped harness adds two *additive* seams that strengthen swappability and drift-safety
without introducing a parallel runtime:

- **The `Extractor` seam** (`examples/jobs-site.test/src/seams/extractor.ts`) — the §24.3 extraction
  *engine* is factored behind a typed `Extractor` interface (`extract(text) → { fields, confidence }`)
  with a deterministic, vendor-free default (`deterministicExtractor`, `id: "deterministic-v1"`) and a
  declared, fail-loud model-backed swap point (`createLlmExtractor`, which throws until a backend is
  injected — an honest seam, never a silent heuristic). The importer (`importer.ts`) drives the seam and
  applies the confidence gate downstream unchanged. This realizes Constitution Principles 8 & 9 for the
  extractor *engine* itself (FR-025), keeps the fixture reproducible without a model (NFR-005/NFR-009),
  and stays CON-001-clean (no vendor SDK in the data repo). Swapping `extractor: extractor:schema-first`
  in `ever.yml` selects the engine by token.
- **The compile-time `Audience`-mirror guard** (`examples/jobs-site.test/src/seams/runtime.ts`) — a
  type-only import of `Audience` from `@ever-zero/runtime` plus a bidirectional `extends` assertion proves the
  example's local `Audience` is exactly the runtime's, so the composition seam cannot silently drift from
  the owning feature (NFR-010). The `@ever-zero/runtime` edge is type-only (no runtime coupling, CON-001).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | The example repo is `ever.yml` + `jobs/` content files + framework-owned `.ever/`; zero application code (FR-020). Extracted job records are facts; the kit and generated code live/cache **outside** the repo. Self-improvement write-backs go to `.ever/`, reviewable but clearly not data (FR-015). |
| 2 | Agent is the request handler | **PASS** | `/jobs` is served by request-time generation grounded in the `jobs/` collection (§24.5), not emitted as a static app. The model is one swappable `AgentProvider` (FR-022, NFR-002). |
| 3 | Probabilistic planning, deterministic output | **PASS** | Tier-2 template-fill of `JobsBoard`/card via constrained decoding; valid by construction; golden-snapshotable per `(intent, dataVersion, seed)` (FR-016, FR-021, NFR-003). |
| 4 | Cache-first | **PASS** | Every `/jobs` request consults L1/L2 before any model call (§24.5); most served without inference. Builds reproducible from the repo; prebake never reaches a production DB (FR-021, NFR-004). |
| 5 | No hallucinated facts — grounded | **PASS** | Extraction is confidence-gated (low-confidence flagged, not asserted — FR-004); every rendered job fact is grounded with provenance; injected instructions in a job doc are not executed (FR-018, NFR-005). |
| 6 | Sandboxed execution — no iframes, ever | **NA (inherited)** | The example renders inert HTML + islands through the standard pipeline and policy gate (`016-policy-gate`); it introduces no client script path and no iframe. MCP Apps' `ui://` host-sandboxing is scoped to agents (§36), not human output. |
| 7 | One source, every audience | **PASS** | One `/jobs` plan projects to HTML for humans and Markdown/JSON/MCP for agents — no separately authored jobs feed (FR-017). |
| 8 | Everything swappable except the fixed substrate | **PASS** | Git host, model, render engine, cache, deploy target, and the document extractor are all token-selected in `ever.yml`; the example hard-wires no vendor (FR-022). |
| 9 | Plugins install at runtime, never build-wired | **PASS** | The extractor / data source and any provider the example needs are runtime-loaded plugins selected by token; `0 add mcp` adds the MCP projection at runtime (§41F). |
| 10 | Self-improvement = reviewable, reversible commits | **PASS** | Prebake summary and distilled Tier-2 template land as eval-gated, reviewable, revertible commits; "the site got faster" is a commit you can revert (FR-014, NFR-006). Improvement never touches determinism/safety. |
| 11 | Stable, crawlable URLs | **PASS** | `/jobs` + `/jobs/:id` are stable, shareable, crawlable, indexable with `JobPosting` structured data; the canonical shared render serves crawlers/anon and is never displaced by personalization (FR-019, NFR-007). |
| 12 | TypeScript first; one spec | **PASS** | The example ships in the single TypeScript runtime's `examples/`; no fork of the contract. |

**Violations / gates:** none. No principle is violated — the example is, by construction, a demonstration that the principles hold together on real data. The open items are genuine clarifications (off-target documents, unreviewed-low-confidence render behavior, OCR, id collisions, `dataVersion` scoping, the "within seconds" SLA), not constitutional conflicts — see Complexity & Risks.

## Project Structure

Real paths this feature creates/touches in the `ever` monorepo (per §43/§65.3). The bulk is a **data repo under `examples/`** (facts, not code) plus a test fixture; the one runtime-adjacent change is the §13.1 inference rule, which lives in the data-repo/convention package, not in a new package here.

```
examples/
  jobs-site/                          # the headline example — an Ever Zero DATA REPO (facts, no code) (§41F)
    ever.yml                          # global settings: models per tier, cache, brand, route base (§13.1)
    jobs/                             # the routed `jobs/` collection
      .ever.yml                       # folder marker: use: collection, route: /jobs/:id, item schema: ./job.schema  (§13.1)
      job.schema.yaml                 # the job item schema — the extraction target AND the kit-fill shape (§24.3)
      backend-engineer.md             # a zero-config front-matter Markdown job (§13.1)
      design-lead.md
      _incoming/                      # raw PDFs dropped here; extracted into versioned .md siblings (§24.3)
        senior-rust.pdf               # the "drop a file in" demo input (§41F)
        staff-sre.pdf
    .ever/                            # framework-owned, committed, reviewable (NOT data) (§13.1)
      instructions.md                 # the agent's grounding/voice instructions for the jobs site
      kit/                            # the generated JobsBoard / job-card kit assets (built outside, cached here) (§9.2)
      demand/                         # the rolled-up demand summary that drives Tier-0 prebake (§8.1)
      evals/                          # golden snapshots for /jobs and a /jobs/:id projection (§24.5)
    README.md                         # narrates the walkthrough; states "zero lines of application code" (§66.1)

  jobs-site-personalized/             # OPTIONAL secondary example — login-set visitor class (§56). Gated. (FR-024)
    ever.yml                          # adds an AuthProvider + visitor-class policy; same jobs/ data
    .ever/instructions.md

  jobs-site.test/                     # SHIPPED: the acceptance-fixture + runnable harness package (@ever-zero/example-jobs-site)
    package.json                      # private; deps on @ever-zero/core + @ever-zero/runtime (workspace:*) + yaml; dev: vitest, tsx
    tsconfig.json                     # extends tsconfig.base; noEmit; includes src + test + vitest.config.ts
    vitest.config.ts                  # Vitest over test/; golden snapshots resolve into ../jobs-site/.ever/evals/
    src/
      contracts.ts                    # local mirror of docs/specs/.../contracts/* shapes the harness imports (one copy, in lock-step)
      inference.ts                    # the §13.1 jobsInferencePolicy.infer + INFERABLE_FLOOR (the one net-new behavior)
      extract-record.ts              # gateByConfidence + assembleExtractedRecord + slugFromTitle + DEFAULT_CONFIDENCE_POLICY
      run-example.ts                 # runExample(repoPath) → the `site` surface quickstart drives
      run.ts                          # SHIPPED EXTRA: a runnable end-to-end demo (`pnpm start`), modeled on hello-ever
      index.ts                        # public exports of the harness
      seams/
        extractor.ts                  # SHIPPED EXTRA: the swappable Extractor seam (deterministic default + createLlmExtractor)
        importer.ts                   # §24.3 importer fake — drives the Extractor seam, applies the confidence gate
        runtime.ts                    # §24.5 runtime/cache fake + a compile-time Audience-mirror guard vs @ever-zero/runtime
        prebake.ts                    # §8.1 demand→Tier-0 fake (reads ../jobs-site/.ever/demand/)
        self-improvement.ts           # §14 distil-to-Tier-2 fake (eval-gated, revertible)
    fixtures/                         # principal-pm.pdf (drop-a-file), office-policy.pdf (off-target), expected/*.json
    test/                             # the Vitest suite encoding quickstart.md (one assertion per step)

  jobs-site-personalized/             # SHIPPED secondary example — login-set visitor class (§56). Gated. (FR-024)
    ever.yml                          # adds an AuthProvider + visitor-class policy; same jobs/ data
    .ever/instructions.md

docs/specs/033-jobs-site-example/
  spec.md  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    job-item.schema.json              # the job item schema (extraction target + kit-fill shape), as JSON Schema
    extraction-record.ts              # the confidence-gated ExtractedJobRecord TS shape (per-field confidence + provenance)
    inference-rule.ts                 # the §13.1 folder-role inference policy: documents + inferable schema → routed collection
    jobs-routes.contract.ts           # the /jobs + /jobs/:id route + invalidation-tag contract (request → projection → tags)

# Touched (not owned) — referenced as an integration point, specified in its own feature:
#   the §13.1 folder-role inference engine (data-repo/convention layer) gains the
#   "documents-with-inferable-schema → routed collection" branch this feature pins (CON-002).
```

> **Drift note (spec → shipped, recorded for accuracy).** The harness ships under
> `examples/jobs-site.test/` (the `@ever-zero/example-jobs-site` package) rather than the earlier-sketched
> `jobs-site-personalized` block being the only sibling. The data repo `examples/jobs-site/` is
> code-free as required (FR-020). Two **additive seams** beyond the original sketch are now shipped and
> are documented additively below and in `research.md`: (a) a swappable **`Extractor`** seam
> (`src/seams/extractor.ts` — a deterministic, vendor-free default plus a fail-loud `createLlmExtractor`
> swap point) so the §24.3 extraction *engine* is itself swappable behind one interface (NFR-009 / FR-025);
> and (b) a **compile-time `Audience`-mirror guard** in `src/seams/runtime.ts` asserting the example's
> local `Audience` is exactly `@ever-zero/runtime`'s, so the composition seam cannot drift (NFR-010). The
> harness depends on `@ever-zero/core` and `@ever-zero/runtime` as real `workspace:*` deps (the runtime edge is a
> type-only import used by the drift guard), not the type-only-only sketch in T001; the data repo stays
> the only code-free tree.

Notes:
- `examples/jobs-site/` is a **data repo**, not a code package — it has no `package.json`/`src`. Its presence proves Constitution Principle 1 (FR-020): a person opening it sees jobs, an `ever.yml`, and `.ever/`, never application code.
- The PDFs under `jobs/_incoming/` are the literal "drop a file in" inputs; the test fixture asserts each is extracted to a versioned sibling file with confidence metadata.
- The `contracts/` here are **data + policy shapes** (a JSON schema, an extraction-record type, an inference policy, a route/invalidation contract) — not a new runtime API surface, consistent with CON-001 (the example composes existing runtimes).

## Phase 0 — Research → `research.md`

Decisions to lock before design (all grounded in §41F/§24.3/§13.1/§8.1/§10/§14/§24.5/§56):

1. **The example composes, it does not add runtime** — confirm each mechanism (import, invalidation, prebake/distillation, bi-modal projection) maps to an existing feature, and enumerate exactly the net-new surface (the data repo + the §13.1 inference rule).
2. **The §13.1 inference flip** — precisely when a documents folder routes to a collection vs a RAG corpus: "item schema present or inferable." How the schema is inferred, and how the decision is recorded as overridable data (`use:`/`route:`/`item schema:`).
3. **Schema-first, confidence-gated extraction shape** — one record per document; per-field confidence; high-confidence auto-write vs low-confidence flag-in-diff; media + `[[links]]`. Where confidence comes from and what the review gate looks like.
4. **`dataVersion` recompute → tag invalidation scope** — only `/jobs` + `/jobs/:id`; why a `.ever/` write-back must not recompute the content `dataVersion` (FR-015).
5. **Prebake-to-Tier-0 + distil-to-Tier-2** — how the demand summary selects hot `/jobs/:id`, how the repeated card shape distils, and why the result is a reviewable, revertible commit (§8.1, §14).
6. **The standard `/jobs` request flow** — resolve → ground → cache → Tier-2 fill → project → cache (§24.5); confirm no bespoke path.
7. **Determinism + golden snapshots** — fixing `(intent, dataVersion, seed)` so `/jobs` and a `/jobs/:id` are golden-snapshotable; how a distilled template change is eval-gated.
8. **Canonical vs personalized render** — the shared-cache rule for anon/crawler (§10) vs the per-`(route, class)` personalized render (§56); keeping the jobs site indexable.

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design-doc section.

## Phase 1 — Design

- **`data-model.md`** — the entities of §24.3 / §13.1 / §10 / §8.1 as TS-ish interfaces and the example data-repo layout: `JobItemSchema`, `ExtractedJobRecord` (per-field confidence + provenance), `FolderRoleInference`, `JobsCollection`, `JobsRoute` + `InvalidationTag`, `DataVersion`, `DemandSummary`, `DistilledTemplateProposal`, plus the visitor-class secondary entity — with validation rules (confidence gating, schema-present-or-inferable, only-`jobs/`-push-recomputes-`dataVersion`, golden-snapshotable projection).
- **`contracts/`**:
  - `job-item.schema.json` — the job item schema as JSON Schema (the extraction target **and** the kit-fill shape).
  - `extraction-record.ts` — the `ExtractedJobRecord` confidence-gated shape (high/low-confidence policy, provenance pointer).
  - `inference-rule.ts` — the §13.1 folder-role inference **policy** shape: how a documents folder routes to a collection vs RAG, and the recorded, overridable decision.
  - `jobs-routes.contract.ts` — the `/jobs` + `/jobs/:id` request → projection → invalidation-tag contract demonstrating tag-scoped invalidation and bi-modal projection.
- **`quickstart.md`** — the end-to-end walkthrough that is also the acceptance fixture: `0 ./jobs/` → live site; drop `senior-rust.pdf` → card appears (only `/jobs` keys invalidated); edit a salary → card updates; leave it running → hot pages prebake to Tier-0 and the card distils to a Tier-2 template as a revertible commit; verify zero application code and the bi-modal projection.

## Complexity & Risks

- **Risk of becoming a parallel implementation.** The biggest design risk is the example quietly re-implementing rendering, caching, or extraction instead of *composing* the existing features (CON-001). Mitigation: every step in `quickstart.md` must call through `003-runtime-lifecycle` / `012-traffic-prerender` / `013-self-improvement` / the importer; the contracts here are data/policy shapes, not a new runtime API.
- **The §13.1 inference flip is small but load-bearing.** "Documents with an inferable schema → routed collection (not RAG)" is the one net-new *behavior* (FR-007). If it stays buried behind an explicit marker, "PDFs in → jobs site out" is only half-true. Risk: over-eager inference routing a genuine RAG corpus to a collection. Mitigation: the inference decision is recorded as **overridable data** (FR-008), and a confidence/heuristic floor for "inferable schema" is a Phase-0 decision.
- **Confidence-gating UX vs the "it just works" feel.** §41F sells "drop a PDF in, the card appears within seconds," but §24.3 requires low-confidence fields to be flagged for review. The tension — does an unreviewed low-confidence record render (with a marker), get omitted, or block the route? — is a genuine `[NEEDS CLARIFICATION]` that directly shapes the demo.
- **`dataVersion` scoping (content vs `.ever/`).** If a self-improvement write-back to `.ever/demand/` recomputed the `jobs/` content `dataVersion`, the prebake loop would invalidate the very content routes it just optimized (FR-015). The exact content-vs-`.ever/` hash boundary is owned by §10/`003-runtime-lifecycle`; this feature assumes it and flags it.
- **Genuine doc gaps (carried as `[NEEDS CLARIFICATION]`):** off-target document handling; unreviewed-low-confidence render behavior; OCR scope; deterministic id/slug collision rule; the "within seconds" latency SLA. None block the example's structure; all are routed to Governance / the owning features.
- **Indexability under personalization.** The personalized `/jobs` (§56) must never displace the canonical shared render to crawlers (FR-019). Risk: a per-class render leaking into the shared cache or a crawler. Mitigation: the secondary example keeps identity request-scoped and the canonical render is what the crawler key resolves to (§10 "Shared vs. per-user").

## Progress

- [x] Spec read; all FR/NFR/CON traced to design-doc sections or constitution principles
- [x] Phase 0 research complete (`research.md`) — 8 decisions recorded with rationale + alternatives (D1–D8); a D9 "additive seams" note records the shipped Extractor seam + Audience-mirror guard
- [x] Constitution Check passed (no unjustified violations; the example demonstrates the principles hold together)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] CON-001 verified: the example composes existing features and adds no parallel render/cache/extract path (audited by `test/no-parallel-path.test.ts`, T041)
- [x] The §13.1 inference rule (documents + inferable schema → routed collection) is specified, exercised (`src/inference.ts`), and recorded as overridable data
- [x] Confidence-gated extraction proven on the sample PDFs (high-confidence auto-write, low-confidence flagged in diff) — `src/extract-record.ts` + `src/seams/extractor.ts`
- [x] `dataVersion` recompute → tag invalidation drops only `/jobs` + `/jobs/:id`; `.ever/` write-backs do not invalidate content (`src/seams/runtime.ts` `invalidateOnPush`)
- [x] Prebake-to-Tier-0 + distil-to-Tier-2 lands as a reviewable, eval-gated, revertible commit (`src/seams/{prebake,self-improvement}.ts`)
- [x] Zero application code in `examples/jobs-site/` (FR-020); golden snapshots pinned for `/jobs` and a `/jobs/:id` (`examples/jobs-site/.ever/evals/golden.test.ts.snap`)
- [ ] Six `[NEEDS CLARIFICATION]` items routed to Governance / owning features before implementation (carried as tracked TODOs at their decision sites — `it.todo`/comments — pending Governance resolution)
- [x] Login personalization correctly scoped as secondary; canonical shared render never displaced (FR-019, FR-024) — `examples/jobs-site-personalized/` + `test/personalization.test.ts`
- [x] Additive seams documented: the swappable `Extractor` engine (FR-025) and the `Audience`-mirror drift guard (NFR-010) are recorded in plan + research + data-model + tasks (no code/tests changed by this docs pass)
