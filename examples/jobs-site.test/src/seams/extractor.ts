/**
 * The schema-first EXTRACTOR seam (§24.3, FR-003/004/005/018; spec 033 residual P2).
 *
 * Previously the importer fake carried a single transparent heuristic that BOTH read the document
 * text AND assigned per-field confidence inline — there was no seam, so the "extraction engine" was
 * not swappable. This file introduces the real seam: a typed {@link Extractor} interface that turns
 * one document's text into schema-shaped {@link JobFields} WITH per-field confidence, plus a
 * deterministic, vendor-free DEFAULT adapter ({@link deterministicExtractor}). A model-backed
 * adapter (the §24.3 extraction backend / 008-git-providers DataSource) slots in behind the SAME
 * interface — see {@link createLlmExtractor} (a declared seam, TODO).
 *
 * CON-001: this is NOT a parallel extraction path. The deterministic adapter is the explainable
 * floor that drives the fixture without a model or live creds; the real engine is shared, swapped in
 * behind this interface, never re-implemented in the data repo. No vendor SDK is imported here.
 *
 * Source: design doc §24.3 ("From documents (PDF/Markdown)"), §13.1; the design
 * (confidence-gated extraction).
 */

import type { FieldConfidence, JobFields } from "../contracts.js";

// ---------------------------------------------------------------------------
// The seam.
// ---------------------------------------------------------------------------

/** What the extractor produces for ONE document: schema-shaped fields + per-field confidence. */
export interface ExtractionResult {
  fields: JobFields;
  confidence: FieldConfidence;
  /**
   * Media references pulled out of the document during extraction (FR-006): the targets of
   * `![alt](target)` Markdown image references, in document order, de-duplicated. Pure pass-through —
   * the importer carries these onto the {@link ExtractedJobRecord.media}. Absent when none are found.
   */
  media?: string[];
  /**
   * RAW cross-reference link targets pulled out of the document (FR-006): the inner text of each
   * `[[Target]]` wiki-link, in document order, de-duplicated. These are UNRESOLVED here (the
   * extractor sees one document, not the collection); {@link resolveWikiLinks} resolves them against
   * the known record slugs once the whole collection is assembled. Absent when none are found.
   */
  links?: string[];
}

/**
 * A schema-first, confidence-aware extractor over a single document's already-decoded text.
 * Deterministic adapters give stable confidence (NFR-005); a model-backed adapter returns the
 * model's own per-field confidence. The CALLER (the importer) applies the confidence GATE — the
 * extractor only emits fields + confidence, keeping the two concerns separable and testable.
 */
export interface Extractor {
  /** Stable id for provenance / the determinism + cache key (§24.5 modelVersion analog). */
  readonly id: string;
  /** Extract the job item schema (with per-field confidence) from one document's text. */
  extract(text: string): ExtractionResult;
}

// ---------------------------------------------------------------------------
// The deterministic default adapter (vendor-free, explainable, reproducible — NFR-005).
// ---------------------------------------------------------------------------

const SENIORITIES = ["junior", "mid", "senior", "staff", "lead"] as const;

function pick(text: string, label: RegExp): string | undefined {
  return text.match(label)?.[1]?.trim();
}

/** Collect every capture-group-1 match of `re` over `text`, trimmed, non-empty, de-duplicated, in order. */
function collectAll(text: string, re: RegExp): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let m: RegExpExecArray | null;
  // `re` MUST be global; reset lastIndex so a shared module-level regex is reentrant.
  re.lastIndex = 0;
  while ((m = re.exec(text)) !== null) {
    const v = (m[1] ?? "").trim();
    if (v.length > 0 && !seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
    if (m.index === re.lastIndex) re.lastIndex++; // guard against a zero-width match loop
  }
  return out;
}

/** `![alt](target)` Markdown image reference → the `target` (the media ref). Global. */
const MEDIA_REF_RE = /!\[[^\]]*\]\(([^)]+)\)/g;
/** `[[Target]]` wiki cross-reference link → the inner `Target` text. Global. */
const WIKI_LINK_RE = /\[\[([^\]]+)\]\]/g;

/**
 * The deterministic extractor: a transparent, label-driven reader over the document text. It is the
 * explainable floor — the same input always yields the same fields AND the same confidence — so the
 * §24.3 confidence GATE (auto-write vs flag-for-review) is exercised reproducibly in the fixture.
 *
 * Confidence is a function of HOW the value was found, not a magic constant:
 *  - a structured, labelled, well-formed value (e.g. a parsed "min to max CUR per period" salary,
 *    a recognized seniority, a present labelled field) → high confidence;
 *  - a missing/defaulted field, or a value that did not match its structured form (e.g. a fuzzy
 *    salary phrase like "competitive") → low confidence → flagged for review (quickstart §3).
 */
