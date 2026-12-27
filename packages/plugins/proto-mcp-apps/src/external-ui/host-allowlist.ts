/**
 * @ever-zero/proto-mcp-apps — the external-UI host allowlist (governance; Principle 5).
 *
 * Governance ratified external-URL `ui://` resources, GATED behind a host allowlist. The allowlist is
 * the FIRST gate (the SSRF/IP guard in `ssrf-guard.ts` is the second, independent backstop): only a
 * host explicitly listed in `ever.yml` (`protocols.mcpApps.externalUiHosts: string[]`) may be fetched
 * at all. The default is the EMPTY list — i.e. NO external host is allowed, which is byte-for-byte
 * today's first-party-only behaviour (additive, opt-in). An off-allowlist host yields the existing
 * typed reject (deferred/unsupported), unchanged.
 *
 * Matching is host-only (scheme/port/path are out of scope — the SSRF guard enforces the scheme and
 * the IP target). A list entry matches either the exact host (`app.example.com`) or, when written as a
 * leading-dot suffix (`.example.com`), any sub-domain of it (but NOT the apex unless also listed).
 * Comparison is case-insensitive and ignores a trailing dot (FQDN form). No wildcard `*` is honoured —
 * an entry is a concrete host or a `.suffix`; this keeps the gate explicit and un-bypassable.
 *
 * Spec: FR (025 external-URL governance), NFR-003. Constitution Principle 5. research.md D7.
 */

/** Normalise a host for comparison: lowercase, trim, drop a single trailing FQDN dot. */
function normalizeHost(host: string): string {
  let h = host.trim().toLowerCase();
  if (h.endsWith('.')) h = h.slice(0, -1);
  return h;
}

/**
 * Does `entry` (an allowlist item) admit `host`? An entry beginning with `.` is a sub-domain suffix
 * (`.example.com` admits `a.example.com` and `a.b.example.com`, but NOT `example.com` itself, and NOT
 * a look-alike like `evil-example.com`). Any other entry must match the host EXACTLY. A bare `*` (or
 * any entry containing `*`) is rejected — wildcards are not honoured, by design.
 */
function entryAdmits(entry: string, host: string): boolean {
  const e = normalizeHost(entry);
  if (e.length === 0 || e.includes('*')) return false;
  if (e.startsWith('.')) {
    const suffix = e; // keep the leading dot so `a.example.com`.endsWith('.example.com') is true
    // The apex (`example.com`) is intentionally NOT admitted by `.example.com`; require an exact
    // entry for the apex. This avoids surprising over-broad grants.
    return host.endsWith(suffix);
  }
  return host === e;
}

/**
 * TRUE iff `host` is admitted by the configured allowlist. The default behaviour (an EMPTY or absent
 * list) admits NOTHING — preserving the first-party-only posture (the capability is opt-in by config).
 * `host` is normalised (lowercased, de-FQDN'd) before comparison.
 */
export function isHostAllowed(host: string, allowlist: readonly string[] | undefined): boolean {
  if (!allowlist || allowlist.length === 0) return false;
  const h = normalizeHost(host);
  if (h.length === 0) return false;
  return allowlist.some((entry) => entryAdmits(entry, h));
}

/**
 * Extract the host from a raw URL and test it against the allowlist. A URL that does not parse is
 * NOT allowed (fail-closed). Returns `false` for any non-allowlisted or malformed input — the caller
 * turns that into the existing typed reject (deferred/unsupported).
 */
export function isUrlHostAllowed(rawUrl: string, allowlist: readonly string[] | undefined): boolean {
  let host: string;
  try {
    host = new URL(rawUrl).hostname;
  } catch {
    return false;
  }
  return isHostAllowed(host, allowlist);
}
