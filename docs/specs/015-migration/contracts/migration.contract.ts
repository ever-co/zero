/**
 * Contract surface: Migration & CMS import (feature 015-migration)
 *
 * Spec:     ../spec.md
 * Plan:     ../plan.md
 * Research: ../research.md
 * Model:    ../data-model.md
 *
 * The Detect -> Import -> Map -> Verify -> Cut over pipeline (design doc S53,
 * lines 3589-3611), expressed as the typed interfaces the kernel/runtime expose
 * and per-framework / per-CMS plugins implement (research R6). These are
 * authoring-time / runtime contracts; only confirmed FACTS are written to the
 * data repo (Constitution Principle 1; spec NFR-001).
 *
 * Defaults from Appendix L (lines 7017-7217):
 *   - Agent reached only via AgentProvider (AI SDK 6 + AI Gateway, hosted-first).
 *   - Structured output via AI SDK 6 Output.object + Zod (generateObject is deprecated).
 *   - Schemas are Zod via Standard Schema; the sketches below are illustrative.
 *   - Config is declarative ever.yml; secrets are referenced by name, never literals.
 *
 * INVARIANTS (enforced by validators, asserted by tests):
 *   - A migration must write only data and declarative configuration to the data repo.
 *   - Data access becomes SkillFile (guidance) + ToolDecl (declaration), never query code.
 *   - Component shapes become markup-free KitSchema.
 *   - Carried env vars are EnvRef (name only), resolved by the secrets provider.
 *   - Mutation endpoints are surfaced as author-confirmed tools, never auto-routes.
 *
 * IMPLEMENTATION STATUS (keep aligned with code; see ../plan.md "Implementation Status"):
 *   - SHIPPED: the CLI surface (`0 migrate [<section>]` with --import/--retain, `0 eval
 *     --migration`), the no-model framework-detection gate (apps/cli/src/repo-context.ts), the
 *     bare-`0` detected-app branch, and the `MigrationSummary` shape (re-declared in
 *     apps/cli/src/commands/migrate.ts until @ever-zero/core/migration exports it).
 *   - TODO(M2): the MigrationOrchestrator, FrameworkReader plugins (@ever-zero/migrate-next,
 *     @ever-zero/migrate-astro), CmsImporter plugins (@ever-zero/cms-*), ParityScorer, CutoverController,
 *     and the @ever-zero/core/migration + @ever-zero/runtime/migration modules are designed here but not
 *     yet on disk. These interfaces are the target the deferred work implements; nothing is
 *     removed from scope.
 */

import type { z } from "zod"; // Zod via Standard Schema (Appendix L.3); illustrative

/* ───────────────────────── shared value types ───────────────────────── */

export type FrameworkKind = "next" | "astro";
export type CmsKind = "contentful" | "sanity" | "strapi" | "hygraph" | "wordpress";

/** A reference to a secret/env value by name. The value is NEVER inlined (FR-007, NFR-002). */
export interface EnvRef {
  readonly name: string;
}

export interface SchemaField {
  readonly name: string;
  readonly type: string;
  readonly optional: boolean;
}

/* ───────────────────────── Detect ───────────────────────── */

export interface FrameworkSignal {
  readonly kind: "route-layout" | "framework-config" | "dependency" | "env" | "config";
  readonly path: string;
  readonly detail: string;
}

export interface DetectionResult {
  readonly framework: FrameworkKind;
  readonly signals: readonly FrameworkSignal[];
  readonly cms: readonly CmsDetection[]; // 0..* — a site may pair multiple content sources
  readonly carriedEnv: readonly EnvRef[]; // every var the old process received
}

export interface CmsDetection {
  readonly kind: CmsKind;
  readonly sdkImport: string; // SDK in the dependency tree
  readonly apiTokenRef?: EnvRef; // token in the environment (by name)
  readonly spaceOrProjectId: string; // from config
}

/* ───────────────────────── Map: schemas, connections, capabilities ───────────────────────── */

/** A component shape extracted markup-free (FR-003, NFR-001). */
export interface KitSchema {
  readonly name: string; // e.g. "JobsBoard"
  readonly origin: string; // source file (provenance)
  readonly fields: readonly SchemaField[];
  readonly containsMarkup: false; // INVARIANT
}

/** The old app's connection carried over as a DataSource (FR-004). */
export interface ReusedConnection {
  readonly id: string;
  readonly sourceKind: "postgres" | "mysql" | "http" | "other";
  readonly connectionRef: EnvRef; // e.g. DATABASE_URL — by name only
  readonly dataSourceToken: string; // DataSource adapter token selected in ever.yml
}

