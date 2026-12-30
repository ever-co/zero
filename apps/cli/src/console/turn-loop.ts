/**
 * console/turn-loop — the streaming-first turn driver (§39, FR-002).
 *
 * One turn: prompt → context → stream → tool calls → results → re-render. The loop drives the
 * RESOLVED `AgentProvider` only (Principle 2/8) — the console owns UX, scheduling, and the
 * permission gate, never generation. Read-only tools parallelize; edits/builds serialize (FR-007).
 *
 * The console is "just another rendering target for the same model that serves the site" (§24.5):
 * it consumes `AgentProvider.stream`, the SAME seam the runtime uses.
 */

import type { AgentProvider, ToolSet, ToolDef, StopCondition, StandardSchema, Output } from "@ever-zero/core";
import { resolveStopCondition } from "@ever-zero/core";
import type { UserInput, TranscriptEntry, ToolContext, ConsoleTool, RepoEdit } from "./contracts.js";
import type { ToolHost } from "./tool-host.js";
import {
  deltaToText,
  projectOutputText,
  readUsageFromOutput,
  estimateTokens,
  type TurnUsage,
} from "./output-projection.js";

/**
 * The vendor-free kit Output schema the turn is validated against (FR-004/FR-013). The real
 * `@ever-zero/provider-ai-sdk` adapter REQUIRES this on `GenOpts.providerOptions.outputSchema` and THROWS
 * ("missing kit outputSchema") when it is absent — every turn MUST end in a validated structured
 * Output. The console's job is to THREAD a resolved kit schema into the turn so a real adapter (and
 * the deterministic offline provider) can complete a turn instead of throwing (§75.3).
 *
 * The default below is a permissive Standard Schema (it accepts any structured plan), so the offline
 * provider's issue-driven synthesis converges immediately on the empty candidate. A caller that has
 * resolved the active kit's concrete Output schema supplies it via {@link TurnOptions.outputSchema}
 * (e.g. `0 dev`/`0 build` once the render kit is bound) to get full structural validation.
 */
export const DEFAULT_KIT_OUTPUT_SCHEMA: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "ever-cli",
    // Accepts any structured plan — the schema the turn is validated against. A kit-specific schema
    // (passed via TurnOptions) replaces this when the active render kit is resolved.
    validate: (value: unknown) => ({ value }),
  },
};

export interface TurnResult {
  /** the agent's streamed text (the projected Output→text, NOT raw JSON patches — §39, FR-003). */
  text: string;
  /** transcript entries produced this turn (append-only). */
  entries: TranscriptEntry[];
  /** whether a final Output was reached. */
  finalReached: boolean;
  /**
   * True when the turn could not run because NO agent/model was provisioned: the loop degraded to a
   * clear, non-crashing system notice instead of generating (Principle 8). `false` for every turn
   * that actually drove a resolved agent. Optional so existing readers are unaffected (additive).
   */
  readonly degraded?: boolean;
  /**
   * The turn's REAL token/cost usage (NFR-007): the adapter's `usage.totalTokens` when it reports one
   * (provider-ai-sdk `agent.ts` `#finish`), else a deterministic token ESTIMATE over the projected
   * turn text — never a raw char-count of opaque JSON. The footer reflects this per turn. Optional so
   * existing readers are unaffected (additive); absent on a degraded (no-agent) turn.
   */
  readonly usage?: TurnUsage;
}

/**
 * The clear, vendor-free notice surfaced when a turn is asked to run with NO resolved agent. Shared
 * so the launch seed line, the degrade transcript entry, and `submit` all read identically.
 */
export const NO_AGENT_NOTICE =
  "No model resolved — run `0 add <provider>` to teach this site (Principle 8).";

/**
 * The pending write a gate `ask` surfaced for confirmation: the tool that needs approval plus the
 * concrete edit the gate evaluated (so the confirm UI can describe the real target/path and grant a
 * precise standing allow-rule on approval, FR-008). This is the payload the live turn path hands the
 * `<Confirm/>` line via {@link ConfirmGate}.
 */
