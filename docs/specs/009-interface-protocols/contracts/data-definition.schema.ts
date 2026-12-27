/**
 * Contract: the single Standard-Schema DATA DEFINITION every protocol surface projects from
 * (feature 009-interface-protocols). This is THE linchpin of §36 — "the same field definitions
 * feed REST, MCP, and (later) GraphQL, so one schema serves humans and agents at once."
 *
 * This file is the typed VIEW the protocol plugins read. Authoring of the data definition
 * itself (how a site declares its `jobs` collection in the data repo) is owned by the
 * schema-authoring feature; here we pin only the read-shape the four `proto-*` plugins depend on.
 *
 * Traceability: §36 ("linchpin is Standard Schema (Zod/Valibot/…)"), §74.1 (`dataSchema.types`),
 * Appendix L.3 Table 36 ("Zod via Standard Schema … keeps the validator swappable").
 * Spec: FR-001, FR-002, FR-015; Key Entities ("Data definition (Standard-Schema)").
 *
 * AS-SHIPPED NOTE (additive — this is the target read-shape): each plugin
 * mirrors THIS shape in its own `src/data-definition.ts` (the `FieldDef`/`CollectionDef`/
 * `DataDefinition` view, `types` aliasing `collections`) and imports `StandardSchemaV1` from
 * `@ever-zero/core` (first-party workspace) in most plugins (`proto-rest`/`proto-mcp`/`llms-txt`);
 * `proto-graphql` imports it from `@standard-schema/spec` directly — same type seam (NFR-011).
 * `proto-mcp` additionally exports view helpers (`findCollection`, `findField`,
 * `filterableFields`, `assertValidDataDefinition`/`InvalidDataDefinitionError`). There is no
 * `@ever-zero/proto-shared` package; the view is inlined per plugin against this contract (NFR-012).
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';

/** One field of a collection. Its Standard-Schema is the ONE validator reused by every surface. */
export interface FieldDef {
  name: string;
  /** Zod-via-Standard-Schema by default; swappable to Valibot/ArkType (L.3). */
  schema: StandardSchemaV1;
  /** Eligible as a REST query param / MCP tool arg / GraphQL filter arg. */
  filterable?: boolean;
  /** Flows into OpenAPI descriptions and MCP tool descriptions. */
  description?: string;
}

/** A collection of facts, e.g. `jobs`. */
export interface CollectionDef {
  name: string;
  fields: FieldDef[];
  /** Declared content guidance -> MCP prompts (§72.5). */
  guidance?: string;
}

/**
 * The whole site's data shape, declared ONCE (FR-001). Surfaces read this; none owns it.
 * `types` is an alias of `collections` matching the §74.1 GraphQL listing's `dataSchema.types`.
 */
export interface DataDefinition {
  readonly collections: CollectionDef[];
  readonly types: CollectionDef[];
}

/* ------------------------------------------------------------------ illustrative instance */

/**
 * Example only — the careers-site `jobs` collection from the primary user story / §42.
 * A real definition is authored in the data repo as facts (declarative), never as code.
 */
export declare const exampleJobsDefinition: DataDefinition;
//  collections[0] = {
//    name: 'jobs',
//    fields: [
//      { name: 'title',  schema: /* string */ },
//      { name: 'team',   schema: /* string */, filterable: true },   // powers ?team=robotics
//      { name: 'remote', schema: /* boolean */, filterable: true },
//    ],
//    guidance: 'Describe each open role plainly; never invent benefits or compensation.',
//  }
