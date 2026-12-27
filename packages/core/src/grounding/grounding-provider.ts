/**
 * `GroundingProvider` — the retrieval seam, SEPARATE from the Agent.
 * @ever-zero/core · packages/core/src/grounding/grounding-provider.ts
 *
 * "Grounding is a separate contract — RAG / embeddings stay out of the Agent contract" (§34):
 * `retrieve(query, filters)` (+ optional `embed`), keeping RAG out of the model contract so a
 * vector DB or LlamaIndex is just an adapter (Constitution Principle 5; FR-007, FR-008, FR-009).
 *
 * Interface-only. MUST NOT import a vector DB, retrieval engine, or LlamaIndex — adapters do
 * (FR-016). The DEFAULT implementation is a built-in retriever over the data repo, so grounding
 * works with NO external backend installed (FR-009; §34 Table 16; §75.3 GROUND).
 */

import type { Json, SourceRef, Vector } from "./source-ref.js";

export interface GroundingProvider {
  /**
   * Retrieve references to grounding sources for a query, with optional filters.
   *
   * When retrieval yields nothing this MUST resolve to a WELL-FORMED EMPTY array — never a
   * fabricated fact — so the runtime can decide to fall back (FR-007; Edge case; Principle 5).
   * Returns `SourceRef[]` (each `Untrusted<>`), i.e. POINTERS to sources, not asserted facts.
   */
  retrieve(query: string, filters?: Json): Promise<SourceRef[]>;

  /**
   * OPTIONAL embedding capability. A backend that cannot embed is STILL a valid
   * `GroundingProvider` — absence of `embed` MUST NOT disqualify it (FR-007; Edge case).
   */
  embed?(text: string): Promise<Vector>;
}

/** Capability guard: does this provider expose the optional embedding surface? */
export function canEmbed(
  provider: GroundingProvider,
): provider is GroundingProvider & {
  embed(text: string): Promise<Vector>;
} {
  return typeof provider.embed === "function";
}
