/**
 * The validator-agnostic description layer.
 * @ever-zero/core · packages/core/src/schema/standard-schema.ts
 *
 * The same field definitions describe the Agent's `Output` AND feed validation — and the
 * validator (Zod by default) is replaceable without touching the `AgentProvider` contract.
 * `@ever-zero/core` depends ONLY on this interface, never on Zod/Valibot/ArkType (D9; FR-013;
 * NFR-004; Appendix L.3). Zod, Valibot, and ArkType all already expose the `~standard` shape.
 *
 * This mirrors the published Standard-Schema spec (`@standard-schema/spec`). We re-declare a
 * minimal, structurally-compatible subset here so the core has zero runtime imports; an adapter
 * built on the real `@standard-schema/spec` types satisfies this by structural typing.
 */

/** One validation failure: a human-readable message plus an optional path to the offending node. */
export interface StandardSchemaIssue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>;
}

/** Success: the parsed, typed value. */
export interface StandardSchemaSuccess<T> {
  readonly value: T;
  readonly issues?: undefined;
}

/** Failure: a non-empty list of issues, no value. */
export interface StandardSchemaFailure {
  readonly issues: ReadonlyArray<StandardSchemaIssue>;
}

/** The discriminated result of {@link StandardSchemaProps.validate}. */
export type StandardSchemaResult<T> =
  | StandardSchemaSuccess<T>
  | StandardSchemaFailure;

/** The inner `~standard` payload every conforming validator library exposes. */
export interface StandardSchemaProps<Input, Output = Input> {
  /** Spec version; pinned to 1 for forward compatibility. */
  readonly version: 1;
  /** The library that produced this schema, e.g. "zod" — RECORDED, never imported by core. */
  readonly vendor: string;
  /** Validate (and parse) an unknown input into `Output`, or report issues. May be async. */
  readonly validate: (
    value: unknown,
  ) => StandardSchemaResult<Output> | Promise<StandardSchemaResult<Output>>;
  /** Optional phantom carrier for input/output type inference; never read at runtime. */
  readonly types?: { readonly input: Input; readonly output: Output };
}

/**
 * The validator-agnostic schema interface the shapes are described against.
 * Structurally identical to `@standard-schema/spec`'s `StandardSchemaV1`.
 */
export interface StandardSchema<Input, Output = Input> {
  readonly "~standard": StandardSchemaProps<Input, Output>;
}

/** Convenience alias matching the spec's exported name. */
export type StandardSchemaV1<Input = unknown, Output = Input> = StandardSchema<
  Input,
  Output
>;

/** Infer the validated output type of a schema. */
export type InferOutput<S extends StandardSchema<unknown>> =
  S extends StandardSchema<unknown, infer O> ? O : never;

/** Infer the accepted input type of a schema. */
export type InferInput<S extends StandardSchema<unknown>> =
  S extends StandardSchema<infer I, unknown> ? I : never;

/** Narrowing guard: did validation succeed? Works on sync results. */
export function isSchemaSuccess<T>(
  result: StandardSchemaResult<T>,
): result is StandardSchemaSuccess<T> {
  return (result as StandardSchemaFailure).issues === undefined;
}

/**
 * Narrowing guard: did validation FAIL? The exact complement of {@link isSchemaSuccess}, provided
 * so call sites can narrow to {@link StandardSchemaFailure} (and read `.issues`) without a manual
 * `!isSchemaSuccess(...)` negation.
 */
export function isSchemaFailure<T>(
  result: StandardSchemaResult<T>,
): result is StandardSchemaFailure {
  return (result as StandardSchemaFailure).issues !== undefined;
}

/**
 * Read the recording-only `vendor` tag a conforming schema carries (e.g. "zod", "valibot").
 * Useful for diagnostics / cache-key composition; never imports or couples to that vendor.
 */
export function getSchemaVendor(schema: StandardSchema<unknown>): string {
  return schema["~standard"].vendor;
}

/**
 * Structural guard that a value carries the `~standard` Standard-Schema shape. Lets adapters and
 * the conformance suite assert "this is a schema carrier" at runtime without importing any
 * validator. Checks the marker object and its `version`/`vendor`/`validate` members.
 */
export function isStandardSchema(value: unknown): value is StandardSchema<unknown> {
  if (typeof value !== "object" || value === null) return false;
  const std = (value as { "~standard"?: unknown })["~standard"];
  if (typeof std !== "object" || std === null) return false;
  const props = std as Partial<StandardSchemaProps<unknown>>;
  return (
    props.version === 1 &&
    typeof props.vendor === "string" &&
    typeof props.validate === "function"
  );
}

/**
 * Run a schema's validator and normalise the (possibly async) result to a Promise.
 * Pure plumbing — calls only the schema's own `validate`; core imports no validator.
 */
export async function validate<I, O>(
  schema: StandardSchema<I, O>,
  value: unknown,
): Promise<StandardSchemaResult<O>> {
  return schema["~standard"].validate(value);
}

/**
 * Run a schema's validator on the SYNCHRONOUS fast path. Returns the sync result directly, or
 * `undefined` when the validator chose to resolve asynchronously (a `Promise`). Callers that can
 * only proceed synchronously (e.g. a hot render path) use this to avoid an `await`, falling back to
 * {@link validate} when it returns `undefined`. Pure plumbing — no validator is imported.
 */
export function validateSync<I, O>(
  schema: StandardSchema<I, O>,
  value: unknown,
): StandardSchemaResult<O> | undefined {
  const result = schema["~standard"].validate(value);
  return result instanceof Promise ? undefined : result;
}
