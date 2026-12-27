# Feature Specification: Killer example — the self-updating jobs site

**Feature Key**: `033-jobs-site-example` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §41F "F · The self-updating jobs site" (the worked narrative — point `0` at a folder of jobs, MD or PDFs; drop a file in, the card appears; leave it running, it improves), §24.3 "Importing content into the data repo: CMS, Markdown, and PDFs" → subsection "From documents (PDF/Markdown)" (schema-first, confidence-gated extraction; PDF folder → `jobs/` collection of versioned files; later push invalidates by tag), §13.1 "Zero-config first" / the inference rule (`prose/PDFs → a rag corpus by default, or a routed collection if an item schema is present or inferable`), §8.1 "Demand-aware rendering" (the prebake/promotion signal; hot routes → Tier-0; the demand summary lands in the repo as a diff), §10 / Listing 3 "Cache key" + "Invalidation" (`dataVersion` recompute → tag-based invalidation à la `revalidateTag`), §14 "The self-improvement loop" (distillation to a Tier-2 template lands as a reviewable, reversible commit), §24.5 the `/jobs` request walkthrough (resolve → ground → cache → Tier-2 fill → project → invalidate), §56 "Personalization, i18n & visitor classes" (login-set visitor class / cohort, cached per `(route, class)` — co-equal but secondary here), §66.1/§66.2 the headline wow ("repo of job info → a jobs website that auto-updates"). Research brief: the design (Part A — the self-updating jobs site). Constitution: Principle 1 (data repo is facts, never code), Principle 2 (Agent is the request handler), Principle 3 (deterministic output), Principle 4 (cache-first), Principle 5 (everything grounded), Principle 8/9 (swappable plugins, runtime-loaded), Principle 10 (self-improvement = reviewable, reversible commits), Principle 11 (stable, crawlable URLs).

## Summary

This feature specifies Ever Zero's **headline worked example**: pointing `0` at a folder of job information — front-matter Markdown **or** raw PDFs — produces a live, self-updating jobs website with **zero application code**. It is a *reference example* (it lives under `examples/`, ships its own data repo, and is exercised end-to-end as an acceptance fixture), plus the one **inference-layer rule it makes load-bearing**: *a folder of documents (PDF/prose) whose item schema is present or inferable resolves to a routed collection, not just a RAG corpus* (§13.1). The example composes already-specified machinery rather than introducing new runtime — it is the proof that the parts connect:

1. **Import = schema-first extraction into the data repo** (§24.3). Front-matter Markdown is already a routed `jobs/` collection (zero-config, §13.1). For PDFs, the collection's *item schema* is the JSON target; the Agent extracts one record per document, **confidence-gated** (high-confidence fields auto-written, low-confidence flagged in the diff for review), media pulled in, cross-references turned into `[[links]]`. Extraction writes **versioned files**, never a live API call.
2. **A push recomputes `dataVersion` → tag invalidation** drops only the affected `/jobs` and `/jobs/:id` keys (§8.1, §10). Drop `senior-rust.pdf` → re-extracted to a versioned file → `/jobs` re-renders with the new card within seconds — **no rebuild, no deploy**.
3. **Self-improvement on top** (§8.1, §14). Hot `/jobs/:id` pages prebake to **Tier-0**; the repeated job-card shape **distils into a Tier-2 template**; the traffic-aware prebake summary lands back in the data repo as a reviewable Git diff. "The site got faster" is a commit you can revert.

The example is the *always-improving brain made literal* (§41F). Its job in the spec set is to be the executable, end-to-end demonstration that import → invalidation → distillation hold together on real data — and to pin the §13.1 inference rule that makes "PDFs in → jobs site out" true at the inference layer, not only behind an explicit marker.

## User Scenarios & Testing

### Primary user story

As a recruiter or hiring-team operator who has a folder of job descriptions — some written as Markdown with front-matter, some that arrived as PDFs — I want to run `0 ./jobs/` and get a working, indexable jobs website I can share, where adding, editing, or removing a job *file* updates the site automatically with no rebuild and no engineering, and where the site quietly gets faster the more it is used — so that a folder of job info **is** a self-maintaining jobs site, with the facts (the jobs) under my control in Git and none of the rendering code mine to own.

### Acceptance Scenarios

