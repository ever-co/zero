/**
 * @ever-zero/proto-graphql — GraphQL at `/graphql` (Pothos + graphql-yoga), projected from the one
 * Standard-Schema data definition. Contributes to `ProtocolPoint`; many surfaces coexist (§72.5).
 *
 * The plugin is a single `register` that adds one ProtocolContribution at `path: '/graphql'`,
 * mirroring the §74.1 "0 add graphql" worked example. GraphQL is post-MVP (§36 Table 18 "later"),
 * but the package is scaffolded now so coexistence with REST/MCP/llms.txt is provable: adding this
 * contribution leaves the other surfaces byte-for-byte unchanged (FR-007, FR-009).
 *
 * Imported seams (NOT defined here): `definePlugin`, `ProtocolPoint`, the `Registrar` are owned by
 * 001 (@ever-zero/plugin); the `DataDefinition` view is owned by the schema-authoring feature;
 * `RenderEngine.project`/`Audience`/`UIPlan` by 004. This package only CONTRIBUTES to ProtocolPoint.
 *
 * See Ever_Framework_Design.pdf §36 Table 18, §72.5, §74.1; impl refs 15 (Pothos), 16 (graphql-yoga).
 */

import { definePlugin, ProtocolPoint, type Registrar } from "@ever-zero/plugin";

import type { DataDefinition } from "./data-definition.js";
import { graphqlContribution } from "./contribution.js";

// --- Public surface (keep these named exports working for downstream packages) ----------------
export type {
  CollectionDef,
  DataDefinition,
  FieldDef,
} from "./data-definition.js";
export { withTypesAlias } from "./data-definition.js";
export {
  schemaToPothos,
  scalarForField,
  typeNameFor,
  queryFieldFor,
  type CollectionReader,
  type GraphQLScalarName,
  type ProtoGraphQLTypes,
} from "./schema-to-pothos.js";
export {
  buildGraphQLSurface,
  emptyGroundedReader,
  graphqlContribution,
  type BuildOptions,
  type Capability,
  type FetchHandler,
  type GraphQLContribution,
  type ResourceNeeds,
} from "./contribution.js";
export { localDataRepoReader } from "./local-data-repo.js";
export type { LocalDataRepoOptions } from "./local-data-repo.js";
export { parseFacts } from "./facts.js";
export type { FactRecord } from "./facts.js";

/**
 * The plugin. A single `register` adds the `/graphql` ProtocolContribution to `ProtocolPoint`.
 *
 * `ProtocolPoint` accumulates the kernel's minimal `{ path; build(...args) }` shape; the richer
 * 009 contribution (`build(dataSchema: DataDefinition)`) is adapted onto it here. The adapter
 * narrows the first argument to `DataDefinition` at the single, audited registration boundary —
 * the kernel always invokes `build` with the resolved data definition (§74.1), so the narrowing is
 * sound. Extra metadata (`capabilities`, `needs`) rides along for deterministic conflict surfacing
 * by the kernel's resolver (FR-017); it is ignored by the minimal accumulator but never dropped.
 */
export default definePlugin({
  name: "@ever-zero/proto-graphql",
  register(reg: Registrar): void {
    // The kernel's `ProtocolPoint` accumulates the MINIMAL `{ path, build(...args) }` shape, so we
    // add exactly that. The richer 009 metadata (`capabilities`, `needs`) lives on the exported
    // `graphqlContribution` for the kernel's conflict resolver to consult (FR-017) — it is never
    // dropped, just kept off the minimal accumulator's literal to satisfy its contract.
    reg.get(ProtocolPoint).add({
      path: graphqlContribution.path,
      // Adapt the typed `build(dataSchema)` onto the point's `build(...args: unknown[])` shape.
      // The kernel always invokes `build` with the resolved data definition (§74.1), so narrowing
      // the first argument here is sound.
      build: (...args: unknown[]): unknown =>
        graphqlContribution.build(args[0] as DataDefinition),
    });
  },
});
