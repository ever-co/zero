/**
 * @ever-zero/proto-mcp — the provenance / injection guard applied to EVERY surface's inbound args and
 * outbound projection (FR-014; Constitution §5). Security-critical, not a nicety: agents send
 * adversarial `tools/call` args; the guard MUST never let a data-injected instruction execute and
 * MUST never emit an ungrounded assertion presented as fact.
 *
 * In the full system this is owned by `proto-shared` and reused by all four plugins; here we carry a
 * correct, self-contained implementation so `@ever-zero/proto-mcp` is safe standalone. When `proto-shared`
 * publishes the canonical guard, this collapses to a re-export (TODO(M4)).
 *
 * Spec: FR-014; §5.
 */

import { isSourceRefPayload, type SourceRefPayload } from "@ever-zero/core";

import type { Projection, ResponsePlan } from "./types.js";

/** Raised when outbound output would be an ungrounded model assertion presented as fact (§5). */
export class UngroundedOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UngroundedOutputError";
  }
}

/**
 * The guard contract (data-model.md §10). `sanitizeInbound` neutralizes data-injected instructions;
 * `assertGrounded` rejects an ungrounded projection by tracing EVERY served record to a real
 * `SourceRef` in the plan's provenance (a record citing no/forged source is refused — FR-014).
 */
export interface ProvenanceGuard {
  sanitizeInbound(args: unknown): unknown;
  assertGrounded(projection: Projection, plan: ResponsePlan): void;
}

/**
 * Matches ASCII control characters except tab (0x09) and newline (0x0A). Constructed from an
 * escaped string so this source file contains NO literal control bytes.
 */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = new RegExp("[\\x00-\\x08\\x0B-\\x1F\\x7F]", "g");

/** The default adversarial-input bounds the guard enforces. Exported so callers can read them. */
export const DEFAULT_GUARD_LIMITS = {
  /** Maximum recursion depth before a sub-tree is dropped (returns `undefined`). */
  maxDepth: 8,
  /** Maximum string length kept (longer strings are truncated, not rejected). */
  maxStringLength: 8192,
  /** Maximum array length kept (longer arrays are truncated). */
  maxArrayLength: 256,
} as const;

/** Tunable bounds for {@link createProvenanceGuard}. Any omitted bound uses {@link DEFAULT_GUARD_LIMITS}. */
export interface GuardLimits {
  readonly maxDepth?: number;
  readonly maxStringLength?: number;
  readonly maxArrayLength?: number;
}

/**
 * Recursively strip control characters and cap string/array length + recursion depth on inbound
 * args. The guard does NOT interpret arg *content* as instructions — args are DATA routed to the
 * typed Intent, never executed (§5, Edge Case). Schema validation (map-call-to-intent) is the
 * structural gate; this is the content gate so an injected payload cannot smuggle control sequences
 * into logs/prompts downstream, nor exhaust memory/stack via a giant or deeply-nested payload.
 */
function sanitizeValue(
  value: unknown,
  depth: number,
  limits: Required<GuardLimits>,
): unknown {
  if (depth > limits.maxDepth) return undefined; // bound recursion against adversarial deep nesting
  if (typeof value === "string") {
    const cleaned = value.replace(CONTROL_CHARS, "");
    return cleaned.length > limits.maxStringLength
      ? cleaned.slice(0, limits.maxStringLength)
      : cleaned;
  }
  if (Array.isArray(value)) {
    return value.slice(0, limits.maxArrayLength).map((v) => sanitizeValue(v, depth + 1, limits));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = sanitizeValue(v, depth + 1, limits);
    }
    return out;
  }
  return value; // number | boolean | null | undefined — pass through
}

/* ------------------------------------------------------------------ per-record source tracing (FR-014) */

/**
 * The field names a served record may use to point at the `SourceRef` that grounds it. A record
 * traces to its source the same way the REST surface (proto-rest) and the kit IR's
 * `DataBinding { source }` do (Principle 5): the pointer is the source's `id` (or its `uri`). We
 * accept the conventional spellings so a planner/projector is not forced into one key. When a record
 * carries none of these, its own `id` is used as the implicit citation (the ever record identity —
 * `ever://<collection>/<id>` provenance URIs are keyed by it).
 */
