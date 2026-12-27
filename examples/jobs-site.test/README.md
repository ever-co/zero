# `@ever-zero/example-jobs-site`

> The acceptance fixture + runnable harness for the headline `examples/jobs-site/` data repo: it
> drives `0 ./jobs/` → live site → drop/edit/remove → invalidation → prebake/distillation, and pins
> the §13.1 inference flip as a regression suite.

The jobs-site example itself is a **code-free data repo** (facts, never code — FR-020, Constitution
Principle 1). **All code lives here**, in this sibling package, so the data repo stays clean. The
personalized variant (`examples/jobs-site-personalized/`) is exercised from here too.

## How to run

From the repo root (Node 24+, pnpm 9):

```bash
pnpm install
pnpm --filter @ever-zero/example-jobs-site start       # runnable walkthrough (tsx src/run.ts)
pnpm --filter @ever-zero/example-jobs-site test        # the acceptance suite (vitest run)
pnpm --filter @ever-zero/example-jobs-site typecheck   # tsc --noEmit
```

`start` prints the numbered walkthrough: point `0` at the folder (routes, record count,
`appCodeLineCount` — asserted to be **0**); the §13.1 inference flip; confidence-gated extraction
with provenance + `needsReview`; drop `fixtures/principal-pm.pdf` in → the card appears with
`rebuildRequired=false`; bi-modal projection sharing one `planId`; self-improvement as a revertible
commit; and the canonical crawlable render.

## What the tests pin

Each behavior from the jobs-site README is a regression test under `test/`:

- `inference-flip.test.ts` / `inference-overridable.test.ts` — documents with an inferable schema
  resolve to a **routed collection**, recorded as overridable data (§13.1).
- `extraction-record.test.ts` / `extractor.test.ts` / `job-schema.test.ts` — schema-first,
  confidence-gated extraction: per-field confidence, `needsReview`, `provenance` (§24.3).
- `invalidation.test.ts` / `dataversion-scope.test.ts` — a push tag-invalidates **only** the
  affected keys; `rebuildRequired` is always `false`; unchanged push is a no-op (§8.1, §10).
- `projection-bimodal.test.ts` / `canonical-shared.test.ts` / `golden.test.ts` — one plan projects
  to every audience; deterministic golden snapshots are pinned into
  `../jobs-site/.ever/evals/` (see `vitest.config.ts` `resolveSnapshotPath`).
- `personalization.test.ts` — the `jobs-site-personalized` behaviors: cohort cache reuse, identity
  never in a cache key, canonical render never displaced (§56, Appendix F).
- `zero-code.test.ts` / `no-parallel-path.test.ts` / `vendor-independence.test.ts` /
  `id-collision.test.ts` / `off-target-doc.test.ts` / `jobs-site.e2e.test.ts` — zero application
  code, composes-never-re-implements (CON-001), token-only provider selection, stable
  collision-safe slugs, and the off-target-document edge case.

## What to look at

- `src/run.ts` — the walkthrough entry point; `src/run-example.ts` — `runExample(repoPath)`, the
  `site` surface the quickstart drives.
- `src/seams/` — the four composing seams (importer, runtime, prebake, self-improvement) plus the
  swappable extractor seam with its deterministic default adapter.
- `fixtures/` — `principal-pm.pdf` (the drop-a-file wow), `office-policy.pdf` (off-target doc), and
  `expected/*.json` (the expected extraction records, confidence and all).
- `vitest.config.ts` — routes golden snapshots into the data repo's `.ever/evals/` (FR-021).

## What's real vs mocked

The **data repo is real**: `ever.yml`, the `jobs/` records and PDFs, and `.ever/` are the committed
files the harness loads and parses. The **seams are deterministic fakes** (`createImporterFake`,
`createRuntimeFake`, `createPrebakeFake`, `createSelfImprovementFake`) that model the framework
contracts so the suite runs with **no model, no network, no live creds**; the extractor's default
adapter is the explainable, vendor-free floor, and a model-backed adapter slots in behind the same
interface (CON-001 — a seam, never a parallel path). For the real kernel/runtime wired end-to-end,
see `examples/hello-ever/`.

## License

[Apache-2.0](../../LICENSE)
