/**
 * Contract: the render-time agentic primitives — Skills, Memory, Tools.
 *
 * Feature 027-agentic-primitives. Authoritative TS shape of the three optional, gated
 * capabilities the render Agent gains (§16b), the `GenOpts` extension that exposes them
 * (E.3 Listing 12), and the bounded tool loop (§16b.3, §17, §9.1). Every access clears
 * the §58 policy-before-execution gate; tool/skill outputs flow into the same structured Output
 * (constrained decoding preserved, Principle 3); grounding stays a SEPARATE contract (§16, E.3).
 *
 * This file is the design contract. The base interfaces (AgentProvider, GroundingProvider,
 * GenOpts, Output) are owned by @ever-zero/core (002-core-contracts); this feature EXTENDS GenOpts.
 * The runner that executes the loop lives in packages/plugins/provider-ai-sdk (007). The gate
 * implementation lives in 016-policy-gate. No vendor is baked into this contract.
 *
 * AS-SHIPPED HOMES (docs-only reconciliation; the shapes below are realized verbatim):
 *   - GenOpts extension + AgentProvider .... packages/core/src/agent/agent-provider.ts
 *     (the four agentic fields are added in place; this file's `AgenticGenOpts` is the delta.)
 *   - Skills / Memory / Tools / Loop ........ packages/core/src/agentic/{skills,memory,tools,loop}.ts
 *   - The gate hook ......................... packages/core/src/agentic/gate.ts
 *     (the as-shipped interface is named `PolicyGateHook`; the `PolicyGate` below is the same shape.)
 *   - GroundingProvider (separate seam) ..... packages/core/src/grounding/grounding-provider.ts
 *   - SkillPoint / ToolPoint ................ packages/plugin/src/points.ts
 *     (contribution item types imported from the vendor-free mirror packages/plugin/src/agentic.ts;
 *      a documented TODO(M0) would re-point them at @ever-zero/core — structurally identical either way.)
 *   - The two catalogs + `0 add` install .... packages/plugins/catalog/src/{skills-catalog,extension-catalog,install}.ts
 *     (real ranked TS data + a typed lookup/ranking API, not YAML index files; package @ever-zero/catalog.)
 *   - Package-name resolver (FR-029) ........ packages/plugins/catalog/src/resolve.ts
 *     (resolveCatalogPackage & friends — the curated short-name -> REAL @ever-zero/* package map the CLI's
 *      `0 add`/`0 remove` consult; creds-free DATA only; qualified refs pass through, unknowns -> undefined.)
 *
 * The shipped @ever-zero/core ALSO exports additive, optional helpers around these shapes (FR-022 – FR-026):
 * validateSkillManifest / isValidSkillName / SKILL_NAME_PATTERN; MemoryOp / MEMORY_ROLE;
 * isStopTool / isExecutableTool / isToolDef; stepCountIs / hasToolCall / isLoopFinished /
 * defaultStopCondition / resolveStopCondition; ALLOW / deny / ALLOW_ALL_GATE. @ever-zero/plugin adds the
 * authoring helpers defineSkill / defineTool / AgenticGenOpts (FR-027). None changes the shapes here.
 */

import type { ExtensionPoint } from '../../001-plugin-kernel/contracts/plugin-surface';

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

export type DisclosureLevel = 1 | 2 | 3; // metadata -> body -> bundled (Discovery->Activation->Execution)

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
 * The memory-tool interface the model drives: create/read/update/delete files under a /memory
 * path that persists across sessions. Ever Zero owns where the bytes live — backed by an unstorage
 * driver (FS / Redis / KV), so the same memory persists across runtimes (§16b.2, FR-007/FR-008).
 * Distinct from state.json, journal/, AND grounding (FR-009).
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

/** The AI SDK 6 ToolLoopAgent shape: call -> execute-tools -> feed-results -> repeat (§16b.3). */
export interface ToolLoop {
  /** Runs the bounded loop; ALWAYS ends in a structured Output (constrained decoding, FR-015). */
  run(prompt: Prompt, opts: LoopOpts): Promise<Output>;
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

/** Implemented by 016-policy-gate; this contract only requires that it be CALLED before access.
 *  As shipped this interface is named `PolicyGateHook` (packages/core/src/agentic/gate.ts) — same
 *  shape. The shipped module also exports the helpers `ALLOW` (frozen allow), `deny(reason)`
 *  (attributable deny), `isAllowed(decision)`, and a test/conformance-only `ALLOW_ALL_GATE`. */
export interface PolicyGate {
  check(access: PrimitiveAccess): Promise<GateDecision>;
}

// ---------------------------------------------------------------------------
// The GenOpts extension + AgentProvider (E.3 Listing 12) — FR-016
// ---------------------------------------------------------------------------

/** The four agentic fields GenOpts gains. The base GenOpts is owned by @ever-zero/core (002). */
export interface AgenticGenOpts {
  skills?: SkillRef[]; // SKILL.md folders, progressive disclosure (§16b.1)
  memory?: MemoryStore; // .ever/memory/ via the memory-tool interface (§16b.2)
  tools?: ToolSet; // AI-SDK tool() defs / MCP servers, joined to the loop (§16b.3)
  stopWhen?: StopCondition; // trajectory budget, e.g. stepCountIs(N) (§9.1)
}

/** The render contract grows ONE step; render() may run a bounded loop, not only emit a tree. */
export interface AgentProvider {
  // render() may run a bounded tool loop, not only emit a tree (§16b).
  generate(p: Prompt, o?: GenOpts & AgenticGenOpts): Promise<Output>;
  stream(p: Prompt, o?: GenOpts & AgenticGenOpts): AsyncIterable<Delta>;
}

/** Grounding stays a SEPARATE contract — RAG/embeddings are NOT folded in (FR-003, §16, E.3). */
export interface GroundingProvider {
  retrieve(query: string, filters?: Json): Promise<SourceRef[]>;
  embed?(text: string): Promise<Vector>;
}

// ---------------------------------------------------------------------------
// Binding: Skills/Tools as contributions (§32, §48 Table 23) — FR-017
// ---------------------------------------------------------------------------

export interface SkillContribution {
  skill: SkillRef;
}
export interface ToolContribution {
  tool: ToolDef;
}

/** New extension points in @ever-zero/plugin — Skills/Tools are contributions ("what else?", §32). */
export declare const SkillPoint: ExtensionPoint<SkillContribution>;
export declare const ToolPoint: ExtensionPoint<ToolContribution>;

// ---------------------------------------------------------------------------
// Ambient types owned by @ever-zero/core / the renderer (placeholders for the contract only).
// ---------------------------------------------------------------------------
export interface Prompt {}
export interface Output {} // the structured UI plan / json-render IR (constrained decoding)
export interface Delta {}
export interface GenOpts {} // base, owned by @ever-zero/core (002)
export interface ModelRef {}
export interface Json {}
export interface SourceRef {}
export interface Vector {}
export interface StandardSchema<T> {
  readonly _type?: T;
}
