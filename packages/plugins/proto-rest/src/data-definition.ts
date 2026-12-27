/**
 * @ever-zero/proto-rest — the typed VIEW of the one Standard-Schema data definition the REST
 * surface projects from, plus the local `ProtocolContribution` shape this plugin registers.
 *
 * The linchpin of §36: the SAME field definitions feed REST routes + the OpenAPI document, so
 * one schema serves humans and agents at once (FR-001, FR-002). Authoring of the definition
 * itself (how a site declares its `jobs` collection in the data repo) is owned by the
 * schema-authoring feature; here we pin only the read-shape this plugin depends on.
 *
 * Mirrors docs/specs/009-interface-protocols/contracts/{data-definition.schema,protocol-contribution}.ts
 * and packages/plugin's loose `ProtocolContribution` placeholder — our richer shape is
 * structurally assignable to `{ path; build }`, so `reg.get(ProtocolPoint).add(...)` type-checks.
 */

import type { StandardSchemaV1 } from "@ever-zero/core";

/** The JSON-Schema scalar/composite kinds the OpenAPI lowering can emit for a field. */
export type JsonSchemaType =
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "array"
  | "object";

/**
 * The well-known JSON-Schema / OpenAPI 3.1 string `format` values the lowering recognizes. Kept as
 * a string union for author ergonomics, but `(string & {})` is included so a vendor-specific format
 * (e.g. `"iso-currency"`) still type-checks — formats are annotations, never silently dropped.
 */
export type JsonSchemaStringFormat =
  | "date-time"
  | "date"
  | "time"
  | "duration"
  | "email"
  | "hostname"
  | "ipv4"
  | "ipv6"
  | "uri"
  | "uri-reference"
  | "uuid"
  | "regex"
  | "byte"
  | "binary"
  // eslint-disable-next-line @typescript-eslint/ban-types -- keep the literal completions AND allow any string.
  | (string & {});

/**
 * A portable, vendor-agnostic OpenAPI/JSON-Schema hint for a field, used when the field's validator
 * carries no Zod `_def` the lowering can sniff (e.g. Valibot/ArkType or a hand-rolled
 * Standard-Schema). It mirrors the JSON-Schema fragment the lowering would otherwise infer.
 *
 * Only the keys an author sets are emitted; together they let a non-Zod field declare the SAME
 * precise type a Zod field gets for free — type AND the validation keywords (format, numeric/string
 * bounds, array bounds, default/example) so a typed non-Zod field is REAL JSON Schema, never a bare
 * permissive `string`. Purely additive: a field that sets none lowers exactly as before.
 */
export interface JsonSchemaHint {
  /** The JSON-Schema `type` to emit (e.g. `"boolean"`, `"number"`, `"array"`). */
  readonly type?: JsonSchemaType;
  /** Allowed values for an enum-like field, emitted as JSON-Schema `enum`. */
  readonly enum?: readonly unknown[];
  /** The element schema for an `array` field, emitted as JSON-Schema `items`. */
  readonly items?: Record<string, unknown>;
  /** A single allowed value, emitted as JSON-Schema `const` (mirrors a literal field). */
  readonly const?: unknown;
  /** The property schemas for an `object` field, emitted as JSON-Schema `properties`. */
  readonly properties?: Record<string, unknown>;
  /** A semantic `format` for a typed string (e.g. `"date-time"`, `"email"`, `"uuid"`, `"uri"`). */
  readonly format?: JsonSchemaStringFormat;
  /** Inclusive lower bound for a `number`/`integer` (JSON-Schema `minimum`). */
  readonly minimum?: number;
  /** Inclusive upper bound for a `number`/`integer` (JSON-Schema `maximum`). */
  readonly maximum?: number;
  /** Exclusive lower bound for a `number`/`integer` (JSON-Schema `exclusiveMinimum`). */
  readonly exclusiveMinimum?: number;
  /** Exclusive upper bound for a `number`/`integer` (JSON-Schema `exclusiveMaximum`). */
  readonly exclusiveMaximum?: number;
  /** A divisor a `number`/`integer` must be a multiple of (JSON-Schema `multipleOf`). */
  readonly multipleOf?: number;
  /** Minimum length of a `string` (JSON-Schema `minLength`). */
  readonly minLength?: number;
  /** Maximum length of a `string` (JSON-Schema `maxLength`). */
  readonly maxLength?: number;
  /** An ECMA-262 regular-expression source a `string` must match (JSON-Schema `pattern`). */
  readonly pattern?: string;
  /** Minimum number of elements in an `array` (JSON-Schema `minItems`). */
  readonly minItems?: number;
  /** Maximum number of elements in an `array` (JSON-Schema `maxItems`). */
  readonly maxItems?: number;
  /** Whether an `array`'s elements must be unique (JSON-Schema `uniqueItems`). */
  readonly uniqueItems?: boolean;
  /** A default value documented for the field (OpenAPI/JSON-Schema `default`). */
  readonly default?: unknown;
  /** A single representative example value (OpenAPI 3.1 `example`). */
  readonly example?: unknown;
  /**
   * Whether the field may also be `null`. In OpenAPI 3.1 / JSON-Schema 2020-12 this widens `type`
   * to the tuple `[<type>, "null"]` (NOT the OAS 3.0 `nullable` keyword). Ignored without a `type`.
   */
  readonly nullable?: boolean;
}

