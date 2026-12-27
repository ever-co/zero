/**
 * Contract: the ProtocolContribution every `proto-*` plugin registers on `ProtocolPoint`
 * for feature 009-interface-protocols.
 *
 * Protocols are ACCUMULATING CONTRIBUTIONS (many coexist), not provider-resolved tokens
 * (one wins). A site serves REST + MCP + llms.txt at once, all projected from ONE
 * Standard-Schema data definition; GraphQL is added later without disturbing them.
 *
 * Traceability:
 *   §36 Table 18 (the interface layer: one schema, many protocols),
 *   §72.5 ("Protocols … all register against ProtocolPoint"; the proto-* table),
 *   §42/§65.1 p. 106 (one pipeline, two traces; "doormat" + "exit ramp"),
 *   §74.1 ("0 add graphql" — build(dataSchema) => Fetch handler h3 mounts),
 *   Appendix L.1 (Nitro/h3 fixed substrate; Fetch-native), L.3 (Zod via Standard Schema).
 * Spec: FR-001, FR-002, FR-007, FR-008, FR-009, FR-013, FR-016, FR-017; NFR-002/003/006/010.
 *
 * NOTE: `ProtocolPoint`, `Registrar`, `definePlugin` are owned by 001 (@ever-zero/plugin); the
 * `DataDefinition` view is owned by the schema-authoring feature; `Audience`/`UIPlan`/
 * `RenderEngine.project` are owned by 004. They are imported here, never redefined.
 *
 * AS-SHIPPED NOTE (additive — this is the target contract shape):
 *   - There is NO `@ever-zero/proto-shared` package; each plugin INLINES `resolveContributions`/
 *     `detectConflicts`, the `ProvenanceGuard`, the projection adapter, and the `DataDefinition`
 *     view (re-exported from its `index.ts`), all implementing THESE shapes (NFR-012).
 *   - Plugins import `StandardSchemaV1` from `@ever-zero/core` (first-party workspace) in most cases
 *     (`proto-rest`/`proto-mcp`/`llms-txt`); `proto-graphql` imports it from `@standard-schema/spec`
 *     directly. `@ever-zero/core`/`@ever-zero/plugin` are NOT protocol vendors so NFR-002 holds (NFR-011).
 *   - The kernel's `ProtocolPoint` accumulates a looser `{ path; build(...args) }` item; each
 *     plugin widens its typed `build(dataSchema)` onto it at the single registration boundary and
 *     carries `capabilities`/`needs` alongside (`TODO(M0)` to make this a pass-through).
 *   - Concrete `path` values: REST '/api', MCP '/mcp', llms.txt '/llms.txt'+'/llms-full.txt',
 *     GraphQL '/graphql', MCP-Apps token '/mcp-apps' (FR-021).
 *   - `Audience` in `@ever-zero/core` is exactly `'human-html' | 'agent-json' | 'agent-markdown'`
 *     (no `'agent-mcp-app'`); the MCP-Apps `ui://` projection is modeled via the
 *     `text/html;profile=mcp-app` MIME + the kit-html projector (spec 025/004), not a 4th audience.
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';

/* ------------------------------------------------------------------ imported seams (context) */

/** From 004-render-ir (@ever-zero/core). One plan, projected per audience (§3, FR-011). */
export type Audience = 'human-html' | 'agent-json' | 'agent-markdown';
export interface UIPlan {
  /* shape owned by 004; the protocol layer never re-defines or re-plans it. */
  readonly catalogId: string;
  readonly meta?: { intent?: string; dataVersion?: string; seed?: string };
}

/** From @ever-zero/plugin (001). The seam every protocol contribution accumulates on. */
export interface ProtocolPointToken {
  readonly id: 'ProtocolPoint';
}
export interface Registrar {
  /** Accumulate a contribution; many coexist (§32, §72.5). */
  get(point: ProtocolPointToken): { add(c: ProtocolContribution): void };
}

/* ------------------------------------------------------------------ the data definition (linchpin) */

