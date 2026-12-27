/**
 * The human-render-path Content-Security-Policy + Trusted-Types HEADER builder (016 FR-013 + the
 * runtime half of FR-006/Acceptance-4/9, NFR-004; 026 FR-013).
 *
 * The §16 policy gate clears WHAT runs and the renderer emits inert HTML, but until now NO shipped
 * builder set a `Content-Security-Policy` RESPONSE HEADER on the human render path — in particular no
 * `require-trusted-types-for 'script'` / `trusted-types <policy>` (the 016 spec's own "Known gaps").
 * The only shipped CSP was the MCP-Apps `_meta.ui.csp` allow-list bundle (a `<meta>` for the agent-app
 * surface), not an HTTP header on a served human page. This module closes that: a pure, creds-free,
 * deterministic builder the served-response builder (handle.ts `toResponse`) sets on a `human-html`
 * response.
 *
 * THE POLICY (strict, constitutional — P6 / NFR-001):
 *   default-src 'self'                  — nothing loads off-origin unless an axis widens it below
 *   script-src 'self' [ 'nonce-…' ]     — only same-origin (+ a per-render nonce when supplied) script
 *   object-src 'none'                   — no plugins / <object>/<embed>
 *   base-uri 'self'                     — a generated <base> cannot redirect relative URLs off-origin
 *   frame-ancestors 'none'              — the page may not be framed (clickjacking floor)
 *   frame-src 'none'                    — CONSTITUTIONAL no-iframe (FR-017, NFR-001) — NEVER widened
 *   connect-src 'self' [ hosts… ]       — the profile's host allowlist (016 FR-006); 'self' is always
 *                                          allowed, extra hosts come from the resolved placement profile
 *   require-trusted-types-for 'script'  — Trusted-Types enforcement on DOM sinks (Chromium) — FR-013
 *   trusted-types <policyName>          — the single allowed TT policy name (default 'ever-default')
 *
 * NEVER WIDENS: a `connect-src` host that is a wildcard (`*`, `*.acme.test`, empty, "any") or is not a
 * conservative bare host is DROPPED (fail-safe), never emitted — the same posture the MCP-Apps
 * derive-csp.ts builder takes. `frame-src 'none'` is asserted to remain `'none'` (the no-iframe floor
 * is type-and-test-locked, never a config knob). The builder is PURE + deterministic (NFR-001): the
 * same options always produce byte-identical output, axis order fixed.
 *
 * Grounding: 016 FR-006 (connect-src from the host allowlist), FR-013 (CSP + Trusted-Types header),
 * Acceptance-4/9, NFR-001 (no-iframe), NFR-004 (hardening on by default); 026 FR-013; Constitution P6.
 */

/** The DEFAULT Trusted-Types policy name the `trusted-types` directive allows (configurable). */
export const DEFAULT_TRUSTED_TYPES_POLICY = "ever-default";

/**
 * Tokens that would widen a `connect-src` allow-list to "any" — categorically forbidden (NFR-001).
 * Mirrors the conservative set the MCP-Apps `derive-csp.ts` builder rejects; any host equal to one of
 * these (or containing `*`) is dropped rather than emitted.
 */
const WILDCARD_TOKENS: ReadonlySet<string> = new Set(["*", "", "any", "*:*"]);

/**
 * A conservative bare-host shape: one or more dot-separated labels (letters/digits/hyphens), optionally
 * followed by `:port`. Accepts `api.acme.test`, `localhost`, `api.acme.test:8443`; rejects whitespace,
 * paths, `@`, schemes, leading/trailing/consecutive dots, and other not-a-host junk. Defence-in-depth on
 * top of the wildcard check so a malformed token can never slip into the allow-list (NFR-001). This is
 * the SAME shape `proto-mcp-apps/src/meta-ui/derive-csp.ts` `BARE_HOST` uses — kept in sync but inlined
 * so `@ever-zero/runtime` takes NO dependency on a plugin package (the seam stays clean).
 */
const BARE_HOST =
  /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::\d{1,5})?$/i;

/**
 * Normalise one host token to the bare-host form a CSP source consumes, or `undefined` to DROP it
 * (fail-safe — never widen). Accepts either a bare host (`api.acme.test`) or a full origin
 * (`https://api.acme.test`), from which the authority is taken and re-validated. A wildcard / empty /
 * scheme-only / otherwise-malformed token resolves to `undefined` so the caller skips it.
 */
