/**
 * Render-time assembly of the agentic primitives (027, §16b, E.3 Listing 12).
 *
 * "make skills/memory/tools available to the Agent at render; a budgeted tool loop." This module is
 * the runtime's entry point: it assembles the agentic `GenOpts` fields (skills/memory/tools/
 * stopWhen) from the contributions + the request, then runs the budgeted tool loop around the
 * resolved AgentProvider — every access cleared through the §58 gate, grounding kept a SEPARATE
 * contract (it is NOT one of these fields), and the result always a structured Output (FR-015).
 *
 * The primitives are OPTIONAL: a pure deterministic template-fill render passes none of them and
 * the loop is never entered (zero cost when off, FR-002). Skills/Tools are CONTRIBUTIONS (many
 * accumulate, all available — §32, FR-017); the model is a swappable provider.
 *
 * Grounding: §16b (the three primitives + the render contract), §9.1 (budget), E.3 Listing 12
 * (the GenOpts extension), FR-002/010/011/013/015/016/017.
 */

import { ToolLoop, type ModelStepper, type ToolLoopOptions, type ToolLoopResult } from './tool-loop.js';
import { disclosureMetadata } from './skills.js';
import { resolveStopCondition } from './stop.js';
import type {
  AgenticGenOpts,
  MemoryStore,
  PolicyGate,
  PrepareStep,
  SkillRef,
  StopCondition,
  ToolDef,
  ToolSet,
} from './contracts.js';
// 039-risk-tiers: the runtime governance engine — APPLIES the boot-resolved posture over the EXISTING
// controls on the REAL agentic-render path (SELECTS-and-TIGHTENS, never forks). `governance/` imports
// back into `agentic/` (gate.js), so this is a benign runtime cycle — every symbol below is CALLED at
// render time, never at module init, so ESM resolves it safely. Type-only `GovernancePosture`/`AuditSink`
// keep the seam contract in @ever-zero/core (IO-free).
import { applyPosture } from '../governance/apply-posture.js';
import { createAuditor, type Auditor } from '../governance/audit.js';
import { enforceToolScope, type ScopedAgent } from '../governance/tool-scope.js';
import type { AuditSink, GovernancePosture } from '@ever-zero/core/governance';

/** The agentic capabilities available to a render — assembled from contributions + the request. */
export interface AgenticContributions {
  /** Skills contributed (accumulate, all available; §32, FR-017). Level-1 metadata only in prompt. */
  skills?: SkillRef[];
  /** Tools contributed from the three sources (plugin / capability / wired; §16b.3, FR-012/017). */
  tools?: ToolSet;
  /** The §16b.2 memory store (unstorage-backed). */
  memory?: MemoryStore;
  /** The §58 gate every primitive access clears. */
  gate?: PolicyGate;
}

/** Per-render knobs read from the route / output-mode (declarative; the budget is REQUIRED). */
export interface AgenticRenderConfig {
  /** the trajectory budget — defaults to stepCountIs(20) if the route declares none (FR-013). */
  stopWhen?: StopCondition;
  /** per-step context engineering (swap model / restrict tools / select skills+memory) (§16b.3). */
  prepareStep?: PrepareStep;
  /** whether the agentic primitives are enabled at all for this render (FR-002 — optional). */
  enabled?: boolean;
}

/**
 * Build the agentic `GenOpts` extension for one render from the contributions + config. All four
 * fields are optional — a render with no contributions and no config produces an empty object
 * (zero cost when off, FR-002). Tools are filtered to those whose source is a real contribution.
 */
export function assembleAgenticGenOpts(
  contributions: AgenticContributions,
  config: AgenticRenderConfig = {},
): AgenticGenOpts {
  if (config.enabled === false) return {};

  const opts: AgenticGenOpts = {};
  if (contributions.skills && contributions.skills.length > 0) opts.skills = contributions.skills;
  if (contributions.memory) opts.memory = contributions.memory;
  if (contributions.tools && Object.keys(contributions.tools).length > 0) opts.tools = contributions.tools;
  // The render layer ALWAYS sets a stopWhen when tools are present so the loop is bounded (FR-013).
  if (opts.tools) opts.stopWhen = resolveStopCondition(config.stopWhen);
  return opts;
}

/** Whether a render actually needs the bounded loop (tools present) vs a pure tree emit (FR-002). */
export function needsToolLoop(opts: AgenticGenOpts): boolean {
  return !!opts.tools && Object.keys(opts.tools).length > 0;
}

/**
 * Run an agentic render: assemble the GenOpts, and if tools are present, drive the budgeted tool
 * loop around the given model stepper (the 007 AgentProvider adapter). Returns the structured
 * Output + loop telemetry. When no tools are present the caller renders normally (no loop) — this
 * function returns `undefined` so the caller knows to take the plain path (FR-002).
 *
 * The skill level-1 metadata is prepended to the prompt context only (the body loads on activation,
 * §16b.1); grounding is NOT assembled here — it stays a separate GroundingProvider contract (FR-003).
 */
/**
 * The boot-resolved governance wiring the runtime threads onto the REAL agentic-render path
 * (039-risk-tiers). ABSENT ⇒ the un-governed loop (the existing behavior — strictly additive). When
 * present the {@link runAgenticRender} entry APPLIES the posture over the EXISTING controls:
 *   - the gate is wrapped with the tier disposition (deny-by-default at `critical`, FR-013);
 *   - a mandated-tier {@link Auditor} emits a GovernanceEvent for every tool clear (allow AND deny),
 *     on the real loop path (FR-010) — fail-closed on a missing mandated sink (NFR-002);
 *   - the requested tool set is narrowed to the agent's declared scope when
 *     `posture.toolScopeEnforced` (least privilege at `high`/`critical`, FR-011).
 */