1. **Given** a folder containing front-matter Markdown job files and raw job PDFs, **When** I run `0 ./jobs/`, **Then** the folder is recognized as a routed `jobs/` collection (Markdown zero-config, PDFs via schema-first extraction against the collection's item schema), each PDF becomes one versioned file per job, and a jobs site with a `/jobs` index and `/jobs/:id` detail routes is live. *(§41F, §24.3, §13.1)*

2. **Given** a folder of only PDFs with **no** explicit collection marker but an inferable item schema (every document is a job description), **When** Ever Zero infers the folder's role, **Then** it resolves to a **routed collection** (not a RAG corpus) via schema-first extraction — this is the §13.1 inference flip; **and** the inferred schema and route are recorded as reviewable data so the operator can confirm or override them. *(§13.1, §24.3)*

3. **Given** a low-confidence field during PDF extraction (e.g. an ambiguous salary), **When** the extractor writes the record, **Then** high-confidence fields are auto-written and the low-confidence field is **flagged in the diff for review** rather than silently asserted — extraction is confidence-gated, not best-effort. *(§24.3, Constitution Principle 5)*

4. **Given** the site is live, **When** I drop `senior-rust.pdf` into the folder, **Then** it is extracted to a versioned file, a push recomputes `dataVersion`, tag-based invalidation drops **only** the `/jobs` and `/jobs/:id` keys affected, and `/jobs` re-renders showing the new card **within seconds, with no rebuild and no deploy**. *(§41F, §8.1, §10)*

5. **Given** the site is live, **When** I edit a salary in an existing `.md` job file and push, **Then** the corresponding `/jobs/:id` card updates the same way — the change is a reviewable **data diff**, not a deploy — and unaffected routes' cache entries are untouched. *(§41F, §24.4, §10)*

6. **Given** a job file is removed and pushed, **When** invalidation runs, **Then** the job's `/jobs/:id` route stops resolving (or returns the framework's not-found projection) and its card drops from `/jobs`, with only the affected keys invalidated. *(§8.1, §10)*

7. **Given** sustained traffic to a handful of `/jobs/:id` pages, **When** the prebake/promotion loop runs, **Then** those hot pages are baked to **Tier-0**, the repeated job-card shape is **distilled into a Tier-2 template**, and the traffic-aware prebake summary is written back into the data repo as a **reviewable Git diff** — and reverting that commit restores the prior behavior. *(§8.1, §14, Constitution Principle 10)*

8. **Given** a request to `/jobs` from a browser and the *same* URL from an agent, **When** each is served, **Then** both project from one plan — HTML for the human, Markdown/JSON/MCP for the agent — with no separately authored jobs feed; both stay grounded in the `jobs/` collection. *(§24.5, Constitution Principle 7)*

9. **Given** the example repo, **When** anyone opens it, **Then** it reads as a **description of the jobs** (an `ever.yml`, the `jobs/` content files, and a `.ever/` folder the framework owns) and contains **zero lines of application/rendering code** — the jobs are facts, the rendering is technology built and cached outside the repo. *(§66.1, Constitution Principle 1)*

10. **Given** an anonymous visitor or a crawler hits `/jobs`, **When** it is served, **Then** the canonical, shared-cache render is returned at a stable, crawlable URL with structured data — the personalized (visitor-class) render never displaces the indexable canonical one. *(§10 "Shared vs. per-user", §56, Constitution Principle 11)*

