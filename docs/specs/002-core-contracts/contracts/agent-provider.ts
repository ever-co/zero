/**
 * Contract: AgentProvider — the request-rendering seam.
 * Feature 002 · packages/core/src/agent/agent-provider.ts (target)
 *
 * Grounded in Appendix E.3 Listing 12 (design doc) and §34.
 * The core primitive is an Agent, NOT a bare model: the model is one swappable
 * field of the Agent (GenOpts.model), never the request handler.
 *   §34 / §72.2 · Constitution Principle 2 · FR-001, FR-002, FR-003, FR-004, FR-005, FR-006
 *
 * This file is interface-only. It MUST NOT import any model SDK, agent framework,
 * gateway, or vendor — only adapters outside @ever-zero/core may (FR-016, §30 invariant).
 */

import type { Output, Delta } from "./output";

/** The resolved-intent + grounding payload handed to the Agent (concrete shape: feature 003). */
export type Prompt = string | StructuredPrompt;
export interface StructuredPrompt {
  readonly intent: unknown; // resolved intent (feature 003)
  readonly grounding?: unknown; // grounding context / SourceRef[] (feature 002 grounding seam)
}

/**
 * The model is ONE swappable field of the Agent — a gateway provider/model string
 * or a structured ref. Changing it MUST NOT change this contract. (§34, FR-005)
 */
export type ModelRef = string | { readonly provider: string; readonly model: string };

/** Optional generation options. `model` is the swappable field; `seed` supports reproducibility. */
export interface GenOpts {
  readonly model?: ModelRef; // swappable model field (§34) — not a separate contract
  readonly seed?: number; // reproducibility for golden snapshots (Principle 3)
  readonly maxTokens?: number;
  readonly signal?: AbortSignal; // cancellation; abort semantics: see conformance.md C1

  // --- Shipped additive fields (FR-018) — all OPTIONAL; the surface stays generate/stream ---
  /** Opaque-to-core adapter passthrough (e.g. a matched Tier-2 template binding); keeps tier/grammar
   *  internals out of the model contract (§75.3). */
  readonly providerOptions?: Readonly<Record<string, unknown>>;

  // --- Agentic primitives (feature 027 §16b; FR-022) — RESOLVE C4 additively ---
  // The render Agent's three OPTIONAL, GATED capabilities, carried as options (not new methods) and
  // EXECUTED by the runner adapter, so generate()/stream() MAY run a bounded, §58-gated loop while the
  // surface stays two methods. Concrete types owned by 027, re-exported from @ever-zero/core:
  //   skills?: readonly SkillRef[]   // SKILL.md progressive disclosure (§16b.1)
  //   memory?: MemoryStore           // model-driven CRUD over /memory (§16b.2)
  //   tools?: ToolSet                // AI-SDK tool() defs / MCP servers joined to the loop (§16b.3)
  //   stopWhen?: StopCondition       // trajectory budget, default stepCountIs(20) (§9.1)
  // All optional: a pure deterministic template-fill render uses none (FR-002). Outputs fold into the
  // SAME structured Output (constrained decoding preserved, FR-004). Grounding stays SEPARATE (FR-008).
}

/**
 * The Agent — the unit that handles a request and renders a response.
 * Mirrors the AI SDK v6 Agent interface (generate / stream), but AI SDK is only the
 * DEFAULT adapter (§34): LangGraph, Mastra, LlamaIndex, and direct vendor SDKs each
 * implement this same contract. Satisfiable by hosted, local, and in-browser backends
 * through one adapter shape (FR-006, §12).
 */
export interface AgentProvider {
  /**
   * Non-streaming generation. Produces a SINGLE structured Output (a typed UI plan / IR),
   * never free-form markup or prose presented as the final response. (FR-002, FR-004)
   */
  generate(p: Prompt, o?: GenOpts): Promise<Output>;

  /**
   * Streaming generation. Emits incremental Deltas; the stream TERMINATES in a structured
   * Output equivalent in kind to generate()'s result. (FR-003, Acceptance #2)
   * Partial-object streaming follows AI SDK 6 Output.object (Appendix L.2).
   *
   * Abort behaviour (cancel/fail before completion) is an OPEN clarification — a stream that
   * aborts MUST NOT yield a partial the runtime could mistake for a finished Output. (C1)
   */
  stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta>;
}

/* Backends — hosted (gateway, DEFAULT), local (vLLM / SGLang / Ollama), in-browser (WebLLM).
 * Location is a deployment detail, not an architectural one. (Listing 12, §12)
 *
 * NOTE (D2 / C4 — RESOLVED additively, feature 027 §16b; FR-018/FR-022): the plan→act→observe tool
 * loop is NOT a separate METHOD on this surface. It is driven through the OPTIONAL GenOpts fields
 * (tools?/skills?/memory?/stopWhen?) and EXECUTED inside the adapter, so generate()/stream() MAY run
 * a bounded, §58-gated loop while the surface stays exactly two methods — keeping Ever Zero out of
 * agent-orchestration scope ("Ever Zero is not LangChain", §12).
 */
