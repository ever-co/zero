# Phase 1 Data Model: Migration & CMS import

**Spec**: ./spec.md · **Plan**: ./plan.md · **Research**: ./research.md · **Repo**: ever

Entities, fields, relationships, and validation for the **Detect → Import → Map → Verify → Cut over** pipeline (§53 lines 3589–3611). These are **authoring-time / runtime** types — most live in `@ever-zero/core/migration` and `@ever-zero/runtime/migration`; only confirmed *facts* are projected into the data repo as files (Constitution Principle 1). TS interfaces are illustrative; the authoritative validators are Zod via Standard Schema (Appendix L.3) in `contracts/migration.contract.ts`.

> **Invariant (NFR-001):** nothing in this model that lands in the data repo is code. Component shapes → schemas; data access → skill files + tool declarations; CMS entries → content files. The output MUST contain no application code.

> **Implementation status:** The entities marked *(shipped …)* below — `DirState`/`DetectedApp`, `DetectedAppChoice`, and `MigrationSummary` — are realized in code today (`apps/cli/src/repo-context.ts`, `apps/create-ever-zero/src/onramp/contract.ts`, `apps/cli/src/commands/migrate.ts`). The remaining entities are authored in `contracts/migration.contract.ts` and are the target shapes for the `@ever-zero/core/migration` + `@ever-zero/runtime/migration` modules and the per-vendor plugins, which are `TODO(M2)` (see research.md R8 / Known gaps). Nothing is removed; deferred shapes are tracked.

---

## Detect

### SourceApp
The existing Next.js / Astro project; the input and the ground truth for parity (§24.1; spec Key Entities).
```ts
interface SourceApp {
  rootPath: string;                 // path Ever Zero can read
  framework: FrameworkKind;
  signals: FrameworkSignal[];       // why we believe it
  carriedEnv: CarriedEnv;           // every env var the process received
}
type FrameworkKind = "next" | "astro";
```

### FrameworkSignal
The evidence Ever Zero reads to identify the framework and its data sources (§24.1 lines 1990; FR-002).
```ts
interface FrameworkSignal {
  kind: "route-layout" | "framework-config" | "dependency" | "env" | "config";
  // e.g. "app/" | "pages/" | "next.config.mjs" | "astro.config.*" | package.json dep
  path: string;
  detail: string;
}
```
**Validation**: at least one `route-layout` or `framework-config` signal required to assert a `FrameworkKind`.

### DirState / DetectedApp (shipped detector gate)
The cheap, **no-model** directory classification that precedes the full detector — what `apps/cli/src/repo-context.ts` computes today to branch bare-`0` and gate `0 migrate` (FR-022; research D1/R8). A coarse subset of `FrameworkSignal`: config-file presence then a `package.json` dependency sniff.
```ts
type DirState = "empty" | "has-content" | "detected-app" | "ever-repo";
type DetectedApp = "next" | "astro" | null;   // null → not a recognized app
```
**Validation**: `isEverRepo` (ever.yml + .ever/ both present) is decided first and wins; `detectedApp` is only scanned when not an Ever Zero repo. `0 migrate` outside an Ever Zero repo requires `detectedApp !== null`, else it fails with an actionable hint (FR-022).

### DetectedAppChoice (shipped on-ramp contract)
The choice surfaced for a `detected-app` directory (`apps/create-ever-zero/src/onramp/contract.ts`); `source-migration` is this feature (FR-023).
```ts
type DetectedAppChoice = "init-in-place" | "source-migration" | "observe-traffic";
```
**Validation**: per-directory single choice; `source-migration` routes into `0 migrate`. (The narrated walkthrough phrases this option as "(b) full source migration"; same choice, contract token `source-migration`.)

### HeadlessCms
The external content service paired with the framework, detected from three signals (§24.3 lines 2044, 2053; FR-009).
```ts
interface HeadlessCms {
  kind: CmsKind;
  sdkImport: string;                // SDK in the dependency tree
  apiTokenRef: EnvRef;              // API token sits in the environment (by name)
  spaceOrProjectId: string;        // space/project id from config
  contentModel: CmsContentModel;   // read so import preserves names + types
}
type CmsKind = "contentful" | "sanity" | "strapi" | "hygraph" | "wordpress";
```
**Validation**: all three signals (SDK import, token-by-ref, space/project id) SHOULD be present to assert a CMS; missing the token is allowed (read-only public spaces) but flagged.

---

## Map (source → capabilities & schemas)

### ComponentShape → KitSchema
A shape extracted from an old component/entity/DTO — **schema only, markup discarded** (§24.1 lines 2006–2007; FR-003).
```ts
interface ComponentShape {
  name: string;                     // e.g. "JobsBoard"
  origin: string;                   // source file it was inferred from (provenance)
  fields: SchemaField[];
}
interface KitSchema {               // proposed into .ever/kit/ (§9.2), Zod via Standard Schema
  name: string;
  fields: SchemaField[];
  containsMarkup: false;            // INVARIANT — must be false
}
interface SchemaField { name: string; type: string; optional: boolean; }
```
**Validation**: `containsMarkup` MUST be false; no HTML/CSS/React string may survive into a `KitSchema` (FR-003, NFR-001).

