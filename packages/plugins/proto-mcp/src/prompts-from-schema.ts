/**
 * @ever-zero/proto-mcp — schema -> MCP prompts. A collection's declared `guidance` becomes an MCP prompt
 * (§72.5) so an agent host can surface the site's authored content guidance. Collections WITHOUT
 * guidance produce no prompt (we never invent guidance — that would be an ungrounded assertion, §5).
 *
 * Spec: FR-002; §72.5.
 */

import { type CollectionDef, type DataDefinition } from "./data-definition.js";
import type { McpPrompt } from "./types.js";

/** Generate the prompt for ONE collection, or `undefined` if it declares no guidance. */
export function mcpPromptFromCollection(collection: CollectionDef): McpPrompt | undefined {
  if (collection.guidance === undefined || collection.guidance.length === 0) {
    return undefined;
  }
  return {
    name: `${collection.name}_guidance`,
    from: collection.guidance,
    collection: collection.name,
  };
}

/** Generate prompts for every collection that declares guidance (§72.5). */
export function mcpPromptsFromSchema(dataSchema: DataDefinition): McpPrompt[] {
  return dataSchema.collections
    .map(mcpPromptFromCollection)
    .filter((p): p is McpPrompt => p !== undefined);
}
