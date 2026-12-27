/**
 * @ever-zero/proto-rest — intent normalization, the provenance/injection guard, and the projection
 * adapter that lowers ONE shared plan to the REST audience (`agent-json`).
 *
 * This is where the bi-modal invariant lives (§42 p. 106, FR-010): a human `GET
 * /api/jobs?team=robotics` MUST normalize to the SAME `Intent` an MCP `tools/call
 * list_jobs{team:"robotics"}` does, so the two requests share every cache-key field EXCEPT
 * `audience` and warm each other (NFR-004). The REST surface owns only ingress + the final
 * `project(plan, audience)` lowering; the middle band (resolve/ground/cache/agent) is the fixed
 * runtime and is consumed through the resolved `RenderEngine`, never re-planned here (FR-011).
 *
 * `Untrusted<T>` (from @ever-zero/core) brands inbound args so a data-injected instruction can never be
 * treated as trusted/executable (Constitution Principle 5; FR-014).
 */

import {
  brandUntrusted,
  isSourceRefPayload,
  unwrap,
  type SourceRefPayload,
  type Untrusted,
} from "@ever-zero/core";

/**
 * The normalized meaning of a request — the shared anchor across human and agent paths.
 * Bit-identical for `GET /api/jobs?team=robotics` and `list_jobs{team:"robotics"}` (FR-010).
 *
 * Field set mirrors @ever-zero/runtime's `Intent` (collection + filters) so this surface's intent feeds
 * the same pipeline without translation.
 */
export interface Intent {
  readonly collection: string;
  readonly filters: Record<string, string>;
}

/**
 * Normalize a validated REST request to the shared `Intent`.
 *
 * The argument ENCODING differs across surfaces (query string vs JSON-RPC params); the resulting
 * `Intent` does NOT (spec Edge Case; FR-010). Filter keys are sorted so the intent — and the cache
 * key derived from it — is deterministic regardless of param order (NFR-004, NFR-005).
 */
export function normalizeIntent(
  collection: string,
  validatedArgs: Record<string, unknown>,
): Intent {
  const filters: Record<string, string> = {};
  for (const key of Object.keys(validatedArgs).sort()) {
    const raw = validatedArgs[key];
    // `undefined` would stringify to the literal "undefined" and silently corrupt the cache key;
    // an unset filter is simply absent (it never participates in the intent). Everything else is
    // canonicalized to its string form so the key is encoding-agnostic (FR-010, NFR-004).
    if (raw === undefined) continue;
    filters[key] = String(raw);
  }
  return { collection, filters };
}

/* ------------------------------------------------------------------ projection */

/** The render IR re-used from 004; the protocol layer never defines a second plan. */
export type ResponsePlan = unknown;

/** The audiences this surface emits (a subset of the runtime's `Audience`). */
export type RestAudience = "agent-json" | "human-html";

/** The cheap, deterministic lowering of ONE plan to a target representation (§3, NFR-005). */
export interface Projection {
  readonly audience: RestAudience;
  readonly contentType: "application/json" | "text/html" | string;
  readonly body: string;
}

/**
 * The slice of `RenderEngine` the REST surface lowers through. Structurally compatible with
 * @ever-zero/runtime's `RenderEngine.project(plan, audience)`; kept minimal so this plugin depends on
 * the seam, not a concrete engine (FR-011, §75.3).
 */
export interface ProjectionEngine {
  project(plan: ResponsePlan, audience: RestAudience): Projection | Promise<Projection>;
}

/* ------------------------------------------------------------------ provenance / injection guard */

/**
 * Applied to EVERY inbound arg and outbound projection (FR-014; Constitution Principle 5).
 * Output stays grounded + provenanced; data-injected instructions are never executed.
 */
export interface ProvenanceGuard {
  /** Brand inbound args as untrusted so no string field is ever treated as an instruction. */
  sanitizeInbound<T>(args: T): Untrusted<T>;
  /** Reject a projection that is an ungrounded model assertion presented as fact. */
  assertGrounded(projection: Projection, plan: ResponsePlan): void;
}

/** Raised when a projection cannot be shown to be grounded (FR-014). */
export class UngroundedOutputError extends Error {
  override readonly name = "UngroundedOutputError";
}

/* ------------------------------------------------------------------ grounding trace (FR-014) */

/**
 * The grounding evidence carried alongside a plan: the `SourceRef`s the Agent retrieved before
 * planning (Constitution Principle 5; design §E.1 `Plan.provenance: SourceRef[]`). Structurally
 * compatible with @ever-zero/runtime's `RenderPlan.provenance` and @ever-zero/core's `Plan.provenance`. The
 * plan reaches this surface typed as `unknown` (FR-011 — the protocol layer never re-plans), so the
 * guard narrows it defensively below rather than importing a concrete plan type.
 */