export interface ConfirmRequest {
  /** The name of the write/build/deploy tool whose gated call returned `ask`. */
  readonly tool: string;
  /** The concrete edit the gate evaluated (the tool's `previewEdit`, or the synthetic probe edit). */
  readonly edit: RepoEdit;
}

/**
 * Bridge a gate `ask` (prompt mode) to a y/n confirmation: when a live turn's gated tool call returns
 * `ask`, the turn loop calls this with the {@link ConfirmRequest} and AWAITS the user's decision.
 * Resolving `true` means the user approved — the implementation is expected to have granted a standing
 * allow-rule for the edit on the host (so the re-run clears the gate, FR-008); `false` means denied (the
 * turn loop then feeds the existing typed gate error to the agent loop). Without a `ConfirmGate` wired,
 * an `ask` keeps the historical behavior (the gated `execute` throws straight away — back-compat).
 */
export type ConfirmGate = (request: ConfirmRequest) => Promise<boolean>;

/** Optional wiring so a turn hands the console's GATED toolset to the agent (FR-016, §16b.3). */
export interface TurnOptions {
  /** Append each committed entry once, including the user input before the provider starts. */
  readonly onEntry?: (entry: Readonly<TranscriptEntry>) => void;
  /** Latest plan copy or tool name for the live step. Never includes tool arguments or results. */
  readonly onLiveStep?: (text: string) => void;
  /** The host whose guard() each contributed tool is wrapped by before the agent may run it. */
  readonly host?: ToolHost;
  /** The active permission/session context the host gates against. */
  readonly toolCtx?: ToolContext;
  /**
   * OPTIONAL bridge for a gate `ask` (prompt mode, FR-006/-008): when a gated tool call returns `ask`,
   * the turn loop surfaces this confirm gate (the live path wires it to the Ink `<Confirm/>` line) and,
   * on approval, RE-RUNS the guarded call — which now clears because the confirm granted a standing
   * allow-rule for the edit. Without it, an `ask` keeps the historical behavior (the gated `execute`
   * throws immediately). Additive: existing programmatic callers are unaffected when omitted.
   */
  readonly confirmGate?: ConfirmGate;
  /**
   * The trajectory budget the bounded tool loop runs under (§9.1). Defaults to the core
   * `defaultStopCondition` (`stepCountIs(20)`) when omitted — the exact current behavior. A caller
   * with a stricter budget (e.g. a `LoopBudget.toolCallCeiling`) may supply a tighter cap.
   */
  readonly stopWhen?: StopCondition;
  /**
   * The kit Output schema this turn is validated against (FR-004/FR-013), threaded to the adapter on
   * `GenOpts.providerOptions.outputSchema`. A real adapter (and the deterministic offline provider)
   * REQUIRES it — without it `@ever-zero/provider-ai-sdk`'s `toAgentTurn` THROWS "missing kit outputSchema".
   * Defaults to {@link DEFAULT_KIT_OUTPUT_SCHEMA} (a permissive schema) so a turn always carries one;
   * a caller that has resolved the active kit's concrete schema passes it here for full validation.
   */
  readonly outputSchema?: StandardSchema<unknown>;
}

/**
 * The concrete edit the host's gate evaluates for a tool call — the tool's `previewEdit` when it can
 * declare the real target/path it intends, else the synthetic probe edit the host falls back to. Kept
 * in lock-step with `ToolHost.guard` so the {@link ConfirmRequest} surfaced on an `ask` describes the
 * SAME edit the gate stopped on (and so an approval grants a precise allow-rule for it, FR-008).
 */
function gateEditFor(tool: ConsoleTool, input: unknown, ctx: ToolContext): RepoEdit {
  const previewed = tool.previewEdit?.(input, ctx);
  return previewed ?? { path: `(${tool.name})`, target: "content", diff: "" };
}

/**
 * Project the console's mounted `ConsoleTool`s into the AI-SDK `ToolSet` the agent's bounded loop
 * consumes — but with each tool's `execute` wrapped by the host's permission gate (FR-016/-020,
 * NFR-004). The agent can therefore only ever run a tool THROUGH the gate: a denied/asked/deferred
 * call rejects before the tool's `invoke` runs, so the loop can never bypass the one model.
 *
 * When a {@link ConfirmGate} is supplied, a gate `ask` (prompt mode) is BRIDGED to a y/n confirmation
 * instead of throwing outright: the gate surfaces the awaited write, and on approval the guarded call
 * is RE-RUN (now cleared by the standing allow-rule the confirm granted) so the tool actually executes
 * (FR-006/-008). Omitting the gate preserves the historical throw-on-`ask` behavior (back-compat).
 */
