/**
 * @ever-zero/proto-mcp — the MCP server projection. Exposes the site/data as MCP tools/resources/prompts
 * from the SAME Standard-Schema data definition every other surface projects from (§36 Table 18,
 * §72.5). Day-0 MVP: read-first tools (`list_<collection>`, `get_<collection>`), one resource per
 * collection, prompts from collection guidance.
 *
 * It CONTRIBUTES to `ProtocolPoint` (accumulates; many surfaces coexist — REST + MCP + llms.txt at
 * once), never provider-resolves. A `tools/call` maps to the SAME typed Intent a human GET resolves
 * to, the runtime produces the plan ONCE, and the surface only lowers it to `agent-json` — "the agent
 * path is the human path minus the lowering" (§42/§65.1).
 *
 * Traceability: §3, §36 Table 18, §42 p. 106, §65.1, §72.5, §74.1; Appendix L.1/L.3; impl ref 18.
 * Spec: FR-001, FR-002, FR-005, FR-008, FR-010, FR-011, FR-013, FR-014, FR-016, FR-017.
 */

import { definePlugin, ProtocolPoint } from "@ever-zero/plugin";

import {
  mcpContribution,
  MCP_PATH,
  type McpProtocolContribution,
} from "./contribution.js";
import type { BuildMcpServerOptions } from "./server.js";
import type { DataDefinition } from "./data-definition.js";

/**
 * The plugin. `register(reg)` adds ONE MCP ProtocolContribution at `/mcp` on `ProtocolPoint`.
 *
 * The kernel's `ProtocolContribution` is the structural minimum `{ path, build }`; our contribution
 * is richer (carries `capabilities`/`needs` the conflict resolver + grant enforcer read). We adapt
 * `build` to the kernel's `(...args: unknown[]) => unknown` signature at the registration site so the
 * extra metadata travels alongside without breaking the typed `.add(...)` contract.
 */
export default definePlugin({
  name: "@ever-zero/proto-mcp",
  register(reg) {
    const contribution: McpProtocolContribution = mcpContribution();
    reg.get(ProtocolPoint).add({
      path: contribution.path,
      // Kernel `build` is variadic/unknown; our build takes the typed DataDefinition. Adapt here.
      build: (...args: unknown[]) => contribution.build(args[0] as DataDefinition),
      // Carry the declared metadata for the conflict resolver / grant enforcer (FR-016, FR-017).
      // (Extra fields are ignored by the structural kernel type but read by the protocol layer.)
      ...{ capabilities: contribution.capabilities, needs: contribution.needs },
    });
  },
});

// --- public API (keep these named exports working for consumers + tests) -----------------------

export { MCP_PATH, mcpContribution } from "./contribution.js";
export type {
  McpProtocolContribution,
  FetchHandler,
  ResourceNeeds,
} from "./contribution.js";

export {
  buildMcpServer,
  EMPTY_RESOLVER,
  SERVER_NAME,
  SERVER_VERSION,
} from "./server.js";
export type {
  BuildMcpServerOptions,
  PlanResolver,
  McpServerInfo,
} from "./server.js";

export { localDataRepoResolver } from "./local-data-repo.js";
export type { LocalDataRepoOptions } from "./local-data-repo.js";
export { parseFacts } from "./facts.js";
export type { FactRecord } from "./facts.js";

export {
  mcpSurfaceFromCollection,
  mcpSurfaceFromSchema,
} from "./surface.js";
export {
  mcpToolsFromSchema,
  mcpToolsFromCollection,
  MCP_SCHEMA_VENDOR,
} from "./tools-from-schema.js";
export { mcpResourcesFromSchema, resourceUri } from "./resources-from-schema.js";
export { mcpPromptsFromSchema } from "./prompts-from-schema.js";

export { mapCallToIntent, findTool, McpCallError } from "./map-call-to-intent.js";
export {
  toRuntimeIntent,
  canonicalFilterValue,
  DEFAULT_INTENT_LOCALE,
  type RuntimeIntent,
} from "./runtime-intent.js";
export { projectToMcpResult, mcpErrorResult } from "./project-result.js";
export type { RenderEngineLike, EngineProjection } from "./project-result.js";

export {
  defaultProvenanceGuard,
  createProvenanceGuard,
  DEFAULT_GUARD_LIMITS,
  UngroundedOutputError,
} from "./provenance.js";
export type { ProvenanceGuard, GuardLimits } from "./provenance.js";

export { detectConflicts, assertNoConflicts } from "./conflict.js";
export type { ConflictReport, ContributionClaim } from "./conflict.js";

export {
  findCollection,
  findField,
  filterableFields,
  isCapability,
  assertValidDataDefinition,
  InvalidDataDefinitionError,
  CAPABILITIES,
} from "./data-definition.js";
export type {
  DataDefinition,
  CollectionDef,
  FieldDef,
  Capability,
} from "./data-definition.js";

export type {
  Intent,
  Audience,
  Projection,
  ResponsePlan,
  McpSurface,
  McpTool,
  McpResource,
  McpPrompt,
  McpToolResult,
  McpTextContent,
} from "./types.js";

/** Package version marker (pre-alpha), parity with sibling @ever-zero/* packages. */
export const VERSION = "0.0.0";

// Re-export the options type for ergonomic typed configuration of the contribution.
export type { BuildMcpServerOptions as McpServerOptions };

export { callIntegration, type ConnectionGrant } from "./connection.js";