export const deterministicExtractor: Extractor = {
  id: "deterministic-v1",
  extract(text: string): ExtractionResult {
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const title = lines[0]?.trim() ?? "Untitled";

    const locationRaw = pick(text, /Location:\s*(.+)/i);
    const teamRaw = pick(text, /Team:\s*(.+)/i);
    const location = locationRaw ?? "Unspecified";
    const team = teamRaw ?? "Unspecified";

    const seniorityRaw = (pick(text, /Seniority:\s*(.+)/i) ?? "mid").toLowerCase();
    const seniorityRecognized = (SENIORITIES as readonly string[]).includes(seniorityRaw);
    const seniority = seniorityRecognized
      ? (seniorityRaw as JobFields["seniority"])
      : "mid";

    const applyRaw = pick(text, /Apply:\s*(\S+)/i);
    const applyUrl = applyRaw ?? "https://example.com/apply";

    const description = lines
      .filter(
        (l) =>
          !/^(Location|Team|Seniority|Salary|Compensation|Apply):/i.test(l) &&
          l !== title,
      )
      .join(" ")
      .trim();

    // Salary: a structured "min to max CUR per period" line is high-confidence; a fuzzy phrase is low.
    const salaryStructured = text.match(
      /Salary:\s*(\d+)\s*(?:to|-|–)\s*(\d+)\s*([A-Z]{3})\s*per\s*(year|month|hour)/i,
    );
    let salary: JobFields["salary"] = null;
    let salaryConfidence = 0.4; // default low — ambiguous unless we matched a structured range
    if (salaryStructured) {
      salary = {
        min: Number(salaryStructured[1]),
        max: Number(salaryStructured[2]),
        currency: (salaryStructured[3] ?? "EUR").toUpperCase(),
        period: salaryStructured[4]!.toLowerCase() as SalaryPeriod,
      };
      salaryConfidence = 0.95;
    }

    const fields: JobFields = {
      title,
      location,
      team,
      seniority,
      salary,
      description: description || title,
      applyUrl,
    };
    const confidence: FieldConfidence = {
      title: 0.98,
      location: locationRaw ? 0.95 : 0.5,
      team: teamRaw ? 0.95 : 0.5,
      // a recognized seniority is confident; an unrecognized one defaulted to "mid" → flag it.
      seniority: seniorityRecognized ? 0.92 : 0.5,
      salary: salaryConfidence,
      description: description ? 0.9 : 0.6,
      applyUrl: applyRaw ? 0.97 : 0.5,
    };

    // Media pull-in + cross-reference [[links]] (FR-006). These are pure pass-through artifacts of
    // the document text — `![alt](ref)` images become `media`, `[[Target]]` wiki-links become raw
    // `links` (resolved against the collection later by resolveWikiLinks). Only attach when present
    // so a document with none stays byte-identical to the prior result (additive).
    const media = collectAll(text, MEDIA_REF_RE);
    const links = collectAll(text, WIKI_LINK_RE);

    return {
      fields,
      confidence,
      ...(media.length > 0 ? { media } : {}),
      ...(links.length > 0 ? { links } : {}),
    };
  },
};

type SalaryPeriod = NonNullable<JobFields["salary"]>["period"];

// ---------------------------------------------------------------------------
// The model-backed adapter — a DECLARED seam (not built here).
// ---------------------------------------------------------------------------

/**
 * TODO(M-extractor / §24.3, owned by 008-git-providers + the extraction backend): the LLM-backed
 * extractor returns the MODEL'S per-field confidence over the document, handles fuzzy/free-form
 * values the deterministic reader cannot, and (with OCR upstream) scanned PDFs. It is intentionally
 * LEFT as a seam: shipping it needs a model + live creds, which CON-001 forbids vendoring into the
 * data repo / example. Wire it as an {@link Extractor} whose `extract` calls the injected
 * AgentProvider/extraction backend; the importer + confidence GATE downstream do not change.
 *
 * This factory exists so the swap point is TYPED and discoverable — calling it without a backend
 * fails loud rather than silently degrading to the heuristic (honest seam, not a fake success).
 */
export function createLlmExtractor(_backend?: unknown): Extractor {
  return {
    id: "llm-backed",
    extract(): ExtractionResult {
      throw new Error(
        "@ever-zero/example-jobs-site: the LLM-backed extractor is a seam — inject the §24.3 extraction " +
          "backend (008-git-providers DataSource) to enable it. Use `deterministicExtractor` for the " +
          "vendor-free, reproducible default (TODO(M-extractor)).",
      );
    },
  };
}
