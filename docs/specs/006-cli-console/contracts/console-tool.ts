/**
 * Contract: the console tool surface an extension contributes.
 * Feature 006-cli-console · grounded in design doc §40 ("New console tools — an extension
 * exports AI-SDK tool() definitions (or an MCP server, so tools can be written in any
 * language) that join the agent's tool set, gated by the permission system") and FR-016 /
 * NFR-006.
 *
 * A contributed tool joins the agent's tool set through the kernel's typed lifecycle, is
 * granted ONLY the capabilities it declares (least privilege, §31/§33), and passes the SAME
 * permission gate as a built-in tool. It can NOT request a write the active mode blocks.
 */

import type { PermissionMode, RepoEdit } from './console-session';

/** A tool's kind drives scheduling: reads parallelize, edits/builds/deploys serialize (FR-007). */
export type ConsoleToolKind = 'read' | 'edit' | 'build' | 'deploy';

/** Provenance of a tool — built-in, an AI-SDK tool() from a plugin, or an MCP server. */
export type ConsoleToolSource = 'builtin' | 'plugin' | 'mcp';

export interface ToolContext {
  readonly sessionId: string;
  readonly mode: PermissionMode | "plan";
  readonly repoRoot: string;
  /** Check copy against the current user's teaching without handing a tool the full prompt. */
  readonly isPromptExcerpt?: (text: string) => boolean;
}

/**
 * A console tool. The `invoke` shape mirrors an AI-SDK `tool()` so a plugin's exported tools
 * drop straight into the ToolLoopAgent (§39). MCP-server tools are adapted to this shape.
 */
export interface ConsoleTool<Args = unknown, Result = unknown> {
  readonly name: string;
  readonly source: ConsoleToolSource;
  readonly kind: ConsoleToolKind;
  /** Least-privilege capabilities declared in the plugin manifest `needs` (§31). */
  readonly capabilities: ReadonlyArray<string>;
  /** Standard-Schema (Zod) for the args (Appendix L.2/L.3). */
  readonly inputSchema: unknown;
  /**
   * OPTIONAL (shipped, FR-037): the concrete `RepoEdit` this write/build/deploy tool INTENDS for the
   * given args — declared up-front so the one permission gate evaluates the REAL target/path BEFORE
   * any side effect runs (a standing allow-rule + `prompt`-mode confirmation apply to the actual
   * write; a code-shaped path is rejected before `invoke`). Returning `undefined` — or not
   * implementing it — keeps the host's historical synthetic probe edit, so existing tools are
   * unaffected (additive; default = current behavior).
   */
  previewEdit?(args: Args, ctx: ToolContext): RepoEdit | undefined;
  invoke(args: Args, ctx: ToolContext): Promise<Result>;
}

/**
 * The host that mounts contributed tools and enforces the gate.
 * This is the ONLY path a plugin/MCP tool reaches the agent; nothing is statically imported.
 */
/**
 * ALIGNMENT (added after the shipped console; additive). The shipped `ToolHost`
 * (`apps/cli/src/console/tool-host.ts`) implements this contract and extends it additively:
 * `guard` also runs the `PreToolUse` hook decision path (returning `ask`/`defer` in addition to
 * `denied`/`undeclared-capability`), executes the cleared tool's `invoke` with the
 * possibly-hook-modified input, and asserts any produced `RepoEdit` is not-code BEFORE surfacing it.
 * An opt-in `ToolHostOptions.enforceCapabilities` makes the least-privilege capability check a hard
 * stop (off by default to preserve advisory capabilities — FR-035). Every v2 primitive (sub-agent,
 * MCP prompt, profile) routes through THIS guard — it widens DOING, never BYPASS (NFR-013).
 */
export interface ToolHost {
  /** Register a contributed tool (called by the kernel at runtime, §40). */
  mount(tool: ConsoleTool): void;

  /** The full tool set handed to the ToolLoopAgent for a turn. */
  toolset(): ReadonlyArray<ConsoleTool>;

  /**
   * Wrap a tool's invocation in the permission gate + the `PreToolUse` hook path, AND EXECUTE the
   * cleared tool (shipped, FR-036 — `guard` is no longer gate-only). An `edit`/`build`/`deploy` tool
   * under a mode that blocks it — or a hook `deny`/`ask`/`defer` — is stopped HERE, before execution:
   * a contributed tool can NOT bypass the mode (NFR-006, NFR-004, spec "elevated capability" edge
   * case), and on a stop the tool's `invoke` is NEVER called. Only after the gate clears does the host
   * run `tool.invoke` with the (possibly hook-modified) input, then assert any produced `RepoEdit` is
   * not-code AND re-gate it for the REAL path before surfacing it (Principle 1). A read tool returns
   * an opaque `result`.
   *
   * Shipped reasons (`GuardStopReason`): `'denied' | 'undeclared-capability' | 'ask' | 'defer'` — the
   * `ask`/`defer` reasons mirror a `PreToolUse` hook (or `prompt`-mode confirm) gating the write. The
   * `ask`/`defer` reasons + the `result` field are additive over the original `denied`/
   * `undeclared-capability`/`edit` shape (no removal).
   */
  guard(
    tool: ConsoleTool,
    ctx: ToolContext,
  ): (args: unknown) => Promise<
    | { ok: true; edit?: RepoEdit; result?: unknown }
    | { ok: false; reason: 'denied' | 'undeclared-capability' | 'ask' | 'defer' }
  >;
}
