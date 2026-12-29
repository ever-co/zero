/**
 * `AgentProvider` — the request-rendering seam.
 * @ever-zero/core · packages/core/src/agent/agent-provider.ts
 *
 * The core primitive is an Agent, NOT a bare model: the model is one swappable field
 * (`GenOpts.model`), never the request handler (§34 / §72.2; Constitution Principle 2;
 * FR-001–FR-006).
 *
 * Interface-only. MUST NOT import any model SDK, agent framework, gateway, or vendor — only
 * adapters OUTSIDE @ever-zero/core may (FR-016; §30 invariant). Mirrors the AI SDK v6 Agent
 * (generate / stream), but AI SDK is only the DEFAULT adapter: LangGraph, Mastra, LlamaIndex,
 * and direct vendor SDKs each implement this SAME contract, across hosted / local / in-browser
 * backends (FR-006; §12). Location is a deployment detail, not an architectural one.
 *
 * NOTE (v2, 027-agentic-primitives §16b): `generate()`/`stream()` MAY run a BOUNDED tool loop, not
 * only emit a tree. The render Agent gains three OPTIONAL, GATED primitives — Skills (§16b.1),
 * Memory (§16b.2), and Tool-calling (§16b.3) — surfaced as the optional `GenOpts` fields
 * `skills?`/`memory?`/`tools?`/`stopWhen?` (E.3 Listing 12). The loop is bounded by `stopWhen`
 * (default `stepCountIs(20)`, the §9.1 trajectory budget) so it can never thrash unbounded, every
 * primitive access clears the §58 gate, and tool/skill outputs flow into the SAME structured
 * `Output` (constrained decoding preserved). The loop is EXECUTED by the runner adapter
 * (007-provider-ai-sdk `ToolLoopAgent`); this contract only carries the options. All four fields
 * are optional — a pure deterministic template-fill render uses none (FR-002). Grounding stays a
 * SEPARATE seam (see {@link "../grounding/grounding-provider".GroundingProvider}; FR-003, §16).
 */

import type { Output, Delta } from "./output.js";
import type { ModelRef } from "./model-field.js";
import type { SkillRef } from "../agentic/skills.js";
import type { MemoryStore } from "../agentic/memory.js";
import type { ToolSet } from "../agentic/tools.js";
import type { StopCondition } from "../agentic/loop.js";

/**
 * The resolved-intent + grounding payload handed to the Agent. The concrete shape is the
 * runtime's resolved-intent type (feature 003); here it is opaque input.
 *
 * CONSUMER SEAM (041-agent-instructions, FR-014 — JSDoc only; NO signature change, NFR-006): the
 * always-on native instruction layer assembles its recognized inputs + the canonical writable sink
 * into ONE deterministic {@link "../instructions".InstructionPreamble} (see
 * {@link "../instructions/assemble".assembleInstructionLayer}). That preamble is the INSTRUCTION
 * PORTION of this `Prompt` / {@link StructuredPrompt} — it rides the EXISTING prompt path the runtime
 * already hands the Agent, NOT a parallel handler or a new method on {@link AgentProvider}. It is a
 * DISTINCT surface from grounded data: instructions are folded standing facts about WHO the agent is
 * and HOW it must behave (slots 1..7), whereas {@link StructuredPrompt.grounding} carries the
 * retrieved `SourceRef[]` context from the SEPARATE grounding seam (feature 002). The runtime joins
 * the preamble into the prompt BEFORE `generate()`/`stream()`; this contract carries no instruction-
 * specific field — it consumes the assembled text through the same opaque resolved-intent input.
 */
export type Prompt = string | StructuredPrompt;

/** The structured form of a {@link Prompt}: resolved intent plus optional grounding context. */
export interface StructuredPrompt {
  /** Resolved intent (concrete shape: feature 003). */
  readonly intent: unknown;
  /** Grounding context / `SourceRef[]` (from the grounding seam, feature 002). */
  readonly grounding?: unknown;
}

/** 063 FR-007–009. No provider objects, messages or tool arguments. */
export interface ModelStep {
  /** Monotone for this generation, including new attempts and repairs. */
  readonly step: number;
  /** UTF-8 bytes of the current serialized message list, before changes. */
  readonly contextBytes: number;
  readonly toolSteps: number;
}

