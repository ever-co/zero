/**
 * @ever-zero/proto-mcp — normalize an incoming MCP `tools/call` to the SAME typed `Intent` a human
 * request resolves to (FR-010). THE highest-risk unit in the feature: if the MCP call and the human
 * GET normalize to *almost* the same intent, the cache stops warming across audiences and the
 * bi-modal proof fails (NFR-004, FR-010, FR-018). Encodings differ (JSON-RPC params vs. query
 * string); the `Intent` MUST NOT (§42 p. 106, Edge Case).
 *
 * MUST reject args that fail the tool's `input` schema before mapping (FR-013).
 *
 * Spec: FR-005, FR-010, FR-013.
 */

import { validate } from "@ever-zero/core";
import type { Intent, McpSurface, McpTool } from "./types.js";

/** Raised when a `tools/call` cannot be mapped (unknown tool or invalid args). */
export class McpCallError extends Error {
  constructor(
    message: string,
    readonly code: "unknown_tool" | "invalid_args",
    readonly issues?: readonly { message: string; path?: readonly PropertyKey[] }[],
  ) {
    super(message);
    this.name = "McpCallError";
  }
}

/** Locate the tool by name in the generated surface. */
export function findTool(surface: McpSurface, toolName: string): McpTool | undefined {
  return surface.tools.find((t) => t.name === toolName);
}

/**
 * Recursively canonicalise an arbitrary JSON-ish value so that two structurally-equal values with
 * different property INSERTION order serialise identically. Object keys are sorted at EVERY depth;
 * arrays preserve order (order is semantically meaningful in a list) but their elements are
 * canonicalised. Primitives pass through. This is the deep counterpart that makes a nested filter
 * (e.g. `{ range: { max: 9, min: 1 } }`) hash the same regardless of how the caller spelled it.
 */
function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalValue);
  }
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      out[key] = canonicalValue(obj[key]);
    }
    return out;
  }
  return value;
}

/**
 * Normalize a validated set of filter args into a canonical, order-independent record. Producing a
 * STABLE shape is what makes the agent intent bit-identical to the human one (the cache key derived
 * from it must match the GET's, differing only in `audience` — NFR-004). We sort keys — at every
 * depth (see {@link canonicalValue}) — so two callers that pass the same filters in different orders,
 * including inside NESTED filter objects, hash identically.
 */
function canonicalFilter(args: Record<string, unknown>): Record<string, unknown> | undefined {
  const keys = Object.keys(args).sort();
  if (keys.length === 0) return undefined;
  const out: Record<string, unknown> = {};
  for (const key of keys) out[key] = canonicalValue(args[key]);
  return out;
}

/**
 * Normalize an incoming MCP `tools/call` to the SAME typed intent a human request resolves to.
 *
 * 1. Resolve the tool from the generated surface (unknown tool -> reject).
 * 2. Validate args against the tool's `input` schema (FR-013) — reject non-conforming.
 * 3. Build the canonical `Intent { collection, filter? | id? }`.
 */
export async function mapCallToIntent(
  toolName: string,
  params: Record<string, unknown>,
  surface: McpSurface,
): Promise<Intent> {
  const tool = findTool(surface, toolName);
  if (!tool) {
    throw new McpCallError(`unknown tool '${toolName}'`, "unknown_tool");
  }

  const result = await validate(tool.input, params);
  if (result.issues) {
    throw new McpCallError(
      `invalid args for '${toolName}'`,
      "invalid_args",
      result.issues.map((i) => ({ message: i.message, path: i.path as readonly PropertyKey[] })),
    );
  }

  const validated = result.value as Record<string, unknown>;

  if (tool.kind === "get") {
    // `get_<collection>({ id })` -> single-record intent. Same anchor a human GET /jobs/:id hits.
    return { collection: tool.collection, id: validated.id as string };
  }

  // `list_<collection>({ ...filters })` -> filtered intent. Same anchor GET /jobs?... hits (§42).
  const filter = canonicalFilter(validated);
  return filter ? { collection: tool.collection, filter } : { collection: tool.collection };
}
