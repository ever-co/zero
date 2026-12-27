/**
 * Confidence-gating + extraction-record assembly (§24.3, FR-003/004/005/006/018).
 *
 * Implements the `gateByConfidence` contract from contracts/extraction-record.ts: high-confidence
 * fields are auto-written, low-confidence fields are flagged in the diff for review, and the band
 * between is written-AND-flagged. Every extracted field is grounded with provenance — no ungrounded
 * job fact (Constitution Principle 5). The extractor proper is the §24.3 importer / the DataSource of
 * 008-git-providers + the extraction backend; this helper is the jobs-specific record assembly the
 * importer seam uses and the example asserts against.
 */

import type {
  ConfidencePolicy,
  DocumentDisposition,
  ExtractedJobRecord,
  FieldConfidence,
  JobFields,
  JobRecord,
  Provenance,
} from "./contracts.js";

/** The 2026 production default: auto-accept >= 0.9; flag < 0.8; write+flag between. */
export const DEFAULT_CONFIDENCE_POLICY: ConfidencePolicy = {
  autoWriteThreshold: 0.9,
  reviewFloor: 0.8,
};

/**
 * Apply the confidence policy to a freshly extracted set of fields:
 *  - fields >= autoWriteThreshold are auto-written (not flagged);
 *  - fields < reviewFloor are added to needsReview;
 *  - the band between [reviewFloor, autoWriteThreshold) is written AND flagged.
 *
 * Returns the gated fields plus the needsReview list — exactly the contract signature
 * (`Pick<ExtractedJobRecord, 'fields' | 'needsReview'>`).
 */
export function gateByConfidence(
  fields: JobFields,
  confidence: FieldConfidence,
  policy: ConfidencePolicy = DEFAULT_CONFIDENCE_POLICY,
): Pick<ExtractedJobRecord, "fields" | "needsReview"> {
  const needsReview: (keyof JobFields)[] = [];
  for (const key of Object.keys(confidence) as (keyof JobFields)[]) {
    const c = confidence[key];
    if (c === undefined) continue;
    // Below the auto-write threshold → flagged for review (never silently asserted, FR-004).
    if (c < policy.autoWriteThreshold) needsReview.push(key);
  }
  return { fields, needsReview };
}

/**
 * The job-IDENTIFYING structured fields — the ones a real job posting carries as LABELLED, recoverable
 * values (and that the extractor only scores confidently when actually found). `title`/`description`
 * exist in EVERY document (any first line + body), and `seniority` silently defaults to "mid" for any
 * document; none of those identify a document as a job, so all three are excluded from the off-target
 * test below (otherwise a defaulted value would mask an off-target doc).
 */
const STRUCTURED_JOB_FIELDS: (keyof JobFields)[] = [
  "location",
  "team",
  "salary",
  "applyUrl",
];

/**
 * Decide the per-DOCUMENT disposition (Governance-decided; see {@link DocumentDisposition}).
 *
 * §24.3 gates per-FIELD confidence; this is the orthogonal per-DOCUMENT membership call. The signal of
 * an OFF-TARGET document (not a job posting) is that nothing JOB-IDENTIFYING was recovered: every
 * {@link STRUCTURED_JOB_FIELDS} field is below the review floor (uniformly low confidence) AND none was
 * structurally recovered (no parsed salary, no labelled location/team). Such a doc is
 * 'surface-for-reclassification' — NOT excluded, NOT forced into the collection. A document with even
 * one confident/structured job-identifying field is a normal 'collection-member'. The floor is the
 * SAME `reviewFloor` the §24.3 gate uses (no second constant).
 */
export function dispositionFor(
  fields: JobFields,
  confidence: FieldConfidence,
  policy: ConfidencePolicy = DEFAULT_CONFIDENCE_POLICY,
): DocumentDisposition {
  const floor = policy.reviewFloor;
  // Uniformly low: not one job-identifying field reached even the review floor.
  const uniformlyLow = STRUCTURED_JOB_FIELDS.every(
    (k) => (confidence[k] ?? 0) < floor,
  );
  // Nothing concrete recovered: no parsed salary, no labelled location/team.
  const hasStructured =
    (fields.salary !== null && fields.salary !== undefined) ||
    (fields.location !== "" && fields.location !== "Unspecified") ||
    (fields.team !== "" && fields.team !== "Unspecified");
  return uniformlyLow && !hasStructured
    ? "surface-for-reclassification"
    : "collection-member";
}

