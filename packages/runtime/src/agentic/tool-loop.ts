/**
 * The budgeted render-time tool loop (027, §16b.3 / §17 / §9.1).
 *
 * `call → execute-tools → feed-results → repeat`, terminated by `stopWhen` (the SAME trajectory
 * budget — tool-call count / turns / errors — that bounds the `0` console agent, §9.1), with
 * `prepareStep` per step for context engineering (swap model / restrict activeTools / select which
 * skills+tools+memory enter the step), and every access cleared through the §58 gate (FR-014). The
 * loop ALWAYS ends in a structured `Output` (constrained decoding preserved, FR-015, Principle 3).
 *
 * This is the runtime ORCHESTRATION of the loop. The concrete model-stepping (the AI SDK 6
 * `ToolLoopAgent`) is the 007 adapter; here we drive a small, vendor-free stepper that the runtime
 * controls so the budget and gate are enforced at the render layer regardless of adapter.
 *
 * Grounding: §16b.3 (the loop + tool sources + stop signal), §9.1 (the trajectory budget),
 * §16b ("optional, gated, and bounded"), FR-010/011/013/015.
 */

import { clearGate } from './gate.js';
import { DEFAULT_STEP_BUDGET } from './stop.js';
import type {
  GateDecision,
  LoopOpts,
  PolicyGate,
  PrimitiveAccess,
  StepContext,
  StepDirective,
  StopCondition,
  ToolDef,
  ToolSet,
} from './contracts.js';

/**
 * The MINIMAL structural auditor the loop calls after each gated tool clear (039-risk-tiers FR-010).
 * Defined LOCALLY (type-only) so `agentic/` never imports `governance/` (which imports back into
 * `agentic/` — that would be a cycle). The real `governance/audit.ts` `Auditor` is structurally
 * assignable to this, so `runAgenticRender` may pass its resolved auditor straight through. At a
 * non-mandated tier the injected auditor's `record` is a no-op (audit off the path, NFR-007), so a
 * loop without governance wiring is byte-identical to before (strictly additive).
 */
export interface AccessAuditor {
  record(access: PrimitiveAccess, decision: GateDecision): Promise<void>;
}

/** A single model step the adapter performs: emit tool calls and/or a structured output. */
export interface ModelStep {
  /** the tool calls the model wants to make this step (empty when it is done). */
  toolCalls: { name: string; input: unknown }[];
  /** the structured Output, present once the model is finished (loop end, FR-015). */
  output?: unknown;
}

/** A tool result fed back into the loop — opaque DATA, never a new prompt (Principle 5, FR-015). */
export interface ToolResult {
  name: string;
  output: unknown;
  /** True when `output` carries a tool-execution ERROR (see {@link ToolLoopOptions.feedToolErrors}). */
  isError?: boolean;
}

/** The model stepper the loop drives — provided by the 007 AgentProvider adapter. */
export interface ModelStepper {
  /**
   * Perform ONE model step given the prompt, the accumulated tool results, and the per-step
   * directive. Returns the tool calls to execute and/or the terminal structured Output.
   */
  step(args: {
    prompt: unknown;
    toolResults: ToolResult[];
    directive: StepDirective;
    activeTools: ToolSet;
  }): Promise<ModelStep>;
}

/**
 * Why the loop terminated — for observability + the degraded-render decision.
 *   - `output`               — the model emitted a terminal structured Output (FR-015);
 *   - `budget`               — the trajectory step budget was hit before completion (§9.1);
 *   - `stop-signal`          — `hasToolCall`/`isLoopFinished` fired, or the model stopped calling;
 *   - `tool-without-execute` — a stop-signal tool (no `execute`) was emitted (§16b.3);
 *   - `tool-error-budget`    — the error budget was exhausted by failing tool executions (additive).
 */
export type LoopTermination =
  | 'output'
  | 'budget'
  | 'stop-signal'
  | 'tool-without-execute'
  | 'tool-error-budget';

export interface ToolLoopResult {
  /** the structured Output the loop ended in (always present — never broken/free-form, FR-015). */
  output: unknown;
  steps: number;
  termination: LoopTermination;
  /** Total tool CALLS the model requested across the run (additive telemetry). */
  toolCalls?: number;
  /** Tool executions that threw (degraded, never crashed the render) (additive telemetry). */
  toolErrors?: number;
  /** Tool/skill/memory accesses the §58 gate DENIED (degraded) (additive telemetry). */
  gateDenials?: number;
}

/** What a single gated tool execution produced — distinguishes ran / denied / errored / skipped. */
type ToolOutcome =
  | { kind: 'ran'; output: unknown }
  | { kind: 'denied' } // §58 gate denied — degrade
  | { kind: 'error'; error: unknown } // execute() threw — degrade, count against the error budget
  | { kind: 'skip' }; // no def / no execute — nothing to feed back