interface GroundedPlanShape {
  /** The grounding pointers each served claim must trace back to (design §E.1, §15.2). */
  readonly provenance: readonly unknown[];
}

/**
 * The field names a served record may use to point at the `SourceRef` that grounds it. A REST
 * record traces to its source the same way the kit IR's `DataBinding { source }` does (P5): the
 * pointer is the source's `id` (or its `uri`). We accept the conventional spellings so a projection
 * adapter is not forced into one key.
 */
const PROVENANCE_POINTER_KEYS: readonly string[] = [
  "_source",
  "_sourceId",
  "sourceId",
  "source",
  "provenance",
  "_provenance",
] as const;

/**
 * Narrow an opaque plan to {@link GroundedPlanShape}: it must be an object carrying a `provenance`
 * array. A plan WITHOUT this shape is, by definition, ungrounded — there is no evidence to trace
 * served fields to (Principle 5).
 */
function hasProvenanceArray(plan: unknown): plan is GroundedPlanShape {
  return (
    typeof plan === "object" &&
    plan !== null &&
    Array.isArray((plan as { provenance?: unknown }).provenance)
  );
}

/**
 * Collect the set of grounding keys a served field is allowed to cite, from the plan's
 * `provenance`. Each entry is unwrapped (provenance refs are `Untrusted<SourceRefPayload>`) and
 * structurally validated as a real `SourceRef` — a fabricated pointer that is not a well-formed
 * `SourceRef` is ignored, so it can never satisfy a served claim. Both the `id` and the (optional)
 * `uri` are admissible citation keys, since adapters reference either.
 */
function collectGroundingKeys(provenance: readonly unknown[]): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const entry of provenance) {
    // `SourceRef` is `Untrusted<SourceRefPayload>` — structurally the payload with a type-only
    // brand. `isSourceRefPayload` reads the shape directly; no unwrap call is needed at runtime.
    if (!isSourceRefPayload(entry)) continue;
    const ref = entry as SourceRefPayload;
    keys.add(ref.id);
    if (typeof ref.uri === "string" && ref.uri.length > 0) keys.add(ref.uri);
  }
  return keys;
}

/**
 * Read the provenance pointer a served record cites, if any. Returns the cited source key (a
 * `SourceRef.id` or `.uri`) or `undefined` when the record carries no pointer. A pointer that is
 * an object (`{ id }` / `{ source }`) is resolved to its inner key so a record may embed the ref
 * inline.
 */
function readProvenancePointer(record: Record<string, unknown>): string | undefined {
  for (const key of PROVENANCE_POINTER_KEYS) {
    if (!(key in record)) continue;
    const raw = record[key];
    if (typeof raw === "string" && raw.length > 0) return raw;
    if (typeof raw === "object" && raw !== null) {
      const inner = raw as { id?: unknown; uri?: unknown; source?: unknown };
      // The `{ source: ... }` inline form IS exercised (its inner key is itself a provenance-pointer
      // key, so the nested object stays inert). The `{ id }` / `{ uri }` inline forms cannot be served
      // through this guard: `id`/`uri` are NOT provenance-pointer keys, so collectServedRecords would
      // re-flag the nested object as an ungrounded fact-bearing record and reject the projection — so
      // these two arms are defense-in-depth, unreachable from any output the guard would admit.
      /* v8 ignore next 2 */
      if (typeof inner.id === "string" && inner.id.length > 0) return inner.id;
      if (typeof inner.uri === "string" && inner.uri.length > 0) return inner.uri;
      if (typeof inner.source === "string" && inner.source.length > 0) return inner.source;
    }
  }
  return undefined;
}

/**
 * Walk the served JSON value and yield every record that carries data the client will treat as
 * fact. A "served record" is any plain object in the projected body (top-level, inside arrays, or
 * nested) — these are the units whose claims must trace to a grounding source. Scalars and arrays
 * are containers, not assertions, so only their object members are collected.
 */
function collectServedRecords(value: unknown, out: Record<string, unknown>[]): void {
  if (Array.isArray(value)) {
    for (const item of value) collectServedRecords(item, out);
    return;
  }
  if (typeof value === "object" && value !== null) {
    out.push(value as Record<string, unknown>);
    for (const nested of Object.values(value as Record<string, unknown>)) {
      if (typeof nested === "object" && nested !== null) collectServedRecords(nested, out);
    }
  }
}