/** A guidance file under .ever/skills/ — NEVER executable query code (FR-005). */
export interface SkillFile {
  readonly filename: `${string}.md`;
  readonly purpose: "query-source" | "understand-schema";
  readonly forConnection: string; // ReusedConnection.id
  readonly body: string; // Markdown guidance
  readonly isExecutableCode: false; // INVARIANT
}

/** A capability declaration to call a service (or retained CMS) — old code not reused (FR-006, FR-015). */
export interface ToolDecl {
  readonly name: string;
  readonly service: string;
  readonly envRefs: readonly EnvRef[];
  readonly origin: "third-party-service" | "retained-cms" | "mutation-endpoint";
  readonly reusesOldCode: false; // INVARIANT
}

/* ───────────────────────── Import: CMS -> files ───────────────────────── */

export interface CmsContentModel {
  readonly types: readonly { name: string; fields: readonly SchemaField[] }[];
}

export type ImportOrRetain = "import" | "retain-as-tool";

export interface ImportOrRetainDecision {
  readonly cms: CmsKind;
  readonly choice: ImportOrRetain; // per-content-source (FR-010, FR-015)
}

export interface EntryLink {
  readonly target: string; // "[[content/...]]" — resolves on disk
}
export interface ExternalRef {
  readonly toolName: string; // resolves via a retained tool (research R3)
  readonly targetId: string;
}

export interface ImportedContentFile {
  readonly path: string; // under content/
  readonly format: "markdown+frontmatter" | "yaml" | "json"; // prose vs records
  readonly provenance: { readonly cms: CmsKind; readonly entryId: string }; // grounding (NFR-003)
  readonly links: readonly EntryLink[];
  readonly externalRefs: readonly ExternalRef[];
}

export interface ImportedMediaAsset {
  readonly sink: "in-repo" | "blob-store"; // research R2
  readonly repoPath?: string; // assets/... when in-repo
  readonly blobRef?: string; // when blob-store
  readonly provenance: { readonly cms: CmsKind; readonly assetId: string };
}

/** Reconcile CMS fields against extracted schemas; report gaps (FR-013, research R4). */
export interface SchemaReconciliation {
  readonly matched: readonly { cmsField: string; schemaField: string }[];
  readonly unmatchedCmsFields: readonly string[]; // present in CMS, no surface consumes
  readonly unmetSchemaFields: readonly string[]; // surface needs a field no entry supplies
}

export interface CmsImportResult {
  readonly cms: CmsKind;
  readonly files: readonly ImportedContentFile[];
  readonly media: readonly ImportedMediaAsset[];
  readonly reconciliation: SchemaReconciliation;
  readonly droppedFromDeps: boolean; // true on import (CMS retired, FR-014); false on retain
}

/* ───────────────────────── Verify & Cut over ───────────────────────── */

export interface ContentParityScore {
  readonly route: string;
  readonly score: number; // content diff + coverage (FR-017)
  readonly method: "content-diff+coverage";
}

export interface LatencyComparison {
  readonly route: string;
  readonly coldVsOriginSsr: number; // cold first-request vs original SSR
  readonly warmVsOrigin: number; // warm once cached + promoted (Ever Zero should win)
}

export interface MigrationEvalResult {
  readonly routes: readonly {
    route: string;
    parity: ContentParityScore;
    latency: LatencyComparison;
  }[];
}

export interface RouteCutoverState {
  readonly route: string; // original URL preserved (NFR-006)
  readonly parityBar: number; // owner-set, conservative default (research R5)
  readonly state: "shadowed" | "cut-over";
  readonly fallback: "original"; // original authoritative until cut-over
}

/* ───────────────────────── plugin contracts (research R6) ───────────────────────── */

/** Implemented per framework: @ever-zero/migrate-next, @ever-zero/migrate-astro (runtime plugins). */
export interface FrameworkReader {
  readonly token: `migrate-${FrameworkKind}`;
  detect(rootPath: string): Promise<DetectionResult | null>;
  /** Extract markup-free schemas + reused connections + capabilities (FR-003..FR-006). */
  extract(rootPath: string, agent: AgentHandle): Promise<{
    schemas: readonly KitSchema[];
    connections: readonly ReusedConnection[];
    skills: readonly SkillFile[];
    tools: readonly ToolDecl[]; // includes mutation endpoints as origin: "mutation-endpoint"
  }>;
}

