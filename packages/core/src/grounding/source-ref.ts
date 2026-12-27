/**
 * `SourceRef` (a grounded-fact pointer / provenance), `Json`, `Vector`.
 * @ever-zero/core · packages/core/src/grounding/source-ref.ts
 *
 * A `SourceRef` points at a fact/source used to GROUND (and provenance) the response rather than
 * letting the model assert facts (Constitution Principle 5; §E.1 `Plan.provenance: SourceRef[]`).
 * `SourceRef` is `Untrusted<>`: grounding data is hostile input (Appendix F); the runtime MUST
 * NOT execute instructions arriving through it (NFR-007; Principle 5).
 */

import type { Untrusted } from "../untrusted.js";
import { brandUntrusted } from "../untrusted.js";

/** Recursive JSON value — retrieval filters / context payloads. Listing 12: `filters?: Json`. */
export type Json =
  | string
  | number
  | boolean
  | null
  | Json[]
  | { [key: string]: Json };

/** An embedding vector. Listing 12: `embed?(text) → Vector`. */
export type Vector = number[] | Float32Array;

/** The inner (unbranded) shape of a {@link SourceRef}. */
export interface SourceRefPayload {
  /** Stable identifier of the source. */
  readonly id: string;
  /** Where it came from — data-repo path, data source, or retrieval hit. */
  readonly uri?: string;
  /** The data-version hash this fact was read at — feeds the cache key (§75.3 GROUND; §10). */
  readonly dataVersion?: string;
  /** The grounding excerpt. */
  readonly snippet?: string;
  /** Optional relevance / rerank score (§34 "optional rerank"). */
  readonly score?: number;
}

/**
 * A pointer to a grounded fact/source, branded {@link Untrusted}. Grounding data is treated as
 * hostile input; the runtime cannot accidentally trust or execute it (NFR-007; Principle 5).
 */
export type SourceRef = Untrusted<SourceRefPayload>;

/** Construct a branded {@link SourceRef} from a raw payload (helper for grounding adapters). */
export function makeSourceRef(payload: SourceRefPayload): SourceRef {
  return brandUntrusted(payload);
}

/**
 * Structural guard that a value is a {@link Vector} — a `number[]` or a `Float32Array`. Lets a
 * grounding adapter or the conformance suite validate an embedding result at runtime.
 */
export function isVector(value: unknown): value is Vector {
  return (
    value instanceof Float32Array ||
    (Array.isArray(value) && value.every((n) => typeof n === "number"))
  );
}

/**
 * Structural guard that a value is a plausible {@link SourceRefPayload} (or {@link SourceRef},
 * which is the same shape with a type-only brand): an object carrying a string `id`. The optional
 * provenance fields (`uri`/`dataVersion`/`snippet`/`score`) are NOT required. Lets the runtime
 * confirm a grounding hit is a well-formed pointer, never a fabricated fact (Principle 5).
 */
export function isSourceRefPayload(value: unknown): value is SourceRefPayload {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { id?: unknown }).id === "string"
  );
}
