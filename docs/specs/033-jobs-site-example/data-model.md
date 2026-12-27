# Data Model — Killer example: the self-updating jobs site

**Feature**: `033-jobs-site-example` · **Plan**: ./plan.md · **Spec**: ./spec.md

The entities below are the example's domain objects from §41F (the worked example), §24.3 (the
document importer), §13.1 (folder-role inference), §10 / Listing 3 (cache key + invalidation),
§8.1 (demand-aware prebake), §14 (self-improvement), §24.5 (the `/jobs` request), and §56 (visitor
classes). Types are illustrative TypeScript — the authoritative contracts live in `./contracts/`.
Every field traces to a design-doc section or a spec requirement; nothing is invented. This
feature **composes** existing runtimes, so several entities below are *shared* objects this example
*uses* (marked **[shared]**); the **net-new** entities are the example data repo, the extraction
record, and the folder-role inference decision.

---

## Entity overview & relationships

```
JobsFolder (input: .md + .pdf)
   │
   ├─ §13.1 inference ──> FolderRoleInference  { role: collection | rag, itemSchema?, route, source: inferred|marker }   [NET-NEW rule]
   │                          (recorded as OVERRIDABLE data: use:/route:/item schema:)
   ▼
JobsCollection (jobs/)  ──has──> (1) JobItemSchema   (extraction target AND kit-fill shape)
   │                    ──has──> (0..n) JobRecord (one versioned file per job)
   │
   ├─ Markdown front-matter ──zero-config──> JobRecord                                   (§13.1)
   └─ PDF/prose ──schema-first extraction──> ExtractionRun ──> ExtractedJobRecord        (§24.3)
                                                  (per-field confidence + provenance;
                                                   high → auto-write, low → flag in diff)

push to jobs/  ──recomputes──> DataVersion (content hash)  ──tag-invalidates──> only {/jobs, /jobs/:id} keys   (§10, §8.1)
push to .ever/ ──does NOT recompute jobs/ DataVersion──>  content routes untouched                            (FR-015)

/jobs request ──> resolve ──> ground(JobsCollection) ──> cache probe ──> (miss) Tier-2 fill(JobsBoard) ──> project ──> cache   [shared §24.5]
                                                                              │
DemandSummary (.ever/demand/) ──drives──> prebake hot /jobs/:id to Tier-0     │            (§8.1)
SelfImprovement ──distils JobCard shape──> DistilledTemplateProposal (Tier-2) ─┘  → reviewable, revertible commit  (§14)

VisitorClass (cohort) [secondary] ──keys──> per-(route, class) cache; identity request-scoped, never in shared key   (§56)
```

Cardinality & ownership summary:

| Entity | Net-new vs shared | Cardinality | Owner |
|---|---|---|---|
| `JobsFolder` (input) | example | 1 | the operator |
| `FolderRoleInference` | **net-new rule** (§13.1) | 1 per folder | data-repo/convention layer (exercised here) |
| `JobsCollection` / `JobItemSchema` | example data | 1 collection, 1 schema | the example repo |
| `JobRecord` / `ExtractedJobRecord` | **net-new shape** | 1 file per job | the example repo (written by the importer) |
| `ExtractionRun` | uses §24.3 importer | 1 per import/re-extract | `008-git-providers` + extractor |
| `DataVersion` / `InvalidationTag` | **[shared]** §10 | 1 version per content state | `003-runtime-lifecycle` cache |
| `JobsRoute` | example routing | `/jobs` + `/jobs/:id` | the example repo |
| `DemandSummary` | **[shared]** §8.1 | 1 rolled-up artifact | `012-traffic-prerender` |
| `DistilledTemplateProposal` | **[shared]** §14 | 1 per distillation | `013-self-improvement` |
| `Extractor` (engine seam) | **additive** (§24.3) | 1 default + 1 declared swap point | the example harness (engine swapped behind the interface) |
| `VisitorClass` (secondary) | **[shared]** §56 | coarse buckets | personalization feature |

---

## JobsFolder (import source)

The operator-supplied folder of job information — the input to `0 ./jobs/` (§41F, FR-001).

```ts
interface JobsFolder {
  path: string;                       // e.g. "./jobs/"
  documents: SourceDocument[];        // front-matter Markdown and/or raw PDFs (and prose)
}

interface SourceDocument {
  filename: string;                   // e.g. "senior-rust.pdf" | "backend-engineer.md"
  kind: 'markdown-frontmatter' | 'pdf' | 'prose';
}
```

