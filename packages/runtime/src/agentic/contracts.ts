/**
 * Agentic-primitives contracts — Skills, Memory, Tools + the budgeted tool loop (027, §16b).
 *
 * AUTHORITATIVE SHAPE: docs/specs/027-agentic-primitives/contracts/agentic-primitives.ts. Those types
 * belong in `@ever-zero/core` (the `GenOpts` extension is owned by 002/027's core change) and the
 * runner that EXECUTES the loop belongs in `@ever-zero/provider-ai-sdk` (007). The RUNTIME's job is to
 * make these primitives available to the Agent AT RENDER (assemble the agentic `GenOpts`, run a
 * budgeted loop around the resolved AgentProvider, clear the §58 gate on every access). Until
 * `@ever-zero/core` publishes the agentic contract, the runtime mirrors it STRUCTURALLY here — the same
 * M0 seam pattern as `providers.ts` and `placement/contracts.ts`.
 *
 * DIVERGENCE: `@ever-zero/core` NOW exports these agentic names
 *   (`SkillRef`, `MemoryStore`, `ToolDef`, `ToolSet`, `StopCondition`, `PrepareStep`, …), but with
 *   diverged shapes — `readonly` modifiers, the `PolicyGate`→`PolicyGateHook` rename, a different
 *   `ModelRef`, a superset `LoopOpts`. The runtime re-exports its OWN shapes as public API via
 *   `agentic/index.ts`, so a naive `export type { … } from "@ever-zero/core"` collapse would ALTER the
 *   runtime's exported type signatures — NOT the behavior-neutral drop-in the original M0 note
 *   assumed. Reconciling them (making core's agentic contract the canonical-rich source) is the same
 *   deliberate design call as the capability contracts; it needs a contract-alignment pass, not a mechanical
 *   collapse. Until then the runtime keeps its own mirror.
 *
 * Every tool call / skill activation / memory access clears the §58 policy-before-execution gate;
 * tool/skill outputs flow into the same structured Output (constrained decoding preserved, P3);
 * grounding stays a SEPARATE contract (§16, E.3) — it is NOT reachable through these fields.
 */

import type { StandardSchema } from '@ever-zero/core';

// ---------------------------------------------------------------------------
// (1) Skills — SKILL.md, three-level progressive disclosure (§16b.1)
// ---------------------------------------------------------------------------

/** The SKILL.md YAML front-matter — Anthropic's open Agent-Skills format (§16b.1). */
export interface SkillManifest {
  /** REQUIRED. ≤ 64 chars; lowercase, digits, hyphens — i.e. /^[a-z0-9-]{1,64}$/. */
  name: string;
  /** REQUIRED. non-empty; ≤ 1024 chars. The level-1 disclosure that decides activation. */
  description: string;
}

/** metadata → body → bundled (Discovery → Activation → Execution). */
export type DisclosureLevel = 1 | 2 | 3;

export interface BundledResource {
  path: string; // relative to the skill folder
  kind: 'script' | 'reference' | 'template';
  /** Read/execute on demand (level 3) — NEVER loaded into the model context up front (§16b.1).
   *  Executing a script clears the §58 gate (FR-014). */
  open(): Promise<Uint8Array>;
}

export interface SkillBody {
  instructions: string; // the Markdown body (disclosure level 2, loaded only on a match)
  bundled?: BundledResource[]; // disclosure level 3
}

/** What GenOpts.skills carries. At level 1 only `manifest` (name+description) is loaded. */
export interface SkillRef {
  /** stable id — the folder name under .ever/skills/, e.g. "query-postgres". */
  id: string;
  manifest: SkillManifest; // disclosure level 1 — the only thing in the prompt by default
  /** Lazy: load the full SKILL.md body (level 2) only when a request matches (§16b.1, FR-005). */
  loadBody(): Promise<SkillBody>;
}

// ---------------------------------------------------------------------------
// (2) Memory — model-driven .ever/memory/ via the Anthropic memory-tool interface (§16b.2)
// ---------------------------------------------------------------------------

/**
 * The memory-tool interface the model drives: create/read/update/delete files under a /memory path
 * that persists across sessions. Ever Zero owns where the bytes live — backed by an unstorage driver
 * (FS / Redis / KV), so the same memory persists across runtimes (§16b.2, FR-007/FR-008). Distinct
 * from state.json, journal/, AND grounding (FR-009).
 */
