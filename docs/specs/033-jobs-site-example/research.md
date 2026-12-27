# Phase 0 Research — Killer example: the self-updating jobs site

**Feature**: `033-jobs-site-example` · **Plan**: ./plan.md · **Spec**: ./spec.md

All decisions are grounded in the design doc: §41F (the worked
example), §24.3 (the document importer — schema-first, confidence-gated), §13.1 (zero-config
folder-role inference and the documents→collection flip), §8.1 (demand-aware prebake), §10 /
Listing 3 (cache key + tag invalidation), §14 (the self-improvement loop), §24.5 (the `/jobs`
request walkthrough), §56 (visitor classes / login personalization), §66.1/§66.2 (the headline
wow). The design (Part A) is the
external grounding. Nothing here is invented; genuine gaps are marked `[NEEDS CLARIFICATION]`.

---

## D1 — This feature is a worked example + acceptance fixture, not a new runtime subsystem

**Decision.** `033` delivers (a) a real Ever Zero **data repo** under `examples/jobs-site/`, (b) an
end-to-end **acceptance fixture** that exercises import → live site → drop-a-file → invalidation
→ prebake/distillation, and (c) **one net-new behavior**: the §13.1 inference rule "documents
with an inferable item schema → routed collection." Every other mechanism is **composed** from an
existing feature; this feature adds no parallel render, cache, or extraction path (CON-001).

**Rationale.** §41F is literally titled "F · The self-updating jobs site" and sits among the
worked journeys (§41); §66.1/§66.2 frame it as the co-equal second headline wow. §24.5 already
specifies the `/jobs` request end-to-end. The defensible content of `033` is therefore the
*demonstration that the parts connect on real data* plus the small inference flip that makes
"PDFs in → jobs site out" true at the inference layer. Mapping each mechanism to its owner:
import → §24.3 + `008-git-providers`; request/cache → §24.5 + `003-runtime-lifecycle`; prebake →
§8.1 + `012-traffic-prerender`; distillation → §14 + `013-self-improvement`; bi-modal projection
→ §24.5 + `009-interface-protocols`.

**Alternatives considered.** Building a bespoke "jobs runtime" — rejected: it would duplicate the
render/cache pipeline and violate CON-001 and the constitution's cache-first/deterministic
guarantees, and it would make the example un-faithful (the whole point is that no special code is
needed). Treating `033` as pure documentation — rejected: §41F's claims ("no rebuild," "within
seconds," "a commit you can revert") must be *proven* by an executable fixture (FR-023).

---

## D2 — The §13.1 inference flip: documents + inferable item schema → routed collection

**Decision.** A folder of front-matter Markdown is a routed collection **zero-config**. A folder
of **PDFs/prose** resolves to a **routed collection** *iff* an item schema is **present or
inferable** (every document is the same kind of record), and to a **RAG corpus** otherwise. When
inference routes to a collection, the decision — `use: collection`, the inferred `item schema:`,
and the `route:` — is **written as reviewable, overridable data** (the §13.1 markers), never a
hidden choice.

**Rationale.** §13.1 (verbatim): "front-matter `.md` → a routed collection, prose/PDFs → a
rag corpus **by default, or a routed collection if an item schema is present or inferable** (e.g.
a folder of job PDFs becomes a routed `jobs/` collection via schema-first extraction, §24.3)." The
research brief calls this "the small but load-bearing flip that makes 'PDFs in → jobs site out'
true at the inference layer, not just via an explicit marker." §13.1 also fixes the override
mechanism: "Markers override inference … declares `use:` (collection | rag | …), `route:`, an
item `schema:`, and an optional `describe:`." Satisfies FR-007, FR-008.

**Alternatives considered.** Requiring an explicit marker for every PDF folder — rejected:
defeats the headline "point `0` at a folder of PDFs and get a jobs site" (the settled
decision in the brief). Always routing PDFs to a RAG corpus — rejected: that is the *old* §13.1
text the brief explicitly refines; a RAG corpus does not produce `/jobs/:id` cards.
[NEEDS CLARIFICATION: the heuristic/confidence floor for "schema inferable" — how uniform must the
documents be before inference routes to a collection rather than RAG — is not quantified in §13.1.]

---

## D3 — Schema-first, confidence-gated extraction: one versioned file per document

**Decision.** For each PDF/prose job document, the Agent runs **schema-first extraction** with the
`jobs/` collection's **item schema as the JSON target**, emitting **one record per document**
written as **one versioned file** in `jobs/`. Extraction is **confidence-gated**: high-confidence
fields are auto-written; low-confidence fields are **flagged in the diff for human review**, never
silently asserted. Referenced media is pulled into the repo; cross-references become `[[links]]`.

