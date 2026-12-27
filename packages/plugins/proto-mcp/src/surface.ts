/**
 * @ever-zero/proto-mcp — assemble the full MCP surface (tools + resources + prompts) from ONE data
 * definition (FR-002). This is the schema->{tools,resources,prompts} projection of the contract.
 *
 * Spec: FR-002; §36 Table 18, §72.5.
 */

import type { CollectionDef, DataDefinition } from "./data-definition.js";
import { mcpPromptFromCollection, mcpPromptsFromSchema } from "./prompts-from-schema.js";
import { mcpResourceFromCollection, mcpResourcesFromSchema } from "./resources-from-schema.js";
import { mcpToolsFromCollection, mcpToolsFromSchema } from "./tools-from-schema.js";
import type { McpSurface } from "./types.js";

/** GENERATE the MCP surface from ONE collection (read-first default mapping, D5). */
export function mcpSurfaceFromCollection(c: CollectionDef): McpSurface {
  const prompt = mcpPromptFromCollection(c);
  return {
    tools: mcpToolsFromCollection(c),
    resources: [mcpResourceFromCollection(c)],
    prompts: prompt ? [prompt] : [],
  };
}

/** GENERATE the whole MCP surface from the one data definition (FR-002). */
export function mcpSurfaceFromSchema(dataSchema: DataDefinition): McpSurface {
  return {
    tools: mcpToolsFromSchema(dataSchema),
    resources: mcpResourcesFromSchema(dataSchema),
    prompts: mcpPromptsFromSchema(dataSchema),
  };
}
