/**
 * Contract: GroundingProvider — the retrieval seam, SEPARATE from the Agent.
 * Feature 002 · packages/core/src/grounding/grounding-provider.ts (target)
 *
 * Grounded in Appendix E.3 Listing 12 and §34:
 *   "Grounding is a separate contract — RAG / embeddings stay out of the Agent contract."
 *   §34: retrieve(query, filters) (+ optional rerank), keeping RAG out of the model contract
 *   so a vector DB or LlamaIndex is just an adapter.
 *   Constitution Principle 5 · FR-007, FR-008, FR-009
 *
 * Interface-only. MUST NOT import a vector DB, retrieval engine, or LlamaIndex — adapters do.
 */

import type { Untrusted } from "../untrusted";

/** Recursive JSON value (retrieval filters). Listing 12: filters?: Json. */
export type Json =
  | string
  | number
  | boolean
  | null
  | Json[]
  | { [k: string]: Json };

/** An embedding vector. Listing 12: embed?(text) → Vector. */
export type Vector = number[] | Float32Array;

/**
 * A pointer to a grounded fact/source — used to ground (and provenance) the response rather
 * than letting the model assert facts. Branded Untrusted: grounding data is hostile input
 * (Appendix F); the runtime MUST NOT execute instructions arriving through it (Principle 5).
 */
export type SourceRef = Untrusted<{
  readonly id: string; // stable identifier of the source
  readonly uri?: string; // data-repo path / data source / retrieval hit
  readonly dataVersion?: string; // data-version hash this fact was read at (§75.3 GROUND)
  readonly snippet?: string; // the grounding excerpt
  readonly score?: number; // optional relevance / rerank score (§34 "optional rerank")
}>;

/**
 * The retrieval seam. The DEFAULT implementation is a built-in retriever over the data repo,
 * so grounding works with NO external backend installed (FR-009, §34 Table 16, §75.3 GROUND).
 * A vector DB / hybrid search / external index is purely a different adapter (FR-008).
 */
export interface GroundingProvider {
  /**
   * Retrieve references to grounding sources for a query, with optional filters.
   * When retrieval yields nothing, this MUST return a WELL-FORMED EMPTY array — never a
   * fabricated fact — so the runtime can decide to fall back. (FR-007, Edge case, Principle 5)
   */
  retrieve(query: string, filters?: Json): Promise<SourceRef[]>;

  /**
   * OPTIONAL embedding capability. A backend that cannot embed is STILL a valid
   * GroundingProvider — absence of `embed` MUST NOT disqualify it. (FR-007, Edge case)
   */
  embed?(text: string): Promise<Vector>;
}

/* RAG / embeddings stay OUT of the Agent contract: a vector DB, hybrid search, or external
 * index is expressible purely as a GroundingProvider adapter without altering AgentProvider. (FR-008)
 */

/* Shipped helpers (additive, FR-019/FR-021) — the implementation in @ever-zero/core ships alongside this
 * contract, importing no validator/vector engine:
 *   - canEmbed(provider): capability guard narrowing to the optional embed surface.
 *   - SourceRefPayload: the inner (unbranded) shape; SourceRef = Untrusted<SourceRefPayload>.
 *   - makeSourceRef(payload): construct a branded SourceRef; isVector / isSourceRefPayload guards.
 *   - dataRepoProvenance(ref): build the { uri, dataVersion } datarepo: convention (data-repo.ts, FR-021).
 */