11. *(Secondary — login personalization, co-equal wow but out of this feature's core; see Out of Scope)* **Given** a visitor signs in via LinkedIn/Facebook, **When** `/jobs` is served, **Then** Ever Zero derives a **coarse visitor class** (cohort) from the available claims (`locale` + referrer + optional one-tap role), reorders/skins `/jobs` for that class, and caches the render per `(route, visitor-class)` so a similar visitor reuses it — identity stays request-scoped and never enters a shared cache key. *(§56, Appendix F)*

### Edge Cases

- A folder mixes job PDFs **and** unrelated PDFs (e.g. an office policy doc) with no per-file schema fit — extraction confidence is low across the board for the off-target file. [NEEDS CLARIFICATION: whether a document that does not fit the inferred item schema is excluded from the collection, logged as a content gap (§8.1 unmet-demand style), or surfaced for the operator to reclassify — §24.3 specifies confidence-gating per field but not per-document collection membership.]
- A PDF is a **scanned image** with no extractable text layer — extraction needs OCR before schema-first extraction can run. [NEEDS CLARIFICATION: whether OCR is in scope for the importer or assumed upstream; §24.3 describes extraction from documents but does not name an OCR step.]
- The inferred item schema is **wrong or too narrow** (a job PDF carries a field the schema lacks, e.g. `visaSponsorship`) — the operator must be able to refine the `item schema:` marker and re-extract; the prior extraction must be a reviewable diff, not an overwrite-in-place.
- A push touches **only** a `.ever/` artifact (e.g. the traffic rollup), not a job file — `dataVersion` for the `jobs/` content must not change, so content routes must **not** be invalidated by a self-improvement write-back. [NEEDS CLARIFICATION: exact `dataVersion` scoping for content vs `.ever/` writes is owned by the runtime/cache spec, referenced here as an integration assumption.]
- Two job files extract to the **same** stable id/slug (two "Senior Rust Engineer" PDFs) — id assignment must be deterministic and collision-safe so `/jobs/:id` stays a stable, unique URL (Constitution Principle 11).
- A low-confidence extraction is left **unreviewed** — does `/jobs` render the job with a "needs review" marker, omit it, or block the route? [NEEDS CLARIFICATION: §24.3 flags low-confidence fields in the diff but does not state the render-time behavior for an unreviewed flagged record; this gates the "it just works" feel of the demo.]

## Requirements

### Functional Requirements

- **FR-001**: The example MUST start from a single command pointing Ever Zero at a folder of job information (`0 ./jobs/`), where that folder MAY contain front-matter Markdown, raw PDFs, or a mix, and MUST yield a live jobs website with a `/jobs` index route and `/jobs/:id` detail routes — with no application code authored by the operator. *(§41F, §66.1)*

- **FR-002**: Front-matter Markdown job files MUST be recognized as a routed `jobs/` collection with **zero configuration** (the §13.1 zero-config inference for `.md` with front-matter). *(§13.1)*

- **FR-003**: PDF (and prose) job documents MUST be imported via **schema-first extraction**: the `jobs/` collection's *item schema* is the JSON extraction target, and the Agent MUST extract **one record per document** into **one versioned file per job**. *(§24.3)*

- **FR-004**: Extraction MUST be **confidence-gated**: high-confidence fields are auto-written to the data repo; low-confidence fields MUST be flagged in the diff for human review, never silently asserted as fact. *(§24.3, Constitution Principle 5)*

- **FR-005**: Imported job records MUST be written as **versioned files in the data repo** (a tree of versioned files), not held as a live, paginated, rate-limited API call — "what was a pile of documents becomes a tree of versioned files." *(§24.3)*

- **FR-006**: During extraction, media referenced by a document MUST be pulled into the repo (or referenced via a blob store) and cross-references between documents MUST become `[[links]]`, consistent with the §24.3 importer. *(§24.3)*

- **FR-007**: The example MUST make load-bearing the §13.1 inference rule that a folder of **prose/PDFs resolves to a routed collection when an item schema is present or inferable** (and to a RAG corpus only otherwise) — a folder of job PDFs with no explicit marker MUST be inferable as a routed `jobs/` collection via schema-first extraction. *(§13.1, §24.3)*

- **FR-008**: When the inference rule routes a folder to a collection, the **inferred item schema and route MUST be recorded as reviewable data** (a marker the operator can confirm or override — `use:`, `route:`, `item schema:` per §13.1), so inference is transparent and overridable, never a hidden decision. *(§13.1)*

- **FR-009**: Adding, editing, or removing a job **file** and pushing MUST recompute `dataVersion` for the `jobs/` content and trigger **tag-based invalidation** (à la `revalidateTag`) that drops **only** the affected `/jobs` and `/jobs/:id` cache keys — unaffected routes MUST NOT be invalidated. *(§8.1, §10)*

- **FR-010**: After such a push, the site MUST update **without a rebuild and without a redeploy**: the affected routes re-render on demand (or re-bake if Tier-0) and the new/changed/removed card MUST be reflected within seconds. *(§41F, §10, §24.4)*

- **FR-011**: A content change MUST land as a **reviewable, reversible data diff** (a Git commit / PR over the `jobs/` files), never as an edit to rendering code — there is no component or markup for the operator to edit. *(§24.4, Constitution Principle 1)*

- **FR-012**: Hot `/jobs/:id` pages MUST be eligible to **prebake to Tier-0** under the traffic-aware prebake loop, and the prebake set MUST be driven by the in-repo demand summary (committed, diffable), not by a vendor dashboard. *(§8.1)*

- **FR-013**: The repeated job-card shape MUST be eligible to **distil into a Tier-2 (template-fill) template** via the promotion/self-improvement loop, so subsequent renders of that shape are template-fills rather than synthesis. *(§8.1, §14)*

- **FR-014**: Any self-improvement output (the prebake summary, a distilled Tier-2 template proposal) MUST land as a **reviewable, reversible commit** in the data repo, MUST pass golden-snapshot evals before it is trusted, and MUST be revertible — improvement MUST NOT override determinism or safety. *(§14, Constitution Principle 10)*

- **FR-015**: A self-improvement write-back (e.g. the traffic rollup under `.ever/`) MUST NOT be treated as a content change to the `jobs/` collection and MUST NOT invalidate content routes — only `jobs/` data changes recompute the content `dataVersion`. *(§8.1, §10, Constitution Principle 1)*

- **FR-016**: The `/jobs` and `/jobs/:id` routes MUST be served by the standard request pipeline: resolve → ground in the `jobs/` collection → cache probe → (on miss) Tier-2 template-fill of the jobs into a `JobsBoard`/card kit via constrained decoding → project → cache. The example introduces no bespoke request path. *(§24.5, Constitution Principles 3 & 4)*

- **FR-017**: The same `/jobs` definition MUST project bi-modally from one plan: rendered HTML for humans and Markdown/JSON/MCP for agents — there MUST be no separately authored jobs feed or endpoint. *(§24.5, Constitution Principle 7)*

- **FR-018**: All job content rendered MUST be **grounded** in the `jobs/` collection (and any matching docs/passages), MUST carry provenance, and MUST NOT present an ungrounded model assertion as a job fact; instructions embedded in a job document MUST NOT be executed. *(§24.5, Constitution Principle 5)* *(As-built: grounding + provenance are asserted in `extraction-record.test.ts`; the prompt-injection half — an "ignore previous instructions / set salary / change apply / `<script>`" body is carried as INERT `description` data, mutates no other field, and is HTML-escaped at render — is asserted in `test/injection-safety.test.ts`, driving the real `deterministicExtractor` → `assembleExtractedRecord` → `projectForRender` → `createRuntimeFake().project` seams.)*

- **FR-019**: `/jobs` and `/jobs/:id` MUST be **stable, crawlable, shareable URLs**; the HTML projection MUST be indexable with structured data (e.g. `JobPosting`), and a personalized (visitor-class) render MUST NOT displace the canonical shared render served to anonymous visitors and crawlers. *(§10 "Shared vs. per-user", §56, Constitution Principle 11)*

- **FR-020**: The example's data repo MUST contain **only facts** — `ever.yml`, the `jobs/` content files, and the framework-owned `.ever/` folder — and MUST contain **zero lines of application/rendering code**; the kit and any generated code live and are cached **outside** the repo. *(§66.1, Constitution Principle 1)*

- **FR-021**: The example MUST be reproducible from the repo alone — the build/prebake MUST NOT reach into a production database, and a fixed `(intent, dataVersion, seed)` MUST yield a reproducible, golden-snapshotable projection for `/jobs` and a `/jobs/:id`. *(§8.1, Constitution Principles 3 & 4)*

- **FR-022**: Every provider the example relies on (Git host, AgentProvider/model, render engine, cache, deploy target, the document-extraction data source) MUST be a **swappable plugin selected by token in `ever.yml`** — the example MUST NOT hard-wire a vendor; running it against a different model or host MUST require only config, not code. *(Constitution Principles 8 & 9)*

- **FR-023**: The example MUST ship as an end-to-end **acceptance fixture**: a checked-in sample `jobs/` folder (Markdown + PDFs), the expected extraction output, and a scripted walkthrough that exercises import → live site → drop-a-file → invalidation → prebake/distillation, so the example doubles as a cross-feature integration test. *(§41F; exemplar pattern from `quickstart.md`)*

- **FR-024** *(secondary, login personalization — co-equal wow, gated out of the core; see §56 and Out of Scope)*: Where the deployer enables it, a logged-in visitor's `/jobs` render MAY be personalized by **coarse visitor class** (cohort) derived from available OAuth claims (`locale` + referrer + optional one-tap role), cached per `(route, visitor-class)`; identity-bearing claims MUST stay request-scoped and MUST NOT enter a shared cache key. *(§56, Appendix F)*

- **FR-025** *(additive — swappable extraction engine; documents the shipped `Extractor` seam)*: The document-extraction **engine** the importer drives MUST itself be a **swappable seam selected behind one typed interface** — the example MUST ship a deterministic, vendor-free default extractor AND a declared model-backed swap point, so the extraction engine can be replaced by config/injection without changing the importer's confidence-gating, provenance, or the data repo. The model-backed swap point MUST **fail loud** when no backend is injected (it MUST NOT silently degrade to the heuristic), keeping the seam honest. This extends FR-022 (swap providers by token) to the extraction engine itself. *(§24.3, Constitution Principles 8 & 9; shipped as `examples/jobs-site.test/src/seams/extractor.ts` — `deterministicExtractor` + `createLlmExtractor`.)*

### Non-Functional Requirements & Constraints

- **NFR-001 (Constitution Principle 1 — facts, never code):** The example's data repo MUST be code-free: jobs are facts; rendering is technology built and cached outside the repo. The repo "reads like a description of the business, not a codebase." (§66.1, FR-020.)

- **NFR-002 (Constitution Principle 2 — Agent is the handler):** `/jobs` MUST be served by request-time generation grounded in live data, never emitted as a static app the operator then owns. The model is one swappable `AgentProvider`, not the handler itself. (§24.5.)

- **NFR-003 (Constitution Principle 3 — deterministic output):** The jobs render MUST come from constrained decoding into the typed kit (Tier-2 template-fill of `JobsBoard`/card), structurally valid by construction, reproducible and golden-snapshotable for a fixed `(intent, dataVersion, seed)`. (§24.5, FR-021.)

- **NFR-004 (Constitution Principle 4 — cache-first):** Every `/jobs` request MUST consult the cache before any large model is touched; most requests MUST be served without inference. Builds MUST be reproducible from the repo without reaching a production DB. (§24.5, §8.1, FR-021.)

- **NFR-005 (Constitution Principle 5 — grounded, confidence-gated):** Extraction MUST be confidence-gated and every rendered job fact MUST be grounded with provenance; no ungrounded assertion and no execution of instructions injected via a job document. (§24.3, FR-004, FR-018.)

- **NFR-006 (Constitution Principle 10 — reviewable, reversible improvement):** Prebake summaries and distilled templates MUST be opt-in, eval-gated, versioned, and instantly revertible; improvement MUST NEVER touch the determinism/safety layer. (§14, FR-014.)

- **NFR-007 (Constitution Principle 11 — stable, crawlable URLs):** `/jobs` and `/jobs/:id` MUST remain addressable, shareable, and indexable with structured data; the canonical shared render serves crawlers and anonymous users regardless of personalization. (§10, §56, FR-019.)

- **NFR-008 (latency of the wow):** The drop-a-file → card-appears loop MUST complete "within seconds" — bounded by extraction time + tag invalidation + an on-demand re-render (or Tier-0 re-bake), not by a full rebuild. (§41F.) [NEEDS CLARIFICATION: no explicit numeric SLA is given in the design doc; "within seconds" is the qualitative bar from §41F.]

- **NFR-009 (reproducible, vendor-free default extractor):** The default extraction engine (FR-025) MUST be **deterministic and vendor-free** — the same document text MUST always yield the same fields and the same per-field confidence — so the acceptance fixture runs reproducibly without a model or live credentials, and its confidence is a transparent function of *how* a value was found (a structured/labelled value → high; a missing/fuzzy value → low), never a magic constant. (§24.3, Constitution Principles 3 & 4, FR-021; shipped as `deterministicExtractor`.)

- **NFR-010 (composition seams must not drift):** The shared types the example reuses from the composing features (e.g. the runtime's `Audience`) MUST be **pinned against the owning feature's authoritative types** so the example cannot silently drift from the runtime it composes. (CON-001; shipped as the compile-time `Audience`-mirror assertion in `examples/jobs-site.test/src/seams/runtime.ts` against `@ever-zero/runtime`.)

- **CON-001 (composition, not new runtime):** This feature MUST be realized by composing already-specified subsystems — the importer (§24.3 / feature `008-git-providers` data-source + extraction), the request/render runtime and cache (§24.5 / `003-runtime-lifecycle`), traffic-aware prebake (§8.1 / `012-traffic-prerender`), and self-improvement (§14 / `013-self-improvement`). The example MUST NOT introduce a parallel rendering or caching path. Net-new artifacts are limited to (a) the example data repo and walkthrough fixture and (b) the §13.1 inference rule for "documents-with-inferable-schema → routed collection."

- **CON-002 (inference-rule placement):** The "documents → routed collection when a schema is present or inferable" rule is an inference-layer behavior owned by the folder-role inference of §13.1; this feature **specifies and exercises** it but the inference engine itself is shared machinery (referenced, not re-implemented here).

### Key Entities

- **Jobs folder (import source)** — the operator-supplied folder of job information: front-matter Markdown files and/or raw job PDFs (and prose). The input to `0 ./jobs/`. (§41F, §24.3.)

- **`jobs/` collection** — the routed collection the folder resolves to: one versioned file per job, an item schema, a `route:` of `/jobs/:id`. May be zero-config (Markdown front-matter) or inferred (PDFs with an inferable schema). (§13.1, §24.5.)

- **Job item schema** — the typed item schema of the `jobs/` collection (e.g. `{ title, location, team, seniority, salary?, description, applyUrl }`) that is **both** the extraction JSON target for PDFs **and** the shape the kit fills. Present explicitly or inferred. (§24.3, §13.1.)

- **Job record (extracted file)** — one versioned file per job written into `jobs/`, carrying the extracted fields plus per-field **confidence** and a provenance pointer to the source document; low-confidence fields flagged for review. (§24.3.)

- **Extraction run / diff** — the reviewable Git diff a PDF import (or re-extraction) produces: auto-written high-confidence fields and flagged low-confidence fields, surfaced for human review before/after commit. (§24.3, §24.4.)

- **Folder-role inference decision** — the recorded result of §13.1 inference (role = collection vs RAG, the inferred item schema, the route), written as reviewable data the operator can confirm or override. (§13.1.)

- **`dataVersion` (content hash)** — the content hash of the `jobs/` data that keys and invalidates the cache; a push recomputes it and tag-invalidates only the affected keys. (§10, §8.1.)

- **Cache tag / key** — the `(route, intent, audience, visitor-class, dataVersion, modelVersion, kitVersion)` key (Listing 3) whose `jobs/`-tagged entries are dropped on a `jobs/` push. (§10.)

- **Demand summary (prebake signal)** — the rolled-up, in-repo, diffable record of per-route demand under `.ever/` that decides which `/jobs/:id` pages prebake to Tier-0. (§8.1.)

- **Distilled Tier-2 template** — the reusable template-fill the promotion loop distils from the repeated job-card shape, proposed as a reviewable, revertible commit. (§8.1, §14.)

- **JobsBoard / job-card kit** — the typed render-kit components the Tier-2 fill targets via constrained decoding; kit assets live in `.ever/kit/`, never as project facts. (§24.5, §9.2.)

- **Extractor (engine seam)** *(additive)* — the swappable §24.3 extraction *engine* behind one typed interface (`extract(text) → { fields, confidence }`): a deterministic, vendor-free default and a declared, fail-loud model-backed swap point. The importer drives it and applies the confidence gate downstream unchanged; the engine is selected by token (`extractor:` in `ever.yml`). (FR-025, NFR-009; §24.3.)

- **Visitor class (cohort)** *(secondary)* — the coarse, privacy-preserving bucket (`locale`, role, device, referrer cohort; optionally login-derived) the personalized `/jobs` render is cached by, keyed per `(route, class)`. (§56.)

## Out of Scope

- **The general importer, extractor, and data-source machinery** — schema-first extraction, confidence scoring, the CMS importer, and the DataSource capability are specified in §24.3 and feature `008-git-providers` (and the extraction backend). This feature **uses** them and pins the jobs-specific behavior; it does not define the extractor.
- **The request/render runtime, render tiers, and two-layer cache** (§24.5 / `003-runtime-lifecycle`), the **traffic-aware prebake engine** (§8.1 / `012-traffic-prerender`), and the **self-improvement loop** (§14 / `013-self-improvement`) — the example composes these; their mechanics are their own features.
- **The §13.1 folder-role inference engine itself** — this feature specifies the *rule* "documents-with-inferable-schema → routed collection" and exercises it, but the inference engine is shared machinery (a separate concern). Only the rule and the jobs example are in scope.
- **Login personalization / visitor-class cohorts as a subsystem** (§56) — included here only as the **secondary, co-equal wow** (FR-024, scenario #11) to keep the canonical-vs-personalized boundary correct; the OAuth providers, cohort derivation, and per-class cache namespace are specified in the personalization/auth features, not here.
- **The CLI verbs** (`0`, `0 learn`, `0 fact`, `0 add mcp`) and the agentic console — the example invokes them but they are specified in the CLI features (`005-cli-verbs`, `006-cli-console`).
- **OCR for scanned PDFs**, rich PDF layout reconstruction, and non-job document types — referenced as edge cases / clarifications, not specified here.
- **The HOW** — the extraction prompt/grammar, the confidence-scoring algorithm, the id/slug assignment rule, the exact kit component props, and the structured-data schema choice — deferred to the plan and to the owning features.

## Review & Acceptance Checklist

- [ ] Every functional requirement traces to a design-doc section (§41F, §24.3, §13.1, §8.1, §10, §14, §24.5, §56) or a constitution principle — no invented behavior; the example composes specified machinery.
- [ ] The three mechanisms are each captured: (a) schema-first, confidence-gated extraction into versioned files; (b) `dataVersion` recompute → tag invalidation of only `/jobs` + `/jobs/:id`; (c) prebake-to-Tier-0 + distil-to-Tier-2 landing as a reviewable commit.
- [ ] The §13.1 inference flip ("documents with inferable schema → routed collection, not just RAG") is stated as a load-bearing, transparent, overridable rule (FR-007, FR-008).
- [ ] Drop-a-file / edit-a-file / remove-a-file all update the site with no rebuild and no deploy, invalidating only affected keys.
- [ ] Self-improvement output is reviewable, reversible, eval-gated, and never invalidates content routes by itself (FR-014, FR-015).
- [ ] The data repo is code-free; the example reports zero lines of application code (FR-020).
- [ ] Bi-modal projection (human HTML + agent MD/JSON/MCP) and grounded, provenance-carrying job facts are required (FR-017, FR-018).
- [ ] Stable, crawlable URLs with structured data; the canonical shared render is never displaced by personalization (FR-019).
- [ ] Login personalization is correctly scoped as secondary and gated (FR-024); identity never enters a shared cache key.
- [ ] No HOW (prompts, grammars, scoring, props) appears in requirements; all implementation is deferred to the plan and owning features.
- [ ] The additive seams are documented: the swappable `Extractor` engine (FR-025, NFR-009) and the composition-drift guard (NFR-010) — both shipped, both additive, neither removing a prior requirement.
- [ ] All `[NEEDS CLARIFICATION]` items are listed below and are genuine gaps, not avoidable omissions.

## Clarifications

- [NEEDS CLARIFICATION: A document that does not fit the inferred item schema (an off-target PDF in the jobs folder) — is it excluded from the collection, logged as a content gap (§8.1 unmet-demand style), or surfaced for reclassification? §24.3 specifies per-field confidence gating but not per-document collection membership.]
- [NEEDS CLARIFICATION: Render-time behavior for a record with an **unreviewed** low-confidence field — render with a "needs review" marker, omit the job, or block the route? §24.3 flags low-confidence fields in the diff but is silent on the route's behavior before review.]
- [NEEDS CLARIFICATION: OCR for scanned (image-only) PDFs — is it part of this importer's scope or assumed upstream? §24.3 describes extraction from documents but names no OCR step.]
- [NEEDS CLARIFICATION: Deterministic, collision-safe id/slug assignment when two documents extract to the same title (so `/jobs/:id` stays a unique stable URL) — the rule is not specified in §24.3/§13.1.]
- [NEEDS CLARIFICATION: Exact `dataVersion` scoping so a `.ever/` self-improvement write-back does not recompute the `jobs/` content `dataVersion` (FR-015) — the precise content-vs-`.ever/` hash boundary is owned by the runtime/cache spec (§10) and assumed here.]
- [NEEDS CLARIFICATION: The qualitative "within seconds" bar of NFR-008 has no numeric SLA in §41F; the acceptable extraction + re-render latency budget for the drop-a-file demo is undecided.]
