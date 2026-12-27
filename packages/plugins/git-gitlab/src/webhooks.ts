/**
 * GitLab webhook verification (FR-010, NFR-008, Appendix J Listing 22).
 *
 * Unlike GitHub (HMAC-SHA256 over the body), GitLab signs by a SHARED SECRET sent verbatim in the
 * `X-Gitlab-Token` header — the request is trusted iff that header equals the configured secret.
 * Verification MUST happen BEFORE the runtime acts on any inbound event; any payload whose token
 * is missing or does not match is rejected (returns `false` → reject).
 *
 * Comparison is constant-time over the secret bytes to avoid leaking it via timing. The function is
 * TOTAL — it returns a boolean for any input and never throws (NFR-008): a malformed header map, a
 * missing token, or an empty secret all resolve cleanly to `false`.
 */

import { timingSafeEqual } from 'node:crypto';

/** GitLab's shared-secret header (lower-cased; HTTP headers are case-insensitive). */
export const GITLAB_TOKEN_HEADER = 'x-gitlab-token' as const;

/** Case-insensitively read a header value (header maps may arrive lower/Title cased). */
function header(headers: Record<string, string>, name: string): string | undefined {
  const direct = headers[name];
  if (direct !== undefined) return direct;
  const target = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === target) {
      return headers[key];
    }
  }
  return undefined;
}

/**
 * Constant-time string equality over UTF-8 bytes. Length differences are detected first (which is
 * unavoidable for variable-length secrets), but among equal-length inputs the comparison time does
 * not depend on WHERE the mismatch is — so it does not leak the secret's contents.
 */
function constantTimeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) {
    return false;
  }
  // `timingSafeEqual` requires equal-length buffers; the guard above guarantees that.
  return timingSafeEqual(ab, bb);
}

/**
 * Verify a GitLab webhook by comparing `X-Gitlab-Token` to the resolved signing secret.
 *
 * @param headers Inbound request headers (any casing).
 * @param _body   Raw request body — unused by GitLab's token scheme; accepted for a uniform
 *                cross-host `verifyWebhook(headers, body)` signature (the contract shape).
 * @param secret  The resolved webhook secret (from `GitAuth.webhookSecret()`), never from ever.yml.
 * @returns `true` iff the token header is present and matches; `false` otherwise (→ reject).
 */
export function verifyGitLabWebhook(
  headers: Record<string, string>,
  _body: Uint8Array,
  secret: string,
): boolean {
  if (!secret) return false;
  const token = header(headers, GITLAB_TOKEN_HEADER);
  if (!token) {
    return false;
  }
  return constantTimeEqual(token, secret);
}