**Validation.**
- A mix of `markdown-frontmatter` and `pdf`/`prose` documents is valid and expected (FR-001).
- Markdown with front-matter is zero-config (§13.1); PDFs/prose route via inference (FR-007).

---

## FolderRoleInference  *(the net-new §13.1 rule this feature pins)*

The recorded result of §13.1 folder-role inference, made **load-bearing** for documents: a folder
of PDFs/prose resolves to a **routed collection** when an item schema is present or inferable, and
to a **RAG corpus** otherwise. The decision is written as **overridable data** (FR-007, FR-008).

```ts
type FolderRole = 'collection' | 'rag' | 'assets' | 'singleton' | 'ignore';

interface FolderRoleInference {
  folder: string;                     // "./jobs/"
  role: FolderRole;                   // for the jobs folder: 'collection'
  /** present iff role === 'collection'; the inferred or marker-declared item schema. */
  itemSchema?: JobItemSchema;
  route?: string;                     // e.g. "/jobs/:id"  (§13.1 route:)
  /** how the role was decided — inference vs an explicit marker. */
  source: 'inferred' | 'marker';
  /** confidence that the documents share a uniform item schema (the "inferable" test). */
  schemaInferability?: number;        // 0..1
}
```

**Validation.**
- `prose/PDFs` → `'rag'` **by default**, OR `'collection'` **iff** an item schema is present (a
  marker) **or inferable** (FR-007, §13.1 verbatim).
- The decision MUST be recorded as overridable data — a `use:`/`route:`/`item schema:` marker the
  operator can confirm or change (FR-008, §13.1 "Markers override inference").
- [NEEDS CLARIFICATION: the `schemaInferability` floor at which inference routes to a collection
  rather than RAG is not quantified in §13.1.]

---

## JobsCollection & JobItemSchema

The routed collection the jobs folder resolves to, and its item schema — which is **both** the
PDF extraction target **and** the shape the render kit fills (§24.3, §24.5, FR-002/FR-003).

```ts
interface JobsCollection {
  use: 'collection';                  // §13.1 marker (zero-config for .md; recorded for inferred PDFs)
  route: '/jobs/:id';                 // detail route; the index is /jobs
  itemSchema: JobItemSchema;          // the one schema both extraction and rendering use
  records: JobRecord[];               // one versioned file per job
}

/** The job item schema (illustrative; authoritative: ./contracts/job-item.schema.json). */
interface JobItemSchema {
  title: string;
  location: string;
  team: string;
  seniority: 'junior' | 'mid' | 'senior' | 'staff' | 'lead';
  salary?: SalaryRange;               // Optional — nullable per the extraction best-practice (brief)
  description: string;                // long-form; markdown body
  applyUrl: string;
  postedAt?: string;                  // ISO date
}

interface SalaryRange { min: number; max: number; currency: string; period: 'year' | 'month' | 'hour' }
```

**Validation.**
- The same `JobItemSchema` is the extraction JSON target AND the kit-fill shape — one schema, no
  second bespoke schema to keep in sync (§24.3, §24.5).
- Optional fields (`salary?`, `postedAt?`) follow the brief's structured-extraction convention
  (`Optional` for nullable, enums to constrain).

---

## JobRecord & ExtractedJobRecord  *(net-new — confidence-gated)*

A `JobRecord` is one versioned file per job in `jobs/`. When produced by PDF/prose extraction it
is an `ExtractedJobRecord` carrying **per-field confidence** and a **provenance pointer** to the
source document; high-confidence fields are auto-written, low-confidence fields flagged in the diff
for review (§24.3, FR-003/FR-004/FR-005/FR-006).

```ts
interface JobRecord {
  id: string;                         // stable slug → /jobs/:id  (must be unique & deterministic)
  fields: JobItemSchema;              // the job's data
  source: 'markdown' | 'extracted';
}

interface ExtractedJobRecord extends JobRecord {
  source: 'extracted';
  /** per-field extraction confidence in [0,1]. */
  confidence: Record<keyof JobItemSchema, number>;
  /** which fields fell below the auto-write threshold and are flagged for review. */
  needsReview: (keyof JobItemSchema)[];
  /** provenance: the source document each field came from (Constitution Principle 5). */
  provenance: { sourceDocument: string; pages?: number[] };
  /** media pulled into the repo; cross-references resolved to [[links]] (§24.3). */
  media?: string[];
  links?: string[];                   // [[link]] targets to other records
}
```