const PROVENANCE_POINTER_KEYS: readonly string[] = [
  "_source",
  "_sourceId",
  "sourceId",
  "source",
  "provenance",
  "_provenance",
] as const;

/** The record-identity keys consulted when a record carries no explicit provenance pointer. */
const RECORD_IDENTITY_KEYS: readonly string[] = ["id", "_id"] as const;

/**
 * The trailing path segment of an `ever://<collection>/<id>` provenance URI is the grounded record's
 * identity. Tracing accepts a record whose own `id` matches this segment, so the conventional
 * `{ records: [{ id }], provenance: [{ uri: "ever://coll/id" }] }` pairing grounds without forcing the
 * projector to copy a redundant `_source` onto every record (§E.1; matches the runtime's plan shape).
 */
function trailingUriSegment(uri: string): string | undefined {
  // Drop any query/fragment, then take the final non-empty path segment.
  const path = uri.split(/[?#]/, 1)[0] ?? uri;
  const segments = path.split("/").filter((s) => s.length > 0);
  return segments.length > 0 ? segments[segments.length - 1] : undefined;
}

/**
 * A provenance entry is a usable grounding `SourceRef` when it carries at least one citable
 * pointer — a string `id` OR a string `uri`. @ever-zero/core's `isSourceRefPayload` accepts the canonical
 * `{ id }` form; the runtime's `RenderPlan.provenance` entries are the `{ uri, dataVersion }` form
 * (§E.1), which is an equally well-formed pointer. A forged entry carrying NEITHER (e.g.
 * `{ notAnId: true }`) is not a SourceRef and cannot ground any record.
 */
function isGroundingSourceRef(entry: unknown): entry is SourceRefPayload {
  if (isSourceRefPayload(entry)) return true; // canonical `{ id: string }`
  if (entry === null || typeof entry !== "object") return false;
  const uri = (entry as { uri?: unknown }).uri;
  return typeof uri === "string" && uri.length > 0; // runtime `{ uri }` provenance pointer
}

/**
 * Collect the set of grounding keys a served record is allowed to cite, from the plan's
 * `provenance`. Each entry is structurally validated as a real grounding `SourceRef` — a fabricated
 * pointer that is not a well-formed `SourceRef` is ignored, so it can never satisfy a served claim.
 * The admissible keys for a ref are its `id`, its (optional) `uri`, and that uri's trailing
 * record-identity segment (so a record's `id` traces to an `ever://<collection>/<id>` source).
 */
function collectGroundingKeys(provenance: readonly unknown[]): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const entry of provenance) {
    if (!isGroundingSourceRef(entry)) continue;
    const ref = entry as SourceRefPayload;
    if (typeof ref.id === "string" && ref.id.length > 0) keys.add(ref.id);
    if (typeof ref.uri === "string" && ref.uri.length > 0) {
      keys.add(ref.uri);
      const tail = trailingUriSegment(ref.uri);
      if (tail !== undefined) keys.add(tail);
    }
  }
  return keys;
}

/**
 * Read the source key a record cites: an explicit provenance pointer if present, else the record's
 * own identity (`id`/`_id`). A pointer may be a string or an object (`{ id }` / `{ uri }` / `{ source }`)
 * so a record may embed the ref inline. Returns `undefined` when the record carries no citable key.
 */
function readRecordSourceKey(record: Record<string, unknown>): string | undefined {
  for (const key of PROVENANCE_POINTER_KEYS) {
    if (!(key in record)) continue;
    const raw = record[key];
    if (typeof raw === "string" && raw.length > 0) return raw;
    if (typeof raw === "object" && raw !== null) {
      const inner = raw as { id?: unknown; uri?: unknown; source?: unknown };
      if (typeof inner.id === "string" && inner.id.length > 0) return inner.id;
      if (typeof inner.uri === "string" && inner.uri.length > 0) return inner.uri;
      if (typeof inner.source === "string" && inner.source.length > 0) return inner.source;
    }
  }
  for (const key of RECORD_IDENTITY_KEYS) {
    const raw = record[key];
    if (typeof raw === "string" && raw.length > 0) return raw;
  }
  return undefined;
}