export function gatedToolSet(host: ToolHost, ctx: ToolContext, confirmGate?: ConfirmGate): ToolSet {
  const set: Record<string, ToolDef> = {};
  // Providers can schedule sibling calls concurrently. Writes share one confirmation
  // line and must finish in order, even after a rejected call (FR-007).
  let writes = Promise.resolve();
  for (const tool of host.toolset()) {
    const def = consoleToolToGatedToolDef(tool, host, ctx, confirmGate);
    const execute = def.execute;
    if (tool.kind === "read" || !execute) {
      set[tool.name] = def;
      continue;
    }
    set[tool.name] = {
      ...def,
      execute(input: unknown) {
        const next = writes.then(() => execute(input));
        writes = next.then(() => {}, () => {});
        return next;
      },
    };
  }
  return set;
}

/** Wrap one `ConsoleTool` as an AI-SDK `ToolDef` whose `execute` routes through `host.guard`. */
function consoleToolToGatedToolDef(
  tool: ConsoleTool,
  host: ToolHost,
  ctx: ToolContext,
  confirmGate?: ConfirmGate,
): ToolDef {
  const guarded = host.guard(tool, ctx);
  return {
    name: tool.name,
    source: "plugin",
    ...(tool.description !== undefined ? { description: tool.description } : {}),
    inputSchema: tool.inputSchema as ToolDef["inputSchema"],
    async execute(input: unknown): Promise<unknown> {
      let out = await guarded(input);
      // ASK→CONFIRM BRIDGE (FR-006/-008): a gate `ask` (prompt mode, no standing rule) surfaces the
      // Confirm UI when a gate is wired. On approval the confirm granted a standing allow-rule for the
      // edit, so RE-RUNNING the same guarded call now clears the gate and the tool actually runs — the
      // inline "approve a gated write" UX, in a REAL agent turn. On denial (or with no gate) the
      // existing typed gate error is fed back to the loop (never a silent bypass).
      if (!out.ok && out.reason === "ask" && confirmGate !== undefined) {
        const approved = await confirmGate({ tool: tool.name, edit: gateEditFor(tool, input, ctx) });
        if (approved) {
          out = await guarded(input);
        }
      }
      if (!out.ok) {
        // A gate stop surfaces as a tool error the loop feeds back — never a silent bypass.
        throw new Error(`tool "${tool.name}" was ${out.reason} by the permission gate (NFR-004).`);
      }
      // The produced edit (asserted not-code by the host) flows back into the loop's structured
      // Output; a read tool returns its opaque result.
      return out.edit ?? out.result ?? null;
    },
  };
}

/** One tool call in a batch the scheduler orders: the mounted tool + the input it runs with. */
export interface ScheduledCall<T extends { readonly kind: ConsoleTool["kind"] } = ConsoleTool> {
  readonly tool: T;
  readonly input: unknown;
}

/**
 * The deterministic parallel-reads / serial-edits policy the console OWNS at the gate boundary
 * (FR-007, AC-7) — a pure function, independent of where the mid-stream `call → exec → feed` loop
 * lives (that stays the 007 adapter's by design). Given a batch of tool calls issued in one
 * step, it runs every `kind: "read"` call CONCURRENTLY (reads have no ordering constraint and should
 * not block each other) while running every `edit`/`build`/`deploy` call STRICTLY SEQUENTIALLY in the
 * order it was declared (a write must observe the repo state the prior write left — and two writes
 * must never interleave their effects). The returned array preserves the INPUT order so a caller can
 * correlate each result with its call, regardless of when it actually ran.
 *
 * `runOne(call, index)` performs a single call (e.g. through the gated `execute`); the scheduler only
 * decides the CONCURRENCY, never how a call executes. A rejection from a read surfaces at the final
 * `await` (reads are awaited together); a rejection from a serial write stops the chain at that point
 * (subsequent writes do not run — the standard "halt on a failed edit" semantics) and rejects.
 */
