/**
 * `DecodeBackend` — the OPTIONAL low-level decode seam.
 * @ever-zero/core · packages/core/src/decode/decode-backend.ts
 *
 * "Optional low-level backend (local runtimes): raw + grammar-constrained decode" (§12; Listing
 * 12). This seam sits BELOW the Agent: a local `AgentProvider` adapter (vLLM / SGLang / Ollama)
 * WRAPS a `DecodeBackend`; hosted / gateway adapters use it NOT AT ALL (they use provider-mode
 * structured output — AI SDK 6 `Output`, Appendix L.2). The request pipeline never calls a
 * `DecodeBackend` directly (FR-010, FR-011, FR-012; Principle 3; D7/D8).
 *
 * OPTIONAL: its absence MUST NOT weaken the structured-output guarantee for backends that provide
 * their own provider-level structured mode — the `AgentProvider` contract is byte-identical
 * either way (FR-012; Acceptance #7).
 *
 * Interface-only. MUST NOT import XGrammar / llguidance / Outlines / vLLM — adapters do (FR-016).
 */

import type { Prompt, GenOpts } from "../agent/agent-provider.js";
import type { Grammar, Token } from "./grammar.js";

export interface DecodeBackend {
  /** Raw completion, no structural guarantee — for non-structured adapter sub-tasks (Listing 12). */
  complete(p: Prompt, o?: GenOpts): Promise<string>;

  /**
   * Grammar/schema-constrained decode: the concatenated output is structurally valid BY
   * CONSTRUCTION via token-level masking to the grammar — guaranteed, not hoped-for-and-
   * validated-afterward (FR-011; Principle 3; XGrammar / llguidance class engines, §72.2 /
   * Appendix L.2).
   *
   * A backend that cannot guarantee structural validity MUST NOT silently degrade to
   * unconstrained output presented as constrained — handling (reject / route / repair) is an
   * OPEN clarification (Edge case; C2 / C3d).
   */
  constrain(p: Prompt, g: Grammar): AsyncIterable<Token>;
}

/** Re-export the surface types of this seam for convenient single-import consumption. */
export type { Grammar, Token } from "./grammar.js";
