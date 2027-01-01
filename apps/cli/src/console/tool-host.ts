/**
 * console/tool-host — mounts contributed tools (AI-SDK `tool()` defs or MCP servers) from the
 * kernel, enforces the ONE permission gate + the PreToolUse hook path, AND executes the guarded
 * tool through that gate (§40, FR-016, FR-020, NFR-004/-006).
 *
 * This is the ONLY path a plugin/MCP tool — or an MCP prompt, or a sub-agent's tool call — reaches
 * the agent; nothing is statically imported. Every primitive (plan, sub-agents, MCP prompts,
 * profiles) routes through this guard: it WIDENS what the console can do, never what it may BYPASS
 * (NFR-004, §70.4). A contributed `edit`/`build`/`deploy` tool under a blocking mode — or a
 * PreToolUse `deny`/`ask`/`defer` — is stopped HERE, before execution; on a `deny`/`ask`/`defer`
 * the tool's `invoke` is NEVER called. Only after the gate clears (and with the possibly
 * hook-modified input) does the host run `tool.invoke`, then asserts any produced RepoEdit is
 * not-code before surfacing it (Principle 1). The gate widens DOING, never BYPASS: a code-shaped
 * edit is rejected here even when the mode/hook path allowed the call.
 */

import type { ConsoleTool, ToolContext, RepoEdit, AllowRule } from "./contracts.js";
import type { ConsoleHook } from "./contracts-v2.js";
import { FiveModeGate } from "./permission/modes.js";
import type { PermissionGateOptions } from "./permission.js";
import { resolvePreToolUse } from "./hooks/decision.js";

/** Why a guarded call did not produce a result (mirrors {@link GuardedResult} `ok: false`). */
export type GuardStopReason =
  | "denied" // the mode/allow-rules/hook said no (read-only write, `deny`, post-edit `deny`).
  | "undeclared-capability" // least-privilege: the tool's KIND was not in its own `capabilities`.
  | "ask" // the gate/hook wants explicit confirmation before this write (`prompt`/`ask`/`confirm`).
  | "defer"; // a PreToolUse hook deferred the decision to the user.

export type GuardedResult =
  | { ok: true; edit?: RepoEdit; result?: unknown }
  | { ok: false; reason: GuardStopReason };

/** A tool invocation that produced a `RepoEdit` returns it under this key so the host can assert
 *  not-code before surfacing it; a tool may instead return an opaque read result. */
function extractEdit(result: unknown): RepoEdit | undefined {
  if (result !== null && typeof result === "object" && "edit" in result) {
    const candidate = (result as { edit?: unknown }).edit;
    if (
      candidate !== null &&
      typeof candidate === "object" &&
      "path" in candidate &&
      "target" in candidate &&
      "diff" in candidate
    ) {
      return candidate as RepoEdit;
    }
  }
  return undefined;
}

/** Options for constructing a {@link ToolHost} (all default to the current behavior). */
export interface ToolHostOptions {
  /** Capture pre-write state after approval. Commit it only if the matching edit succeeds. */
  readonly prepareEdit?: (
    tool: ConsoleTool, edit: RepoEdit, ctx: ToolContext,
  ) => ((applied: RepoEdit) => void | Promise<void>) | undefined;
  /**
   * Configuration forwarded to the underlying five-mode gate (e.g. a broader code-extension set).
   * Defaults to the historical gate behavior.
   */
  readonly gate?: PermissionGateOptions;
  /**
   * When true, a write/build/deploy tool whose KIND is not present in its own declared
   * `capabilities` is stopped with `undeclared-capability` BEFORE the gate runs — a least-privilege
   * check (§31). Defaults to `false` to preserve the current behavior (capabilities are advisory);
   * a host that wants strict least-privilege opts in.
   */
  readonly enforceCapabilities?: boolean;
}

export class ToolHost {
  private readonly tools = new Map<string, ConsoleTool>();
  private readonly gate: FiveModeGate;
  /** PreToolUse hooks registered for this session (over the existing kernel bus, NFR-005). */
  private readonly hooks: ConsoleHook[] = [];
  /** Standing allow-rules the user granted for this repo (FR-008). */
  private allowRules: ReadonlyArray<AllowRule> = [];
  private readonly enforceCapabilities: boolean;
  private readonly prepareEdit: ToolHostOptions["prepareEdit"];

  constructor(options: ToolHostOptions = {}) {
    this.prepareEdit = options.prepareEdit;
    this.gate = new FiveModeGate(options.gate ?? {});
    this.enforceCapabilities = options.enforceCapabilities ?? false;
  }

  /** Register a contributed tool (called by the kernel at runtime, §40). */
  mount(tool: ConsoleTool): void {
    this.tools.set(tool.name, tool);
  }

  /** Whether a tool of the given name is mounted. */
  has(name: string): boolean {
    return this.tools.has(name);
  }

  /** Look up a mounted tool by name, or `undefined`. */
  get(name: string): ConsoleTool | undefined {
    return this.tools.get(name);
  }

  /** Register a PreToolUse (or other) console hook so it gates tool calls (FR-019/-020). */
  addHook(hook: ConsoleHook): void {
    this.hooks.push(hook);
  }

