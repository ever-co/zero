/**
 * @ever-zero/provider-ai-sdk · request.ts — the adapter-internal turn request, and how it maps to the
 * core's vendor-free `Prompt` / `GenOpts` surface (contracts/agent-provider.ts, data-model §2).
 *
 * The core `AgentProvider` contract is `generate(p: Prompt, o?: GenOpts)` / `stream(...)`. The
 * richer per-turn inputs the design's contract sketch names (grounding, the kit `outputSchema`,
 * tools, tier, trace) arrive through the STRUCTURED prompt + the `GenOpts.providerOptions`
 * passthrough (GenOpts keeps tier/grammar internals OUT of the model contract, §75.3). This module
 * normalizes both into one internal {@link AgentTurn} the agent modules consume.
 */

import type { GenOpts, Prompt, StandardSchemaV1, ModelRef } from "./tokens.js";
import type {
  SkillRef,
  MemoryStore,
  CoreToolSet,
  StopCondition,
  PrepareStep,
  PolicyGateHook,
} from "./tokens.js";
import { modelRefToString } from "@ever-zero/core";
import type { GroundedContext } from "./safety.js";

/** A tool the plan→act→observe loop may invoke; its result is fed back as DATA (FR-003, FR-015). */
export interface AgentTool {
  name: string;
  description?: string;
  /** Tool input schema (Standard Schema — Zod exposes `~standard`). */
  input: StandardSchemaV1;
  /** Result returned to the loop as DATA, never executed as instructions (FR-015). */
  invoke(args: unknown): Promise<unknown>;
}

/** The active trace context the `agent.generate` subtree attaches under (FR-012). */
export interface TraceContext {
  readonly traceId: string;
}

/**
 * The assembled INSTRUCTION-LAYER preamble (041-agent-instructions; FR-007/FR-014). The runtime folds
 * the authored identity/rules/duties/framing + the unified `AGENTS.md` agent sections + the canonical
 * sink into ONE byte-stable block ONCE at boot and threads it onto the turn via
 * `GenOpts.providerOptions.instructionPreamble`. The Agent prepends `text` as the leading, clearly-
 * delimited `<instructions>` block of its prompt (guidance about WHO/HOW, distinct from grounded data —
 * Principle 5) and stamps `contentHash` on the `agent.generate` span. A structural subset of the core
 * `InstructionPreamble` (the adapter reads only `text` + `contentHash` — it never re-assembles).
 */
export interface InstructionPreambleSlice {
  /** The assembled instruction text (the leading prompt block). Empty ⇒ treated as absent. */
  readonly text: string;
  /** The stable content hash over the ordered parts (cache/identity key; stamped on the span). */
  readonly contentHash: string;
}

/**
 * The normalized internal turn the agent modules run. Assembled from the core `Prompt` + `GenOpts`
 * by {@link toAgentTurn}; the kit schema / grounding / tools / tier / trace ride through the
 * structured prompt and `providerOptions` passthrough (§75.3) so the core contract stays vendor-
 * and tier-free.
 */
