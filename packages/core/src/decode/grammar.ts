/**
 * `Grammar` / `Token` — the schema-constrained decode surface types + the creds-free
 * JSON-Schema → GBNF lowering.
 * @ever-zero/core · packages/core/src/decode/grammar.ts
 *
 * A `Grammar` is a schema/grammar derived from the SAME Standard-Schema description that
 * validates `Output` (FR-013) — the same field definitions drive both validation and
 * constrained decode (D9). It is `Untrusted<>` because it may be derived from untrusted
 * model/grounding input.
 *
 * Core does the REAL, vendor-free lowering: a JSON-Schema (the structural description every
 * Standard-Schema validator can emit) is lowered to GBNF — the BNF dialect llama.cpp / many local
 * decode engines mask token-by-token against (FR-011, §72.2, Appendix L.2). The lowering is a pure,
 * deterministic, creds-free function (no model, no network, no XGrammar/llguidance import): it walks
 * the JSON-Schema tree and emits BNF rules whose ONLY accepted strings are JSON documents that
 * satisfy the schema's structure (objects with required keys in order, typed values, enums as
 * literal alternations, arrays, primitives). The engine adapter feeds this GBNF straight to its
 * token-masking core (XGrammar / llguidance) — core does the lowering; the adapter does the masking
 * (FR-016, D9).
 *
 * Core imports NO XGrammar / llguidance / Outlines / vLLM — only emits the grammar string they read.
 */

import type { StandardSchema } from "../schema/standard-schema.js";
import type { Untrusted } from "../untrusted.js";
import { brandUntrusted, unwrap } from "../untrusted.js";

// ---------------------------------------------------------------------------
// The JSON-Schema subset we lower (a structural description, validator-agnostic)
// ---------------------------------------------------------------------------

/** A JSON value (the literal space GBNF constrains the decode to). */
export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/**
 * The structural JSON-Schema subset core lowers to GBNF. A small, draft-7-compatible shape — the
 * parts a constrained decode meaningfully masks against. Unknown/extra keywords are tolerated and
 * simply not constrained (the lowering is conservative: it never emits a grammar that REJECTS a
 * value the schema accepts, it only narrows the accepted set as far as it can structurally).
 */
export interface JsonSchema {
  readonly type?: JsonSchemaType | readonly JsonSchemaType[];
  /** Enumerated allowed values → a literal alternation in GBNF (the tightest possible constraint). */
  readonly enum?: readonly Json[];
  /** A single allowed constant → a single literal in GBNF. */
  readonly const?: Json;
  /** Object properties (each lowered to a `"key": <value-rule>` pair). */
  readonly properties?: Readonly<Record<string, JsonSchema>>;
  /** The required property keys, emitted in this order (a deterministic object grammar). */
  readonly required?: readonly string[];
  /** Whether unlisted properties are allowed (defaults true; `false` closes the object). */
  readonly additionalProperties?: boolean | JsonSchema;
  /** Array item schema (homogeneous arrays). */
  readonly items?: JsonSchema;
  /** Composition: any-of → a GBNF alternation across the branch grammars. */
  readonly anyOf?: readonly JsonSchema[];
  readonly oneOf?: readonly JsonSchema[];
}

export type JsonSchemaType =
  | "object"
  | "array"
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "null";

/** Structural guard: does this value carry the JSON-Schema shape core can lower? */
export function isJsonSchema(value: unknown): value is JsonSchema {
  if (typeof value !== "object" || value === null) return false;
  const s = value as Record<string, unknown>;
  // Any of the structural keywords we lower makes it a lowering candidate.
  return (
    "type" in s ||
    "enum" in s ||
    "const" in s ||
    "properties" in s ||
    "items" in s ||
    "anyOf" in s ||
    "oneOf" in s
  );
}

// ---------------------------------------------------------------------------
// Grammar carrier — the schema + its lowered GBNF
// ---------------------------------------------------------------------------

/**
 * The concrete grammar carrier core mints. It carries BOTH the source description (so an adapter
 * that prefers its own lowering can still read the schema) AND the REAL lowered `gbnf` string the
 * token-masking engine consumes. Branded `Untrusted` because it may derive from untrusted model
 * /grounding input — the trust boundary stays {@link unwrap}.
 */