export interface AgenticGovernance {
  /** The posture the kernel resolved ONCE at boot (`ResolvedRuntime.posture`). */
  posture: GovernancePosture;
  /** The swappable audit destination — REQUIRED at a mandated tier (`high`/`critical`), else fail-closed. */
  auditSink?: AuditSink;
  /** The agent/sub-agent whose declared `tools` bound the least-privilege scope (FR-011). Optional. */
  scopedAgent?: ScopedAgent;
  /** The acting principal recorded on every GovernanceEvent (defaults to the auditor default `"agent"`). */
  actor?: string;
}

export async function runAgenticRender(args: {
  prompt: unknown;
  stepper: ModelStepper;
  contributions: AgenticContributions;
  config?: AgenticRenderConfig;
  /**
   * OPTIONAL loop-construction knobs (error budget, default step budget, error feedback, per-step
   * observer) forwarded to the {@link ToolLoop}. Defaults to the current behavior (additive).
   */
  loopOptions?: ToolLoopOptions;
  /**
   * OPTIONAL boot-resolved governance (039-risk-tiers): apply the resolved posture over the EXISTING
   * gate/tool-scope/audit controls on the REAL loop path. ABSENT ⇒ the un-governed loop (additive).
   */
  governance?: AgenticGovernance;
}): Promise<ToolLoopResult | undefined> {
  const opts = assembleAgenticGenOpts(args.contributions, args.config);

  // 039-risk-tiers: apply the boot-resolved posture over the EXISTING controls BEFORE the loop is
  // built. `applyPosture` wraps the contributed gate with the tier disposition (deny-by-default at
  // `critical`, FR-013); `enforceToolScope` narrows the tool set to the agent's declared scope at an
  // enforced tier (least privilege, FR-011); `createAuditor` builds the mandated-tier emitter (FR-010,
  // fail-closed on a missing mandated sink, NFR-002). ABSENT ⇒ no change (the un-governed loop).
  let gate: PolicyGate | undefined = args.contributions.gate;
  let auditor: Auditor | undefined;
  if (args.governance) {
    const applied = applyPosture(args.governance.posture, { ...(gate ? { gate } : {}) });
    gate = applied.gate;
    auditor = createAuditor(args.governance.posture, {
      ...(args.governance.auditSink ? { sink: args.governance.auditSink } : {}),
      ...(args.governance.actor ? { actor: args.governance.actor } : {}),
    });
    // Least-privilege tool scope (FR-011): at an enforced tier narrow the assembled tools to ONLY the
    // agent's declared set so an out-of-scope tool is never registered/reachable for the loop.
    if (applied.toolScopeEnforced && args.governance.scopedAgent && opts.tools) {
      const inScope = new Set(
        enforceToolScope(args.governance.posture, args.governance.scopedAgent, Object.keys(opts.tools)),
      );
      const scopedTools: ToolSet = {};
      for (const [name, def] of Object.entries(opts.tools)) {
        if (inScope.has(name)) scopedTools[name] = def;
      }
      opts.tools = scopedTools;
      // Re-derive stopWhen: when scoping removed EVERY tool the loop is no longer needed, and an empty
      // tools set must not carry a stop condition (mirrors assembleAgenticGenOpts' tools-present rule).
      if (Object.keys(scopedTools).length === 0) delete opts.tools;
    }
  }

  if (!needsToolLoop(opts)) return undefined; // no loop — the caller renders the plain tree (FR-002)

  // Prepend the level-1 skill disclosure (name + description only — §16b.1) to the prompt context.
  const skillMeta = opts.skills ? disclosureMetadata(opts.skills) : '';
  const promptWithSkills = skillMeta
    ? { prompt: args.prompt, skills: skillMeta }
    : args.prompt;

  const loop = new ToolLoop(args.stepper, gate, {
    ...(args.loopOptions ?? {}),
    // Thread the mandated-tier auditor onto the loop so EVERY tool clear emits a GovernanceEvent on the
    // REAL path (FR-010). A non-mandated (or absent) auditor is a no-op — strictly additive.
    ...(auditor ? { auditor } : {}),
  });
  return loop.run(promptWithSkills, {
    tools: opts.tools as ToolSet,
    stopWhen: resolveStopCondition(opts.stopWhen),
    ...(args.config?.prepareStep ? { prepareStep: args.config.prepareStep } : {}),
  });
}

/** The three canonical tool sources, in declaration order (§16b.3, FR-012). */
const TOOL_SOURCES = ['plugin', 'capability', 'wired'] as const satisfies readonly ToolDef['source'][];

/**
 * Group contributed tools by their source — for the "three sources" assertion (§16b.3, FR-012).
 * Defensive: a tool whose `source` is not one of the three canonical values is skipped (never
 * crashes on a malformed tool arriving from untyped plugin/config input).
 */
export function toolsBySource(tools: ToolSet): Record<ToolDef['source'], ToolDef[]> {
  const out: Record<ToolDef['source'], ToolDef[]> = { plugin: [], capability: [], wired: [] };
  for (const def of Object.values(tools)) {
    const bucket = out[def.source];
    if (bucket) bucket.push(def);
  }
  return out;
}

/** True iff every tool in the set carries one of the three canonical sources (§16b.3, FR-012). */
export function allToolsHaveKnownSource(tools: ToolSet): boolean {
  const known = new Set<string>(TOOL_SOURCES);
  return Object.values(tools).every((def) => known.has(def.source));
}