/**
 * Assemble one ExtractedJobRecord from a document: gate by confidence, stamp provenance, decide the
 * per-document disposition, and carry media and resolved [[links]] (§24.3, FR-006). One record per
 * source document (FR-003).
 *
 * GOVERNANCE (spec Clarifications #2): the render-time behavior for a record with an UNREVIEWED
 * `needsReview` field is OMIT-UNTIL-REVIEWED — see {@link projectForRender}. The record still carries
 * the flag + full fields through (nothing is lost); the omission happens only at the render boundary.
 */
export function assembleExtractedRecord(args: {
  id: string;
  fields: JobFields;
  confidence: FieldConfidence;
  provenance: Provenance;
  policy?: ConfidencePolicy;
  media?: string[];
  links?: string[];
}): ExtractedJobRecord {
  const policy = args.policy ?? DEFAULT_CONFIDENCE_POLICY;
  const { needsReview } = gateByConfidence(args.fields, args.confidence, policy);
  const disposition = dispositionFor(args.fields, args.confidence, policy);
  return {
    id: args.id,
    source: "extracted",
    fields: args.fields,
    confidence: args.confidence,
    needsReview,
    provenance: args.provenance,
    disposition,
    ...(args.media ? { media: args.media } : {}),
    ...(args.links ? { links: args.links } : {}),
  };
}

/**
 * Deterministic, collision-safe base slug for /jobs/:id (Constitution Principle 11).
 *
 * Kebab-cases the title. The collision RULE between two documents that slug to the same base is the
 * Governance-decided {@link resolveIdCollisions}: deterministic source-stem suffix + a collision flag.
 */
export function slugFromTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

/** The filename stem (no directory, no extension) — the stable, reproducible collision discriminator. */
export function sourceStem(sourceDocument: string): string {
  const base = sourceDocument.replace(/\\/g, "/").split("/").pop() ?? sourceDocument;
  return base.replace(/\.[^.]+$/, "");
}

/**
 * Canonical id-collision resolver (GOVERNANCE-decided, spec Clarifications #4).
 *
 * Two distinct documents whose titles slug to the same base would collide on /jobs/:id. The rule:
 *  - the FIRST occurrence (in the given, already-deterministic order) KEEPS the base slug;
 *  - every LATER occurrence gets a stable, reproducible suffix derived from its SOURCE STEM:
 *    `<base>-<slug(stem)>` — never a counter, never randomness, so re-running is byte-identical;
 *  - every disambiguated record is FLAGGED (`idCollision: true`) so the rename is reviewable.
 *
 * Markdown records (no source document) fall back to their own base slug as the stem, preserving
 * determinism. Returns a NEW array; inputs are not mutated. Additive: records that do not collide are
 * returned unchanged (no `idCollision` flag set).
 */
export function resolveIdCollisions<T extends JobRecord>(records: T[]): T[] {
  const seen = new Set<string>();
  return records.map((r) => {
    const base = r.id;
    if (!seen.has(base)) {
      seen.add(base);
      return r;
    }
    const stem =
      r.source === "extracted" ? sourceStem(r.provenance.sourceDocument) : base;
    let resolved = `${base}-${slugFromTitle(stem)}`;
    // Guard the (rare) case where two later docs share a base AND a stem-slug: extend deterministically
    // with a stable ordinal so the URL space stays unique without introducing randomness.
    let n = 2;
    while (seen.has(resolved)) {
      resolved = `${base}-${slugFromTitle(stem)}-${n}`;
      n += 1;
    }
    seen.add(resolved);
    return { ...r, id: resolved, idCollision: true } as T;
  });
}