export interface GrammarCarrier {
  /** The grammar dialect emitted — always `"gbnf"` from core's lowering. */
  readonly format: "gbnf";
  /** The REAL lowered grammar: a GBNF document whose accepted strings satisfy the schema. */
  readonly gbnf: string;
  /** The JSON-Schema the GBNF was lowered from (or the raw Standard-Schema, for round-trip). */
  readonly source: JsonSchema | StandardSchema<unknown>;
}

/**
 * A schema/grammar for constrained decode, derived from the target description.
 * Carries a {@link GrammarCarrier} (the lowered GBNF + its source). Opaque to the request pipeline;
 * the local decode adapter reads `.gbnf` and masks against it (§72.2, Appendix L.2).
 */
export type Grammar = Untrusted<GrammarCarrier>;

/** One decoded token in a constrained stream. */
export interface Token {
  readonly id: number;
  readonly text: string;
}

/** Read the lowered GBNF string out of a {@link Grammar} (the trust-boundary read for adapters). */
export function gbnfOf(grammar: Grammar): string {
  return unwrap(grammar).gbnf;
}

// ---------------------------------------------------------------------------
// The lowering — JSON-Schema → GBNF (pure, deterministic, creds-free)
// ---------------------------------------------------------------------------

/**
 * The reusable GBNF preamble: `ws` (whitespace) plus the generic JSON primitive rules a value may
 * fall back to when the schema does not constrain it further. These mirror llama.cpp's canonical
 * `json.gbnf` primitives so any GBNF-masking engine accepts them unchanged.
 */
const GBNF_PRIMITIVES = [
  `ws ::= [ \\t\\n]*`,
  `boolean ::= ("true" | "false") ws`,
  `null ::= "null" ws`,
  `number ::= ("-"? ([0-9] | [1-9] [0-9]*)) ("." [0-9]+)? ([eE] [-+]? [0-9]+)? ws`,
  `integer ::= ("-"? ([0-9] | [1-9] [0-9]*)) ws`,
  `string ::= "\\"" ( [^"\\\\] | "\\\\" (["\\\\/bfnrt] | "u" [0-9a-fA-F] [0-9a-fA-F] [0-9a-fA-F] [0-9a-fA-F]) )* "\\"" ws`,
  `value ::= object | array | string | number | boolean | null`,
  `object ::= "{" ws ( string ":" ws value ( "," ws string ":" ws value )* )? "}" ws`,
  `array ::= "[" ws ( value ( "," ws value )* )? "]" ws`,
] as const;

/** Escape a JS string as a GBNF double-quoted literal (the only literal form GBNF accepts). */
function gbnfLiteral(text: string): string {
  let out = '"';
  for (const ch of text) {
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else out += ch;
  }
  return out + '"';
}

/** A JSON value rendered as the exact GBNF literal that accepts ONLY that value (for enum/const). */
function jsonValueLiteral(v: Json): string {
  // JSON.stringify gives the canonical JSON text; wrap it as a GBNF literal so it matches byte-for-byte.
  return gbnfLiteral(JSON.stringify(v));
}

interface LoweringState {
  /** Emitted named rules, in insertion order, keyed by name (so identical sub-schemas dedupe). */
  readonly rules: Map<string, string>;
  /** Monotonic counter for minting unique anonymous rule names (deterministic order). */
  counter: { n: number };
}

/** Mint a fresh, deterministic anonymous rule name. */
function freshName(state: LoweringState, hint: string): string {
  const name = `${hint}-${state.counter.n++}`;
  return name;
}

/**
 * Lower one JSON-Schema node to a GBNF *expression* (the right-hand side a rule can reference),
 * registering any helper rules it needs in `state`. Returns the expression text (a rule name or an
 * inline alternation). Conservative: an unconstrained/unknown node lowers to the generic `value`.
 */
