/**
 * Tool-calling — the AI-SDK `tool()` shape joined to the render-time tool loop.
 * @ever-zero/core · packages/core/src/agentic/tools.ts
 *
 * Feature 027-agentic-primitives (§16b.3, §40). A Tool is a function the model invokes during the
 * bounded loop. An AI-SDK `tool()` is `{ inputSchema, execute }` — the field is `inputSchema`
 * (renamed in v5 to match MCP). A tool WITHOUT `execute` is a STOP SIGNAL: the model emits the
 * call and the loop ends.
 *
 * Interface-only. The `inputSchema` is described against the validator-agnostic
 * {@link StandardSchema} layer — Zod/Valibot/ArkType each satisfy it structurally; the core
 * imports NO validator and NO AI SDK runtime. The loop that EXECUTES tools lives in the runner
 * (007-provider-ai-sdk `tool-loop.ts`).
 *
 * Tool semantics (Principles 3 & 5):
 *   - tool outputs flow INTO the structured `Output` (constrained decoding preserved), never
 *     free-form markup (FR-015);
 *   - a tool result is DATA, not a new prompt — the system MUST NOT execute instructions injected
 *     through tool-returned data (FR-014, Principle 5);
 *   - every tool call clears the §58 gate BEFORE execution (FR-014).
 *
 * MCP separation (FR-020): MCP-as-tools (a `source: 'plugin'` MCP server CONSUMED by the render
 * loop, here) is the only MCP direction this contract owns. MCP-as-output (`@ever-zero/mcp`, §64) is a
 * separate direction, owned by 009 — kept cleanly apart.
 *
 * GOVERNANCE DEFAULT (re-audit #9, locked): the MCP revision target is PINNED to the protocol
 * revision the installed `@modelcontextprotocol/sdk` advertises — `'2025-11-25'`
 * ({@link DEFAULT_MCP_PROTOCOL_REVISION}, the `LATEST_PROTOCOL_VERSION` of the `sdk@1.29.0` this
 * workspace installs). The pin is RESOLVED creds-free from disk by {@link resolveMcpProtocolRevision}
 * (no network, no `pnpm install`) and degrades to the documented default when the SDK is not locally
 * reachable. Configurable: a deployment overrides the revision (e.g. to the `2026-07-28` RC) without
 * forking this contract. This pin affects MCP HANDSHAKE negotiation only, never the {@link ToolDef}
 * shape below.
 */

import { createRequire } from "node:module";
import type { StandardSchema } from "../schema/standard-schema.js";

/**
 * Where a tool comes from — the three sources of §16b.3, each able to join the render loop
 * (FR-012):
 *   (a) `plugin`     — plugin-exported `tool()` defs or MCP servers (§40);
 *   (b) `capability` — the repo's declared capabilities surfaced as actions (§13.1);
 *   (c) `wired`      — the data sources and protocols already wired.
 */
export type ToolSource = "plugin" | "capability" | "wired";

/**
 * An AI-SDK tool definition: `{ name, inputSchema, execute? }`. A tool WITHOUT `execute` is a
 * STOP SIGNAL (the model emits the call and the loop ends) — distinguish with {@link isStopTool}.
 */
export interface ToolDef<I = unknown, O = unknown> {
  readonly name: string;
  readonly description?: string;
  /** The input schema — the field is `inputSchema` (AI SDK v5+, matches MCP). Validator-agnostic. */
  readonly inputSchema: StandardSchema<I>;
  /**
   * Run the tool. ABSENT `execute` = a stop signal (the model emits the call; the loop ends).
   * Results are DATA, not a prompt (FR-014, Principle 5).
   */
  execute?: (input: I) => Promise<O> | O;
  /** Where the tool came from (§16b.3) — for the catalog, the gate, and per-step selection. */
  readonly source: ToolSource;
}

/** The assembled set of tools available to one render (§16b.3). Keyed by tool name. */
export type ToolSet = Record<string, ToolDef>;

/**
 * A tool with NO `execute` is a stop signal — the model emits the call and the bounded loop ends
 * (§16b.3). Narrows so the runner can treat it as a terminator rather than a callable.
 */
export function isStopTool(
  tool: ToolDef,
): tool is ToolDef & { execute?: undefined } {
  return typeof tool.execute !== "function";
}

/**
 * The complement of {@link isStopTool}: a tool that HAS an `execute` is callable. Narrows so the
 * runner can invoke `tool.execute(...)` without a non-null assertion (the exact-complement guard
 * the loop wants on its callable branch).
 */
export function isExecutableTool(
  tool: ToolDef,
): tool is ToolDef & { execute: (input: unknown) => unknown } {
  return typeof tool.execute === "function";
}

/**
 * Structural guard that a value is a plausible {@link ToolDef} — a `name`, a Standard-Schema
 * `inputSchema` carrier, and a valid {@link ToolSource}. Lets a runner validate a tool arriving
 * from untyped plugin/config input before adding it to the {@link ToolSet}.
 */
