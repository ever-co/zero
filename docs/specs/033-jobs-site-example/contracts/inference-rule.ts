/**
 * Contract: the §13.1 folder-role inference rule this example makes load-bearing.
 *
 * Feature 033-jobs-site-example. The authoritative shape of the inference POLICY that turns a folder
 * of documents into a routed collection vs a RAG corpus. This is the one net-new BEHAVIOR the jobs
 * example pins (spec FR-007, FR-008): the small but load-bearing flip that makes "PDFs in → jobs
 * site out" true at the inference layer, not just behind an explicit marker.
 *
 * §13.1 (verbatim): "front-matter .md → a routed collection, prose/PDFs → a rag corpus by default,
 * OR a routed collection if an item schema is present or inferable (e.g. a folder of job PDFs becomes
 * a routed jobs/ collection via schema-first extraction, §24.3)." And: "Markers override inference …
 * declares use: (collection | rag | assets | singleton | ignore), route:, an item schema:, and an
 * optional describe:."
 *
 * The inference ENGINE is owned by the data-repo/convention layer; this file is the policy contract
 * the example specifies and exercises (CON-002). It is a DATA/POLICY shape, not a runtime API.
 */

export type FolderRole = 'collection' | 'rag' | 'assets' | 'singleton' | 'ignore';

export type DocumentKind = 'markdown-frontmatter' | 'pdf' | 'prose' | 'image' | 'other';

export interface FolderContents {
  folder: string; // "./jobs/"
  kinds: DocumentKind[]; // the kinds of document present
  /** an explicit per-folder marker, if any (ever.yml / .ever.yml / .ever / ever …). */
  marker?: FolderMarker;
}

/** A per-folder marker that OVERRIDES inference (§13.1). */
export interface FolderMarker {
  use?: FolderRole;
  route?: string; // e.g. "/jobs/:id"
  /** path to (or inline) an item schema — its presence forces a documents folder to a collection. */
  itemSchema?: string;
  /** optional natural-language guidance the model reads. */
  describe?: string;
}

/**
 * The result of inference for one folder — written back as OVERRIDABLE data so the operator can
 * confirm or change it (FR-008). Inference is never a hidden decision.
 */
export interface FolderRoleInference {
  folder: string;
  role: FolderRole;
  /** present iff role === 'collection'. */
  itemSchema?: string;
  route?: string;
  /** how the role was decided. */
  source: 'inferred' | 'marker';
  /** confidence that the documents share a uniform item schema (the "inferable" test). */
  schemaInferability?: number; // 0..1
  /** the marker the engine WRITES BACK so the decision is reviewable/overridable (§13.1, FR-008). */
  recordedMarker: FolderMarker;
}

/**
 * The inference policy (the rule this feature pins).
 *
 *  - front-matter Markdown present                       → 'collection' (zero-config)            §13.1
 *  - documents (pdf/prose) AND (marker.itemSchema present
 *      OR schemaInferability >= inferableFloor)           → 'collection' (schema-first extraction) §24.3
 *  - documents (pdf/prose) otherwise                      → 'rag'  (a RAG corpus, the default)     §13.1
 *  - images                                               → 'assets'
 *
 * A marker (FolderMarker.use) ALWAYS overrides the inferred role (§13.1).
 */
export interface InferencePolicy {
  /**
   * The "inferable" floor: how uniform the documents must be (every doc is the same kind of record)
   * before a documents folder routes to a collection rather than a RAG corpus.
   * [NEEDS CLARIFICATION: §13.1 says "present or inferable" but does not quantify this floor.]
   */
  inferableFloor: number; // e.g. 0.8

  infer(contents: FolderContents): FolderRoleInference;
}

/**
 * Reference decision table (the contract the example asserts). For the jobs folder of mixed
 * front-matter Markdown + job PDFs with no marker, this yields role: 'collection', route: '/jobs/:id',
 * source: 'inferred' — the §13.1 flip that produces a jobs site from PDFs.
 */
export declare const jobsInferencePolicy: InferencePolicy;