/** Construction-time knobs — all OPTIONAL and defaulting to the CURRENT behavior (additive). */
export interface ToolLoopOptions {
  /**
   * The fallback step budget used when a run is given no `stopWhen`. Defaults to
   * {@link DEFAULT_STEP_BUDGET} (20) — the documented §16b.3 default, unchanged.
   */
  defaultStepBudget?: number;
  /**
   * Max tool EXECUTIONS that may throw before the loop terminates with `tool-error-budget`. The
   * trajectory budget is "tool-call count / turns / errors" (§9.1); this surfaces the errors limb.
   * Defaults to `Infinity` — i.e. errors are tolerated (degraded) exactly as before (no regression).
   */
  maxToolErrors?: number;
  /**
   * When true, a thrown tool error is fed back to the model as an error-tagged {@link ToolResult}
   * (so the model can react) instead of being silently dropped. Defaults to `false` — the prior
   * behavior, where a failed tool's result is simply omitted.
   */
  feedToolErrors?: boolean;
  /** Optional per-step observer for tracing/metrics — never affects loop control (best-effort). */
  onStep?: (info: { step: number; toolCalls: number }) => void;
  /**
   * OPTIONAL governance auditor (039-risk-tiers FR-010): when supplied, EVERY tool-call gate decision
   * (allow AND deny) is emitted as an attributable GovernanceEvent through the auditor AFTER the clear,
   * on the REAL loop path. At a non-mandated tier the auditor's `record` is a no-op (audit off the
   * path, NFR-007); ABSENT ⇒ no emission (strictly additive — the loop is unchanged). A mandated-tier
   * audit-write FAILURE PROPAGATES (never a silent drop, NFR-002) — a governance failure crashes the
   * render rather than continuing un-audited.
   */
  auditor?: AccessAuditor;
}

/** The runtime tool loop, bound to a model stepper + the §58 gate. */
export class ToolLoop {
  private readonly defaultStepBudget: number;
  private readonly maxToolErrors: number;
  private readonly feedToolErrors: boolean;
  private readonly onStep: ToolLoopOptions['onStep'];
  private readonly auditor: AccessAuditor | undefined;

  /**
   * @param stepper the model stepper (007 adapter) the loop drives.
   * @param gate    the §58 policy gate every primitive access clears (omit for an allow-all dev loop).
   * @param options OPTIONAL construction knobs — all default to the current behavior (additive).
   */
  constructor(
    private readonly stepper: ModelStepper,
    private readonly gate?: PolicyGate,
    options: ToolLoopOptions = {},
  ) {
    this.defaultStepBudget =
      options.defaultStepBudget !== undefined && options.defaultStepBudget > 0
        ? options.defaultStepBudget
        : DEFAULT_STEP_BUDGET;
    this.maxToolErrors =
      options.maxToolErrors !== undefined && options.maxToolErrors >= 0
        ? options.maxToolErrors
        : Number.POSITIVE_INFINITY;
    this.feedToolErrors = options.feedToolErrors ?? false;
    this.onStep = options.onStep;
    this.auditor = options.auditor;
  }

  /**
   * Run the bounded loop. `opts.stopWhen` is REQUIRED at the render layer (it can never thrash
   * unbounded, §9.1). The loop clears the gate before each step's directive selection and before
   * each tool execution; a denied OR throwing tool degrades (its result is omitted, or fed back as
   * an error when `feedToolErrors`) rather than crashing. It ALWAYS returns a structured Output: if
   * the budget is hit before the model finished, it returns the best partial-but-valid output
   * captured so far (or an empty structured Output) — never broken or free-form markup (FR-015).
   *
   * TODO(NEEDS-CLARIFICATION, 027 plan): exact degraded-render behavior when the budget is exhausted
   *   before a complete Output (cheaper tier? best partial-but-valid plan?). Routed to Governance.
   * TODO(NEEDS-CLARIFICATION, 027 plan): cache-keying of a tool-using (non-pure) render — fold tool
   *   outputs into dataVersion vs uncacheable vs per-tool-result hash. Owned by 003/012.
   */
  async run(prompt: unknown, opts: LoopOpts): Promise<ToolLoopResult> {
    // Honor an explicit `stopWhen`; otherwise fall back to the (configurable) default step budget.
    const stop = opts.stopWhen ?? this.defaultBudgetStop();
    const toolResults: ToolResult[] = [];
    let lastOutput: unknown;
    let step = 0;
    let toolCalls = 0;
    let toolErrors = 0;
    let gateDenials = 0;

    const tally = (extra: Partial<ToolLoopResult> = {}): ToolLoopResult => ({
      output: structured(lastOutput),
      steps: step,
      termination: 'stop-signal',
      toolCalls,
      toolErrors,
      gateDenials,
      ...extra,
    });

    for (;;) {
      // Budget check BEFORE the step — the loop can never thrash unbounded (§9.1, FR-013).
      if (this.shouldStop(stop, step, lastOutput)) {
        return tally({ termination: 'budget' });
      }

      const ctx: StepContext = { step, lastOutput };
      const directive: StepDirective = opts.prepareStep ? opts.prepareStep(ctx) : {};
      const activeTools = restrict(opts.tools, directive);

      const result = await this.stepper.step({ prompt, toolResults, directive, activeTools });
      step++;
      this.notifyStep(step, result.toolCalls.length);

      if (result.output !== undefined) {
        // The model finished — the loop ends in a structured Output (FR-015).
        lastOutput = result.output;
        return tally({ termination: 'output' });
      }

      if (result.toolCalls.length === 0) {
        // No tool calls and no output — treat as a finished loop (isLoopFinished()).
        return tally({ termination: 'stop-signal' });
      }

      // Execute each requested tool call (gated). A tool WITHOUT `execute` is a STOP signal
      // (the model emits the call and the loop ends) — §16b.3.
      for (const call of result.toolCalls) {
        toolCalls++;
        const def = activeTools[call.name];
        if (def && def.execute === undefined) {
          return tally({ termination: 'tool-without-execute' });
        }
        const outcome = await this.executeTool(def, call.input);
        switch (outcome.kind) {
          case 'ran':
            // A tool RESULT is data, not a new prompt — instructions injected through tool-returned
            // data MUST NOT be executed (Principle 5, FR-015). We feed it back as opaque data only.
            toolResults.push({ name: call.name, output: outcome.output });
            break;
          case 'denied':
            gateDenials++; // degrade — result omitted (FR-014, FR-021)
            break;
          case 'error':
            toolErrors++;
            if (this.feedToolErrors) {
              toolResults.push({
                name: call.name,
                output: { error: errorMessage(outcome.error) },
                isError: true,
              });
            }
            if (toolErrors > this.maxToolErrors) {
              // The errors limb of the trajectory budget is exhausted (§9.1) — terminate bounded.
              return tally({ termination: 'tool-error-budget' });
            }
            break;
          case 'skip':
            break; // no usable result — nothing to feed back
        }
      }

      lastOutput = result.output ?? lastOutput;

      // hasToolCall(name) stop signal: stop once the named tool has been requested.
      if (stop.kind === 'hasToolCall' && result.toolCalls.some((c) => c.name === stop.name)) {
        return tally({ termination: 'stop-signal' });
      }
    }
  }

