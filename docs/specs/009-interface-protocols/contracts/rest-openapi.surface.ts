/**
 * Contract: the REST + OpenAPI surface for feature 009-interface-protocols (`@ever-zero/proto-rest`).
 *
 * ONE Standard-Schema data definition -> addressable h3 routes + a published OpenAPI document,
 * via zod-openapi. Nothing is hand-written; inbound args are validated and non-conforming
 * requests are REJECTED, not answered with unvalidated output.
 *
 * Traceability:
 *   §36 Table 18 ("Nitro h3 + zod-openapi", "schema → routes + spec"),
 *   §72.5 ("REST + OpenAPI at /api (h3 + zod-openapi)"),
 *   impl ref 17 ("h3 v2 + zod-openapi on Nitro — Fetch-native REST + OpenAPI; Ever Zero's @ever-zero/proto-rest path"),
 *   §42 p. 106 (the human GET enters via proto-rest, shares the pipeline, exits as HTML/JSON).
 * Spec: FR-002, FR-004, FR-013, FR-015; NFR-005, NFR-006.
 *
 * `[NEEDS CLARIFICATION]` (research D11/D12): write methods and the spec-versioning/back-compat
 * policy are deferred — MVP is a read surface and the OpenAPI doc regenerates on schema change.
 *
 * AS-SHIPPED NOTE (additive — this contract is the target shape):
 *   `@ever-zero/proto-rest` depends on `h3@^1.13.0` (h3 **v1**, not v2) + `zod@^3`, and emits the
 *   OpenAPI 3.1 document with an in-package zod-openapi-*style* emitter (`openapi-from-schema.ts`),
 *   not the `zod-openapi` package. `buildRestSurface` currently returns a direct Fetch handler
 *   equivalent to the h3 route set (`TODO(M2)` to mount on a real h3 app). The shipped
 *   `OpenApiDocument` adds `info: { title; version }` (below) and is served at '/api/openapi.json';
 *   `RestRoute` additionally carries the `collection` it lists and a vendor-tagged `query`
 *   (`QUERY_SCHEMA_VENDOR = "ever-proto-rest"`). `buildRestSurface(dataSchema, opts?)` accepts an
 *   optional `BuildRestOptions` (`pipeline`/`openapi`/`guard`/`repeatedParams`/`headers`) whose
 *   defaults reproduce prior behavior exactly (FR-023); with no pipeline wired it returns
 *   `503 pipeline_unavailable` rather than fabricating output (FR-022). Mount paths:
 *   `API_PREFIX='/api'`, `OPENAPI_PATH='/api/openapi.json'`. Imports `StandardSchemaV1` from
 *   `@ever-zero/core` (first-party workspace), not `@standard-schema/spec` directly (NFR-011).
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { DataDefinition, FetchHandler, CollectionDef } from './protocol-contribution.contract';

/* ------------------------------------------------------------------ routes from schema */

export interface RestRoute {
  /** MVP is a read surface; write methods are gated on the auth decision (D11). */
  method: 'GET';
  /** stable, crawlable (NFR-006), e.g. '/api/jobs'. */
  path: string;
  /** query schema derived from the collection's filterable fields — validates inbound (FR-013). */
  query: StandardSchemaV1;
}

/** Derive the addressable routes for one collection (FR-002, FR-004). */
export declare function routesFromCollection(c: CollectionDef): RestRoute[];

/* ------------------------------------------------------------------ OpenAPI from the SAME schema */

/** The published machine-readable contract — emitted by zod-openapi from the data definition. */
export interface OpenApiDocument {
  openapi: '3.1.0';
  info: { title: string; version: string };
  paths: Record<string, unknown>;
  components: { schemas: Record<string, unknown> };
}

/**
 * Emit the OpenAPI document from the one data definition (FR-004). It MUST describe exactly
 * the generated routes and regenerate when the definition changes (FR-015) — no hand-edit.
 */
export declare function openApiFromSchema(dataSchema: DataDefinition): OpenApiDocument;

/* ------------------------------------------------------------------ the contribution build() */

/**
 * Build the REST Fetch handler mounted at '/api' (the ProtocolContribution.build). It:
 *   - registers `routesFromSchema(dataSchema)` on an h3 app,
 *   - validates each inbound request against its route `query` schema and REJECTS misses (FR-013),
 *   - resolves the request to the shared Intent and enters the one cache-first pipeline (§42),
 *   - serves the OpenAPI document at '/api/openapi.json'.
 */
export declare function buildRestSurface(dataSchema: DataDefinition): FetchHandler;