**Rationale.** §24.3 "From documents (PDF/Markdown)" (verbatim): "the collection's item
schema is the JSON target, the model extracts one record per document, fields are confidence-gated
(high-confidence auto-written, low-confidence flagged in the diff for review), media is pulled in,
and cross-references become `[[links]]`. A folder of job PDFs becomes a `jobs/` collection of
versioned files." The research brief confirms the 2026 production norm: "auto-accept fields >0.9
confidence, route <0.8 to a human." This is Constitution Principle 5 (grounded, no raw assertion)
applied to import. Satisfies FR-003, FR-004, FR-005, FR-006.

**Alternatives considered.** Best-effort parsing with no confidence — rejected by §24.3 and the
brief ("confidence-gated extraction is the production norm, not best-effort"). Holding the jobs as
a live API call rather than files — rejected: §24.3 is emphatic that "what was a remote, paginated,
rate-limited API (or here, a pile of documents) becomes a tree of versioned files." A live call
also breaks reproducibility-from-the-repo (Constitution Principle 4) and the reviewable-diff model.

---

## D4 — Invalidation: a `jobs/` push recomputes `dataVersion` → tag-drops only `/jobs` + `/jobs/:id`

**Decision.** Adding/editing/removing a job **file** and pushing recomputes the **`dataVersion`**
for the `jobs/` content (a content hash) and triggers **tag-based invalidation** (à la
`revalidateTag`) that drops **only** the `/jobs` index and the affected `/jobs/:id` keys.
Unaffected routes' cache entries are untouched. A write to a **`.ever/`** artifact (e.g. the
traffic rollup) is **not** a `jobs/` content change and MUST NOT recompute the content
`dataVersion` or invalidate content routes.