export function isToolDef(value: unknown): value is ToolDef {
  if (typeof value !== "object" || value === null) return false;
  const t = value as { name?: unknown; inputSchema?: unknown; source?: unknown };
  return (
    typeof t.name === "string" &&
    typeof t.inputSchema === "object" &&
    t.inputSchema !== null &&
    (t.source === "plugin" || t.source === "capability" || t.source === "wired")
  );
}

/**
 * A contributed tool — the payload of `@ever-zero/plugin`'s `ToolPoint` (§32, §48 Table 23). Tools are
 * CONTRIBUTIONS (many accumulate, all run), not providers (one wins): FR-017. Contributed tools
 * join the RENDER Agent's tool loop (not only the console agent), selected per step by
 * `prepareStep`. The `ExtensionPoint<ToolContribution>` token is declared in `@ever-zero/plugin` (001),
 * which imports this payload type from `@ever-zero/core`.
 */
export interface ToolContribution {
  readonly tool: ToolDef;
}

// ---- MCP protocol revision target (LOCKED governance default) ---------------

/**
 * The LOCKED default MCP protocol revision (re-audit #9): `'2025-11-25'` — the
 * `LATEST_PROTOCOL_VERSION` advertised by the installed `@modelcontextprotocol/sdk@1.29.0`. The MCP
 * handshake (`source: 'plugin'` MCP servers consumed by the render loop, FR-020) negotiates against
 * this revision by default. Rationale: pinning to the SDK the workspace ACTUALLY installs keeps the
 * consumed-MCP handshake in lockstep with the resolver/transport the same SDK ships — instead of a
 * floating "latest" or an un-installed RC. Overridable per deployment (see {@link McpProtocolPin}).
 */
export const DEFAULT_MCP_PROTOCOL_REVISION = "2025-11-25";

/**
 * The unresolved-revision sentinel. When the SDK is not reachable on disk (it is a peer of the MCP
 * plugin, not of this contract package), {@link resolveMcpProtocolRevision} reports this so a caller
 * can distinguish a disk-resolved revision from the documented-default fallback — never a guess.
 */
export const UNRESOLVED_MCP_REVISION = "unresolved" as const;

const requireFromHere = createRequire(import.meta.url);

/**
 * Read the `LATEST_PROTOCOL_VERSION` the installed `@modelcontextprotocol/sdk` advertises, creds-free
 * — NO registry, NO network, NO `pnpm install`. Imports the SDK's `types` module from the locally
 * installed package and returns its `LATEST_PROTOCOL_VERSION` string; returns
 * {@link UNRESOLVED_MCP_REVISION} when the SDK is not locally reachable (the honest "not installed
 * here" answer, never a fabricated revision). Deterministic for a fixed install.
 *
 * The SDK is a dependency of the MCP plugin (`@ever-zero/plugin-proto-mcp`), not of `@ever-zero/core`, so this
 * resolver typically returns the sentinel when called FROM core and the real revision when the SDK is
 * hoisted into a reachable `node_modules` — exactly why {@link resolveMcpProtocolRevision} layers the
 * documented default on top.
 */
export function readSdkProtocolRevision(): string {
  try {
    // The SDK exposes the constant from its `types` entry; read it via the resolved module rather
    // than parsing files, so we honor the SDK's own export map.
    const types = requireFromHere("@modelcontextprotocol/sdk/types.js") as {
      LATEST_PROTOCOL_VERSION?: unknown;
    };
    const v = types.LATEST_PROTOCOL_VERSION;
    return typeof v === "string" && v.length > 0 ? v : UNRESOLVED_MCP_REVISION;
  } catch {
    return UNRESOLVED_MCP_REVISION;
  }
}

/** An explicit per-deployment override of the MCP protocol revision (the configurable seam). */
export interface McpProtocolPin {
  /** Pin the handshake to this exact revision (e.g. `'2026-07-28'` for the RC), bypassing resolution. */
  readonly revision: string;
}

/**
 * Resolve the MCP protocol revision the render loop's consumed-MCP handshake targets, under the
 * LOCKED governance rule. Precedence (all creds-free):
 *   1. an explicit {@link McpProtocolPin} override, if supplied (configurable seam);
 *   2. the `LATEST_PROTOCOL_VERSION` of the locally-installed SDK, if reachable
 *      ({@link readSdkProtocolRevision});
 *   3. the documented {@link DEFAULT_MCP_PROTOCOL_REVISION} (`'2025-11-25'`) otherwise.
 *
 * So a workspace that installs the SDK pins to exactly what that SDK speaks; a context where the SDK
 * is not hoisted still gets the documented default; and any deployment can override deliberately —
 * additive, never a hard-coded floating "latest".
 */
export function resolveMcpProtocolRevision(pin?: McpProtocolPin): string {
  if (pin?.revision) return pin.revision;
  const fromDisk = readSdkProtocolRevision();
  return fromDisk === UNRESOLVED_MCP_REVISION ? DEFAULT_MCP_PROTOCOL_REVISION : fromDisk;
}
