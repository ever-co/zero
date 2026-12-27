/**
 * Local mirror of the authoritative contract shapes for feature 033-jobs-site-example.
 *
 * The authoritative copies live in `docs/specs/033-jobs-site-example/contracts/` (job-item.schema.json,
 * extraction-record.ts, inference-rule.ts, jobs-routes.contract.ts). They live under `docs/specs/`, outside
 * this package, so this file mirrors the exact interface shapes the harness imports — one copy, kept
 * in lock-step with the spec contracts (the JSON Schema stays the single source for the data shape).
 *
 * These are DATA/POLICY shapes, NOT a new runtime API surface (CON-001): the example COMPOSES the
 * existing runtimes (§24.3 importer, §24.5 request/render, §8.1 prebake, §14 self-improvement) through
 * the injectable seams in `./seams/`.
 */

// ---------------------------------------------------------------------------
// Inference rule (contracts/inference-rule.ts) — the one net-new behavior (§13.1, FR-007/FR-008)
// ---------------------------------------------------------------------------

export type FolderRole = "collection" | "rag" | "assets" | "singleton" | "ignore";

export type DocumentKind =
  | "markdown-frontmatter"
  | "pdf"
  | "prose"
  | "image"
  | "other";

export interface FolderContents {
  folder: string;
  kinds: DocumentKind[];
  marker?: FolderMarker;
  /**
   * Optional precomputed schema-uniformity signal in [0, 1] (how uniformly the documents share one
   * item schema). When present it drives the §13.1 flip directly against `inferableFloor`; when
   * absent the policy estimates it from `kinds`. Lets a caller (or the inference engine) supply a
   * measured uniformity rather than the coarse kind-based heuristic. Additive + optional.
   */
  schemaUniformity?: number;
}

/** A per-folder marker that OVERRIDES inference (§13.1). */
export interface FolderMarker {
  use?: FolderRole;
  route?: string;
  /** path to (or inline) an item schema — its presence forces a documents folder to a collection. */
  itemSchema?: string;
  describe?: string;
}

export interface FolderRoleInference {
  folder: string;
  role: FolderRole;
  itemSchema?: string;
  route?: string;
  source: "inferred" | "marker";
  /** confidence that the documents share a uniform item schema (the "inferable" test). */
  schemaInferability?: number;
  /** the marker the engine WRITES BACK so the decision is reviewable/overridable (FR-008). */
  recordedMarker: FolderMarker;
}

export interface InferencePolicy {
  /**
   * The "inferable" floor: how uniform the documents must be before a documents folder routes to a
   * collection rather than a RAG corpus.
   * [NEEDS CLARIFICATION (§13.1): "present or inferable" is not quantified — see TODO at the constant.]
   */
  inferableFloor: number;
  infer(contents: FolderContents): FolderRoleInference;
}

// ---------------------------------------------------------------------------
// Extraction record (contracts/extraction-record.ts) — confidence-gated (§24.3, FR-003..006/018)
// ---------------------------------------------------------------------------

export type Seniority = "junior" | "mid" | "senior" | "staff" | "lead";

export interface SalaryRange {
  min: number;
  max: number;
  currency: string; // ISO 4217
  period: "year" | "month" | "hour";
}

export interface JobFields {
  title: string;
  location: string;
  team: string;
  seniority: Seniority;
  salary?: SalaryRange | null;
  description: string;
  applyUrl: string;
  postedAt?: string | null;
}

export type FieldConfidence = Partial<Record<keyof JobFields, number>>;

export interface ConfidencePolicy {
  /** >= this → auto-written without review (e.g. 0.9). */
  autoWriteThreshold: number;
  /** < this → flagged in the diff for review (e.g. 0.8). The band between is written + flagged. */
  reviewFloor: number;
}

export interface Provenance {
  sourceDocument: string;
  pages?: number[];
}

/**
 * Per-DOCUMENT disposition (Governance-decided, spec Clarifications / Edge Cases).
 *
 * §24.3 gates per-FIELD confidence, not per-DOCUMENT membership. Governance fixes the membership
 * rule for a document that is NOT a job posting (uniformly low confidence, no structured fields):
 *  - 'collection-member'           → a real record; it joins the routed collection (the default);
 *  - 'surface-for-reclassification' → an OFF-TARGET doc: NOT excluded and NOT forced into the
 *    collection — it is surfaced for an operator to reclassify (move/retag), never silently dropped
 *    and never asserted as job facts.
 */
export type DocumentDisposition =
  | "collection-member"
  | "surface-for-reclassification";