**Rationale.** §10 Listing 3 keys the cache on `dataVersion` (content hash of grounding data) and
"Invalidation. A push to the data repo recomputes `dataVersion` and invalidates affected keys
(tag-based, like ISR's `revalidateTag`)." §41F: "a data push recomputes `dataVersion` and
tag-invalidates only the affected `/jobs` keys (§8.1)." §13.1: "A content hash of the repo is the
`dataVersion` that keys and invalidates the cache; a git push refreshes the site — no redeploy."
The content-vs-`.ever/` separation follows from §13.1's "`.ever/` is the framework's folder …
clearly not your data." Satisfies FR-009, FR-010, FR-015.

**Alternatives considered.** Global invalidation on any push — rejected: §10 reserves global
invalidation for model/prompt/kit version changes; data pushes are tag-scoped. Invalidating on
`.ever/` writes — rejected: the prebake loop would invalidate the very content it just optimized
(FR-015). [NEEDS CLARIFICATION: the precise content-vs-`.ever/` hash boundary is owned by §10 /
`003-runtime-lifecycle`; assumed here.]

---

## D5 — Self-improvement: prebake hot pages to Tier-0; distil the card shape to a Tier-2 template

**Decision.** Under sustained traffic, hot `/jobs/:id` pages **prebake to Tier-0** (driven by the
in-repo demand summary), and the repeated job-card shape is **distilled into a Tier-2
(template-fill) template** by the promotion/self-improvement loop. Both the prebake summary and the
distilled-template proposal land as **reviewable, eval-gated, reversible commits** in the data
repo. "The site got faster" is a commit you can revert.

**Rationale.** §8.1: the prebaker "reads that artifact and bakes only the head of the demand
curve"; "the ranking that decides what to prebake also decides what to improve first (§14)"; "a
bad prebake set is a revert, not a forensic exercise." §41F: "Hot job pages prebake to Tier-0 and
the repeated job-card shape distils into a Tier-2 template; the traffic-aware prebake summary is
written back into the data repo as a Git diff (§14). 'The site got faster' is a commit you can
revert." §14 requires every proposed change to "pass golden-snapshot evals … ship first as a
reviewed pull-request flow." This is Constitution Principle 10. Satisfies FR-012, FR-013, FR-014.

**Alternatives considered.** Autonomous, unreviewed distillation — rejected by §14 (eval-gated,
PR-first; autonomous commit "earned only where evals are trusted"). Prebaking the whole catalogue
— rejected by §8.1 (bake only the demand head; the power law does the work).

---

## D6 — The `/jobs` request flows through the standard pipeline (no bespoke path)

**Decision.** `/jobs` and `/jobs/:id` are served by the standard pipeline: **resolve** (route +
intent + audience + visitor class) → **ground** in the `jobs/` collection (+ matching RAG
passages) and compute `dataVersion` → **cache probe** (L1/L2 first) → on miss, **Tier-2
template-fill** of the `JobsBoard`/card kit via constrained decoding → **project** (HTML for
humans; Markdown/JSON/MCP for agents from the same plan) → **cache**. The example adds no custom
handler.

**Rationale.** §24.5 "A request to /jobs, end to end" specifies exactly this sequence (Resolve →
Ground → Cache → Generate (miss, Tier-2 fill of `JobsBoard`) → Project & cache → Invalidate).
Reusing it satisfies Constitution Principles 2 (Agent handles), 3 (deterministic Tier-2 fill), 4
(cache-first), and 7 (bi-modal). Satisfies FR-016, FR-017, FR-018, FR-021.

**Alternatives considered.** A hand-built `JobsPage` + `getServerSideProps` + a Markdown feed + a
REST/GraphQL endpoint + an MCP server — rejected: §24.5's whole "contrast with a page-tree
framework" is that those are "several artifacts kept in sync," whereas Ever Zero has "one definition …
those surfaces are all projections of one plan."

---

## D7 — Determinism & golden snapshots; the example is a cross-feature integration test

**Decision.** For a fixed `(intent, dataVersion, seed)`, `/jobs` and a representative `/jobs/:id`
projection MUST be **reproducible and golden-snapshotable** (committed under
`examples/jobs-site/.ever/evals/`). The example ships as an executable fixture: sample `jobs/`
(Markdown + PDFs) → expected extraction output → live site → drop/edit/remove → assert
tag-scoped invalidation → prebake/distillation → assert a revertible commit. A distilled-template
change must pass the golden evals before it is trusted.

**Rationale.** Constitution Principle 3: "For a fixed `(intent, data-version, seed)` the projected
output MUST be reproducible and pinnable as a golden snapshot." §14 gates improvement on
golden-snapshot evals. §24.5's flow is deterministic at projection. This makes `033` double as the
end-to-end proof that `003`/`012`/`013`/`024.3` connect (FR-021, FR-023, NFR-003).

**Alternatives considered.** A screenshot/manual demo only — rejected: cannot gate regressions and
cannot prove "a commit you can revert." Snapshotting raw model output — rejected: only the
*projected* (deterministic) output is snapshotable, per Principle 3.

---

## D8 — Canonical (shared) render vs personalized (visitor-class) render — keep the site indexable

**Decision.** Anonymous and crawler requests to `/jobs` get the **canonical, shared-cache render**
at a stable, crawlable URL with `JobPosting` structured data. A **personalized** render (login-set
visitor class / cohort) is cached in a **per-`(route, visitor-class)`** namespace and MUST NOT
displace the canonical render or leak identity into a shared cache key. Login personalization is
the **secondary** wow here (FR-024), specified fully in the personalization/auth features.

**Rationale.** §10 "Shared vs. per-user": "Anonymous and crawler responses use a shared cache
(maximizing hit-rate and SEO stability); personalized responses use a per-visitor namespace and
must keep PII out of shared layers." §56: "A login can set the class … the identity stays
request-scoped; only the coarse class touches the cache key (Appendix F)"; "similar visitors share
one cached render — the second EU-senior-backend visitor is a cache hit, not a new build." The
research brief's open question 4 explicitly asks to "confirm the doc's shared-cache-for-anonymous/
crawler rule … still serves the canonical render to crawlers so the jobs site stays indexable."
This is Constitution Principle 11. Satisfies FR-019, FR-024, NFR-007.

**Alternatives considered.** Personalizing the crawler's render — rejected: breaks SEO stability
and indexability (Principle 11). A pre-built per-cohort variant matrix — rejected by §56
("explodes combinatorially"); Ever Zero generates on demand and caches by class.

---

## D9 — Additive seams shipped in the harness (extractor engine + composition drift guard)

**Decision.** Beyond composing the existing features, the shipped harness adds two *additive* seams
that strengthen swappability and drift-safety without introducing a parallel runtime (CON-001):

1. **A typed `Extractor` seam** (`examples/jobs-site.test/src/seams/extractor.ts`). The §24.3
   extraction *engine* is factored behind one interface — `extract(text) → { fields, confidence }` —
   with a deterministic, vendor-free default (`deterministicExtractor`, `id: "deterministic-v1"`) and
   a declared, **fail-loud** model-backed swap point (`createLlmExtractor`, which throws until a
   backend is injected). The importer (`importer.ts`) drives the seam and applies the confidence GATE
   downstream **unchanged**, so the engine and the gate stay separable and independently testable. The
   deterministic adapter's confidence is a function of *how* a value was found (a structured, labelled
   value → high; a missing/fuzzy value → low → flagged), never a magic constant.

2. **A compile-time `Audience`-mirror guard** (`examples/jobs-site.test/src/seams/runtime.ts`). A
   type-only import of `Audience` from `@ever-zero/runtime` plus a bidirectional `extends` assertion proves
   the example's local `Audience` is exactly the runtime's — so the composition seam cannot silently
   drift from the owning feature it composes.