// ---------------------------------------------------------------------------
// Cross-reference [[link]] resolution (§24.3, FR-006).
// ---------------------------------------------------------------------------

/** The route base for resolved internal cross-reference links (the detail route prefix). */
export const JOBS_ROUTE_BASE = "/jobs";

/** The outcome of resolving a record's raw `[[Target]]` wiki-links against the collection. */
export interface WikiLinkResolution {
  /** Internal routes (`/jobs/<slug>`) for `[[Target]]`s that matched a known record by slug. */
  resolved: string[];
  /** Raw `[[Target]]` texts that matched NO known record — surfaced as an unresolved-link diagnostic. */
  unresolved: string[];
}

/**
 * Resolve a record's RAW `[[Target]]` cross-reference link targets (as the extractor emitted them)
 * against the set of known record slugs (§24.3, FR-006). A `[[Target]]` is matched by slugifying its
 * inner text ({@link slugFromTitle}) and looking it up in `knownSlugs`:
 *  - a slug present in the collection → an INTERNAL route `"/jobs/<slug>"` (a resolvable link a real
 *    route-manifest integrity check — `@ever-zero/runtime`'s `enforceLinkIntegrity` — will accept);
 *  - a slug absent from the collection → left in `unresolved` (an unresolved-link DIAGNOSTIC, never a
 *    silently-emitted dangling link).
 *
 * Pure + deterministic: a fixed input always yields the same routes in document order, de-duplicated.
 * Returns empty arrays when the record carries no `links`. Does not mutate the record.
 */
export function resolveWikiLinks(
  rawTargets: readonly string[] | undefined,
  knownSlugs: ReadonlySet<string>,
): WikiLinkResolution {
  const resolved: string[] = [];
  const unresolved: string[] = [];
  const seenRoute = new Set<string>();
  for (const target of rawTargets ?? []) {
    const slug = slugFromTitle(target);
    if (slug.length > 0 && knownSlugs.has(slug)) {
      const route = `${JOBS_ROUTE_BASE}/${slug}`;
      if (!seenRoute.has(route)) {
        seenRoute.add(route);
        resolved.push(route);
      }
    } else {
      unresolved.push(target);
    }
  }
  return { resolved, unresolved };
}

// ---------------------------------------------------------------------------
// Render-time projection (GOVERNANCE-decided, spec Clarifications #2: OMIT-UNTIL-REVIEWED).
// ---------------------------------------------------------------------------

/** A record whose unreviewed fields have been omitted for rendering (every surface). */
export interface RenderProjection {
  id: string;
  source: JobRecord["source"];
  /** the fields safe to render: every `needsReview` field is omitted until an operator reviews it. */
  fields: Partial<JobFields>;
  /** the fields withheld at this render (carried so a reviewer UI can show "N awaiting review"). */
  omitted: (keyof JobFields)[];
}

/**
 * Project a record FOR RENDER, applying the Governance render-time rule for unreviewed low-confidence
 * fields: OMIT-UNTIL-REVIEWED. Every field still in `needsReview` (extracted but not yet operator-
 * reviewed) is omitted from the rendered projection on EVERY surface (HTML, MD, JSON, MCP). Reviewed
 * fields — and all fields of a Markdown record, which carries no `needsReview` — pass through.
 *
 * Nothing is mutated or deleted: the source record keeps its full fields + flags; the omission is a
 * pure projection at the render boundary, so a later review simply re-includes the field.
 */
export function projectForRender(record: JobRecord): RenderProjection {
  const needsReview = new Set<keyof JobFields>(
    record.source === "extracted" ? record.needsReview : [],
  );
  const fields: Partial<JobFields> = {};
  const omitted: (keyof JobFields)[] = [];
  for (const key of Object.keys(record.fields) as (keyof JobFields)[]) {
    if (needsReview.has(key)) {
      omitted.push(key);
      continue;
    }
    // Preserve the value (including null/undefined) exactly for reviewed fields.
    (fields as Record<string, unknown>)[key] = record.fields[key];
  }
  return { id: record.id, source: record.source, fields, omitted };
}
