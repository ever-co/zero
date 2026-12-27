/**
 * @ever-zero/git-github — webhook signature verification, BEFORE acting (FR-010, NFR-008, AC-6).
 *
 * GitHub signs each webhook delivery with `X-Hub-Signature-256: sha256=<hex hmac>`, an HMAC-SHA256
 * over the EXACT request body using the per-repo webhook secret. The runtime MUST verify this
 * before treating the payload as anything — an unverifiable payload is rejected (`false`), never
 * processed. We implement the verification directly with Node's `crypto` (timing-safe compare)
 * rather than through a host SDK, so the security-critical path has no surprising third-party
 * surface and works identically on every runtime that provides WebCrypto/`node:crypto`.
 *
 * Hardening (NFR-008): the comparison is performed over the raw HMAC BYTES (not the textual
 * `sha256=<hex>` representation), gated by a strict hex-shape + fixed-length check, so a malformed
 * or wrong-length signature is rejected up-front and never reaches `timingSafeEqual` with mismatched
 * buffers. The whole function is total — it returns a boolean for any input and NEVER throws.
 *
 * TODO(M3): re-evaluated and LEFT IN PLACE. There is no shared HMAC "core" to factor into
 * `@ever-zero/git-core`: GitHub verifies an HMAC-SHA256 signature here, while GitLab compares a verbatim
 * shared token (`x-gitlab-token`) — entirely different schemes with no common verification body, and
 * the exported names (`verifyGitHubWebhook` + the header/scheme constants) are host-specific. The
 * only overlap is a private case-insensitive header lookup, which is not part of any public surface.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

/** GitHub's signature header (lower-cased; HTTP headers are case-insensitive). */
export const GITHUB_SIGNATURE_HEADER = 'x-hub-signature-256' as const;
/** GitHub's signature scheme prefix on the header value. */
export const GITHUB_SIGNATURE_SCHEME = 'sha256=' as const;
/** Hex length of an HMAC-SHA256 digest (32 bytes → 64 hex chars). */
const SHA256_HEX_LENGTH = 64;

/** Internal alias kept for readability; the exported constants are the public seam. */
const SIGNATURE_HEADER = GITHUB_SIGNATURE_HEADER;
const SCHEME = GITHUB_SIGNATURE_SCHEME;

/** Look a header up case-insensitively (callers may pass any casing). */
function header(headers: Record<string, string>, name: string): string | undefined {
  const direct = headers[name];
  if (direct !== undefined) return direct;
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) return headers[key];
  }
  return undefined;
}

/** True iff `s` is exactly `len` lower/upper-case hex characters (no `0x`, no separators). */
function isHex(s: string, len: number): boolean {
  if (s.length !== len) return false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const isDigit = c >= 0x30 && c <= 0x39; // 0-9
    const isLower = c >= 0x61 && c <= 0x66; // a-f
    const isUpper = c >= 0x41 && c <= 0x46; // A-F
    if (!isDigit && !isLower && !isUpper) return false;
  }
  return true;
}

/** Normalize a body to a Node `Buffer` view without copying when it is already a Uint8Array. */
function toBuffer(body: Uint8Array): Buffer {
  return Buffer.isBuffer(body) ? body : Buffer.from(body.buffer, body.byteOffset, body.byteLength);
}

/**
 * Verify a GitHub webhook delivery. Returns `true` only when the `X-Hub-Signature-256` header is
 * present, well-formed (`sha256=` + 64 hex chars), and its HMAC-SHA256 over `body` (keyed by
 * `secret`) matches in constant time. Any missing/malformed/wrong-length/mismatched signature
 * returns `false` (→ reject). NEVER throws on a bad payload, so the caller's reject path is a
 * simple boolean (FR-010, NFR-008).
 *
 * @param headers Inbound request headers (any casing).
 * @param body    The EXACT raw request body the signature was computed over.
 * @param secret  The per-repo webhook signing secret (from `GitAuth.webhookSecret()`).
 */
export function verifyGitHubWebhook(
  headers: Record<string, string>,
  body: Uint8Array,
  secret: string,
): boolean {
  if (!secret) return false;

  const provided = header(headers, SIGNATURE_HEADER);
  if (!provided || !provided.startsWith(SCHEME)) return false;

  // Compare the raw HMAC bytes, gated by a strict hex-shape check. A non-hex or wrong-length
  // signature is rejected here, so `timingSafeEqual` only ever sees two equal-length byte buffers.
  const providedHex = provided.slice(SCHEME.length);
  if (!isHex(providedHex, SHA256_HEX_LENGTH)) return false;

  const expected = createHmac('sha256', secret).update(toBuffer(body)).digest();
  const actual = Buffer.from(providedHex, 'hex');
  // `actual` is 32 bytes by construction (64 validated hex chars); `expected` is 32 bytes. Defensive
  // length re-check keeps `timingSafeEqual` total even if a runtime's hex parser ever surprises us.
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}
