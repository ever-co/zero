# examples/jobs-site — the self-updating jobs site

The headline Ever Zero example (§41F). Point `0` at a folder of job info — front-matter Markdown **or**
raw PDFs — and you get a live, self-updating jobs website with **zero lines of application code**.
Drop a file in, the card appears. Edit a file, the card changes. No rebuild, no deploy. Leave it
running and it quietly gets faster — as a reviewable, **revertible** commit.

> This directory is an Ever Zero **data repo**: facts, never code (Constitution Principle 1, FR-020). It is
> `ever.yml`, the `jobs/` collection, and the framework-owned `.ever/` folder. There is no
> `package.json`, no `src/`, no rendering code to own. The harness that exercises it lives in the
> sibling package `examples/jobs-site.test/`.

## What's in here

```
ever.yml                      # global settings as DATA — every provider selected BY TOKEN (FR-022)
jobs/                         # the routed `jobs/` collection
  .ever.yml                   # folder marker: use: collection, route: /jobs/:id, item schema: …
  job.schema.yaml             # the ONE item schema — the PDF extraction target AND the kit-fill shape
  backend-engineer.md         # a zero-config front-matter Markdown job (§13.1)
  design-lead.md
  _incoming/                  # raw PDFs dropped here → extracted to versioned records (§24.3)
    senior-rust.pdf           # clear title/location, ambiguous salary → low-confidence path
    staff-sre.pdf
.ever/                        # framework-owned, committed, reviewable (NOT data, NOT app code)
  instructions.md             # the agent's grounding/voice instructions
  kit/                        # the generated JobsBoard/job-card kit assets (built outside, cached here)
  demand/                     # the rolled-up demand summary that drives Tier-0 prebake (§8.1)
  evals/                      # golden snapshots for /jobs and a /jobs/:id projection (§24.5)
```

## How it works (the three mechanisms)

1. **Import = schema-first, confidence-gated extraction** (§24.3). Front-matter Markdown is already a
   routed `jobs/` collection (zero-config). For PDFs, the collection's *item schema* is the JSON
   extraction target: one record per document, high-confidence fields auto-written, low-confidence
   fields **flagged in the diff for review** (never silently asserted). What was a pile of documents
   becomes a tree of versioned files. The gate is two thresholds (a `ConfidencePolicy`): a field at or
   above `autoWriteThreshold` (≈0.9) is auto-written; a field below `reviewFloor` (≈0.8) is flagged;
   the band between is written **and** flagged. Each flagged field is listed in the record's
   `needsReview` array. `salary` is the canonical low-confidence field — see `senior-rust.pdf`, where
   the salary is ambiguous (confidence ≈0.4) so the extracted record has `salary: null` and
   `needsReview: ["salary"]`, while `staff-sre.pdf` extracts a clean salary with `needsReview: []`.
   Every extracted record also carries `provenance` (`sourceDocument` + `pages`) so each fact traces
   back to its source (Constitution Principle 5).

2. **A push recomputes `dataVersion` → tag invalidation** (§8.1, §10). Drop `senior-rust.pdf` in →
   it's extracted to a versioned file → a push tag-invalidates **only** the `/jobs` and `/jobs/:id`
   keys → `/jobs` re-renders with the new card within seconds. **No rebuild, no deploy.** The same
   loop runs for **editing** a record (the card changes) and **removing** one (the card disappears) —
   a content push always reports `rebuildRequired: false` and never re-renders unaffected routes.
   `dataVersion` is a content hash over the records, so an unchanged push is a no-op.

3. **Self-improvement on top** (§8.1, §14). Hot `/jobs/:id` pages prebake to **Tier-0**; the repeated
   job-card shape **distils into a Tier-2 template**; the traffic-aware summary lands back in the data
   repo under `.ever/` as a reviewable Git diff. "The site got faster" is a commit you can revert. A
   `.ever/` write-back never invalidates content routes.

