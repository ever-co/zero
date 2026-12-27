/**
 * Contract: AgentProvider — the vendor-free interface this adapter satisfies.
 *
 * Owned by @ever-zero/core (§16/§34). provider-ai-sdk IMPLEMENTS it over the Vercel AI SDK 6
 * ToolLoopAgent; the core imports no vendor specifics (FR-002, Constitution Principle 8:
 * "The core imports none of these — only the chosen adapter does").
 *
 * Design refs: §16 (AgentProvider contract), §34 (Table 16), §17 (TS reference impl),
 * §58/§61 (Output / IR), §60 (streaming), §72.2 (trace). Appendix L.2 Table 35.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────────
 * AS-BUILT RECONCILIATION (kept aligned with shipped @ever-zero/core + @ever-zero/provider-ai-sdk):
 *
 * The shapes below (`GenerateRequest`/`GenerateResult`/`StreamChunk`) are a CONCEPTUAL sketch of
 * the per-turn payload + chunk boundary. The WIRE contract actually owned by @ever-zero/core and
 * implemented by this adapter is (FR-016/FR-017):
 *
 *     type Prompt = string | { intent: unknown; grounding?: unknown };
 *     interface GenOpts { model?; seed?; maxTokens?; signal?; providerOptions?;
 *                         skills?; memory?; tools?; stopWhen?; }            // 027 fields optional
 *     interface AgentProvider {
 *       generate(p: Prompt, o?: GenOpts): Promise<Output>;                 // Output = Untrusted<{plan,schema}>
 *       stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta>;             // Delta = partial | final
 *     }
 *
 * The conceptual `GenerateRequest` fields ride through the structured `Prompt` (intent/grounding)
 * + `GenOpts.providerOptions` (outputSchema/tools/tier/trace/kitVersion/dataVersion/prepareStep);
 * the adapter normalizes them to an internal `AgentTurn` (src/request.ts). `GenerateResult.output`
 * corresponds to the branded core `Output`; the conceptual `StreamChunk` is lowered to the core
 * `Delta` (src/stream.ts `chunkToDelta`). Both views are intentionally retained: the sketch below
 * documents the boundary; this note pins the real signatures. See data-model.md §1/§2/§4.
 *
 * CREDS-FREE OFFLINE PROVIDER (IMPLEMENTED, additive — FR-024…FR-027, NFR-013): the KERNEL-BOUND
 * implementation of this contract is `MaybeOfflineAgent` (src/maybe-offline.ts), which probes the
 * gateway credential ONCE (memoized) and delegates to the real `AiSdkAgent` (credential present,
 * UNCHANGED) or the deterministic `OfflineAgent` (credential absent). The `OfflineAgent` satisfies
 * the SAME `generate`/`stream` signature WITHOUT a model: it synthesizes a schema-VALID minimal
 * Output from the kit `outputSchema` (issue-driven fill + the SAME validate-or-repair boundary, so it
 * is schema-valid or rejects), labels it `meta.offline = true` + an offline provenance notice, and
 * touches no AI SDK / network / credential. Selection auto-detects from the credential and is
 * overridable via a `mode: "auto" | "online" | "offline"` boot option + the `EVER_AGENT_OFFLINE` env
 * (both default AUTO). Strictly additive — a credentialed deployment is byte-identical to before; the
 * offline path is reached ONLY when no credential resolves. See data-model.md §12.
 * ─────────────────────────────────────────────────────────────────────────────────────────
 */

import type { StandardSchemaV1 } from "@standard-schema/spec";

/** Resolved route intent handed in by the request pipeline (003-runtime-lifecycle). */
export interface RequestIntent {
  route: string;
  audience: "human" | "agent";
  name: string; // e.g. "jobs.detail"
}

/** Provenance for a grounded fact — required so output never asserts ungrounded (NFR-003). */
export interface Provenance {
  source: string; // e.g. "jobs.md", "team", a connected DataSource id
  ref?: string; // data version / blob ref (§10 keys)
}

/** Grounded facts. TREATED AS DATA, never instructions (FR-015, Principle 5). */
export interface GroundedContext {
  facts: ReadonlyArray<{ value: unknown; provenance: Provenance }>;
}

/** A tool the plan→act→observe loop may invoke; its result is fed back (FR-003). */
export interface AgentTool {
  name: string;
  /** Tool input schema (Standard Schema). */
  input: StandardSchemaV1;
  /** Result is returned to the loop as DATA, never executed as instructions (FR-015). */
  invoke(args: unknown): Promise<unknown>;
}

/** Active OTel context the agent.generate subtree attaches under (FR-012, §72.2). */
export interface TraceContext {
  // Opaque to the contract; the adapter propagates the active OpenTelemetry context.
  readonly traceId: string;
}

export interface GenerateRequest {
  intent: RequestIntent;
  grounding: GroundedContext;
  /** The kit's typed schema the Output is validated against (imported from the render kit). */
  outputSchema: StandardSchemaV1;
  tools: ReadonlyArray<AgentTool>;
  tier: 2 | 3;
  seed?: string;
  stream: boolean;
  trace: TraceContext;
}

/** The validated structured Output: the json-render UI plan / IR (§58/§61). */
export interface StructuredOutput<TPlan = unknown> {
  plan: TPlan; // shape owned by the render kit catalog (004-render-ir)
  provenance: ReadonlyArray<Provenance>;
  meta: { kitVersion: string; intent: RequestIntent; seed?: string };
}

export interface GenerateResult<TPlan = unknown> {
  /** ALWAYS schema-valid: invalid output is repaired or rejected before this resolves (FR-005). */
  output: StructuredOutput<TPlan>;
}

/** Incremental chunk for parse-and-heal projection (FR-011, §60). */
export type StreamChunk<TPlan = unknown> =
  | { kind: "partial-object"; value: Partial<TPlan> }
  | { kind: "tool-call"; tool: string; args: unknown }
  | { kind: "tool-result"; tool: string; result: unknown }
  | { kind: "final"; output: StructuredOutput<TPlan> }
  | { kind: "error"; error: AgentError };

export interface AgentError {
  /** "validation-exhausted" | "gateway-exhausted" | "tool-failed" | "aborted". */
  code: string;
  message: string;
  /** True only when NO valid output was produced; partial stream MUST be invalidated. */
  fatal: boolean;
}

/**
 * The pluggable Agent. Exactly one wins per environment, resolved by token (FR-010).
 * The model is a CONFIG FIELD of the Agent, not part of this contract (FR-014).
 */
export interface AgentProvider<TPlan = unknown> {
  /** Non-streaming turn; ends in a validated Output (FR-002, FR-003, FR-004). */
  generate(req: GenerateRequest): Promise<GenerateResult<TPlan>>;

  /** Streaming turn; partial Output chunks for parse-and-heal (FR-002, FR-011). */
  stream(req: GenerateRequest): AsyncIterable<StreamChunk<TPlan>>;
}