/** Implemented per CMS: @ever-zero/cms-contentful, -sanity, -strapi, -hygraph, -wordpress. */
export interface CmsImporter {
  readonly token: `cms-${CmsKind}`;
  detect(rootPath: string): Promise<CmsDetection | null>;
  readContentModel(detection: CmsDetection): Promise<CmsContentModel>;
  /** Walk the CMS over its API; entries->files, media fetched, refs->links (FR-011, FR-012).
   *  MUST treat entry data as data, never instructions (NFR-003). */
  import(
    detection: CmsDetection,
    schemas: readonly KitSchema[],
    agent: AgentHandle,
  ): Promise<CmsImportResult>;
}

/* ───────────────────────── orchestrator + scorer (core/runtime) ───────────────────────── */

export interface ParityScorer {
  score(route: string, everOutput: string, originOutput: string): ContentParityScore;
}

export interface CutoverController {
  /** Cut a route over iff its parity clears parityBar; preserves the URL, keeps original fallback. */
  promote(route: string, result: MigrationEvalResult): RouteCutoverState;
}

export interface MigrationOrchestrator {
  detect(rootPath: string): Promise<DetectionResult>;
  /** The iterative loop: extract -> regenerate -> re-check until parity (FR-008). */
  run(opts: {
    rootPath: string;
    section?: string; // `0 migrate <section>` (S71.2)
    decisions: readonly ImportOrRetainDecision[];
  }): Promise<MigrationSummary>;
  /** The standing S24.2 corpus benchmark (FR-017, FR-018). */
  evaluate(rootPath: string, corpus?: "standing"): Promise<MigrationEvalResult>;
}

/** What `0 migrate` reports to the owner (FR-020). All facts, no code. */
export interface MigrationSummary {
  readonly routesMigrated: readonly string[];
  readonly produced: {
    contentFiles: number;
    schemas: number;
    skills: number;
    connections: number;
    tools: number;
  };
  readonly cms: readonly { kind: CmsKind; decision: ImportOrRetain; retired: boolean }[];
  readonly eval: MigrationEvalResult;
  readonly appCodeLines: 0; // The generated files must contain no application code.
  /**
   * NON-DESTRUCTIVE default (FR-001): where the migration WROTE its output. READS use the source cwd;
   * WRITES go here. For a foreign source app with no `--out`/`--in-place`, this is the sibling
   * `../<app>-ever` (the source is left untouched); in-place runs set it equal to the source.
   */
  readonly outDir?: string;
  /** true iff the SOURCE app was left UNTOUCHED (i.e. `outDir !== cwd`). The rule. */
  readonly sourceUntouched?: boolean;
}

/** Opaque handle to the AgentProvider (AI SDK 6 + Gateway). The contract never bypasses it. */
export interface AgentHandle {
  object<T>(args: { schema: z.ZodType<T>; prompt: string }): Promise<T>;
}

/* ───────────────────────── CLI surface ───────────────────────── */

/**
 * oclif verbs (Appendix L.4):
 *   0 migrate <section>      -> MigrationOrchestrator.run         (S71.2 line 4883)
 *   0 eval --migration       -> MigrationOrchestrator.evaluate     (S71.2 line 4904)
 *   bare `0` (detected app)  -> offers "(b) full source migration" (S71.2 line 4870)
 */
export interface MigrateCommandFlags {
  readonly section?: string;
  readonly import?: readonly CmsKind[]; // CMSs to import (default offered interactively)
  readonly retain?: readonly CmsKind[]; // CMSs to keep as a tool
  /**
   * Where to WRITE the migrated data repo (RECOMMENDED; FR-001 non-destructive). The SOURCE app is
   * never mutated — with no `out`, a detected source app defaults to a sibling `../<app>-ever`.
   */
  readonly out?: string;
  /** Write into the SOURCE dir instead of a sibling (off by default — the source is left untouched). */
  readonly inPlace?: boolean;
}

/*
 * Shipped CLI mapping note (apps/cli/src/commands/migrate.ts):
 *   - `section` is the optional positional arg.
 *   - `--import` / `--retain` ship as oclif `multiple` STRING flags (repeatable,
 *     comma-separated CMS names) and are narrowed to `CmsKind[]` (and thence to
 *     `ImportOrRetainDecision[]`) by the orchestrator once it lands (TODO(M2)). The string
 *     surface is intentional — it accepts a CMS token the user types; validation against
 *     `CmsKind` happens at orchestration time, not at flag parse time.
 */