### ReusedConnection
The old app's existing connection carried over as an Ever Zero `DataSource` (§24.1 line 1997; FR-004).
```ts
interface ReusedConnection {
  id: string;
  sourceKind: "postgres" | "mysql" | "http" | "other";
  connectionRef: EnvRef;            // e.g. DATABASE_URL — by name, never the literal value
  dataSourceToken: string;         // the DataSource adapter token selected in ever.yml
}
```
**Validation**: `connectionRef` MUST be a reference, never an inline credential (FR-007, NFR-002).

### EnvRef / CarriedEnv
Carried env exposed by name through the secrets provider (§33); never written into `ever.yml` (§24.1 lines 2009–2010; FR-007, NFR-002).
```ts
interface EnvRef { name: string; }                 // name only — resolved by the secrets provider
interface CarriedEnv { refs: EnvRef[]; }           // every var the old process received
```
**Validation**: a `CarriedEnv` MUST contain only names; any literal value is a constraint violation.

### SkillFile
A versioned guidance file under `.ever/skills/` — **never executable query code** (§24.1 lines 2000–2004, line 3349; FR-005).
```ts
interface SkillFile {
  filename: string;                 // "query-postgres.md" | "understand-schema.md"
  purpose: "query-source" | "understand-schema";
  forConnection: string;            // ReusedConnection.id
  body: string;                     // Markdown guidance: how to query / what the schema means
  isExecutableCode: false;          // INVARIANT
}
```
**Validation**: `isExecutableCode` MUST be false; a `SkillFile` teaches, it does not run.

### ToolDecl
A capability declaration to call a third-party service (or a retained CMS), given in place of the old calling code (§24.1 lines 2011, 2015; FR-006, FR-015).
```ts
interface ToolDecl {
  name: string;
  service: string;                  // the third-party service called
  envRefs: EnvRef[];               // credentials/endpoints by name
  origin: "third-party-service" | "retained-cms" | "mutation-endpoint";
  reusesOldCode: false;            // INVARIANT — capability preserved, code not reused
}
```
**Validation**: `reusesOldCode` MUST be false. `origin: "mutation-endpoint"` tools are **author-confirmed**, never auto-rendered as routes (research R1; spec Out-of-Scope).

---

## Import (CMS → files)

### CmsContentModel
The CMS's field/type definitions, read so import preserves names + types and reconciliation is possible (§24.3 lines 2054, 2056; FR-013).
```ts
interface CmsContentModel {
  types: { name: string; fields: SchemaField[] }[];
}
```

### CmsEntry → ImportedContentFile
Each entry becomes a plain file under `content/` (§24.3 lines 2047–2049; FR-011).
```ts
interface CmsEntry { id: string; typeName: string; fields: Record<string, unknown>; refs: EntryRef[]; }
interface ImportedContentFile {
  path: string;                     // under content/
  format: "markdown+frontmatter" | "yaml" | "json";  // prose vs records (§24.3)
  provenance: { cms: CmsKind; entryId: string };       // grounding (NFR-003)
  links: EntryLink[];
  externalRefs: ExternalRef[];      // refs whose target was NOT imported (research R3)
}
```
**Validation**: prose → `markdown+frontmatter`; records → `yaml`/`json`. Every file carries `provenance` (NFR-003). No instruction in entry data is ever executed (NFR-003).

### ImportedMediaAsset
Media fetched into the repo or referenced in a blob store (§24.3 line 2049; FR-012; research R2).
```ts
interface ImportedMediaAsset {
  sink: "in-repo" | "blob-store";
  repoPath?: string;                // when sink = in-repo (assets/...)
  blobRef?: string;                 // when sink = blob-store
  provenance: { cms: CmsKind; assetId: string };
}
```
**Validation**: exactly one of `repoPath` / `blobRef` set, matching `sink`.

### EntryLink / ExternalRef
Relations between imported files become `[[links]]`; relations to non-imported targets become typed external references (§24.3 line 2049; research R3; FR-012).
```ts
interface EntryRef { fromEntryId: string; toEntryId: string; field: string; }
interface EntryLink { target: string; }                 // "[[content/...]]" — resolves on disk
interface ExternalRef { toolName: string; targetId: string; }  // resolves via a retained tool
```
**Validation**: a ref resolves to an `EntryLink` iff its target entry was imported; otherwise to an `ExternalRef` pointing at the retained source — never a dangling local link.

### ImportOrRetainDecision
The per-content-source choice (§24.3 lines 2060–2062; FR-010, FR-015; AS-8/AS-12).
```ts
interface ImportOrRetainDecision {
  cms: CmsKind;
  choice: "import" | "retain-as-tool";
  // import  -> entries become files; CMS dropped from deps (FR-014)
  // retain  -> connection kept as a ToolDecl (origin: "retained-cms")
}
```
**Validation**: decision is per source — one site may import one CMS and retain another (spec edge case).