**Validation.**
- One record per source document (§24.3, FR-003).
- A field with confidence ≥ the auto-write threshold is written; a field below it is added to
  `needsReview` and **flagged in the diff**, never asserted as fact (§24.3, FR-004, Principle 5).
- `provenance.sourceDocument` MUST be set for every extracted field — no ungrounded job fact
  (FR-018, Principle 5).
- `id` MUST be unique and deterministic so `/jobs/:id` is a stable URL (Principle 11).
  [NEEDS CLARIFICATION: the collision rule for two documents with the same title is unspecified.]
- [NEEDS CLARIFICATION: render-time behavior for a record with a non-empty `needsReview` that the
  operator has not reviewed — marker, omit, or block? §24.3 is silent.]

---

## ExtractionRun (uses the §24.3 importer)

A single import or re-extraction pass over the folder, producing a **reviewable Git diff** (§24.3,
§24.4, FR-011).

```ts
interface ExtractionRun {
  folder: string;
  schema: JobItemSchema;              // the JSON target
  records: ExtractedJobRecord[];
  /** the reviewable diff: auto-written fields + flagged fields, surfaced before/after commit. */
  diff: { autoWritten: number; flaggedForReview: number };
}
```

**Validation.**
- The run writes **files** into `jobs/`, not a live API binding — "a pile of documents becomes a
  tree of versioned files" (§24.3, FR-005).
- The output lands as a reviewable, reversible commit/PR (§24.4, FR-011).

---

## DataVersion & InvalidationTag  **[shared §10 — used, not owned]**

A content hash of the `jobs/` data that keys and invalidates the cache; a push recomputes it and
tag-invalidates only the affected keys (§10 Listing 3, §8.1, FR-009/FR-010/FR-015).

```ts
interface DataVersion { hash: string; scope: 'jobs' }   // content hash of the jobs/ collection

/** the cache key (Listing 3) — shown for context; owned by 003-runtime-lifecycle. */
interface CacheKey {
  route: string;                      // "/jobs" | "/jobs/:id"
  intent: string;
  audience: 'human-html' | 'agent-md' | 'agent-json' | 'mcp' | 'crawler';
  visitorClass: string;              // "anon" | a coarse segment; NEVER raw PII (§10, §56)
  dataVersion: string;
  modelVersion: string;
  kitVersion: string;
}

interface InvalidationTag { tag: 'jobs'; affects: ('/jobs' | '/jobs/:id')[] }
```

**Validation.**
- A `jobs/` push recomputes `DataVersion` and drops **only** `/jobs` + the affected `/jobs/:id`
  keys (tag-based, à la `revalidateTag`) — unaffected routes untouched (§10, FR-009).
- A `.ever/` write-back (e.g. `DemandSummary`) MUST NOT recompute the `jobs/` `DataVersion` or
  invalidate content routes (FR-015). [NEEDS CLARIFICATION: exact content-vs-`.ever/` boundary owned
  by §10.]
- No raw PII in `visitorClass` (§10 "Shared vs. per-user", §56).

---

## JobsRoute (the example's routing + projection)

The `/jobs` index and `/jobs/:id` detail routes, served by the standard pipeline and projected
bi-modally from one plan (§24.5, FR-016/FR-017/FR-019).

```ts
interface JobsRoute {
  path: '/jobs' | '/jobs/:id';
  intent: 'list-jobs' | 'show-job';
  /** the same plan projects to all of these — no separately authored feed (Principle 7). */
  projections: ('human-html' | 'agent-md' | 'agent-json' | 'mcp')[];
  /** crawler/anon get the canonical shared render; never displaced by personalization (Principle 11). */
  canonicalShared: true;
  structuredData: 'JobPosting';       // indexable structured data (§24.5, FR-019)
}
```

**Validation.**
- Served by resolve → ground → cache → Tier-2 fill → project → cache (§24.5, FR-016); no bespoke
  handler.
- The canonical shared render serves crawlers/anon; a personalized render never displaces it
  (FR-019, §10).
- The `JobsPlan` the route fills carries a **stable, deterministic `planId`** (derived from route +
  sorted record ids) and the grounded `records`; every audience projection of one request shares the
  same `planId` (FR-017 — the bi-modal "one plan" guarantee; see `contracts/jobs-routes.contract.ts`).

