/**
 * @ever-zero/proto-mcp-apps — the static-bundle cache key (FR-012, NFR-002).
 *
 * The emitted `ui://` HTML bundle is a PROJECTION, not free-form model markup: for a fixed
 * `(intent, data-version, kit, seed)` it is byte-reproducible and cacheable on the SAME keys as the
 * human HTML projection (§3, §10). This module derives that key. The per-session `ui/*` bridge
 * (handshake, session ids) is LIVE and explicitly EXCLUDED from the key — it is never part of the
 * cached static artifact (NFR-002).
 *
 * Cache-key boundary (was TODO(M-clarify-D7), D7 / research Open Question 1): this module pins the
 *   input FIELDS that key the projection-layer bundle; the encoding is confirmed against the 010 cache
 *   subsystem at integration (the 010 layer applies its own hashing over this stable string). The
 *   field set is now also EXTENDED for the governance external-URL capability: when a `ui://` resource
 *   references an EXTERNAL URL, the FETCHED-and-sanitised content's hash is folded in as a fifth field
 *   (`externalContentHash`) so a changed external resource invalidates the key (a changed external doc
 *   ⇒ a changed key ⇒ a cache miss ⇒ a re-fetch). For a first-party (inline) bundle the field is
 *   ABSENT and the key is byte-identical to before (additive — current behaviour unchanged).
 *
 * Spec: FR-012, NFR-002, acceptance #11, quickstart §8; 025 external-URL governance. Design: §3,
 * §10, §75.3.
 */

import type { McpAppsProjectionInput } from '../types.js';

/** The fields that key the deterministic static bundle (the session bridge is NOT among them). */
export interface BundleCacheKeyParts {
  readonly intent: string;
  readonly dataVersion: string;
  readonly kit: string;
  readonly seed: string;
  /**
   * Hash of the FETCHED-and-sanitised content of an EXTERNAL-URL `ui://` resource (governance). Folded
   * in so a changed external resource invalidates the key (FR-012). ABSENT for a first-party (inline)
   * bundle — in which case the key is byte-identical to the pre-external behaviour (additive).
   */
  readonly externalContentHash?: string;
}

/**
 * Raised when a plan's own `meta` disagrees with the authoritative grounding on a cache-key field.
 * A mismatch means a mis-wired projector would cache the bundle under a key that the human-HTML
 * cache (which keys off the grounding) would never look up — silently defeating cross-projection
 * cache sharing (NFR-004). Surfacing it turns that silent drift into a clear error.
 */
export class CacheKeyMismatchError extends Error {
  constructor(field: 'intent' | 'dataVersion', planValue: string, groundingValue: string) {
    super(
      `cache-key mismatch on "${field}": plan.meta.${field}="${planValue}" but ` +
        `grounding.${field}="${groundingValue}". The grounding is authoritative for the cache key ` +
        `so all four projections share it (NFR-004) — reconcile the projector wiring.`,
    );
    this.name = 'CacheKeyMismatchError';
  }
}

/**
 * Assert the plan's own `meta` (when present) agrees with the authoritative grounding on the
 * cache-key fields it overlaps (`intent`, `dataVersion`). Opt-in and additive — the key derivation
 * does NOT call this implicitly (current behaviour unchanged); a caller building a surface from a
 * projector it does not fully trust SHOULD call it to catch a mis-wiring early. A plan that omits
 * `meta` (or the specific field) is fine — the grounding stands alone.
 */
export function assertCacheKeyConsistent(input: McpAppsProjectionInput): void {
  const meta = input.plan.meta;
  if (!meta) return;
  if (meta.intent !== undefined && meta.intent !== input.grounding.intent) {
    throw new CacheKeyMismatchError('intent', meta.intent, input.grounding.intent);
  }
  if (meta.dataVersion !== undefined && meta.dataVersion !== input.grounding.dataVersion) {
    throw new CacheKeyMismatchError('dataVersion', meta.dataVersion, input.grounding.dataVersion);
  }
}

/** Resolve a stable kit identifier for the cache key (id@version, defaulting deterministically). */
function kitId(input: McpAppsProjectionInput): string {
  const id = input.kit.id ?? 'kit';
  const version = input.kit.version ?? '0';
  return `${id}@${version}`;
}

/**
 * Extract the key parts from a projection input. `intent`/`dataVersion` come from the grounding (the
 * same values the human-HTML cache uses, §10); `seed` is the explicit determinism seed; `kit` is the
 * kit id@version. The plan's own `meta` (when present) must agree with the grounding — the grounding
 * is authoritative for the cache key so all four projections share the key (NFR-004).
 *
 * `externalContentHash` (governance, optional/additive) is the hash of the fetched-and-sanitised
 * content of an EXTERNAL-URL `ui://` resource. Pass it for an external bundle so a changed external
 * resource invalidates the key (FR-012); OMIT it for a first-party (inline) bundle, in which case the
 * parts — and the derived key — are byte-identical to the pre-external behaviour.
 */
export function cacheKeyParts(
  input: McpAppsProjectionInput,
  externalContentHash?: string,
): BundleCacheKeyParts {
  const parts: BundleCacheKeyParts = {
    intent: input.grounding.intent,
    dataVersion: input.grounding.dataVersion,
    kit: kitId(input),
    seed: input.seed,
  };
  // Only attach the field for an external bundle, so the inline path's parts object (and the key
  // derived from it) stays byte-identical to before (additive — current behaviour unchanged).
  return externalContentHash === undefined ? parts : { ...parts, externalContentHash };
}

/**
 * The deterministic cache key string for the static bundle. A pure function of the key parts —
 * NOTHING from the per-session `ui/*` bridge enters it (NFR-002). Fixed parts ⇒ identical key ⇒
 * cache hit (Principle 4), and the bundle is byte-identical (FR-012).
 *
 * For an EXTERNAL-URL bundle, pass the fetched content's hash as `externalContentHash`: it is appended
 * as a fifth length-prefixed field so a changed external resource yields a different key (a re-fetch).
 * Omitting it (the first-party/inline path) yields a key byte-identical to before — the field is never
 * appended, so no existing cache entry shifts.
 */
export function bundleCacheKey(
  input: McpAppsProjectionInput,
  externalContentHash?: string,
): string {
  const { intent, dataVersion, kit, seed } = cacheKeyParts(input);
  // A simple, stable, collision-resistant-enough join for the projection layer; the 010 cache
  // applies its own hashing. Each field is length-prefixed so values can't ambiguously concatenate.
  const fields = [
    `ui-app`,
    `intent:${intent.length}:${intent}`,
    `dv:${dataVersion.length}:${dataVersion}`,
    `kit:${kit.length}:${kit}`,
    `seed:${seed.length}:${seed}`,
  ];
  if (externalContentHash !== undefined) {
    fields.push(`ext:${externalContentHash.length}:${externalContentHash}`);
  }
  return fields.join('|');
}
