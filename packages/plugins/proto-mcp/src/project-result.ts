/**
 * @ever-zero/proto-mcp — project the SHARED response plan to an MCP tool result. The plan is produced
 * ONCE by the runtime (cache HIT or Agent); this is only the final lowering to `agent-json` (the MCP
 * tool result). It does NOT re-plan — "the agent path is the human path minus the lowering" (§65.1).
 *
 * The richest path lowers via the resolved `RenderEngine.project(plan, 'agent-json')` (when one is
 * wired in); a self-contained fallback serializes the plan's grounded records to JSON so the plugin
 * is useful standalone. EITHER way the output passes the ProvenanceGuard first (FR-014).
 *
 * Spec: FR-005, FR-011, FR-014.
 */

import { defaultProvenanceGuard, type ProvenanceGuard } from "./provenance.js";
import type { McpToolResult, Projection, ResponsePlan } from "./types.js";

/**
 * A minimal structural view of the 004 RenderEngine seam (providers.ts in @ever-zero/runtime). The MCP
 * surface only needs `project(plan, 'agent-json')`. Kept structural so this package does not pull a
 * render-engine implementation; the resolved engine is injected at build time.
 *
 * TODO(M4): import `RenderEngine`/`Projection` from `@ever-zero/runtime` once it is in this package's
 *   dependency graph; the `project` shape already matches field-for-field.
 */
/** The two structural shapes a {@link RenderEngineLike} may return for an `agent-json` projection. */
export type EngineProjection =
  | Projection
  | { readonly body: unknown; readonly contentType: string };

export interface RenderEngineLike {
  project(
    plan: ResponsePlan,
    audience: "agent-json",
  ): EngineProjection | Promise<EngineProjection>;
}

/** Read a (possibly streaming) projection body into a UTF-8 string for the MCP text content block. */
async function bodyToText(body: unknown): Promise<string> {
  if (typeof body === "string") return body;
  if (body instanceof Uint8Array) return new TextDecoder().decode(body);
  // A ReadableStream<Uint8Array> (the runtime's Projection.body shape) — drain it.
  if (body !== null && typeof body === "object" && "getReader" in (body as object)) {
    const reader = (body as ReadableStream<Uint8Array>).getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }
    return new TextDecoder().decode(merged);
  }
  return JSON.stringify(body);
}

/** The self-contained agent-json projection: the plan's grounded records + provenance as JSON. */
function fallbackProjection(plan: ResponsePlan): Projection {
  const body = JSON.stringify({
    catalogId: plan.catalogId,
    meta: plan.meta,
    records: plan.records ?? [],
    provenance: plan.provenance ?? [],
  });
  return { audience: "agent-json", contentType: "application/json", body };
}

/**
 * Lower the shared plan to an MCP tool result (the `tools/call` response). Validates grounding via
 * the guard BEFORE emitting (FR-014). When a `RenderEngine` is provided, it owns the lowering; the
 * fallback is used only when no engine is wired (the plugin remains useful standalone).
 */
export async function projectToMcpResult(
  plan: ResponsePlan,
  opts?: { engine?: RenderEngineLike; guard?: ProvenanceGuard },
): Promise<McpToolResult> {
  const guard = opts?.guard ?? defaultProvenanceGuard;

  let projection: Projection;
  if (opts?.engine) {
    const projected: EngineProjection = await opts.engine.project(plan, "agent-json");
    // Both shapes carry a `body`; only the bare `{ body, contentType }` shape may differ in the
    // content type. Read both via narrow structural access (no `any`, no unchecked cast).
    const contentType =
      "contentType" in projected && typeof projected.contentType === "string"
        ? projected.contentType
        : "application/json";
    const text = await bodyToText(projected.body);
    projection = {
      audience: "agent-json",
      contentType,
      body: text,
    };
  } else {
    projection = fallbackProjection(plan);
  }

  // FR-014: nothing ungrounded leaves the surface. Throws UngroundedOutputError on a bare plan.
  guard.assertGrounded(projection, plan);

  return { content: [{ type: "text", text: projection.body }] };
}

/** Build a typed MCP error result (bad args / ungrounded) so the agent host sees a clean failure. */
export function mcpErrorResult(message: string): McpToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}
