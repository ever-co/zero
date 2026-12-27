/**
 * Supply chain: resolve-latest-then-freeze + SRI digests (FR-008/009, NFR-005).
 *
 * Feature 016-policy-gate. The gate's Pass carries a reviewable, frozen {@link SriManifest}: each
 * dependency is pinned to a resolved version + a subresource-integrity digest of its fetched
 * content. On (re)fetch, a digest mismatch ⇒ Reject (FR-009, Acceptance #6). The manifest lives in
 * the OUT-OF-REPO code cache, never the data repo (Constitution P1).
 *
 * We compute SRI as `sha384-<base64>` over the dependency content bytes using Node's `crypto`.
 * Resolution itself (npm registry lookup) is the runtime/installer's job; here we accept resolved
 * `{ name, version, content }` records and freeze them.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import type { PinnedDep, Sri, SriManifest } from "./types.js";
import { asSri } from "./types.js";

/** A resolved dependency whose content has been fetched, ready to pin. */
export interface ResolvedDep {
  readonly name: string;
  readonly version: string;
  /** The fetched content bytes (or text) the integrity digest is computed over. */
  readonly content: string | Uint8Array;
}

/**
 * The SRI hash algorithms the spec permits (W3C SRI). `sha384` is the §58 default; `sha512` is the
 * stronger option a stricter supply-chain policy may pin with. `sha256` is accepted for parity with
 * the SRI spec but is the weakest — prefer `sha384`+.
 */
export type SriAlgorithm = "sha256" | "sha384" | "sha512";

/** The §58 default SRI algorithm (kept as `sha384` — the prior, unchanged default behavior). */
export const DEFAULT_SRI_ALGORITHM: SriAlgorithm = "sha384";

/** Matches a well-formed `sha(256|384|512)-<base64>` SRI string. */
const SRI_PATTERN = /^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}$/;

/** True iff `value` is a syntactically well-formed SRI digest string (algorithm-prefixed base64). */
export function isSri(value: string): value is Sri {
  return SRI_PATTERN.test(value);
}

/**
 * Compute the SRI digest (`<algorithm>-<base64>`) of dependency content (FR-009). Defaults to
 * `sha384` — the prior behavior is reproduced exactly when `algorithm` is omitted.
 */
export function computeSri(
  content: string | Uint8Array,
  algorithm: SriAlgorithm = DEFAULT_SRI_ALGORITHM,
): Sri {
  const hash = createHash(algorithm);
  hash.update(typeof content === "string" ? Buffer.from(content, "utf8") : content);
  return asSri(`${algorithm}-${hash.digest("base64")}`);
}

/** The algorithm prefix of an SRI digest (e.g. `"sha384"`), or `undefined` when malformed. */
export function sriAlgorithm(sri: Sri): SriAlgorithm | undefined {
  const match = SRI_PATTERN.exec(sri);
  return match ? (`sha${match[1]}` as SriAlgorithm) : undefined;
}

/** Build a frozen, pinned dependency record from a resolved dep (defaults to `sha384`). */
export function pinDep(dep: ResolvedDep, algorithm: SriAlgorithm = DEFAULT_SRI_ALGORITHM): PinnedDep {
  return Object.freeze({
    name: dep.name,
    version: dep.version,
    integrity: computeSri(dep.content, algorithm),
  });
}

/**
 * Build the reviewable, frozen {@link SriManifest} (resolve-latest-then-freeze, §58). The optional
 * `algorithm` pins each dep with a stronger digest; omitting it reproduces the prior `sha384` output.
 */
export function buildManifest(
  deps: readonly ResolvedDep[],
  now: () => Date = () => new Date(),
  algorithm: SriAlgorithm = DEFAULT_SRI_ALGORITHM,
): SriManifest {
  return Object.freeze({
    generatedAt: now().toISOString(),
    deps: Object.freeze(deps.map((d) => pinDep(d, algorithm))),
  });
}

/**
 * Verify a pinned dep against freshly-fetched content (re-gating on re-resolve, NFR-003 open
 * clarification). Returns `true` iff the recomputed digest equals the pinned one; a mismatch is an
 * "sri-mismatch" Reject at the gate (FR-009).
 *
 * Hardening: the recompute uses the pinned digest's OWN algorithm (so a `sha512` pin is verified with
 * `sha512`, not the default), and the comparison is constant-time (`timingSafeEqual`) so a partial
 * digest match leaks no timing signal. A malformed pinned digest fails closed (returns `false`).
 */
export function verifyDep(pinned: PinnedDep, freshContent: string | Uint8Array): boolean {
  const algorithm = sriAlgorithm(pinned.integrity);
  if (!algorithm) return false; // malformed pin → fail closed
  const fresh = computeSri(freshContent, algorithm);
  return constantTimeEquals(fresh, pinned.integrity);
}

/** Constant-time string equality (avoids early-exit timing leaks on digest comparison). */
function constantTimeEquals(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/** An empty manifest (the common case: the inert default path pins no novel deps). */
export function emptyManifest(now: () => Date = () => new Date()): SriManifest {
  return Object.freeze({ generatedAt: now().toISOString(), deps: Object.freeze([]) });
}