**Harness `Site` surface (additive — what `quickstart.md` drives).** `runExample(repoPath)` returns a
`site` object whose surface is the contract the quickstart asserts against. Beyond the read/get/inference
members, the shipped surface includes mutators used by the drop/edit/remove walkthrough:
`addDocument(pdfPath)` (the "drop a file in" path → extract one record, §41F/quickstart §4),
`editRecord(id, patch)` (quickstart §5), `removeRecord(id)` (quickstart §5/§6 — after removal the
detail route resolves to **zero records**, i.e. the framework's not-found projection), and
`runSelfImprovement({ evalsPassed? })` whose optional `evalsPassed: false` exercises the eval-gate
failure path (the proposal is NOT landed, §14/FR-014). These are harness affordances over the entities
above, not new runtime — CON-001 holds.

---

## DemandSummary & DistilledTemplateProposal  **[shared §8.1/§14 — used, not owned]**

The in-repo demand signal that prebakes hot `/jobs/:id` to Tier-0, and the distilled Tier-2
template the self-improvement loop proposes — both landing as reviewable, reversible commits
(§8.1, §14, FR-012/FR-013/FR-014).

```ts
interface DemandSummary {
  location: '.ever/demand/';          // committed, diffable (§8.1)
  hotRoutes: { route: string; rank: number }[];   // the head of the demand curve → Tier-0
}

interface DistilledTemplateProposal {
  tier: 2;                            // a Tier-2 (template-fill) template for the job-card shape
  fromShape: 'JobCard';
  /** must pass golden-snapshot evals before it is trusted (§14, Principle 10). */
  evalGated: true;
  /** lands as a reviewable, reversible commit/PR. */
  commit: { reviewable: true; revertible: true };
}
```

**Validation.**
- Prebake bakes only the demand head (§8.1, FR-012); the summary is committed data, not a vendor
  dashboard (FR-012).
- A distilled template proposal is eval-gated, reviewable, and revertible — improvement never
  touches determinism/safety (§14, FR-014, Principle 10).
- Writing these to `.ever/` MUST NOT invalidate content routes (FR-015).

---

## Extractor (engine seam)  *(additive — the swappable §24.3 extraction engine)*

The §24.3 extraction *engine* the importer drives, factored behind one typed interface so it is
swappable (FR-025, NFR-009; shipped at `examples/jobs-site.test/src/seams/extractor.ts`). The
**engine** emits schema-shaped fields + per-field confidence; the **importer** applies the confidence
GATE downstream (the two concerns stay separable). One vendor-free deterministic default plus a
declared, fail-loud model-backed swap point.

```ts
interface ExtractionResult {
  fields: JobFields;            // the schema-shaped fields the engine read from one document
  confidence: FieldConfidence;  // per-field confidence; the importer GATES on it (§24.3, FR-004)
}

interface Extractor {
  /** stable id for provenance / determinism + cache key (analogous to §24.5 modelVersion). */
  readonly id: string;          // e.g. "deterministic-v1" | "llm-backed"
  /** extract the job item schema (with per-field confidence) from one document's text. */
  extract(text: string): ExtractionResult;
}
```

**Validation.**
- A deterministic, vendor-free default (`deterministicExtractor`) MUST yield the same fields AND the
  same confidence for the same input (NFR-009, Principle 3) — confidence is a function of *how* a value
  was found (structured/labelled → high; missing/fuzzy → low), never a magic constant.
- The model-backed swap point (`createLlmExtractor`) MUST **fail loud** when no backend is injected — it
  MUST NOT silently degrade to the heuristic (FR-025); the importer + confidence gate downstream do not
  change when the engine is swapped (CON-001).
- No vendor SDK is imported by the data repo; the engine is selected by token (`extractor:` in
  `ever.yml`) (FR-022, Principles 8 & 9).

---

## VisitorClass (cohort)  *(secondary — §56, used, not owned)*

The coarse, privacy-preserving bucket a personalized `/jobs` render is cached by, optionally set by
a login (§56, FR-024). Included to keep the canonical-vs-personalized boundary correct; the
subsystem is specified elsewhere.

```ts
interface VisitorClass {
  locale?: string;                    // free OIDC claim
  role?: string;                      // coarse bucket from optional one-tap question / referrer
  region?: string;
  /** the cache namespace is per (route, this class); identity stays request-scoped (Appendix F). */
}
```

**Validation.**
- Derived from **available** claims only (`locale` + referrer + optional one-tap role); rich
  fields require partner approval and MUST NOT be assumed (§56, brief, Principle "not a
  profile-harvesting tool" §57).
- The class — never identity — touches the cache key; the canonical shared render still serves
  crawlers/anon (FR-019, FR-024, §10/§56).
