/**
 * Importer seam — the §24.3 schema-first, confidence-gated document extractor, as an INJECTABLE FAKE.
 *
 * CON-001: this is NOT a parallel extraction path. It mirrors the contract of the real importer (the
 * DataSource capability of 008-git-providers + the extraction backend) so the example can drive
 * "PDF folder → versioned jobs records" before that feature lands, and be swapped for the real one
 * behind a flag (T028) once it exists. The example supplies only the item schema + sample data; the
 * extractor is shared, never re-implemented here.
 *
 * The extraction ENGINE is now a typed seam ({@link Extractor}, ./extractor.ts): the importer drives
 * it, applies the confidence gate, and assembles the run. The default is the deterministic,
 * vendor-free reader; an LLM-backed adapter swaps in behind the same interface (spec 033 residual).
 *
 * What it honors from §24.3: one record per document, per-field confidence, high-confidence
 * auto-written / low-confidence flagged in the diff, provenance on every field, media + [[links]]
 * pass-through, and a reviewable ExtractionRun.diff (FR-003/004/005/006/018, FR-011).
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import type {
  ConfidencePolicy,
  ExtractedJobRecord,
  ExtractionRun,
} from "../contracts.js";
import {
  DEFAULT_CONFIDENCE_POLICY,
  assembleExtractedRecord,
  slugFromTitle,
} from "../extract-record.js";
import { deterministicExtractor, type Extractor } from "./extractor.js";

export interface Importer {
  /** Extract one record per source document in `incomingDir`, gated by `policy`. */
  extractFolder(incomingDir: string, policy?: ConfidencePolicy): ExtractionRun;
  /** Extract a single dropped document (the "drop a file in" path, §41F). */
  extractDocument(pdfPath: string, policy?: ConfidencePolicy): ExtractedJobRecord;
}

// ---------------------------------------------------------------------------
// A transparent, deterministic PDF text reader: pulls the parenthesized `(...) Tj` strings out of the
// content stream of the sample PDFs. This stands in for a real PDF text layer + OCR. It is enough to
// drive schema-first extraction deterministically in the fixture.
//
// TODO(NEEDS CLARIFICATION, §24.3 / spec Clarifications #3): OCR for scanned (image-only) PDFs is not
// in this seam's scope — assumed upstream / routed to the extraction-backend feature.
// ---------------------------------------------------------------------------
function readPdfText(pdfPath: string): string {
  const raw = readFileSync(pdfPath, "latin1");
  const lines: string[] = [];
  const re = /\(((?:\\.|[^\\()])*)\)\s*Tj/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    lines.push((m[1] ?? "").replace(/\\([()\\])/g, "$1"));
  }
  return lines.join("\n");
}

/**
 * Build the importer over an EXTRACTOR seam. The extractor turns a document's text into
 * schema-shaped fields + per-field confidence (§24.3); the importer reads the PDF text layer, drives
 * the extractor, applies the confidence GATE ({@link assembleExtractedRecord}), stamps provenance,
 * and assembles the reviewable {@link ExtractionRun}. The default extractor is the deterministic,
 * vendor-free reader; pass an LLM-backed {@link Extractor} to swap the engine (see ./extractor.ts).
 */
export function createImporterFake(
  extractor: Extractor = deterministicExtractor,
): Importer {
  function extractDocument(
    pdfPath: string,
    policy: ConfidencePolicy = DEFAULT_CONFIDENCE_POLICY,
  ): ExtractedJobRecord {
    const filename = pdfPath.replace(/\\/g, "/").split("/").pop() ?? pdfPath;
    const text = readPdfText(pdfPath);
    const { fields, confidence, media, links } = extractor.extract(text);
    return assembleExtractedRecord({
      id: slugFromTitle(fields.title),
      fields,
      confidence,
      provenance: { sourceDocument: filename, pages: [1] },
      policy,
      // Media + raw cross-reference [[links]] pulled during extraction (FR-006); the links are
      // resolved to routes against the assembled collection by resolveWikiLinks in run-example.
      ...(media ? { media } : {}),
      ...(links ? { links } : {}),
    });
  }

  function extractFolder(
    incomingDir: string,
    policy: ConfidencePolicy = DEFAULT_CONFIDENCE_POLICY,
  ): ExtractionRun {
    const files = readdirSync(incomingDir)
      .filter((f) => f.toLowerCase().endsWith(".pdf"))
      .sort(); // deterministic order
    const records = files.map((f) => extractDocument(join(incomingDir, f), policy));
    const review = records.flatMap((r) =>
      r.needsReview.map((field) => ({
        id: r.id,
        field,
        confidence: r.confidence[field] ?? 0,
      })),
    );
    const flaggedForReview = review.length;
    const autoWritten = records.reduce(
      (n, r) => n + (Object.keys(r.confidence).length - r.needsReview.length),
      0,
    );
    return {
      folder: incomingDir,
      records,
      diff: { autoWritten, flaggedForReview, review },
    };
  }

  return { extractFolder, extractDocument };
}