/**
 * Does this served record assert facts that require grounding? A record with no own data fields
 * (e.g. an empty object, or a pure envelope whose only keys are the provenance pointer itself) is
 * inert — it makes no claim, so it needs no source. Any record with at least one non-pointer field
 * is a factual assertion and MUST cite a grounding `SourceRef`.
 */
function recordAssertsFacts(record: Record<string, unknown>): boolean {
  for (const key of Object.keys(record)) {
    if (!PROVENANCE_POINTER_KEYS.includes(key)) return true;
  }
  return false;
}

/**
 * The default guard the REST surface applies.
 *
 * - `sanitizeInbound` brands args `Untrusted<T>` (a type-level firewall): downstream code must
 *   explicitly `unwrap` before use, which keeps a data-injected instruction from silently flowing
 *   into a trusted position (§5; FR-014).
 * - `assertGrounded` traces provenance for real: it narrows the plan to its grounding
 *   `SourceRef[]`, parses the served JSON body, and asserts EVERY served record that asserts a fact
 *   cites a grounding source the plan actually retrieved. An ungrounded record — one that cites no
 *   source, or cites a source not present in the plan's provenance — is rejected as a model
 *   assertion presented as fact (Principle 5; §E.1 `Plan.provenance: SourceRef[]`).
 *
 * The trace is structural, not type-coupled: the plan arrives typed as `unknown` (FR-011, the
 * protocol layer never re-plans), so the guard validates its `provenance` against @ever-zero/core's
 * `isSourceRefPayload` rather than importing a concrete plan type.
 */
export const defaultProvenanceGuard: ProvenanceGuard = {
  sanitizeInbound<T>(args: T): Untrusted<T> {
    return brandUntrusted(args);
  },
  assertGrounded(projection: Projection, plan: ResponsePlan): void {
    // (1) A present plan is the precondition for any grounding at all (Principle 5).
    if (plan === undefined || plan === null) {
      throw new UngroundedOutputError(
        "Refusing to serve a REST projection without a grounded plan (FR-014).",
      );
    }
    // (2) An empty body carries no served field — nothing to ground, nothing to serve.
    if (projection.body.length === 0) {
      throw new UngroundedOutputError(
        "Refusing to serve an empty, ungroundable REST projection (FR-014).",
      );
    }

    // Non-JSON audiences (e.g. text/html) are not field-traced here: this guard's provenance trace
    // is defined over the structured agent-json body. The two checks above still apply.
    const isJsonBody =
      projection.audience === "agent-json" ||
      projection.contentType === "application/json" ||
      projection.contentType.endsWith("+json");
    if (!isJsonBody) return;

    // (3) Parse the served body. A body that claims to be JSON but does not parse cannot be shown
    // to be grounded — refuse it rather than serving an opaque blob (defense-in-depth).
    let served: unknown;
    try {
      served = JSON.parse(projection.body);
    } catch {
      throw new UngroundedOutputError(
        "Refusing to serve a REST projection whose JSON body cannot be parsed to verify grounding (FR-014).",
      );
    }

    // (4) Narrow the plan to its grounding evidence. A plan without a `provenance` array carries no
    // SourceRefs — every served field would be an ungrounded assertion.
    if (!hasProvenanceArray(plan)) {
      throw new UngroundedOutputError(
        "Refusing to serve a REST projection whose plan carries no provenance / SourceRef[] (FR-014).",
      );
    }
    const groundingKeys = collectGroundingKeys(plan.provenance);

    // (5) Trace every served fact-bearing record to a real grounding SourceRef. A record that
    // asserts a fact must cite a pointer, and that pointer must resolve to a source the plan
    // actually retrieved — otherwise it is a model assertion presented as fact (Principle 5).
    const records: Record<string, unknown>[] = [];
    collectServedRecords(served, records);
    for (const record of records) {
      if (!recordAssertsFacts(record)) continue;
      const pointer = readProvenancePointer(record);
      if (pointer === undefined) {
        throw new UngroundedOutputError(
          "Refusing to serve a REST projection: a served record cites no grounding SourceRef (FR-014).",
        );
      }
      if (!groundingKeys.has(pointer)) {
        throw new UngroundedOutputError(
          `Refusing to serve a REST projection: served record cites source "${pointer}" that is not in the plan's grounding provenance (FR-014).`,
        );
      }
    }
  },
};

/** Convenience: unwrap a previously-branded inbound value at the single trusted boundary. */
export function trustInbound<T>(args: Untrusted<T>): T {
  return unwrap(args);
}
