/**
 * Contract: the MCP surface for feature 009-interface-protocols (`@ever-zero/proto-mcp`).
 *
 * Two halves:
 *   (1) schema -> { tools, resources, prompts }   — GENERATED from the data definition (FR-002)
 *   (2) tools/call -> the SAME typed intent a human request resolves to (FR-005, FR-010)
 *       and the result is the shared plan projected to `agent-json` (the MCP tool result, FR-011).
 *
 * Traceability:
 *   §36 Table 18 ("@modelcontextprotocol/sdk", "schema → MCP resources + tools"),
 *   §72.5 ("tools / resources / prompts (MCP SDK)"),
 *   §42/§65.1 p. 106 ("maps the tool to the same typed intent"; "the human GET with a
 *     different doormat … and a different exit ramp (JSON instead of HTML)"),
 *   impl ref 18 (Model Context Protocol — TypeScript SDK).
 * Spec: FR-002, FR-005, FR-010, FR-011, FR-013, FR-014.
 *
 * `[NEEDS CLARIFICATION]` (research D5): the GENERAL schema→MCP mapping rule (esp. act-tools)
 * is illustrated by example (`list_jobs{team}`, §42) but not specified. Defaults below are
 * read-first and routed to Governance before act-tools ship.
 *
 * AS-SHIPPED NOTE (additive — this is the target contract shape):
 *   `@ever-zero/proto-mcp` mounts at `/mcp` (`MCP_PATH`); read-first tools are `list_<collection>` /
 *   `get_<collection>` exactly as below. It builds the canonical `@modelcontextprotocol/sdk@^1.12`
 *   server and exposes a thin Fetch handler (GET advertises the surface; POST routes `tools/call`
 *   through the generated server); the SDK `StreamableHTTPServerTransport` bridge is deferred
 *   (`TODO(M4)`). Shipped exports beyond this contract: `mcpToolsFromSchema`/`mcpToolsFromCollection`,
 *   `mcpResourcesFromSchema`/`resourceUri`, `mcpPromptsFromSchema`, `findTool`, `McpCallError`,
 *   `mcpErrorResult`, and a configurable provenance guard (`createProvenanceGuard`,
 *   `DEFAULT_GUARD_LIMITS`, `UngroundedOutputError`) — a malformed/unmappable call returns a typed
 *   error, never an ungrounded result (FR-024). `buildMcpServer` accepts an optional
 *   `BuildMcpServerOptions` (FR-023). Types import from `@ever-zero/core`, not `@standard-schema/spec`
 *   directly (NFR-011).
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { CollectionDef, DataDefinition, Capability, Projection } from './protocol-contribution.contract';

/* ------------------------------------------------------------------ the shared intent (D6) */

/** Both `GET /jobs?team=robotics` and `tools/call list_jobs{team}` normalize to THIS (FR-010). */
export interface Intent {
  collection: string;
  filter?: Record<string, unknown>;
  // selection / pagination — identical across audiences (§42 p. 106)
}

/* ------------------------------------------------------------------ MCP units (generated) */

export interface McpTool {
  /** proposed default (D5): `list_<collection>` and `get_<collection>` (read-first). */
  name: string;
  /** args typed from the collection's filterable fields (validates inbound, FR-013). */
  input: StandardSchemaV1;
  /** 'read' by default; 'act' is opt-in per collection/field, gated on D11 (auth). */
  capability: Capability;
  description?: string;
}

export interface McpResource {
  uri: string;          // stable, addressable (NFR-006)
  collection: string;
}

export interface McpPrompt {
  name: string;
  from: string;         // derived from CollectionDef.guidance (§72.5)
}

export interface McpSurface {
  tools: McpTool[];
  resources: McpResource[];
  prompts: McpPrompt[];
}

/* ------------------------------------------------------------------ the projection contract */

/**
 * GENERATE the MCP surface from one collection. Proposed default mapping (D5, to be ratified):
 *   - tools:     list_<name>(filterable args), get_<name>(id)             [read]
 *   - resources: one resource per collection                              [read]
 *   - prompts:   from collection.guidance, if present
 * Act-tools (create/update/delete) are NOT emitted until D11/D5 are ratified.
 */
export declare function mcpSurfaceFromCollection(c: CollectionDef): McpSurface;

/** Generate the whole MCP surface from the one data definition (FR-002). */
export declare function mcpSurfaceFromSchema(dataSchema: DataDefinition): McpSurface;

/**
 * Normalize an incoming MCP `tools/call` to the SAME typed intent a human request resolves to.
 * Encodings differ (JSON-RPC params vs. query string) — the Intent MUST NOT (§42; FR-010, Edge Case).
 * MUST reject args that fail the tool's `input` schema (FR-013).
 */
export declare function mapCallToIntent(
  toolName: string,
  params: Record<string, unknown>,
  surface: McpSurface,
): Intent;

/**
 * Project the SHARED response plan to an MCP tool result. The plan is produced ONCE by the
 * runtime (cache HIT or Agent); this is only the final lowering to `agent-json` (FR-005, FR-011).
 * It does NOT re-plan — "the agent path is the human path minus the lowering" (§65.1).
 */
export declare function projectToMcpResult(plan: unknown /* UIPlan */): Projection & {
  audience: 'agent-json';
  contentType: 'application/json';
};
