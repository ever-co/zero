/**
 * @ever-zero/proto-rest — REST + OpenAPI at /api, the day-0 machine-facing protocol surface.
 *
 * One Standard-Schema data definition is projected to addressable h3 routes (`/api/<collection>`)
 * AND a published OpenAPI 3.1 document (`/api/openapi.json`), serving the same fields as JSON for
 * agents. Nothing is hand-written: routes, validation, and the spec are GENERATED from the
 * definition (FR-001, FR-002, FR-004). The plugin is a swappable contribution on `ProtocolPoint`
 * — it accumulates alongside MCP + llms.txt and is added/removed by an `ever.yml` diff (§72.5,
 * FR-008, FR-009).
 *
 * Traceability: §36 Table 18 ("Nitro h3 + zod-openapi", "schema -> routes + spec"); §72.5
 * ("REST + OpenAPI at /api"); §42 p. 106 (one pipeline, two traces — the human GET shares the
 * pipeline and differs only at projection); impl ref 17 (h3 v2 + zod-openapi). Constitution
 * Principles 3, 4, 5, 7, 8, 11.
 */

import { definePlugin, ProtocolPoint } from "@ever-zero/plugin";
import type { EverPlugin, Registrar } from "@ever-zero/plugin";

import { buildRestSurface, type BuildRestOptions, type RestPipeline } from "./contribution.js";
import type {
  Capability,
  DataDefinition,
  FetchHandler,
  ProtocolContribution,
  ResourceNeeds,
} from "./data-definition.js";
import { API_PREFIX } from "./routes-from-schema.js";

/** The REST surface mounts the whole API under '/api' (NFR-006, stable + crawlable). */
export const REST_PATH = API_PREFIX;

/** The capabilities this surface declares. MVP is read-only; `act` is gated on the auth decision (D11). */
export const REST_CAPABILITIES: readonly Capability[] = ["read"] as const;

/**
 * Build the typed `ProtocolContribution` for the REST surface from the one data definition.
 * Exposed so a host/test can construct the surface directly (and assert path/capabilities).
 */
export function restContribution(opts: BuildRestOptions = {}): ProtocolContribution {
  return {
    path: REST_PATH,
    capabilities: REST_CAPABILITIES,
    needs: { network: [] } satisfies ResourceNeeds,
    build(dataSchema: DataDefinition): FetchHandler {
      return buildRestSurface(dataSchema, opts);
    },
  };
}

/**
 * The plugin. `register(reg)` adds the REST contribution to the accumulating `ProtocolPoint`
 * (§32, §72.5). The kernel's `ProtocolPoint` item type is the structural placeholder
 * `{ path; build(...args) }`; our richer contribution is widened at the boundary so the typed
 * `build(dataSchema)` is preserved here while satisfying the point's signature.
 */
const protoRestPlugin: EverPlugin = definePlugin({
  name: "@ever-zero/proto-rest",
  register(reg: Registrar): void {
    const contribution = restContribution();
    // Widen `build` to the point's `(...args: unknown[]) => unknown` shape at the registration
    // boundary only; callers that pull the contribution back get the typed `build(dataSchema)`.
    reg.get(ProtocolPoint).add({
      path: contribution.path,
      build: contribution.build as (...args: unknown[]) => unknown,
    });
  },
});

export default protoRestPlugin;

// --- Re-export the building blocks so siblings / tests reuse them (keeps each proto-* thin) ---
export {
  buildRestSurface,
  toRestH3App,
  type BuildRestOptions,
  type RepeatedParamPolicy,
  type RestPipeline,
  type RestH3App,
} from "./contribution.js";
export {
  routesFromCollection,
  routesFromSchema,
  querySchemaForCollection,
  API_PREFIX,
  OPENAPI_PATH,
  QUERY_SCHEMA_VENDOR,
  type RestRoute,
} from "./routes-from-schema.js";
export {
  openApiFromSchema,
  type OpenApiDocument,
  type OpenApiOptions,
  type OpenApiServer,
} from "./openapi-from-schema.js";
export {
  validateQuery,
  filterableFields,
  filterableFieldMap,
  unknownParamMessage,
  type ValidationResult,
  type ValidationIssue,
} from "./validate.js";
export {
  normalizeIntent,
  defaultProvenanceGuard,
  trustInbound,
  UngroundedOutputError,
  type Intent,
  type Projection,
  type ProjectionEngine,
  type ProvenanceGuard,
  type ResponsePlan,
  type RestAudience,
} from "./projection.js";
export {
  toRuntimeIntent,
  canonicalFilterValue,
  DEFAULT_INTENT_LOCALE,
  type RuntimeIntent,
} from "./runtime-intent.js";
export {
  resolveContributions,
  ProtocolConflictError,
  type ConflictReport,
  type NamedContribution,
  type ResolveOptions,
} from "./conflict.js";
export {
  mountProtocolContributions,
  protocolMountPlugin,
  type MountedSurface,
  type MountServerLike,
  type MountOptions,
} from "./mount.js";
export {
  localDataRepoPipeline,
  localDataRepoProjection,
  type LocalDataRepoOptions,
  type LocalDataRepoPlan,
} from "./local-data-repo.js";
export { parseFacts, type FactRecord } from "./facts.js";
export type {
  Capability,
  CollectionDef,
  DataDefinition,
  FieldDef,
  FetchHandler,
  JsonSchemaHint,
  JsonSchemaType,
  ProtocolContribution,
  ResourceNeeds,
} from "./data-definition.js";

/** Package version marker (pre-alpha). */
export const VERSION = "0.0.0";

export { createReadOperation } from "./connection.js";
export type { ApiCaller, ApiCredential, ReadOperation } from "./connection.js";
export type { OperationScalar } from "./operation.js";

export { createWriteOperation, reviewWriteOperation } from "./write.js";
export type { AccountBinding, ApiLedger, WriteCredential, WriteIntent, WriteOperation } from "./write.js";