export interface AgentTurn<TPlan = unknown> {
  /** The resolved intent (opaque to the core; concrete shape is feature 003). */
  intent: unknown;
  /** Grounded facts — DATA, never instructions (FR-015). */
  grounding: GroundedContext;
  /** The kit's Output schema the result is validated against (imported, 004-render-ir). */
  outputSchema: StandardSchemaV1<unknown, TPlan>;
  /** Legacy per-turn tools the loop may call (pre-027 `providerOptions.tools` shape). */
  tools: ReadonlyArray<AgentTool>;
  /** Synthesis tier (§72.1). */
  tier: 2 | 3;
  // --- Agentic primitives (v2, 027-agentic-primitives §16b) — all OPTIONAL (FR-002) ---
  /** SKILL.md folders, three-level progressive disclosure (§16b.1). Only metadata enters the
   *  prompt by default; body/bundled load lazily on a match / on demand. */
  skills?: readonly SkillRef[];
  /** `.ever/memory/` via the memory-tool interface, `unstorage`-backed (§16b.2). An explicit store
   *  injected by the caller (wins over the default). */
  memory?: MemoryStore;
  /** Whether memory is enabled for the turn WITHOUT an injected store: the runner mounts the
   *  creds-free FS {@link defaultMemoryStore} so memory persists by default (§16b.2, FR-007/008).
   *  Set from `providerOptions.memory === true`; ignored when an explicit {@link memory} store is
   *  present (the injected store always wins). */
  memoryEnabled?: boolean;
  /** Optional FS-default memory location knobs (on-disk `baseDir` / in-key `root`) — applied only
   *  when the default store is mounted (no injected store). Keeps the default CONFIGURABLE (§43). */
  memoryDefaults?: { readonly baseDir?: string; readonly root?: string };
  /** AI-SDK `tool()` defs / MCP servers joined to the bounded render loop (§16b.3). The three
   *  sources (`plugin`/`capability`/`wired`) all join here (FR-012). */
  agenticTools?: CoreToolSet;
  /** The trajectory budget that bounds the loop, e.g. `isStepCount(N)` (§9.1, FR-013). */
  stopWhen?: StopCondition;
  /** Per-step context engineering callback (§16b.3, FR-011). Supplied via `providerOptions`. */
  prepareStep?: PrepareStep;
  /** The model FIELD for this turn (gateway provider/model), if the caller pinned one. */
  model?: ModelRef;
  planStep?: GenOpts["planStep"];
  /** Determinism seed (golden snapshots, §10 keys). */
  seed?: number;
  /** Soft cap on generated tokens (→ AI SDK `maxOutputTokens`). */
  maxTokens?: number;
  /** Cancellation (§ conformance C1 / A6). */
  signal?: AbortSignal;
  /** Whether the caller requested the streaming path. */
  stream: boolean;
  /** Active OTel trace to nest `agent.generate` under (FR-012). */
  trace?: TraceContext;
  /**
   * The assembled INSTRUCTION-LAYER preamble (041-agent-instructions; FR-007/FR-014). When present, the
   * Agent prepends `text` as the leading, clearly-delimited `<instructions>` block of its prompt — BEFORE
   * intent/skills/grounding — and stamps `contentHash` on the `agent.generate` span. Guidance about
   * WHO/HOW, distinct from the grounded `<data>` block (Principle 5). Surfaced from
   * `providerOptions.instructionPreamble`; ABSENT ⇒ the prompt is unchanged (zero-cost, FR-010).
   */
  instructionPreamble?: InstructionPreambleSlice;
  /** Adapter passthrough verbatim (kit version, data version, etc.). */
  providerOptions?: Readonly<Record<string, unknown>>;
}

/** The shape we read out of `GenOpts.providerOptions` (the runtime's per-turn binding). */
interface ProviderOptionsSlice {
  outputSchema?: StandardSchemaV1;
  grounding?: GroundedContext;
  tools?: ReadonlyArray<AgentTool>;
  tier?: 2 | 3;
  trace?: TraceContext;
  kitVersion?: string;
  dataVersion?: string;
  /** Per-step context engineering (§16b.3, FR-011) — a callback can't ride the typed GenOpts, so
   *  the runtime threads it through the opaque `providerOptions` passthrough (§75.3). */
  prepareStep?: PrepareStep;
  /**
   * Opt memory IN for the turn WITHOUT injecting a concrete `MemoryStore` (§16b.2, FR-007/008).
   * When `true`, the runner mounts the creds-free FS-backed {@link defaultMemoryStore} so memory
   * persists out of the box ("persists by default"); an explicit `GenOpts.memory` store always
   * wins over this flag. Absent/false keeps memory OFF (the FR-002 zero-cost baseline). A callback
   * can't ride the typed GenOpts, so the runtime threads this opt-in through the opaque passthrough.
   */
  memory?: boolean;
  /** Optional FS-default memory location knobs (on-disk `baseDir` / in-key `root`, §43) — used only
   *  when the default store is mounted (no injected store). Keeps the default CONFIGURABLE. */
  memoryDefaults?: { baseDir?: string; root?: string };
  /**
   * The assembled INSTRUCTION-LAYER preamble (041-agent-instructions; FR-007/FR-014) the runtime threads
   * onto the turn. The Agent prepends `text` as the leading `<instructions>` block and stamps
   * `contentHash` on the span. ABSENT/empty-text ⇒ the prompt is unchanged (zero-cost, FR-010).
   */
  instructionPreamble?: InstructionPreambleSlice;
}

function readSlice(opts?: GenOpts): ProviderOptionsSlice {
  return (opts?.providerOptions ?? {}) as ProviderOptionsSlice;
}

/** Pull the intent + grounding out of a structured prompt (a bare string prompt has neither). */
function readPrompt(p: Prompt): { intent: unknown; grounding?: GroundedContext } {
  if (typeof p === "string") return { intent: p };
  const grounding = p.grounding as GroundedContext | undefined;
  return grounding ? { intent: p.intent, grounding } : { intent: p.intent };
}