function normalizeConnectHost(raw: string): string | undefined {
  const value = raw.trim();
  // A wildcard cannot be narrowed to a concrete host — drop it (NFR-001). Never emit it.
  if (WILDCARD_TOKENS.has(value) || value.includes("*")) return undefined;

  // A full origin → take its authority and re-validate against the conservative host shape (so an
  // IPv6-bracketed / userinfo-bearing URL cannot smuggle an unexpected token into the allow-list).
  if (value.includes("://")) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return undefined;
    }
    if (!url.host || !BARE_HOST.test(url.host)) return undefined;
    return url.host;
  }

  // A bare host — must match the conservative shape (no path/space/@/malformed dots) or be dropped.
  return BARE_HOST.test(value) ? value : undefined;
}

/** Options for {@link buildCsp}. All optional — the defaults produce the strict baseline policy. */
export interface BuildCspOptions {
  /**
   * Extra `connect-src` hosts from the resolved placement profile's host allowlist (016 FR-006). Each
   * is normalised to a bare host; a wildcard / malformed entry is DROPPED, never widened (NFR-001).
   * `'self'` is always present regardless. Order is preserved; duplicates (and `'self'`) are de-duped.
   */
  connectSrc?: readonly string[];
  /**
   * A per-render nonce to add to `script-src` as `'nonce-<value>'` (016 FR-013, defense-in-depth on top
   * of `'self'`). OMITTED ⇒ `script-src 'self'` only. The caller is responsible for the nonce being
   * unguessable + single-use; an empty/whitespace value is ignored (no malformed `'nonce-'` is emitted).
   */
  nonce?: string;
  /**
   * The single Trusted-Types policy name the `trusted-types` directive allows. Defaults to
   * {@link DEFAULT_TRUSTED_TYPES_POLICY} (`ever-default`). A wildcard/malformed name falls back to the
   * default so the directive is never widened to `'allow-duplicates'`/`*` accidentally.
   */
  trustedTypesPolicy?: string;
}

/** A Trusted-Types policy name is a conservative identifier (letters/digits/`-`/`_`/`#`, 1..64). */
const TT_POLICY_NAME = /^[a-z0-9_#-]{1,64}$/i;

/**
 * Build the strict human-render-path CSP string (deterministic, pure). See the module header for the
 * full policy. `connect-src` is `'self'` plus the normalised profile hosts (wildcards dropped);
 * `frame-src 'none'` is the constitutional no-iframe floor and is NEVER widened (FR-017, NFR-001);
 * `require-trusted-types-for 'script'` + `trusted-types <policyName>` enforce Trusted Types (FR-013).
 */
export function buildCsp(opts: BuildCspOptions = {}): string {
  // script-src: 'self', plus an OPTIONAL single-use nonce (defense-in-depth on top of same-origin).
  const scriptSrc = ["'self'"];
  const nonce = opts.nonce?.trim();
  if (nonce && nonce.length > 0) scriptSrc.push(`'nonce-${nonce}'`);

  // connect-src: 'self' is always allowed; extra hosts come from the resolved profile allowlist. Drop
  // any wildcard/malformed host (fail-safe — NFR-001) and de-dupe while preserving first-seen order.
  const connectSrc = ["'self'"];
  const seen = new Set(connectSrc);
  for (const host of opts.connectSrc ?? []) {
    const normalized = normalizeConnectHost(host);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      connectSrc.push(normalized);
    }
  }

  // trusted-types: a conservative single policy name; a malformed value falls back to the default so
  // the directive is never accidentally widened.
  const ttName =
    opts.trustedTypesPolicy && TT_POLICY_NAME.test(opts.trustedTypesPolicy)
      ? opts.trustedTypesPolicy
      : DEFAULT_TRUSTED_TYPES_POLICY;

  // The directive list, in a FIXED order (deterministic output, NFR-001).
  const directives: string[] = [
    "default-src 'self'",
    `script-src ${scriptSrc.join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "frame-src 'none'", // CONSTITUTIONAL no-iframe — NEVER widened (FR-017, NFR-001)
    `connect-src ${connectSrc.join(" ")}`,
    "require-trusted-types-for 'script'",
    `trusted-types ${ttName}`,
  ];
  return directives.join("; ");
}