  /** Set the standing allow-rules consulted by the gate (persist per repo, FR-008). */
  setAllowRules(rules: ReadonlyArray<AllowRule>): void {
    this.allowRules = rules;
  }

  /** The standing allow-rules currently consulted by the gate. */
  getAllowRules(): ReadonlyArray<AllowRule> {
    return this.allowRules;
  }

  /** The full tool set handed to the agent for a turn. */
  toolset(): ReadonlyArray<ConsoleTool> {
    return [...this.tools.values()];
  }

  /**
   * Wrap a tool's invocation in the PreToolUse hook path + the one permission gate. A write tool
   * under a blocking mode — or a hook `deny`/`ask`/`defer` — is stopped here, before execution
   * (NFR-004/-006, FR-020). A contributed tool / MCP prompt / sub-agent can NOT bypass this.
   */
  guard(tool: ConsoleTool, ctx: ToolContext): (args: unknown) => Promise<GuardedResult> {
    return async (args: unknown): Promise<GuardedResult> => {
      // The (possibly hook-modified) input the tool ultimately executes with. A PreToolUse hook may
      // rewrite it BEFORE execution (FR-020); read tools pass it through unchanged.
      let effectiveInput: unknown = args;
      let prepared: RepoEdit | undefined;

      // Read tools always run (subject to capability checks); write/build/deploy clear the gate +
      // the PreToolUse hooks BEFORE any execution.
      if (tool.kind !== "read") {
        // Optional least-privilege check: a write/build/deploy tool must DECLARE the matching
        // capability before it may run (§31). Off by default to preserve historical behavior.
        if (this.enforceCapabilities && !tool.capabilities.includes(tool.kind)) {
          return { ok: false, reason: "undeclared-capability" };
        }
        // The edit the gate evaluates BEFORE execution. When the tool can PREVIEW the concrete edit
        // it intends, the gate sees the REAL target/path — so a standing allow-rule and `prompt`-mode
        // confirmation apply to the actual write (FR-008), and a code-shaped path is rejected BEFORE
        // any side effect runs (Principle 1). A tool that does not implement `previewEdit` (or returns
        // `undefined`) keeps the historical synthetic probe edit — existing tools are unaffected.
        const previewed = tool.previewEdit?.(args, ctx);
        const gateEdit: RepoEdit =
          previewed ?? { path: `(${tool.name})`, target: "content", diff: "" };
        const outcome = resolvePreToolUse({
          hooks: this.hooks,
          ctx: { event: "PreToolUse", tool: tool.name, input: args },
          mode: ctx.mode,
          edit: gateEdit,
          allowRules: this.allowRules,
        });
        if (!outcome.proceed) {
          const reason: GuardStopReason =
            outcome.decision === "ask"
              ? "ask"
              : outcome.decision === "defer"
                ? "defer"
                : "denied";
          return { ok: false, reason };
        }
        // The gate cleared: a PreToolUse hook may have rewritten the input; execute with THAT.
        effectiveInput = outcome.input;
        if (previewed && tool.kind === "edit") {
          // A hook may change the content but cannot transfer approval to a different file.
          const effective = this.hooks.length ? tool.previewEdit?.(effectiveInput, ctx) : previewed;
          if (effective?.path !== previewed.path || effective.target !== previewed.target ||
              (tool.name === "create-page" && effective.diff !== previewed.diff)) {
            return { ok: false, reason: "denied" };
          }
          prepared = effective;
        }
      }

      // Gate + hooks cleared (or read tool) → EXECUTE the tool's `invoke` with the effective input.
      // This is the ONLY place a contributed tool runs; it can never reach here on a deny/ask/defer.
      const applied = prepared && this.prepareEdit?.(tool, prepared, ctx);
      const result = await tool.invoke(effectiveInput, ctx);

      // For a write/build/deploy tool, the produced RepoEdit (if any) must be asserted not-code
      // before it is surfaced for application (Principle 1) — a tool that emits a `.tsx` is rejected
      // HERE even though it cleared the mode/hook gate, because the gate widens DOING, not BYPASS.
      const edit = extractEdit(result);
      if (edit !== undefined) {
        this.gate.assertNotCode(edit); // throws on a code-shaped edit (caught by the turn loop).
        // Re-gate against the ACTUALLY produced edit at the mode level: a tool whose previewed edit
        // differed from what it emitted (or that emitted an edit at all) must still clear the active
        // mode + allow-rules for the REAL path — so `prompt` confirmation / a `deny` apply to what
        // the tool actually wrote, not just to a pre-declared preview. `allow`/`confirm`/`deny` map
        // to ok / `ask` / `denied`; the gate widens DOING, never BYPASS (NFR-004).
        const postDecision = this.gate.evaluate({
          mode: ctx.mode,
          edit,
          allowRules: this.allowRules,
        });
        if (postDecision === "deny") return { ok: false, reason: "denied" };
        if (postDecision === "confirm") return { ok: false, reason: "ask" };
        if (prepared?.path === edit.path && prepared.target === edit.target) await applied?.(edit);
        return { ok: true, edit, result };
      }
      return { ok: true, result };
    };
  }

  /** Expose the gate for direct not-code assertions on a produced edit (Principle 1). */
  assertNotCode(edit: RepoEdit): void {
    this.gate.assertNotCode(edit);
  }
}