export async function scheduleToolCalls<T extends { readonly kind: ConsoleTool["kind"] }>(
  calls: ReadonlyArray<ScheduledCall<T>>,
  runOne: (call: ScheduledCall<T>, index: number) => Promise<unknown>,
): Promise<unknown[]> {
  const results = new Array<unknown>(calls.length);

  // READS: fire each immediately (no await yet) so they overlap — true parallelism. Each settles into
  // its own slot. We collect the promises to await once at the end.
  const readPromises: Promise<void>[] = [];
  for (let i = 0; i < calls.length; i++) {
    const call = calls[i]!;
    if (call.tool.kind === "read") {
      const idx = i;
      readPromises.push(
        Promise.resolve(runOne(call, idx)).then((r) => {
          results[idx] = r;
        }),
      );
    }
  }

  // EDITS / BUILDS / DEPLOYS: run strictly sequentially in declared order — each awaits the previous,
  // so two writes never interleave and each sees the prior write's effect (serial edits, FR-007).
  for (let i = 0; i < calls.length; i++) {
    const call = calls[i]!;
    if (call.tool.kind !== "read") {
      results[i] = await runOne(call, i);
    }
  }

  // Now await the parallel reads (a read rejection propagates here). The serial writes already settled
  // above; the reads ran concurrently alongside them. Results are in INPUT order.
  await Promise.all(readPromises);
  return results;
}

/**
 * Schedule a batch of GATED tool calls through the host's permission gate with the parallel-reads /
 * serial-edits policy (FR-007 + FR-016/NFR-004 together). Each call runs through the SAME gated
 * `execute` a single agent tool-call takes — so every call still clears the one permission model (a
 * denied/asked write rejects before its `invoke` runs) — but the BATCH is ordered by
 * {@link scheduleToolCalls}: reads concurrently, writes serially in order. This is the console-owned
 * scheduler a caller (e.g. a console-driven multi-edit apply) uses; the adapter's stream loop is
 * unchanged (the console schedules the calls it forwards; the adapter still owns the stream).
 */
export async function scheduleGatedToolCalls(
  host: ToolHost,
  ctx: ToolContext,
  calls: ReadonlyArray<ScheduledCall>,
  confirmGate?: ConfirmGate,
): Promise<unknown[]> {
  // Build one gated `execute` per call's tool (reusing the SAME wrapping a turn's toolset uses), then
  // let the scheduler decide the concurrency. Memoize per tool name so repeated calls to one tool
  // share a single guarded closure (the guard is stateless per call, so this is purely an allocation
  // saving).
  const guarded = new Map<string, ToolDef>();
  const execFor = (tool: ConsoleTool): ToolDef => {
    let def = guarded.get(tool.name);
    if (def === undefined) {
      def = consoleToolToGatedToolDef(tool, host, ctx, confirmGate);
      guarded.set(tool.name, def);
    }
    return def;
  };
  return scheduleToolCalls(calls, async (call) => {
    const def = execFor(call.tool);
    return def.execute ? def.execute(call.input) : null;
  });
}

/**
 * Run one streaming turn through the resolved AgentProvider. Assembles the streamed deltas into a
 * transcript and signals when the single `final` is reached. When a `ToolHost` + `ToolContext` are
 * supplied, the console's mounted tools are handed to the agent as a GATED `ToolSet` (each tool's
 * `execute` routed through `host.guard`), bounded by the §9.1 trajectory budget — so the bounded
 * tool loop the adapter runs can only ever reach a tool THROUGH the one permission model
 * (FR-016/-020, NFR-004; §16b.3). When a {@link TurnOptions.confirmGate} is wired, a gated tool that
 * the gate `ask`s on (prompt mode, FR-006/-008) surfaces the Confirm UI and, on the user's approval,
 * RE-RUNS the now-cleared call — the inline approve-a-gated-write UX inside a REAL turn.
 *
 * Tool execution stays in the adapter behind AgentProvider.stream. A tool-call event
 * reports progress only. Executing it again here would repeat the action.
 */