> **Composes, never re-implements** (CON-001). The example wires **four existing runtimes** through
> injectable seams — the **importer** (§24.3, schema-first extraction), the **runtime** (§24.5,
> request → plan → projection → cache key), **prebake** (§8.1, demand-driven Tier-0), and
> **self-improvement** (§14, distillation as a revertible commit). It introduces **no** bespoke
> render, cache, or extraction path of its own. Every provider is selected **by token** in `ever.yml`
> (agent tiers, `grounding`, `cache`, `git`, `render`, `deploy`, `extractor`), so swapping a model,
> host, cache, render engine, deploy target, or document extractor is a config edit — never a code
> change (FR-022).

## The §13.1 inference flip (the one load-bearing rule)

A folder of documents whose item schema is **present or inferable** resolves to a **routed
collection**, not just a RAG corpus. So a folder of job PDFs with no explicit marker still becomes a
jobs site — at the inference layer, not only behind a marker. The decision is recorded as
**overridable data** (the `jobs/.ever.yml` marker) the operator can confirm or change.

## Run it

The runnable harness + acceptance fixture lives in the sibling package `examples/jobs-site.test/`
(npm name `@ever-zero/example-jobs-site`). All code lives there; this data repo stays code-free.

```bash
pnpm --filter @ever-zero/example-jobs-site start       # runnable walkthrough (tsx src/run.ts)
pnpm --filter @ever-zero/example-jobs-site test        # the acceptance fixture (Vitest, vitest run)
pnpm --filter @ever-zero/example-jobs-site typecheck   # tsc --noEmit over the harness
```

You can also drive the shipped `0` binary directly against this data repo. `0 build` now **discovers
the routed `jobs/` collection** (the §13.1 collection pass in the CLI route scan runs alongside the
`content`/`pages`/`data` content-root scan), so the build plan serves **`/jobs`** (the index) plus a
**`/jobs/:id`** detail route per committed job record — front-matter `id` when present, else the
filename slug. The `job.schema.yaml` item schema, the `jobs/.ever.yml` marker, and the `_incoming/`
staging dir are excluded. Previously `0 build` reported `routeCount: 0` here because only the three
content roots were scanned; the collection pass closes that gap (the grounding layer already served
the flat `<collection>/<id>` records).

```bash
0 build       # plan now includes /jobs + /jobs/backend-engineer + /jobs/design-lead, then bakes
```

The walkthrough (`src/run.ts`) prints each property in turn: point `0` at the folder → routes +
record count + `appCodeLineCount` (which the harness asserts is **0**, FR-020); the §13.1 inference
flip; confidence-gated extraction (with provenance + `needsReview`); drop-a-file → card appears
(`rebuildRequired=false`); bi-modal projection from one plan; self-improvement as a revertible
commit; and the canonical crawlable render. The acceptance fixture under `test/` pins every one of
these as a regression test (inference flip, extraction record, invalidation scope, bi-modal
projection, canonical-shared render, id-collision, zero-code, vendor-independence, and more).

## Properties this example proves

- A folder of job info (Markdown **or** PDFs) → a live jobs site with **zero application code**.
- Extraction is **confidence-gated** and **grounded** with provenance (Constitution Principle 5).
- **Drop / edit / remove** a file updates the site within seconds, invalidating only the affected
  keys — no rebuild, no deploy.
- One plan projects **bi-modally** across the full audience token set — `human-html`, `agent-md`,
  `agent-json`, `mcp`, and `crawler` — all sharing the same `planId` (no separately authored feed).
- Projections are **deterministic** and golden-snapshotable; URLs are **stable, crawlable**, and the
  canonical render is never displaced by personalization. Slugs are stable and **collision-safe**:
  two jobs with the same title get a deterministic suffix (the source-document stem), so `/jobs/:id`
  stays unique (Constitution Principle 11). The `seed: 1` and `structuredData: JobPosting` settings
  in `ever.yml` drive the golden snapshots under `.ever/evals/`.

See `examples/jobs-site-personalized/` for the secondary, login-personalized variant (a coarse
visitor-class cohort over the same jobs, cached per `(route, class)`; identity never enters a shared
cache key).