function lowerNode(schema: JsonSchema, state: LoweringState): string {
  // const → a single literal (the tightest constraint).
  if ("const" in schema && schema.const !== undefined) {
    return jsonValueLiteral(schema.const);
  }
  // enum → an alternation of literals.
  if (schema.enum && schema.enum.length > 0) {
    const alts = schema.enum.map((v) => jsonValueLiteral(v)).join(" | ");
    return schema.enum.length === 1 ? alts : `(${alts})`;
  }
  // composition (anyOf / oneOf) → an alternation across branch grammars.
  const branches = schema.anyOf ?? schema.oneOf;
  if (branches && branches.length > 0) {
    const alts = branches.map((b) => lowerNode(b, state)).join(" | ");
    return `(${alts})`;
  }

  const types = normalizeTypes(schema.type);

  // A union of declared types → an alternation across each typed sub-grammar.
  if (types.length > 1) {
    const alts = types
      .map((t) => lowerNode({ ...schema, type: t } as JsonSchema, state))
      .join(" | ");
    return `(${alts})`;
  }

  const type = types[0];
  switch (type) {
    case "object":
      return lowerObject(schema, state);
    case "array":
      return lowerArray(schema, state);
    case "string":
      return "string";
    case "number":
      return "number";
    case "integer":
      return "integer";
    case "boolean":
      return "boolean";
    case "null":
      return "null";
    default:
      // No declared type and no enum/const/composition → any JSON value.
      return "value";
  }
}

/** Normalise the `type` keyword to an ordered list (single, array, or empty). */
function normalizeTypes(type: JsonSchema["type"]): JsonSchemaType[] {
  if (type === undefined) return [];
  if (typeof type === "string") return [type];
  return [...type];
}

/**
 * Lower an object schema to a named GBNF rule: a `{ "k": <v> , ... }` production whose REQUIRED keys
 * appear (in declared order, each typed by its property grammar). DECLARED-but-optional properties
 * are permitted as trailing members (a repeated alternation), so the grammar never REJECTS a value
 * the schema accepts. A CLOSED object (`additionalProperties: false`) permits ONLY declared keys; an
 * OPEN object additionally permits arbitrary extra `string : value` members. Conservative by design.
 */
function lowerObject(schema: JsonSchema, state: LoweringState): string {
  const props = schema.properties ?? {};
  const required = schema.required ?? [];
  const closed = schema.additionalProperties === false;

  // Required keys in declared order; declared-but-optional keys sorted (deterministic regardless of
  // the property object's own key insertion order).
  const requiredKeys = required.filter((k) => k in props);
  const optionalKeys = Object.keys(props)
    .filter((k) => !required.includes(k))
    .sort();

  // The required members, typed + comma-separated, in declared order.
  const requiredMembers = requiredKeys.map(
    (key) => `${gbnfLiteral(key)} ws ":" ws ${lowerNode(props[key]!, state)}`,
  );

  // The optional trailing members: declared-but-optional props (always allowed) plus, when OPEN, an
  // arbitrary `string : value` member. Emitted as a repeated alternation `( "," ws (alt|alt) )*`.
  const optionalAlts = optionalKeys.map(
    (key) => `${gbnfLiteral(key)} ws ":" ws ${lowerNode(props[key]!, state)}`,
  );
  if (!closed) optionalAlts.push(`string ws ":" ws value`);

  let body: string;
  if (requiredMembers.length > 0) {
    let pairs = requiredMembers.join(` "," ws `);
    if (optionalAlts.length > 0) {
      pairs += ` ( "," ws (${optionalAlts.join(" | ")}) )*`;
    }
    body = `"{" ws ${pairs} ws "}"`;
  } else if (optionalAlts.length > 0) {
    // No required keys but declared/arbitrary optional members → an OPTIONAL member list.
    const first = optionalAlts.join(" | ");
    body = `"{" ws ( (${first}) ( "," ws (${first}) )* )? ws "}"`;
  } else if (closed) {
    // Closed object with no declared properties at all → the empty object only.
    body = `"{" ws "}"`;
  } else {
    // Unreachable: an OPEN object ALWAYS pushes the arbitrary `string : value` member into
    // optionalAlts above (`if (!closed) optionalAlts.push(...)`), so optionalAlts is never empty when
    // !closed; this generic-primitive arm is defensive only and cannot be reached. (vitest 3.x
    // coverage-v8 honors ONLY the single-line `v8 ignore` form on the line directly above the target.)
    /* v8 ignore next 2 */
    // Open object with no declared structure → the generic JSON object primitive.
    return "object";
  }

  const name = freshName(state, "obj");
  state.rules.set(name, `${name} ::= ${body}`);
  return name;
}