/** Does this record assert facts beyond its own provenance pointer/identity envelope? */
function recordAssertsFacts(record: Record<string, unknown>): boolean {
  for (const key of Object.keys(record)) {
    if (!PROVENANCE_POINTER_KEYS.includes(key) && !RECORD_IDENTITY_KEYS.includes(key)) {
      return true;
    }
  }
  // A bare identity record (only `id`) is still a served fact ("this record exists") — it must
  // trace to a source like any other. Only a truly empty object asserts nothing.
  return Object.keys(record).length > 0;
}

/**
 * The shared grounding check both the default guard and any custom guard use (FR-014, §5). This is
 * REST-style per-record SourceRef tracing — the same trace the proto-rest surface applies:
 *
 *  1. A plan with neither records nor provenance has nothing grounded to project — refused.
 *  2. A provenance-only plan (no records) is grounded: the projector emits the SourceRefs themselves
 *     (the kit-IR grounding path), nothing fabricated.
 *  3. When the plan carries records, EVERY record is traced to a real `SourceRef`: it must cite a
 *     source (an explicit `_source`/`sourceId` pointer, or its own `id`) AND that key must resolve to
 *     a `SourceRef` the plan actually retrieved. A record citing NO source, or a FORGED source (a key
 *     absent from the plan's grounding provenance), is rejected as a model assertion presented as
 *     fact (Principle 5; §E.1 `Plan.provenance: SourceRef[]`).
 */
function assertGroundedImpl(projection: Projection, plan: ResponsePlan): void {
  const records = plan.records ?? [];
  const provenance = plan.provenance ?? [];
  const hasRecords = records.length > 0;
  const hasProvenance = provenance.length > 0;

  // (1) Nothing grounded at all.
  if (!hasRecords && !hasProvenance) {
    throw new UngroundedOutputError(
      `refusing to project ungrounded ${projection.audience} output: plan carries no records or provenance`,
    );
  }

  // (2) Provenance-only: the SourceRefs are themselves the grounded output; no records to trace.
  if (!hasRecords) return;

  // (3) Records present — trace each to a real SourceRef. A record can only be grounded by a
  // provenance entry, so a records-only plan (no provenance) is, by definition, ungrounded: there is
  // no SourceRef any record could cite.
  const groundingKeys = collectGroundingKeys(provenance);
  for (const record of records) {
    if (!recordAssertsFacts(record)) continue; // a truly empty {} asserts nothing
    const sourceKey = readRecordSourceKey(record);
    if (sourceKey === undefined) {
      throw new UngroundedOutputError(
        `refusing to project ungrounded ${projection.audience} output: a record cites no grounding SourceRef`,
      );
    }
    if (!groundingKeys.has(sourceKey)) {
      throw new UngroundedOutputError(
        `refusing to project ungrounded ${projection.audience} output: record cites source "${sourceKey}" that is not in the plan's grounding provenance`,
      );
    }
  }
}

/**
 * Build a {@link ProvenanceGuard} with custom adversarial-input bounds. Defaults to
 * {@link DEFAULT_GUARD_LIMITS} (so `createProvenanceGuard()` is behaviour-identical to the
 * {@link defaultProvenanceGuard}). The grounding rule is fixed (security-critical, not tunable).
 * Stateless and deterministic.
 */
export function createProvenanceGuard(limits: GuardLimits = {}): ProvenanceGuard {
  const resolved: Required<GuardLimits> = {
    maxDepth: limits.maxDepth ?? DEFAULT_GUARD_LIMITS.maxDepth,
    maxStringLength: limits.maxStringLength ?? DEFAULT_GUARD_LIMITS.maxStringLength,
    maxArrayLength: limits.maxArrayLength ?? DEFAULT_GUARD_LIMITS.maxArrayLength,
  };
  return {
    sanitizeInbound(args: unknown): unknown {
      return sanitizeValue(args, 0, resolved);
    },
    assertGrounded: assertGroundedImpl,
  };
}

/** The default guard used by the MCP surface. Stateless and deterministic. */
export const defaultProvenanceGuard: ProvenanceGuard = createProvenanceGuard();