export interface ExtractedJobRecord {
  /** stable, unique, deterministic slug → /jobs/:id (Constitution Principle 11). */
  id: string;
  source: "extracted";
  fields: JobFields;
  confidence: FieldConfidence;
  /** fields below the auto-write threshold — flagged in the diff, NEVER silently asserted (FR-004). */
  needsReview: (keyof JobFields)[];
  provenance: Provenance;
  /**
   * Governance-decided per-document disposition. An off-target document (uniformly low confidence,
   * no structured fields) is 'surface-for-reclassification'; a normal record is 'collection-member'.
   * Optional + defaulted so the field is purely additive (no existing caller breaks).
   */
  disposition?: DocumentDisposition;
  /** true when this id was disambiguated from a same-title collision (deterministic suffix, below). */
  idCollision?: boolean;
  media?: string[];
  links?: string[];
}

export interface MarkdownJobRecord {
  id: string;
  source: "markdown";
  fields: JobFields;
}

export type JobRecord = ExtractedJobRecord | MarkdownJobRecord;

export interface ExtractionRun {
  folder: string;
  records: ExtractedJobRecord[];
  diff: {
    autoWritten: number;
    flaggedForReview: number;
    review: { id: string; field: keyof JobFields; confidence: number }[];
  };
}

// ---------------------------------------------------------------------------
// Routes / projection / invalidation (contracts/jobs-routes.contract.ts) — §24.5, §10, FR-009..019
// ---------------------------------------------------------------------------

export type Audience =
  | "human-html"
  | "agent-md"
  | "agent-json"
  | "mcp"
  | "crawler";

export interface ResolvedRequest {
  route: "/jobs" | "/jobs/:id";
  intent: "list-jobs" | "show-job";
  audience: Audience;
  /** coarse, privacy-preserving bucket; "anon" for crawlers/anonymous; NEVER raw PII (§10, §56). */
  visitorClass: string;
}

export interface CacheKey {
  route: string;
  intent: string;
  audience: Audience;
  visitorClass: string;
  dataVersion: string;
  modelVersion: string;
  kitVersion: string;
}

export interface JobsPlan {
  planId: string;
  route: "/jobs" | "/jobs/:id";
  /** grounded job records (provenance carried); the plan is valid-by-construction (Principle 3). */
  grounded: true;
  records: JobRecord[];
}

export interface Projection {
  audience: Audience;
  body: string;
  /** crawler/anon HTML carries JobPosting structured data and is the canonical shared render. */
  structuredData?: "JobPosting";
}

/**
 * The scope of a data-plane push, which fixes whether the jobs/ content dataVersion recomputes
 * (FR-015; the content-vs-.ever/ boundary). Governance-decided boundary:
 *  - 'jobs-content'        → a write to jobs/ content                → recompute + invalidate;
 *  - 'ever-artifact'       → a write to a GENERATED .ever/ artifact
 *    (e.g. the demand rollup, a distilled template)                 → recompute NOTHING;
 *  - 'ever-source-guidance' → a write to SOURCE guidance under .ever/
 *    (e.g. .ever/instructions.md — operator-authored facts/guidance) → recompute / invalidate,
 *    because guidance shapes the rendered content just like content does (it is a source, not a
 *    generated artifact). This is the explicit "exclude generated, include source guidance" line.
 */
export type DataPushScope =
  | { kind: "jobs-content"; changedRecordIds: string[] }
  | { kind: "ever-artifact"; artifact?: string }
  | { kind: "ever-source-guidance"; path?: string };

export interface InvalidationResult {
  recomputedJobsDataVersion: boolean;
  tag: "jobs" | null;
  invalidatedRoutes: ("/jobs" | "/jobs/:id")[];
  rebuildRequired: false;
}

export interface RenderPolicy {
  canonicalShared(req: ResolvedRequest): boolean;
  /** per-(route, visitorClass) namespace; MUST NOT leak identity into a shared key (Appendix F). */
  personalizedNamespace(req: ResolvedRequest): string | null;
}

// ---------------------------------------------------------------------------
// Self-improvement shapes (data-model.md) — §8.1/§14, used not owned, FR-012..015
// ---------------------------------------------------------------------------

export interface DemandSummary {
  location: ".ever/demand/";
  hotRoutes: { route: string; rank: number }[];
}

export interface DistilledTemplateProposal {
  tier: 2;
  fromShape: "JobCard";
  evalGated: true;
  commit: { reviewable: true; revertible: true };
}
