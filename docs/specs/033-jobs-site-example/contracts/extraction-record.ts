/**
 * Contract: confidence-gated extraction of a job document into a versioned record.
 *
 * Feature 033-jobs-site-example. The authoritative TS shape of what schema-first, confidence-gated
 * extraction (§24.3 "From documents (PDF/Markdown)") writes for ONE source document: one record per
 * document, per-field confidence, high-confidence auto-written, low-confidence flagged in the diff
 * for review, media pulled in, cross-references resolved to [[links]]. Grounded with provenance —
 * no ungrounded job fact (Constitution Principle 5).
 *
 * This is a DATA/POLICY shape, not a new runtime API: the extractor itself is the §24.3 importer /
 * the DataSource capability of 008-git-providers + the extraction backend. This contract pins the
 * jobs-specific record the example writes (spec FR-003, FR-004, FR-005, FR-006, FR-018).
 *
 * Source: design doc §24.3, §13.1, §24.5; the design (confidence-gated extraction).
 */

// ---------------------------------------------------------------------------
// The job item schema fields (authoritative JSON Schema: ./job-item.schema.json)
// ---------------------------------------------------------------------------

export type Seniority = 'junior' | 'mid' | 'senior' | 'staff' | 'lead';

export interface SalaryRange {
  min: number;
  max: number;
  currency: string; // ISO 4217
  period: 'year' | 'month' | 'hour';
}

export interface JobFields {
  title: string;
  location: string;
  team: string;
  seniority: Seniority;
  salary?: SalaryRange | null; // Optional/nullable — a prime confidence-gated field (§24.3)
  description: string;
  applyUrl: string;
  postedAt?: string | null; // ISO date
}

// ---------------------------------------------------------------------------
// Confidence gating (§24.3): auto-write high-confidence, flag low-confidence for review.
// ---------------------------------------------------------------------------

/**
 * Per-field confidence in [0,1]. The 2026 production convention:
 * auto-accept >= AUTO_WRITE_THRESHOLD; route below REVIEW_FLOOR to a human; the band between is
 * written-but-flagged. The exact thresholds are config, not hard-coded here.
 */
export type FieldConfidence = Partial<Record<keyof JobFields, number>>;

export interface ConfidencePolicy {
  /** >= this → auto-written without review (e.g. 0.9). */
  autoWriteThreshold: number;
  /** < this → flagged in the diff for review (e.g. 0.8). The band between is written + flagged. */
  reviewFloor: number;
}

// ---------------------------------------------------------------------------
// Provenance — every extracted field is grounded (Constitution Principle 5, FR-018).
// ---------------------------------------------------------------------------

export interface Provenance {
  /** the source document this record was extracted from, e.g. "senior-rust.pdf". */
  sourceDocument: string;
  /** the page(s) the fields came from, when known. */
  pages?: number[];
}

// ---------------------------------------------------------------------------
// The extracted record — one versioned file per job (§24.3, FR-003/FR-005).
// ---------------------------------------------------------------------------

export interface ExtractedJobRecord {
  /** stable, unique, deterministic slug → /jobs/:id (Constitution Principle 11). */
  id: string;
  /** how this record entered the collection. */
  source: 'extracted';
  /** the extracted job fields (validated against ./job-item.schema.json). */
  fields: JobFields;
  /** per-field extraction confidence. */
  confidence: FieldConfidence;
  /** fields below the auto-write threshold — flagged in the diff, NEVER silently asserted (FR-004). */
  needsReview: (keyof JobFields)[];
  /** grounding — no ungrounded job fact may be presented as true (FR-018). */
  provenance: Provenance;
  /** media pulled into the repo (or blob-store refs) (§24.3, FR-006). */
  media?: string[];
  /** cross-references resolved to [[links]] between records (§24.3, FR-006). */
  links?: string[];
}

/** A zero-config Markdown front-matter job — no extraction, no confidence gating needed (§13.1). */
export interface MarkdownJobRecord {
  id: string;
  source: 'markdown';
  fields: JobFields;
}

export type JobRecord = ExtractedJobRecord | MarkdownJobRecord;

// ---------------------------------------------------------------------------
// The extraction run — the reviewable, reversible diff (§24.3, §24.4, FR-011).
// ---------------------------------------------------------------------------

export interface ExtractionRun {
  folder: string; // "./jobs/"
  records: ExtractedJobRecord[];
  /** the reviewable diff surfaced for human review (FR-004, FR-011). */
  diff: {
    autoWritten: number;
    flaggedForReview: number;
    /** the (record id, field) pairs a human must confirm. */
    review: { id: string; field: keyof JobFields; confidence: number }[];
  };
}

/**
 * Apply the confidence policy to a freshly extracted set of fields:
 * - fields >= autoWriteThreshold are auto-written;
 * - fields < reviewFloor are added to needsReview;
 * - the band between is written AND flagged.
 * Implementation lives in the importer; this signature is the contract the example asserts against.
 */
export declare function gateByConfidence(
  fields: JobFields,
  confidence: FieldConfidence,
  policy: ConfidencePolicy,
): Pick<ExtractedJobRecord, 'fields' | 'needsReview'>;

// NOTE — [NEEDS CLARIFICATION]: render-time behavior for a record with a non-empty `needsReview`
// that the operator has NOT yet reviewed (render-with-marker | omit | block the route) is not
// specified in §24.3. The example carries the flag through; the route policy is undecided.

// ---------------------------------------------------------------------------
// The Extractor engine seam (additive — FR-025, NFR-009). The §24.3 extraction ENGINE is factored
// behind one typed interface so it is swappable: the engine emits schema-shaped fields + per-field
// confidence; the IMPORTER applies `gateByConfidence` above (the two concerns stay separable). The
// example ships a deterministic, vendor-free default (`deterministicExtractor`) AND a declared,
// fail-loud model-backed swap point (`createLlmExtractor`, which throws until a backend is injected —
// an honest seam, never a silent degrade). Shipped at examples/jobs-site.test/src/seams/extractor.ts.
// ---------------------------------------------------------------------------

/** What the extractor produces for ONE document: schema-shaped fields + per-field confidence. */
export interface ExtractionResult {
  fields: JobFields;
  confidence: FieldConfidence;
}

/**
 * A schema-first, confidence-aware extractor over a single document's already-decoded text. The
 * deterministic default returns stable confidence (NFR-009); a model-backed adapter returns the
 * model's own per-field confidence. The CALLER (the importer) applies the confidence GATE.
 */
export interface Extractor {
  /** stable id for provenance / the determinism + cache key (§24.5 modelVersion analog). */
  readonly id: string;
  extract(text: string): ExtractionResult;
}