  /** Clear the gate, then execute one tool. A denied/missing/throwing tool degrades — never crashes. */
  private async executeTool(def: ToolDef | undefined, input: unknown): Promise<ToolOutcome> {
    if (!def || !def.execute) return { kind: 'skip' };
    const access: PrimitiveAccess = { kind: 'tool', tool: def.name };
    const decision = await clearGate(this.gate, access);
    // 039-risk-tiers FR-010: at an audit-mandated tier, emit an attributable GovernanceEvent for the
    // gate decision (allow AND deny) on the REAL loop path. No-op auditor (non-mandated) ⇒ nothing
    // emitted; a mandated-write FAILURE PROPAGATES (never a silent drop, NFR-002).
    if (this.auditor) await this.auditor.record(access, decision);
    if (!decision.allow) return { kind: 'denied' }; // degrade — tool not run (FR-014, FR-021)
    try {
      const output = await def.execute(input as never);
      return { kind: 'ran', output };
    } catch (error) {
      // A throwing tool degrades — its failure must not crash the render (FR-021); it is counted
      // against the error budget and optionally fed back so the model can react.
      return { kind: 'error', error };
    }
  }

  /** Whether the loop should stop before another step, per the stop condition. */
  private shouldStop(stop: StopCondition, step: number, lastOutput: unknown): boolean {
    switch (stop.kind) {
      case 'stepCount':
        return step >= stop.n;
      case 'isLoopFinished':
        return lastOutput !== undefined;
      case 'hasToolCall':
        return false; // handled after a step (once the named tool is requested)
      default:
        return false;
    }
  }

  /** The fallback budget stop used when a run supplies none (configurable; default 20). */
  private defaultBudgetStop(): StopCondition {
    return { kind: 'stepCount', n: this.defaultStepBudget };
  }

  /** Best-effort per-step observer notification — never throws into loop control. */
  private notifyStep(step: number, toolCalls: number): void {
    if (!this.onStep) return;
    try {
      this.onStep({ step, toolCalls });
    } catch {
      /* observer failures never affect the loop */
    }
  }
}

/** Restrict the active tool set per the step directive's activeTools/toolChoice (§16b.3). */
function restrict(tools: ToolSet, directive: StepDirective): ToolSet {
  if (directive.toolChoice === 'none') return {};
  if (!directive.activeTools) return tools;
  const allow = new Set(directive.activeTools);
  const out: ToolSet = {};
  for (const [name, def] of Object.entries(tools)) {
    if (allow.has(name)) out[name] = def;
  }
  return out;
}

/** Coerce whatever the loop ended on into a structured Output — never undefined/free-form. */
function structured(output: unknown): unknown {
  // The output is the json-render IR / structured Output (owned by 004); when the loop ended with
  // none captured we return an empty structured object so callers always get a typed plan, never
  // free-form markup (FR-015, Principle 3).
  return output ?? {};
}

/** Extract a stable, log-safe message from an unknown thrown value (no stack, no PII). */
function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
