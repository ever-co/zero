/**
 * @ever-zero/proto-mcp — schema -> MCP resources (read). One stable, addressable resource per collection
 * (NFR-006), GENERATED from the data definition (FR-002). The URI scheme `ever://<collection>` is
 * stable and crawlable; the MCP host reads it to list/enumerate the site's collections.
 *
 * Spec: FR-002, FR-006, NFR-006.
 */

import { type CollectionDef, type DataDefinition } from "./data-definition.js";
import type { McpResource } from "./types.js";

/** The stable resource URI for a collection (NFR-006). */
export function resourceUri(collectionName: string): string {
  return `ever://${collectionName}`;
}

/** Generate the read resource for ONE collection. */
export function mcpResourceFromCollection(collection: CollectionDef): McpResource {
  return {
    uri: resourceUri(collection.name),
    collection: collection.name,
    name: collection.name,
    description: `The ${collection.name} collection (${collection.fields.length} fields).`,
  };
}

/** Generate one read resource per collection in the data definition (FR-002). */
export function mcpResourcesFromSchema(dataSchema: DataDefinition): McpResource[] {
  return dataSchema.collections.map(mcpResourceFromCollection);
}