/** One host decision. No setting may increase the turn's output ceiling. */
export interface ModelStepPlan {
  readonly model?: ModelRef;
  readonly skills?: readonly SkillRef[];
  readonly keepToolSteps?: number;
  readonly maxTokens?: number;
  readonly reasoning?: "none" | "minimal" | "low" | "medium" | "high";
  readonly cache?: "prefer" | "avoid";
}

export type PlanModelStep = (step: ModelStep) => ModelStepPlan | Promise<ModelStepPlan>;

/**
 * Optional generation options. `model` is the swappable field (§34); `seed` supports
 * reproducible golden snapshots (Principle 3); `signal` carries cancellation (open clarif. C1).
 */
export interface GenOpts {
  /** The swappable model field — NOT a separate contract (§34). */
  readonly model?: ModelRef;
  /** Opt-in per-call control. Only use with a provider declaring modelSteps. */
  readonly planStep?: PlanModelStep;
  /** Reproducibility for golden snapshots (Principle 3). */
  readonly seed?: number;
  /** Soft cap on generated tokens. */
  readonly maxTokens?: number;
  /** Cancellation; abort semantics: see conformance.md C1 / A6. */
  readonly signal?: AbortSignal;
  /**
   * Adapter passthrough — opaque-to-core context the runtime hands the AgentProvider
   * adapter (e.g. a matched Tier-2 template binding). Kept out of the model contract so
   * the core stays free of tier/grammar internals (§75.3); adapters read what they need.
   */
  readonly providerOptions?: Readonly<Record<string, unknown>>;

  // --- Agentic primitives (v2, 027-agentic-primitives §16b; E.3 Listing 12) ---
  // The render Agent gains exactly these four OPTIONAL, GATED fields. All optional: a pure
  // deterministic template-fill render uses none (FR-002). Grounding is NOT here — it stays a
  // SEPARATE `GroundingProvider` contract (FR-003).

  /** SKILL.md folders, three-level progressive disclosure (§16b.1). Only metadata enters the
   *  prompt by default; the body/bundled files load lazily on a match / on demand. */
  readonly skills?: readonly SkillRef[];
  /** `.ever/memory/` via the Anthropic Memory-tool interface, `unstorage`-backed (§16b.2). */
  readonly memory?: MemoryStore;
  /** AI-SDK `tool()` defs / MCP servers joined to the bounded render loop (§16b.3). */
  readonly tools?: ToolSet;
  /** The trajectory budget, e.g. `stepCountIs(N)`; bounds the loop so it can't thrash (§9.1). */
  readonly stopWhen?: StopCondition;
}

/**
 * The Agent — the unit that handles a request and renders a response.
 *
 * The surface is `generate` / `stream` ONLY: there is deliberately NO retrieval/RAG method here
 * (grounding is a separate seam, see {@link "../grounding/grounding-provider".GroundingProvider};
 * FR-008, D5). There is also no separate tool-loop METHOD — the bounded loop is driven through
 * the optional `GenOpts` fields (`tools`/`skills`/`memory`/`stopWhen`) and executed inside the
 * adapter, so `generate()`/`stream()` MAY run a bounded loop while the surface stays two methods
 * (v2, 027-agentic-primitives §16b; Ever Zero stays out of agent-orchestration scope, §12).
 */
export interface AgentProvider {
  /** Explicit opt-in. Adapters must await the host decision before every model step. */
  readonly modelSteps?: true;

  /**
   * Non-streaming generation. Resolves to a SINGLE structured {@link Output} (a typed UI plan /
   * IR), never free-form markup or prose presented as the final response (FR-002, FR-004).
   */
  generate(p: Prompt, o?: GenOpts): Promise<Output>;

  /**
   * Streaming generation. Emits incremental {@link Delta}s and TERMINATES in exactly one
   * `{ kind: "final", output }` whose `output` is equivalent in kind to {@link generate}'s
   * result for the same input (FR-003; Acceptance #2; partial streaming per AI SDK 6
   * `Output.object`, Appendix L.2).
   *
   * Abort behaviour: on `o.signal` abort the stream MUST NOT yield a `final` the runtime could
   * mistake for completion — it surfaces termination distinctly (open clarification C1 / A6).
   */
  stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta>;
}
