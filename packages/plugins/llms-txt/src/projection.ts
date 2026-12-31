/**
 * @ever-zero/llms-txt — the `agent-markdown` projection + the provenance/injection guard.
 *
 * Every surface lowers the shared plan via `RenderEngine.project(plan, 'agent-markdown')` and then
 * passes the result through a single grounding/injection guard (data-model §4/§10; FR-014; §5):
 *   - inbound args are sanitized so a data-injected instruction is never executed;
 *   - outbound bodies are derived ONLY from repo facts, so nothing ungrounded is emitted.
 *
 * llms.txt is a *read* surface with no agent inference on the hot path: its "projection" is the
 * deterministic Markdown serialization of a `ContentSource` (the same Markdown a `.md` URL /
 * `Accept: text/markdown` request returns, FR-012). When `RenderEngine.project` is published in
 * `@ever-zero/core`, `markdownProjection` becomes a thin adapter over it; until then it is the
 * deterministic fact-only serializer below.
 *
 * TODO(M1): move `markdownProjection` + `provenanceGuard` to `@ever-zero/proto-shared`
 * (`projection.ts` + `provenance.ts`) so all four `proto-*` share ONE projection adapter and ONE
 * guard (plan Project Structure; NFR-001). The signatures are stable so the move is a re-export.
 */

import type { ContentSource, Projection } from './types.js';

/**
 * Deterministic `agent-markdown` projection of a content source. Pure: the same source always
 * yields the same body (NFR-005). Emits ONLY repo facts (title, description, body) — never a
 * model assertion (§5, FR-014).
 */
export function markdownProjection(source: ContentSource): Projection {
  const lines: string[] = [`# ${source.title}`];
  if (source.description) {
    lines.push('', `> ${source.description}`);
  }
  // Prefer the source's own `agent-markdown` body when the repo supplies one (FR-012); otherwise
  // the projection is the heading + description alone — still grounded, never fabricated (§5).
  if (source.markdown && source.markdown.trim().length > 0) {
    lines.push('', source.markdown.trim());
  }
  return {
    audience: 'agent-markdown',
    contentType: 'text/markdown',
    // Normalize source line endings before joining so a trailing CR in one field
    // cannot pair with a separator inserted by the serializer.
    body: lines.map((line) => line.replace(/\r\n/g, '\n')).join('\n'),
  };
}

/**
 * The grounding / injection guard applied to every surface (FR-014, §5). For llms.txt it is the
 * security-critical seam that keeps the index honest: inbound args are structurally sanitized (a
 * data-injected instruction can never be returned for execution), and outbound bodies must be
 * grounded, repo-derived Markdown.
 */
export interface ProvenanceGuard {
  /**
   * Neutralize data-injected instructions: recursively strip control characters and cap
   * string/array length + recursion depth so an injected payload can never smuggle control
   * sequences downstream nor exhaust memory/stack. The returned value is inert DATA, never executed
   * (§5). A non-plain inbound (e.g. a Fetch `Request`) carries no caller-controlled data fields, so
   * it is dropped to `undefined`.
   */
  sanitizeInbound(args: unknown): unknown;
  /** Reject output that is not a grounded, repo-derived projection (§5, FR-014). */
  assertGrounded(projection: Projection): void;
}

/** Marker thrown by {@link provenanceGuard.assertGrounded} on an ungrounded projection. */
export class UngroundedProjectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UngroundedProjectionError';
  }
}

/**
 * Matches ASCII control characters except tab (0x09) and newline (0x0A). Constructed from an
 * escaped string so this source file contains NO literal control bytes (mirrors the proto-shared
 * sanitizer so all four `proto-*` strip the same set).
 */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = new RegExp('[\\x00-\\x08\\x0B-\\x1F\\x7F]', 'g');

/** The adversarial-input bounds the inbound sanitizer enforces (mirrors proto-mcp's defaults). */
const SANITIZE_LIMITS = {
  /** Maximum recursion depth before a sub-tree is dropped (returns `undefined`). */
  maxDepth: 8,
  /** Maximum string length kept (longer strings are truncated, not rejected). */
  maxStringLength: 8192,
  /** Maximum array length kept (longer arrays are truncated). */
  maxArrayLength: 256,
} as const;