/** One field of a collection — its Standard-Schema is the ONE validator reused by every surface. */
export interface FieldDef {
  readonly name: string;
  /** Zod-via-Standard-Schema by default; swappable to Valibot/ArkType (Appendix L.3). */
  readonly schema: StandardSchemaV1;
  /** Eligible as a REST query param (and MCP tool arg / GraphQL filter arg). */
  readonly filterable?: boolean;
  /** Flows into OpenAPI descriptions (and MCP tool descriptions). */
  readonly description?: string;
  /**
   * Optional EXPLICIT, portable JSON-Schema hint for the OpenAPI lowering, used when the field's
   * validator vendor carries no sniffable Zod `_def` (Valibot/ArkType/hand-rolled). When set it
   * wins over auto-detection; when unset the lowering falls back to the Zod sniff then the
   * conservative `string` default (FR-004, FR-015). Purely additive.
   */
  readonly jsonSchema?: JsonSchemaHint;
}

/** A collection of facts, e.g. `jobs`. */
export interface CollectionDef {
  readonly name: string;
  readonly fields: readonly FieldDef[];
  /** Declared content guidance -> MCP prompts (§72.5). Unused by REST, kept for shape parity. */
  readonly guidance?: string;
}

/**
 * The whole site's data shape, declared ONCE (FR-001). Surfaces read this; none owns it.
 * `types` aliases `collections` for the §74.1 Pothos lowering (`dataSchema.types`).
 */
export interface DataDefinition {
  readonly collections: readonly CollectionDef[];
  readonly types: readonly CollectionDef[];
}

/* ------------------------------------------------------------------ contribution shape */

/** read = projection-only surface; act = mutating surface (not generated until D11/auth — §FR-013). */
export type Capability = "read" | "act";

/** h3, Yoga, and the MCP SDK are all Fetch-native (§36) — every surface is a Fetch handler. */
export type FetchHandler = (req: Request) => Response | Promise<Response>;

/** Least-privilege resources a plugin declares; the kernel grants ONLY these (§9, FR-016, NFR-009). */
export interface ResourceNeeds {
  readonly network?: readonly string[];
  /** BY NAME, never inline (NFR-009). */
  readonly secrets?: readonly string[];
  readonly fs?: readonly string[];
}

/**
 * What `@ever-zero/proto-rest` adds via `reg.get(ProtocolPoint).add(...)`.
 *
 * Structurally a superset of @ever-zero/plugin's `ProtocolContribution` placeholder
 * (`{ path: string; build: (...args: unknown[]) => unknown }`), so it is assignable to the
 * point's item type at the call site while carrying the richer contract fields (FR-008, FR-016).
 */
export interface ProtocolContribution {
  /** Stable, addressable mount path (NFR-006). REST is '/api'. */
  readonly path: string;
  /** Declared so duplicate path/capability claims are surfaced deterministically (FR-017). */
  readonly capabilities: readonly Capability[];
  /** Declared least-privilege needs (FR-016, NFR-009). */
  readonly needs?: ResourceNeeds;
  /** Build the Fetch handler FROM the one data definition (FR-002). The h3 server mounts it (§74.1). */
  build(dataSchema: DataDefinition): FetchHandler;
}