export interface MemoryStore {
  read(path: string): Promise<string | null>;
  write(path: string, contents: string): Promise<void>;
  update(path: string, contents: string): Promise<void>;
  delete(path: string): Promise<void>;
  list(prefix?: string): Promise<string[]>;
}

export interface MemoryBackend {
  /** unstorage driver name; the same memory persists across runtimes (§16b.2, §43). */
  driver: 'fs' | 'redis' | 'kv' | (string & {});
  root: string; // ".ever/memory/"
}

// ---------------------------------------------------------------------------
// (3) Tool-calling — a budgeted render-time loop (§16b.3, §17, §9.1)
// ---------------------------------------------------------------------------

/** Where a tool comes from — the three sources of §16b.3. */
export type ToolSource =
  | 'plugin' // (a) plugin-exported tool() defs or MCP servers (§40)
  | 'capability' // (b) the repo's declared capabilities surfaced as actions (§13.1)
  | 'wired'; // (c) the data sources and protocols already wired

/** An AI-SDK tool: { inputSchema, execute }. The field is `inputSchema` (v5+, matches MCP).
 *  A tool WITHOUT `execute` is a stop signal (the model emits the call; the loop ends). */
export interface ToolDef<I = unknown, O = unknown> {
  name: string;
  description?: string;
  inputSchema: StandardSchema<I>;
  execute?: (input: I) => Promise<O> | O;
  source: ToolSource;
}

export type ToolSet = Record<string, ToolDef>;

/** Loop terminator (§16b.3). Default stepCountIs(20). Caps the trajectory budget (§9.1). */
export type StopCondition =
  | { kind: 'stepCount'; n: number } // stepCountIs(N) — tool-call count / turns / errors budget
  | { kind: 'hasToolCall'; name: string } // hasToolCall(name)
  | { kind: 'isLoopFinished' }; // isLoopFinished()

export interface StepContext {
  step: number;
  lastOutput?: unknown;
}

/** Per-step context engineering — runs BEFORE each step, under the §58 gate (§16b.3). */
export interface StepDirective {
  model?: ModelRef; // swap the model for this step
  activeTools?: string[]; // restrict the active tool set
  toolChoice?: 'auto' | 'none' | { tool: string };
  skills?: SkillRef[]; // which skills enter this step
  memory?: MemoryStore; // whether/which memory this step may touch
}

export type PrepareStep = (ctx: StepContext) => StepDirective;

export interface LoopOpts {
  tools: ToolSet;
  /** REQUIRED at the render layer so the loop can never thrash unbounded (§9.1, FR-013). */
  stopWhen: StopCondition;
  prepareStep?: PrepareStep;
}

/** A model identity (owned by 002/007); mirrored here as the swappable field. */
export interface ModelRef {
  id: string;
  version: string;
}

// ---------------------------------------------------------------------------
// The policy-before-execution gate hook (§58) — every primitive access clears it (FR-014/FR-021)
// ---------------------------------------------------------------------------

export type PrimitiveAccess =
  | { kind: 'tool'; tool: string }
  | { kind: 'skill'; skill: string; level: DisclosureLevel }
  | { kind: 'memory'; op: 'read' | 'write' | 'update' | 'delete'; path: string };

export interface GateDecision {
  allow: boolean;
  /** when denied, the render degrades (proceeds without the capability) and this is attributable. */
  reason?: string;
}

/** Implemented by 016-policy-gate; this contract only requires that it be CALLED before access. */
export interface PolicyGate {
  check(access: PrimitiveAccess): Promise<GateDecision>;
}

// ---------------------------------------------------------------------------
// The GenOpts agentic extension (E.3 Listing 12) — FR-016
// ---------------------------------------------------------------------------

/** The four agentic fields GenOpts gains (the base GenOpts is owned by @ever-zero/core, 002). */
export interface AgenticGenOpts {
  skills?: SkillRef[]; // SKILL.md folders, progressive disclosure (§16b.1)
  memory?: MemoryStore; // .ever/memory/ via the memory-tool interface (§16b.2)
  tools?: ToolSet; // AI-SDK tool() defs / MCP servers, joined to the loop (§16b.3)
  stopWhen?: StopCondition; // trajectory budget, e.g. stepCountIs(N) (§9.1)
}