export async function runTurn(
  agent: AgentProvider | null,
  sessionId: string,
  input: UserInput,
  opts: TurnOptions = {},
): Promise<TurnResult> {
  const turnId = `turn-${Date.now()}`;
  const at = new Date().toISOString();
  const userText = input.kind === "prompt" ? input.text : `/${input.name} ${input.args}`;
  const entries: TranscriptEntry[] = [];
  function append(entry: TranscriptEntry): void {
    entries.push(entry);
    opts.onEntry?.(entry);
  }
  append({ turnId, role: "user", content: userText, at });

  // DEGRADE, never crash: with no resolved agent the console surfaces a clear, vendor-free notice as
  // a system transcript entry — the turn produces no generation, but the loop does not throw (the
  // model vendor appears nowhere; Principle 8). Every console primitive + permission mode is kept.
  if (agent === null) {
    append({ turnId, role: "system", content: NO_AGENT_NOTICE, at: new Date().toISOString() });
    return { text: "", entries, finalReached: false, degraded: true };
  }

  let text = "";
  let finalReached = false;
  const prompt = input.kind === "prompt" ? input.text : `${input.name} ${input.args}`;

  // THREAD the resolved kit Output schema into the turn (FR-004/FR-013). A real adapter — and the
  // deterministic offline provider — REQUIRES `providerOptions.outputSchema`; without it
  // `@ever-zero/provider-ai-sdk`'s `toAgentTurn` THROWS "missing kit outputSchema". The console resolves a
  // schema for EVERY turn (default permissive, or a kit-specific one a caller pins) so a real-adapter
  // turn completes instead of throwing — the model contract stays vendor/tier-free (§75.3).
  const outputSchema = opts.outputSchema ?? DEFAULT_KIT_OUTPUT_SCHEMA;
  const providerOptions: Readonly<Record<string, unknown>> = { outputSchema };

  // Hand the console's GATED toolset + the trajectory budget to the agent when wired (§16b.3).
  // Without a host this is a pure deterministic template-fill turn (no tools, FR-002) — but it STILL
  // carries the kit schema so a real adapter can validate the Output. The budget defaults to the core
  // `defaultStopCondition` (`stepCountIs(20)`) unless a caller supplies one.
  const genOpts =
    opts.host && opts.toolCtx
      ? {
          providerOptions,
          tools: gatedToolSet(opts.host, opts.toolCtx, opts.confirmGate),
          stopWhen: resolveStopCondition(opts.stopWhen),
        }
      : { providerOptions };

  // Assemble the streamed deltas into READABLE agent text via the real Output→text projector (NOT a
  // raw JSON dump of the opaque patches). Partials contribute streamed copy / tool-call lines; the
  // terminal `final` carries the complete Output whose projected plan copy is the authoritative text.
  const partials: string[] = [];
  let finalOutput: Output | null = null;
  for await (const delta of agent.stream(prompt, genOpts)) {
    if (delta.kind === "final") {
      finalReached = true;
      finalOutput = delta.output;
      break;
    }
    if (delta.kind === "tool-call") {
      opts.onLiveStep?.("Running " + delta.name);
      continue;
    }
    const fragment = deltaToText(delta);
    if (fragment.length === 0) continue;
    partials.push(fragment);
    const patch = delta.patch;
    if (patch !== null && typeof patch === "object" && "partialPlan" in patch) {
      opts.onLiveStep?.(fragment);
    }
  }

  // Prefer the FINAL Output's projected copy as the agent text (the complete plan); fall back to the
  // assembled partial fragments when the stream ended without a final (aborted-style).
  text = finalOutput !== null ? projectOutputText(finalOutput) : partials.join("\n");

  // REAL usage (NFR-007): the adapter's `usage.totalTokens` when it reports one (provider-ai-sdk
  // `#finish`), else a deterministic token estimate over the projected text — never a char-count.
  const reported = finalOutput !== null ? readUsageFromOutput(finalOutput) : undefined;
  const usage: TurnUsage = reported ?? { totalTokens: estimateTokens(text) };

  append({ turnId, role: "agent", content: text, at: new Date().toISOString() });
  return { text, entries, finalReached, degraded: false, usage };
}