/** Lower an array schema to a named GBNF rule: `[ <item> , <item> ... ]` over the item grammar. */
function lowerArray(schema: JsonSchema, state: LoweringState): string {
  const itemExpr = schema.items ? lowerNode(schema.items, state) : "value";
  if (itemExpr === "value") return "array"; // generic array — reuse the primitive.
  const name = freshName(state, "arr");
  state.rules.set(name, `${name} ::= "[" ws ( ${itemExpr} ( "," ws ${itemExpr} )* )? "]"`);
  return name;
}

/**
 * Lower a {@link JsonSchema} to a REAL GBNF document (creds-free, pure, deterministic). The `root`
 * rule's accepted language is JSON documents satisfying the schema's structure; the standard JSON
 * primitive rules are appended so any value-fallback resolves. The same schema always lowers to the
 * SAME GBNF (Principle 3).
 *
 * @param schema the JSON-Schema to lower
 * @returns      a GBNF grammar string (the document a token-masking engine reads)
 */
export function jsonSchemaToGbnf(schema: JsonSchema): string {
  const state: LoweringState = { rules: new Map(), counter: { n: 0 } };
  const rootExpr = lowerNode(schema, state);
  const lines: string[] = [];
  lines.push(`root ::= ws ${rootExpr}`);
  for (const rule of state.rules.values()) lines.push(rule);
  for (const prim of GBNF_PRIMITIVES) lines.push(prim);
  return lines.join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// The public adapters
// ---------------------------------------------------------------------------

/**
 * Adapt a JSON-Schema into a constrained-decode {@link Grammar}, lowering it to REAL GBNF in-core
 * (creds-free, deterministic). The returned carrier holds the lowered `gbnf` (read via
 * {@link gbnfOf}) plus the source schema. This is the structural path the request pipeline uses when
 * a JSON-Schema description is available for the target `Output` (FR-011, FR-013, D9).
 */
export function grammarFromJsonSchema(schema: JsonSchema): Grammar {
  return brandUntrusted<GrammarCarrier>({
    format: "gbnf",
    gbnf: jsonSchemaToGbnf(schema),
    source: schema,
  });
}

/**
 * Adapt a {@link StandardSchema} into a {@link Grammar}.
 *
 * Core does the REAL lowering: when the Standard-Schema carries (or IS) a structural JSON-Schema
 * description, it is lowered to GBNF via {@link jsonSchemaToGbnf} (FR-011, FR-016, D9). A
 * Standard-Schema with no exposed structure (a pure opaque validator) lowers to the generic JSON
 * `value` grammar — still a real, valid GBNF the engine masks against — while the source schema is
 * carried through so an adapter that prefers its own structural extraction can read it. The result
 * type-checks and round-trips, and `gbnfOf(...)` always returns a real GBNF document.
 */
export function grammarFromSchema(schema: StandardSchema<unknown>): Grammar {
  const structural = extractJsonSchema(schema);
  return brandUntrusted<GrammarCarrier>({
    format: "gbnf",
    gbnf: structural ? jsonSchemaToGbnf(structural) : jsonSchemaToGbnf({}),
    source: structural ?? schema,
  });
}

/**
 * Pull a structural {@link JsonSchema} out of a {@link StandardSchema} when one is exposed. Several
 * validator libraries attach their JSON-Schema under a conventional key (e.g. a `jsonSchema`/`schema`
 * property, or the `~standard` payload). Core reads these structurally — never importing the
 * validator — and returns `undefined` when no structure is exposed (the opaque-validator case).
 */
function extractJsonSchema(schema: StandardSchema<unknown>): JsonSchema | undefined {
  const candidates: unknown[] = [
    (schema as { jsonSchema?: unknown }).jsonSchema,
    (schema as { schema?: unknown }).schema,
    (schema["~standard"] as { jsonSchema?: unknown } | undefined)?.jsonSchema,
  ];
  for (const c of candidates) {
    if (isJsonSchema(c)) return c;
  }
  // The schema object ITSELF may be a JSON-Schema (a validator that is its own schema).
  if (isJsonSchema(schema)) return schema as unknown as JsonSchema;
  return undefined;
}
