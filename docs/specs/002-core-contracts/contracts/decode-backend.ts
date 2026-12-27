/**
 * Contract: DecodeBackend — the OPTIONAL low-level decode seam.
 * Feature 002 · packages/core/src/decode/decode-backend.ts (target)
 *
 * Grounded in Appendix E.3 Listing 12 and §12:
 *   "Optional low-level backend (local runtimes): raw + grammar-constrained decode."
 *   §12: "the low-level decode surface it WRAPS is the DecodeBackend (complete / stream / constrain)."
 *   FR-010, FR-011, FR-012 · Constitution Principle 3 · Appendix L.2
 *
 * This seam sits BELOW the Agent: a local AgentProvider adapter (vLLM / SGLang / Ollama) wraps
 * a DecodeBackend; hosted / gateway adapters use it NOT AT ALL (they use provider-mode structured
 * output — AI SDK 6 Output, Appendix L.2). The request pipeline never calls DecodeBackend directly.
 *
 * OPTIONAL: its absence MUST NOT weaken the structured-output guarantee for backends that provide
 * their own provider-level structured mode. The AgentProvider contract is identical either way. (FR-012)
 *
 * Interface-only. MUST NOT import XGrammar / llguidance / Outlines / vLLM — adapters do (FR-016).
 */

// NOTE (sketch import paths): in the SHIPPED tree these resolve to "../agent/agent-provider.js" and
// "../untrusted.js" (the @ever-zero/core layout groups agent/ under its own folder); the sketch keeps the
// flat illustrative paths. The TYPES are identical.
import type { Prompt, GenOpts } from "./agent-provider";
import type { Untrusted } from "../untrusted";

/**
 * A schema/grammar derived from the same Standard-Schema description that validates Output
 * (FR-013) — the same field definitions drive both validation and constrained decode.
 * Branded Untrusted because it may be derived from untrusted model/grounding input.
 */
export type Grammar = Untrusted<unknown>;

/** One decoded token in a constrained stream. */
export interface Token {
  readonly id: number;
  readonly text: string;
}

/**
 * The low-level decode surface for backends that expose a token-level interface.
 */
export interface DecodeBackend {
  /** Raw completion, no structural guarantee — for non-structured adapter sub-tasks. (Listing 12) */
  complete(p: Prompt, o?: GenOpts): Promise<string>;

  /**
   * Grammar/schema-constrained decode: output is structurally valid BY CONSTRUCTION via
   * token-level masking to the grammar — guaranteed, not hoped-for-and-validated-afterward.
   * (FR-011, Principle 3; XGrammar / llguidance class engines, §72.2 / Appendix L.2)
   *
   * A backend that cannot guarantee structural validity MUST NOT silently degrade to
   * unconstrained output presented as constrained — handling (reject / route / repair) is an
   * OPEN clarification. (Edge case, C2)
   */
  constrain(p: Prompt, g: Grammar): AsyncIterable<Token>;
}

/* Shipped helper (additive, FR-019): grammarFromSchema(schema) brands a StandardSchema as a Grammar
 * carrier (the same field definitions drive validation AND constrained decode, D9). Lowering it to a
 * concrete GBNF/regex/FSM constraint is the local decode adapter's job (XGrammar / llguidance), never
 * the core's — TODO(M1) tracked at packages/core/src/decode/grammar.ts (FR-011/FR-016).
 *
 * C2 status: the separation of complete() (raw) and constrain() (valid-by-construction) means the two
 * routes cannot be conflated by type. The exact handling for an incapable backend (reject / route /
 * validate-and-repair) is the OPEN governance item C2; the C3d conformance assertion is committed as
 * a test.todo pending that decision.
 */
