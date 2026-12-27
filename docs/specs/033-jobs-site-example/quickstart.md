# Quickstart — Killer example: the self-updating jobs site

**Feature**: `033-jobs-site-example` · **Plan**: ./plan.md

How a developer (or an acceptance test) exercises and verifies the self-updating jobs site once the
composing features are built (`003-runtime-lifecycle`, `012-traffic-prerender`, `013-self-improvement`,
the §24.3 importer, the kit). Everything here maps to an acceptance scenario in `./spec.md` and a
design-doc section (§41F, §24.3, §13.1, §8.1, §10, §14, §24.5, §56). This walkthrough **is** the
end-to-end acceptance fixture (FR-023): each step is an assertion, not just narration.

The goal is to prove the headline claim: **a folder of job info (Markdown or PDFs) is a
self-maintaining jobs site** — drop a file in, the card appears; edit a file, the card changes; no
rebuild, no deploy; and the site quietly improves into a reviewable, revertible commit.

---

## 0. Prerequisites

- Node ≥ 24 (Active LTS) — Appendix L.1.
- The workspace built: `pnpm -w build`.
- The example data repo at `examples/jobs-site/` (an Ever Zero **data repo** — facts, no code).
- The acceptance-fixture + runnable harness package at `examples/jobs-site.test/`
  (`@ever-zero/example-jobs-site`): run the suite with `pnpm test` (Vitest) or the live demo with
  `pnpm start` (`tsx src/run.ts`). All code lives here; `examples/jobs-site/` stays code-free (FR-020).
- A model/AgentProvider, Git host, render engine, cache, and the document extractor all selected by
  token in `examples/jobs-site/ever.yml` — **no vendor is hard-wired** (FR-022). Swapping the model
  (or the extraction engine, via the `Extractor` seam, FR-025) is a config/injection edit, not a code
  change in the data repo.

---

## 1. Point `0` at a folder of job info → a live jobs site

The folder mixes front-matter Markdown jobs and raw job PDFs (§41F, FR-001).

```
examples/jobs-site/jobs/
  backend-engineer.md        # front-matter Markdown — zero-config (§13.1)
  design-lead.md
  _incoming/
    senior-rust.pdf          # raw PDF — schema-first extraction (§24.3)
    staff-sre.pdf
```

```bash
0 ./jobs/
```