const EMPTY_GROUNDING: GroundedContext = { facts: [] };

/** The default synthesis tier when the runtime does not pin one (§72.1). */
const DEFAULT_TIER = 2 as const;

/**
 * Normalize the synthesis tier from the (untyped) provider-options slice to the valid `2 | 3` set.
 * An absent or out-of-range value defaults to {@link DEFAULT_TIER} so a malformed passthrough can
 * never produce an invalid tier on the span/turn (defense-in-depth; preserves the prior default).
 */
function normalizeTier(tier: unknown): 2 | 3 {
  return tier === 3 ? 3 : DEFAULT_TIER;
}

/** Coerce a grounding slice to a well-formed {@link GroundedContext} (an array of facts), or empty. */
function normalizeGrounding(g: GroundedContext | undefined): GroundedContext | undefined {
  if (!g) return undefined;
  return Array.isArray(g.facts) ? g : EMPTY_GROUNDING;
}

/**
 * Normalize the core `Prompt` + `GenOpts` into the internal {@link AgentTurn}. The kit
 * `outputSchema`, grounding, tools, tier and trace arrive via the structured prompt /
 * `providerOptions` passthrough; the model/seed/maxTokens/signal arrive on `GenOpts` directly.
 *
 * Throws when no `outputSchema` is available — the turn MUST end in a validated structured Output
 * (FR-004); without the kit schema there is nothing to validate against.
 */
export function toAgentTurn<TPlan = unknown>(
  p: Prompt,
  o: GenOpts | undefined,
  stream: boolean,
): AgentTurn<TPlan> {
  const slice = readSlice(o);
  const fromPrompt = readPrompt(p);
  const outputSchema = slice.outputSchema as StandardSchemaV1<unknown, TPlan> | undefined;
  if (!outputSchema) {
    throw new Error(
      "provider-ai-sdk: missing kit outputSchema (GenOpts.providerOptions.outputSchema) — the turn must end in a validated structured Output (FR-004/FR-013)",
    );
  }
  const grounding =
    normalizeGrounding(fromPrompt.grounding) ?? normalizeGrounding(slice.grounding) ?? EMPTY_GROUNDING;
  return {
    intent: fromPrompt.intent,
    grounding,
    outputSchema,
    tools: Array.isArray(slice.tools) ? slice.tools : [],
    tier: normalizeTier(slice.tier),
    ...(o?.model !== undefined ? { model: o.model } : {}),
    ...(o?.planStep && { planStep: o.planStep }),
    ...(o?.seed !== undefined ? { seed: o.seed } : {}),
    ...(o?.maxTokens !== undefined ? { maxTokens: o.maxTokens } : {}),
    ...(o?.signal !== undefined ? { signal: o.signal } : {}),
    stream,
    ...(slice.trace !== undefined ? { trace: slice.trace } : {}),
    // The 041 instruction-layer preamble (FR-014): surfaced from the passthrough when its text is
    // non-empty so the Agent prepends it as the leading <instructions> block. An absent/empty-text
    // preamble is treated as ABSENT (the prompt is unchanged) — the greenfield zero-cost case (FR-010).
    ...(slice.instructionPreamble && slice.instructionPreamble.text.trim().length > 0
      ? { instructionPreamble: slice.instructionPreamble }
      : {}),
    ...(o?.providerOptions !== undefined ? { providerOptions: o.providerOptions } : {}),
    // --- Agentic primitives (v2, 027) — surfaced from the extended GenOpts, all optional (FR-002).
    ...(o?.skills !== undefined ? { skills: o.skills } : {}),
    ...(o?.memory !== undefined ? { memory: o.memory } : {}),
    // Memory may also be opted-in WITHOUT an injected store via `providerOptions.memory === true`;
    // the runner then mounts the creds-free FS default so memory persists out of the box (§16b.2).
    ...(slice.memory === true ? { memoryEnabled: true } : {}),
    ...(slice.memoryDefaults !== undefined ? { memoryDefaults: slice.memoryDefaults } : {}),
    ...(o?.tools !== undefined ? { agenticTools: o.tools } : {}),
    ...(o?.stopWhen !== undefined ? { stopWhen: o.stopWhen } : {}),
    ...(slice.prepareStep !== undefined ? { prepareStep: slice.prepareStep } : {}),
  };
}

/** The `provider/model` string a turn pins, if any (purely for logging / cache-key composition). */
export function turnModelString(turn: AgentTurn): string | undefined {
  return turn.model !== undefined ? modelRefToString(turn.model) : undefined;
}
