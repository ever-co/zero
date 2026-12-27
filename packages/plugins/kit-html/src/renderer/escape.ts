/**
 * HTML / attribute escaping — the single sanitization choke point for the inert HTML renderer.
 *
 * Feature 004-render-ir / 016-policy-gate. The default renderer ships INERT HTML (no client
 * script carrying generated code, FR-011). All model-derived text MUST pass through here before
 * it reaches markup, so a prop value can never break out into executable context. Deterministic
 * and dependency-free (NFR-001).
 *
 * Hardening (this revision): {@link safeHref} now strips the ASCII control characters (TAB, LF, CR,
 * NUL, …) that browsers remove from a URL *before* scheme parsing, closing the `java\tscript:` /
 * `java\nscript:` obfuscation bypass — without that strip, an embedded control char hid the active
 * scheme from the regex and the link was wrongly treated as relative. Behavior for ordinary safe and
 * unsafe hrefs is unchanged.
 */

/** The five characters that can break out of element body or a double-quoted attribute. */
const HTML_ESCAPES: Readonly<Record<string, string>> = Object.freeze({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
});

const HTML_ESCAPE_RE = /[&<>"']/g;

/** Escape text content for safe insertion into element bodies. */
export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(HTML_ESCAPE_RE, (ch) => HTML_ESCAPES[ch] ?? ch);
}

/** Escape a value for safe insertion into a double-quoted attribute. */
export function escapeAttr(value: unknown): string {
  return escapeHtml(value);
}

/**
 * The safe-URL prefixes a live href may carry: the common safe schemes plus relative/fragment/query
 * forms. Anchored, case-insensitive.
 */
const SAFE_HREF_PREFIX = /^(?:https?:|mailto:|tel:|\/|\.\/|\.\.\/|#|\?)/i;

/** Any explicit URL scheme lead-in (`scheme:`), used to detect a non-relative, non-safe scheme. */
const ANY_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * ASCII control characters (C0 range U+0000–U+001F incl. TAB/LF/CR/NUL, plus DEL U+007F) that
 * browsers strip from a URL before parsing its scheme. Removing them here prevents
 * `java\tscript:` / `java\nscript:` from hiding an active scheme.
 */
// eslint-disable-next-line no-control-regex
const URL_CONTROL_CHARS = /[\u0000-\u001F\u007F]/g;

/**
 * Validate that a URL prop is an inert, crawlable href (Constitution P11) and not an active
 * scheme (`javascript:`, `data:`, `vbscript:`). Returns a safe href or "#" if rejected. The HTML
 * renderer uses this for any prop named like a URL so a model cannot inject an active-scheme link.
 *
 * The value is normalized (outer whitespace trimmed + embedded control chars removed, matching how
 * a browser parses a URL) BEFORE scheme detection, then the escaped form is returned for safe
 * insertion into a double-quoted attribute.
 */
export function safeHref(value: unknown): string {
  const trimmed = String(value ?? "").trim();
  if (trimmed === "") return "#";
  // Normalize the way a browser would before scheme parsing: drop control chars that could mask the
  // scheme (e.g. "java\tscript:"). Detection runs on the normalized form; the normalized form is
  // also what we emit, so the rendered href cannot re-expand into an active scheme.
  const normalized = trimmed.replace(URL_CONTROL_CHARS, "");
  if (normalized === "") return "#";
  // Allow relative URLs and the common safe schemes; reject everything else.
  if (SAFE_HREF_PREFIX.test(normalized)) {
    return escapeAttr(normalized);
  }
  // A bare path without a scheme (e.g. "jobs/staff-eng") is treated as relative and allowed.
  if (!ANY_SCHEME.test(normalized)) {
    return escapeAttr(normalized);
  }
  return "#";
}