**Verify (acceptance #1, §41F, §24.3, §13.1).**
- The folder resolves to a routed `jobs/` collection; `/jobs` (index) and `/jobs/:id` (detail) are live.
- Each Markdown file is a record zero-config; each PDF is extracted to **one versioned file per job**.

```ts
const site = await runExample('examples/jobs-site');
expect(site.routes).toEqual(expect.arrayContaining(['/jobs', '/jobs/:id']));
expect(site.collection.records.length).toBe(4); // 2 md + 2 extracted
expect(site.appCodeLineCount).toBe(0);          // zero lines of application code (FR-020, acceptance #9)
```

---

## 2. The §13.1 inference flip — PDFs with an inferable schema → a routed collection

Remove the collection marker so the folder has **only** PDFs and no explicit `use: collection`.
Inference must still route it to a **collection** (not a RAG corpus), because the documents share an
inferable item schema (FR-007, §13.1).

```ts
const inf = site.inference.forFolder('./jobs/');
expect(inf.role).toBe('collection');     // the flip — NOT 'rag'
expect(inf.source).toBe('inferred');
expect(inf.route).toBe('/jobs/:id');
// the decision is written back as OVERRIDABLE data the operator can confirm or change (FR-008)
expect(inf.recordedMarker.use).toBe('collection');
expect(inf.recordedMarker.itemSchema).toBeDefined();
```

This is the load-bearing rule: a folder of PDFs becomes a jobs site at the inference layer, not only
behind an explicit marker.

---

## 3. Confidence-gated extraction — high-confidence auto-written, low-confidence flagged

`senior-rust.pdf` has a clear title/location but an **ambiguous salary** (FR-004, §24.3).

```ts
const rec = site.collection.recordFrom('senior-rust.pdf');
expect(rec.source).toBe('extracted');
expect(rec.fields.title).toBe('Senior Rust Engineer');     // high-confidence, auto-written
expect(rec.provenance.sourceDocument).toBe('senior-rust.pdf'); // grounded (FR-018)
expect(rec.needsReview).toContain('salary');               // low-confidence → flagged in the diff
// the run surfaces a reviewable diff — never a silent assertion (Constitution Principle 5)
expect(site.lastExtraction.diff.flaggedForReview).toBeGreaterThan(0);
```

**The extraction engine is a swappable seam (FR-025, NFR-009).** The §24.3 extraction *engine* lives
behind one typed `Extractor` interface — a deterministic, vendor-free default (reproducible, no model
or live creds) plus a declared, fail-loud model-backed swap point. The importer drives the seam and
applies the confidence gate downstream unchanged; swapping the engine changes neither the gate nor the
data repo.

```ts
import { deterministicExtractor, createLlmExtractor } from '@ever-zero/example-jobs-site';
// the default is reproducible: same input → same fields AND same confidence (NFR-009)
const a = deterministicExtractor.extract(docText);
const b = deterministicExtractor.extract(docText);
expect(a).toEqual(b);
expect(deterministicExtractor.id).toBe('deterministic-v1');
// the model-backed adapter is an HONEST seam: it fails loud until a backend is injected (no silent degrade)
expect(() => createLlmExtractor().extract('anything')).toThrow(/seam/i);
```

---

## 4. The wow — drop a file in, the card appears (no rebuild, no deploy)

Drop a new PDF into the folder and push (§41F, §8.1, §10, FR-009/FR-010).

```bash
cp fixtures/principal-pm.pdf examples/jobs-site/jobs/_incoming/
git -C examples/jobs-site add -A && git -C examples/jobs-site commit -m "add Principal PM"
```

**Verify (acceptance #4).**

```ts
const result = await site.onPush({ kind: 'jobs-content', changedRecordIds: ['principal-pm'] });
expect(result.recomputedJobsDataVersion).toBe(true);
expect(result.tag).toBe('jobs');
expect(result.invalidatedRoutes).toEqual(['/jobs', '/jobs/:id']); // ONLY these (FR-009)
expect(result.rebuildRequired).toBe(false);                       // no rebuild, no deploy (FR-010)

const jobs = await site.get('/jobs');
expect(jobs.cards).toContainEqual(expect.objectContaining({ title: 'Principal PM' })); // within seconds
```

---

## 5. Edit a file → the card updates the same way

Edit a salary in an existing `.md` and push (§41F, §24.4, FR-005, acceptance #5).

```ts
await site.editRecord('backend-engineer', { salary: { min: 100000, max: 140000, currency: 'EUR', period: 'year' } });
const r = await site.onPush({ kind: 'jobs-content', changedRecordIds: ['backend-engineer'] });
expect(r.invalidatedRoutes).toContain('/jobs/:id'); // the affected detail key
const job = await site.get('/jobs/backend-engineer');
expect(job.salary.max).toBe(140000);
// the change is a reviewable DATA diff, not a deploy (FR-011); unaffected routes untouched
expect(r.rebuildRequired).toBe(false);
```

Remove a file and push → its `/jobs/:id` stops resolving and its card drops from `/jobs`, only the
affected keys invalidated (acceptance #6).

```ts
await site.removeRecord('design-lead');
const gone = await site.get('/jobs/design-lead');
expect(gone.cards.length).toBe(0); // its detail route resolves to no record (the not-found projection)
```

---

## 6. Bi-modal projection — one plan, every audience

The same `/jobs` URL serves humans and agents from one plan (§24.5, FR-017, acceptance #8).

```ts
const human = await site.get('/jobs', { audience: 'human-html' });
const agent = await site.get('/jobs', { audience: 'agent-md' });
expect(human.contentType).toBe('text/html');
expect(agent.contentType).toBe('text/markdown');
// no separately authored jobs feed — both are projections of the SAME JobsPlan
expect(human.planId).toBe(agent.planId);
// agents can also act: `0 add mcp` exposes the jobs data as MCP resources/tools (§41E/§41F)
```

---

## 7. Leave it running — prebake to Tier-0, distil to a Tier-2 template (a revertible commit)

Drive sustained traffic to a few `/jobs/:id` pages, then run the prebake/promotion loop (§8.1, §14,
FR-012/FR-013/FR-014, acceptance #7).

```ts
await site.simulateTraffic({ '/jobs/senior-rust': 500, '/jobs/staff-sre': 300 });
const improve = await site.runSelfImprovement();

// hot pages prebaked to Tier-0, driven by the in-repo demand summary (§8.1)
expect(improve.prebaked).toEqual(expect.arrayContaining(['/jobs/senior-rust', '/jobs/staff-sre']));
expect(site.read('.ever/demand/')).toBeDefined();           // committed, diffable signal

// the repeated job-card shape distils into a Tier-2 template — as a REVIEWABLE, REVERSIBLE commit
expect(improve.distilled.tier).toBe(2);
expect(improve.distilled.evalGated).toBe(true);             // passed golden-snapshot evals (§14)
expect(improve.commit.revertible).toBe(true);               // "the site got faster" is a commit you can revert

// a .ever/ write-back does NOT invalidate content routes (FR-015)
const w = await site.onPush({ kind: 'ever-artifact' });
expect(w.recomputedJobsDataVersion).toBe(false);
expect(w.invalidatedRoutes).toEqual([]);
```

Revert the commit → the prior behavior is restored (Constitution Principle 10).

---

## 8. Determinism — golden snapshots

For a fixed `(intent, dataVersion, seed)`, `/jobs` and a `/jobs/:id` projection are reproducible and
golden-snapshotable (§24.5, Constitution Principle 3, FR-021).

```ts
const snap = await site.project('/jobs', { intent: 'list-jobs', seed: 1, dataVersion: site.dataVersion });
expect(snap).toMatchSnapshot();  // committed under examples/jobs-site/.ever/evals/
```

---

## 9. Stable, crawlable URLs — canonical render is never displaced

A crawler/anon hit gets the canonical shared render with `JobPosting` structured data; a personalized
render (if enabled) never displaces it (§10 "Shared vs. per-user", §56, FR-019, acceptance #10).

```ts
const crawl = await site.get('/jobs', { audience: 'crawler' });
expect(crawl.structuredData).toBe('JobPosting');
expect(crawl.canonicalShared).toBe(true);
```

---

## 10. (Secondary) Login personalization — a cohort, not a per-person page

*Optional — the co-equal second wow, gated out of the core (FR-024, §56).* Using
`examples/jobs-site-personalized/`, a signed-in visitor's `/jobs` is reordered/skinned by a **coarse
visitor class** and cached per `(route, class)`; identity stays request-scoped (acceptance #11).

```ts
const a = await siteP.get('/jobs', { visitorClass: 'eu-senior-backend' });
const b = await siteP.get('/jobs', { visitorClass: 'eu-senior-backend' }); // a similar visitor
expect(b.cacheHit).toBe(true);            // similar visitors reuse the SAME cached render (§56)
expect(a.cacheKey).not.toMatch(/email|name|sub/); // identity never enters the cache key (Appendix F)
```

---

## Done — what you have proven

- A folder of job info (Markdown **or** PDFs) becomes a live jobs site with **zero application code** (§1, §41F).
- The §13.1 inference flip routes documents-with-inferable-schema to a **routed collection**, recorded as overridable data (§2).
- Extraction is **confidence-gated** — high-confidence auto-written, low-confidence flagged in the diff (§3); the extraction **engine** is a swappable `Extractor` seam (vendor-free deterministic default + fail-loud model-backed swap point) (§3, FR-025/NFR-009).
- **Drop / edit / remove a file** updates the site within seconds, tag-invalidating only `/jobs` + `/jobs/:id`, **no rebuild, no deploy** (§4–§5).
- One plan projects **bi-modally** to humans and agents (§6).
- The site **self-improves**: hot pages prebake to Tier-0, the card shape distils to a Tier-2 template, landing as a **reviewable, revertible** commit; `.ever/` write-backs don't invalidate content (§7).
- Projections are **deterministic** and golden-snapshotable (§8); URLs are **stable, crawlable**, and the canonical render is never displaced by personalization (§9–§10).

These collectively satisfy the spec's Review & Acceptance Checklist for `033-jobs-site-example` — and
make §41F's "always-improving brain made literal" an executable, revertible fact.