/**
 * A plain data container is the only shape carrying caller-controlled fields we sanitize element by
 * element. A class instance (a Fetch `Request`, `URL`, `Map`, …) is NOT plain data — its fields are
 * runtime machinery, not caller content — so it is dropped to `undefined` rather than walked.
 */
function isPlainContainer(value: object): boolean {
  if (Array.isArray(value)) return true;
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === null || proto === Object.prototype;
}

/**
 * Recursively strip control characters and cap string/array length + recursion depth on inbound
 * args. Content is DATA routed to a typed surface, never executed (§5): this is the content gate so
 * an injected payload cannot smuggle control sequences into logs/prompts downstream, nor exhaust
 * memory/stack via a giant or deeply-nested payload. Mirrors proto-mcp's `sanitizeValue` so the seam
 * is uniform across all `proto-*`.
 */
function sanitizeValue(value: unknown, depth: number): unknown {
  if (depth > SANITIZE_LIMITS.maxDepth) return undefined; // bound recursion against deep nesting
  if (typeof value === 'string') {
    const cleaned = value.replace(CONTROL_CHARS, '');
    return cleaned.length > SANITIZE_LIMITS.maxStringLength
      ? cleaned.slice(0, SANITIZE_LIMITS.maxStringLength)
      : cleaned;
  }
  if (Array.isArray(value)) {
    return value.slice(0, SANITIZE_LIMITS.maxArrayLength).map((v) => sanitizeValue(v, depth + 1));
  }
  if (value !== null && typeof value === 'object') {
    // Only plain data containers are walked; a Request/URL/etc. carries no caller content -> drop it.
    if (!isPlainContainer(value)) return undefined;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = sanitizeValue(v, depth + 1);
    }
    return out;
  }
  return value; // number | boolean | null | undefined — pass through
}

/**
 * The set of markers that can ONLY appear in an ungrounded/forged body — the deterministic
 * repo-derived serializer never emits them. A control byte or a Unicode line/paragraph separator in
 * the body is evidence the text did NOT come from the fact-only `markdownProjection` and may carry an
 * injected directive — reject rather than serve it (§5; defense-in-depth for a future dynamic body).
 */
// eslint-disable-next-line no-control-regex
const UNGROUNDED_BODY_MARKERS = new RegExp('[\\x00-\\x08\\x0B-\\x1F\\x7F\\u2028\\u2029]');

/**
 * The default guard. llms.txt has no live agent inference, so a grounded body is exactly the
 * deterministic, repo-derived Markdown the serializer produced. `assertGrounded` proves the
 * projection is that — a real `agent-markdown` Projection whose body is a non-empty string free of
 * control/separator bytes that only an ungrounded or injected source could introduce. The guard is
 * uniform with the other `proto-*` so a future dynamic body cannot slip an ungrounded claim past it.
 */
export const provenanceGuard: ProvenanceGuard = {
  sanitizeInbound(args: unknown): unknown {
    return sanitizeValue(args, 0);
  },
  assertGrounded(projection: Projection): void {
    // Reject a missing projection object with a CLEAR domain error rather than letting a property
    // access throw an opaque TypeError (defense-in-depth; the static path always supplies one).
    if (projection === null || typeof projection !== 'object') {
      throw new UngroundedProjectionError(
        'llms.txt projection must be a grounded, repo-derived Projection object',
      );
    }
    if (typeof projection.body !== 'string') {
      throw new UngroundedProjectionError(
        'llms.txt projection body must be a deterministic, repo-derived string',
      );
    }
    // A grounded llms.txt body is the model-native READ surface: it MUST be the agent-markdown
    // projection. A body claiming another audience did not come from this serializer.
    if (projection.audience !== 'agent-markdown') {
      throw new UngroundedProjectionError(
        `llms.txt projection must be agent-markdown, got "${String(projection.audience)}"`,
      );
    }
    // The deterministic serializer always emits at least the `# <title>` heading; an empty body has
    // nothing repo-derived to serve.
    if (projection.body.length === 0) {
      throw new UngroundedProjectionError(
        'llms.txt projection body is empty — nothing repo-derived to serve',
      );
    }
    // Control / line-separator bytes never appear in fact-only Markdown; their presence means the
    // body did not come from the grounded serializer (a possible injected directive). Reject it.
    if (UNGROUNDED_BODY_MARKERS.test(projection.body)) {
      throw new UngroundedProjectionError(
        'llms.txt projection body contains control/separator bytes a grounded serializer never emits',
      );
    }
  },
};