/** One field — its Standard-Schema drives REST params, MCP args, GraphQL fields (§36). */
export interface FieldDef {
  name: string;
  schema: StandardSchemaV1; // Zod via Standard Schema (Appendix L.3) — validator swappable
  filterable?: boolean;
  description?: string;
}

/** One collection, e.g. `jobs`. */
export interface CollectionDef {
  name: string;
  fields: FieldDef[];
  guidance?: string; // -> MCP prompts (§72.5)
}

/**
 * The single typed data definition every surface projects from (§36, FR-001).
 * `types` aliases `collections` for the §74.1 Pothos lowering (`dataSchema.types`).
 */
export interface DataDefinition {
  readonly collections: CollectionDef[];
  readonly types: CollectionDef[];
}

/* ------------------------------------------------------------------ the contribution shape */

export type Capability = 'read' | 'act';

/** h3, Yoga, and the MCP SDK are all Fetch-native (§36) — every surface is a Fetch handler. */
export type FetchHandler = (req: Request) => Response | Promise<Response>;

/** Least-privilege resources a plugin declares; the kernel grants ONLY these (§9, FR-016). */
export interface ResourceNeeds {
  network?: string[];   // allowed hosts
  secrets?: string[];   // BY NAME, never inline (NFR-009)
  fs?: string[];
}

/**
 * What a `proto-*` plugin adds via `reg.get(ProtocolPoint).add(...)`.
 * The whole point of §74.1: `build` GENERATES the surface from `dataSchema`; nothing is
 * hand-written, and adding/removing a contribution leaves the others unchanged (FR-002, FR-009).
 */
export interface ProtocolContribution {
  /** Stable, addressable mount path (NFR-006). REST '/api', GraphQL '/graphql', etc. */
  readonly path: string;
  /** Declared so duplicate path/capability claims are surfaced deterministically (FR-017). */
  readonly capabilities: Capability[];
  /** Declared least-privilege needs (FR-016, NFR-009). */
  readonly needs?: ResourceNeeds;
  /** Build the Fetch handler FROM the one data definition (FR-002). h3 mounts it (§74.1). */
  build(dataSchema: DataDefinition): FetchHandler;
}

/* ------------------------------------------------------------------ conflict surfacing */

/** Raised at registration when two contributions claim the same path/capability (FR-017, §8/§9). */
export interface ConflictReport {
  readonly path: string;
  readonly claimants: string[];     // plugin names
  readonly capability?: Capability;
  readonly message: string;         // deterministic; NEVER silent last-write-wins
}

/**
 * The deterministic resolver the kernel applies as contributions accumulate.
 * Returns the live set or throws a ConflictReport — it MUST NOT silently merge (FR-017).
 */
export declare function resolveContributions(
  contributions: ProtocolContribution[],
): { live: ProtocolContribution[] } | never;

/* ------------------------------------------------------------------ provenance / injection guard */

export interface Projection {
  audience: Audience;
  contentType: 'text/html' | 'application/json' | 'text/markdown' | string;
  body: string;
}

/**
 * Applied to EVERY surface's inbound args and outbound projection (FR-014; §5).
 * Output stays grounded + provenanced; data-injected instructions are never executed.
 */
export interface ProvenanceGuard {
  sanitizeInbound(args: unknown): unknown;
  assertGrounded(projection: Projection, plan: UIPlan): void;
}

/* ------------------------------------------------------------------ example: a day-0 plugin shape */

/**
 * Illustrative — the shape `@ever-zero/proto-rest` / `@ever-zero/proto-mcp` / `@ever-zero/llms-txt` take.
 * Mirrors §74.1's `@ever-zero/proto-graphql` listing exactly: a single `register` that adds one
 * (or more) ProtocolContribution(s) built from `dataSchema`.
 */
export interface ProtoPluginExample {
  name: `@ever-zero/${string}`;
  register(reg: Registrar): void; // reg.get(ProtocolPoint).add({ path, capabilities, build })
}