**Rationale.** §24.3 frames extraction as "the model extracts one record per document"; making the
*engine* swappable behind one interface realizes Constitution Principles 8 & 9 for the extractor
itself (FR-025) while the vendor-free default keeps the fixture reproducible without a model or live
creds (Constitution Principles 3 & 4, FR-021, NFR-005/NFR-009). The drift guard operationalizes
CON-001 ("the example composes, it does not fork the contract"): a type assertion is cheaper and
sounder than prose (NFR-010). Both are *additive* — they remove no prior requirement and introduce no
parallel render/cache/extraction path (the `no-parallel-path` audit, T041, still holds).

**Alternatives considered.** Keeping the extractor as an inline heuristic inside the importer fake —
rejected: the "engine" was then not swappable, contradicting Principles 8 & 9 and obscuring the
§24.3 seam. A model-backed default — rejected: it needs live creds and breaks
reproducibility-from-the-repo (Principle 4) and CON-001's no-vendor-in-the-data-repo rule. Documenting
the `Audience` alignment only in prose — rejected: prose drifts; the compile-time assertion fails the
build the moment the runtime's type changes.

---

## Open items routed to Governance / owning features (genuine doc gaps)

- **[NEEDS CLARIFICATION] Off-target document in the folder.** A non-job PDF among the job PDFs:
  excluded from the collection, logged as a content gap (§8.1 unmet-demand style), or surfaced for
  reclassification? §24.3 gates per field, not per-document collection membership.
- **[NEEDS CLARIFICATION] Unreviewed low-confidence render behavior.** Render the job with a "needs
  review" marker, omit it, or block the route? §24.3 flags low-confidence fields in the diff but is
  silent on the route's behavior before review — this directly shapes the "it just works" demo.
- **[NEEDS CLARIFICATION] OCR for scanned PDFs.** Is OCR part of this importer or assumed upstream?
  §24.3 describes extraction from documents but names no OCR step.
- **[NEEDS CLARIFICATION] Deterministic id/slug collision rule.** Two documents extracting to the
  same title must still yield unique, stable `/jobs/:id` URLs (Principle 11); the rule is not in
  §24.3/§13.1.
- **[NEEDS CLARIFICATION] "Schema inferable" floor.** How uniform must a documents folder be before
  §13.1 inference routes it to a collection rather than a RAG corpus? Not quantified.
- **[NEEDS CLARIFICATION] "Within seconds" latency SLA.** §41F gives a qualitative bar; no numeric
  extraction + re-render budget for the drop-a-file loop is specified (NFR-008).
- **[NEEDS CLARIFICATION] `dataVersion` content-vs-`.ever/` boundary.** Owned by §10 /
  `003-runtime-lifecycle`; assumed here so self-improvement write-backs don't invalidate content.
- **[NEEDS CLARIFICATION → RESOLVED in implementation] Unit/e2e runner.** The design doc names no
  runner; Vitest was chosen for substrate consistency (Appendix L.1) and is now **shipped**
  (`examples/jobs-site.test/vitest.config.ts`, `package.json` `"test": "vitest run"`). The harness
  also ships a runnable `pnpm start` demo (`src/run.ts`). The doc-level clarification (whether the
  design doc should name a runner) remains a doc gap, but the example's choice is settled.

---

## Known gaps / follow-ups (recorded; no code changed in this docs pass)

This docs-only alignment pass changed no source or tests. The following are recorded for the owning
features / a future code pass — none is a spec defect, all are honest seams or carried clarifications:

- **The model-backed extractor is a declared seam, not built.** `createLlmExtractor`
  (`src/seams/extractor.ts`) throws until the §24.3 extraction backend (`008-git-providers` DataSource)
  is injected. This is intentional (CON-001 forbids vendoring a model/creds into the example) and
  fail-loud by design; wiring the real backend is owned by `008-git-providers` + the extraction backend
  (cf. tasks T024/T028). The deterministic default is the reproducible floor (NFR-009).
- **Composing-feature seams are fakes until their features land.** `seams/{runtime,prebake,
  self-improvement,importer}.ts` mirror the owning features' contracts and are swapped behind a flag
  once `003`/`012`/`013`/`008` exist (tasks T028–T032). The `Audience`-mirror guard already pins the
  runtime contract type at compile time so the swap cannot drift the `Audience` shape (NFR-010).
- **The six carried `[NEEDS CLARIFICATION]` items** above are tracked as `it.todo`/comments at their
  decision sites (off-target doc, unreviewed-low-confidence render, OCR scope, id/slug collision rule,
  `dataVersion` content-vs-`.ever/` boundary, "within seconds" SLA) and remain routed to Governance /
  the owning features — not resolved by this docs pass.