---

## Map (reconcile)

### SchemaReconciliation
Reconcile imported CMS fields against extracted component schemas; report gaps (§24.3 lines 2056–2058; FR-013; research R4).
```ts
interface SchemaReconciliation {
  matched: { cmsField: string; schemaField: string }[];   // names + types preserved
  unmatchedCmsFields: string[];     // present in CMS, consumed by no surface
  unmetSchemaFields: string[];      // a surface needs a field no entry supplies
}
```
**Validation**: original CMS field names + types preserved (FR-013); gaps reported, never auto-mapped by guessing (research R4, grounding).

---

## Verify & Cut over

### MigrationEvalResult / ContentParityScore / LatencyComparison
Route-by-route comparison of Ever Zero vs the original (§24.2 lines 2031–2040, line 4906; FR-017, FR-018).
```ts
interface ContentParityScore { route: string; score: number; method: "content-diff+coverage"; }
interface LatencyComparison {
  route: string;
  coldVsOriginSsr: number;          // first-request cold render vs original SSR
  warmVsOrigin: number;             // warm once cached + promoted (Ever Zero should win; e.g. 0.4×)
}
interface MigrationEvalResult {
  routes: { route: string; parity: ContentParityScore; latency: LatencyComparison }[];
  corpus: "standing";               // run over a corpus of real Next/Astro projects (FR-018)
}
```
**Validation**: output scored MUST be the deterministic projection a cut-over route serves (NFR-005). Eval runs as a standing harness, not a one-shot (FR-018).

### MigrationSummary (shipped owner-facing result)
What `0 migrate` returns to the owner (FR-020; `MigrationSummary` in `contracts/migration.contract.ts`, re-declared in `apps/cli/src/commands/migrate.ts` until `@ever-zero/core/migration` exports it — research Known gaps #3).
```ts
interface MigrationSummary {
  routesMigrated: string[];
  produced: { contentFiles: number; schemas: number; skills: number; connections: number; tools: number };
  cms: { kind: CmsKind; decision: "import" | "retain-as-tool"; retired: boolean }[];
  eval: MigrationEvalResult;        // per-route parity + latency (contract surface)
  appCodeLines: 0;                  // INVARIANT on files written by the migration (NFR-001)
}
```
**Validation**: `appCodeLines` MUST be `0` — even the shipped stub returns `0` and an empty `produced` tally rather than claiming a completed migration (NFR-001, NFR-011).

### RouteCutoverState
Coexistence at the routing edge: Ever Zero in front, original as fallback, until per-route parity holds (§24.1 lines 1977–1978; NFR-006; research R5).
```ts
interface RouteCutoverState {
  route: string;                    // preserves the original URL (NFR-006, Principle 11)
  parityBar: number;                // owner-set, conservative default (research R5)
  state: "shadowed" | "cut-over";
  fallback: "original";             // original authoritative until cut-over
}
```
**Validation**: `state: "cut-over"` requires the route's parity to clear `parityBar`; the URL MUST be unchanged from the original (NFR-006).

---

## Relationships (summary)

- `SourceApp` 1—1 `FrameworkKind`, 1—* `FrameworkSignal`, 1—1 `CarriedEnv`, 0—* `HeadlessCms`.
- `SourceApp` —produces→ `KitSchema*` (from `ComponentShape*`), `ReusedConnection*`, `SkillFile*`, `ToolDecl*`.
- `ReusedConnection` 1—* `SkillFile` (query-source + understand-schema).
- `HeadlessCms` 1—1 `ImportOrRetainDecision`; if `import` → 1—1 `CmsContentModel`, 1—* `ImportedContentFile`, 0—* `ImportedMediaAsset`, 1—1 `SchemaReconciliation`; if `retain-as-tool` → 1—1 `ToolDecl`.
- `ImportedContentFile` 0—* `EntryLink` (imported targets) and 0—* `ExternalRef` (non-imported targets).
- `SchemaReconciliation` reconciles `CmsContentModel.fields` ↔ `KitSchema.fields`.
- `MigrationEvalResult` 1—* per-route `{ ContentParityScore, LatencyComparison }`; each gates a `RouteCutoverState`.

## Repo projection (facts only)

| Entity | Lands in repo as | Folder |
|--------|------------------|--------|
| `KitSchema` | component schema (Zod/Standard Schema) | `.ever/kit/` |
| `SkillFile` | `query-postgres.md`, `understand-schema.md` | `.ever/skills/` |
| `ToolDecl` | capability declaration | `.ever/tools/` |
| `ImportedContentFile` | `*.md` / `*.yml` / `*.json` | `content/` |
| `ImportedMediaAsset` (in-repo) | media file | `assets/` |
| `ReusedConnection`, provider selections | declarative selections + secret refs | `ever.yml` |
| carried intent | the old app's intent | `.ever/instructions.md` |

`SourceApp`, the migration corpus, parity time-series, and crawl buffers are **runtime artifacts** (unstorage) — never the data repo.
