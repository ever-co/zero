/**
 * @ever-zero/proto-mcp-apps — derive `_meta.ui.csp` from the grounded data the component actually reads.
 *
 * The load-bearing correctness piece (NFR-003, plan "Complexity & Risks"). The grounding posture
 * is mapped onto CSP: the projected app can reach ONLY the data versions/origins it was grounded
 * against. Each of the four axes is derived STRICTLY from the grounded sources; an un-needed axis
 * defaults to empty (restrictive). No axis may ever widen to `*`/"any".
 *
 *   grounding.sources.connect  -> connectDomains  -> connect-src
 *   grounding.sources.resource -> resourceDomains -> img/script/style/font/media-src
 *   grounding.sources.frame    -> frameDomains    -> frame-src
 *   grounding.sources.baseUri  -> baseUriDomains  -> base-uri
 *
 * Fail-closed (FR-005, NFR-003, edge case): a source whose origin cannot be resolved to a concrete
 * host at projection time MUST NOT widen the allow-list — the projection throws rather than emit a
 * permissive CSP.
 *
 * D3 / research Open Question 3 — fail-closed vs. JSON-fallback when an origin cannot be resolved is
 * selected by `ever.schema.json#failClosedCsp` (resolved-by-default to `deny` pending Governance):
 *   - `deny`          — {@link deriveCsp} fails CLOSED (throws {@link FailClosedCspError}); the
 *                       inert-HTML bundle is NOT emitted with a permissive CSP. (The default, NFR-003.)
 *   - `json-fallback` — instead of throwing, the projection degrades to the SAFE JSON/Markdown
 *                       projection of the same plan (no `ui://` inert HTML, hence no CSP to widen).
 * Both are realized here: {@link deriveCsp} keeps the fail-closed throw (unchanged); {@link deriveCspOrFallback}
 * applies the policy and returns a discriminated outcome the contribution acts on. Under NEITHER
 * policy is a permissive `*` ever emitted — `json-fallback` simply does not project the HTML surface.
 *
 * Spec: FR-005, FR-020, NFR-003, acceptance #2, edge case. Design: §36, §4 (trust model).
 */

import type { CspAllowLists, GroundingContext } from '../types.js';

/** Thrown when a grounded source origin cannot be resolved — we fail closed, never widen (NFR-003). */
export class FailClosedCspError extends Error {
  constructor(axis: string, value: string) {
    super(
      `cannot derive CSP: source origin "${value}" on axis "${axis}" does not resolve to a ` +
        `concrete origin — failing closed (no permissive allow-list emitted)`,
    );
    this.name = 'FailClosedCspError';
  }
}

/** Tokens that would widen an allow-list to "any" — categorically forbidden (NFR-003). */
const WILDCARD_TOKENS = new Set(['*', '', 'any', '*:*']);

/**
 * A conservative bare-host shape: one or more dot-separated labels, each made of letters, digits or
 * hyphens, optionally followed by `:port`. Accepts `api.acme.test`, `localhost`, `api.acme.test:8443`
 * (the ported form a full origin normalises to via `URL.host`); rejects embedded whitespace, paths,
 * `@`, leading/trailing/consecutive dots, and other not-a-host junk. Defence-in-depth on top of the
 * wildcard check so a malformed token can never slip into a CSP allow-list (NFR-003).
 */
const BARE_HOST = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::\d{1,5})?$/i;

/**
 * Resolve one grounded source to a concrete CSP origin, or fail closed.
 *
 * Accepts either a bare host (`api.acme.test`) or a full origin (`https://api.acme.test`). A value
 * that is empty, a wildcard, or otherwise unresolvable triggers fail-closed (throws). We normalise
 * to the bare host form the host's CSP directive consumes (the contract fixtures assert bare hosts,
 * e.g. `connectDomains === ['api.acme.test','data.acme.test']`).
 */
function resolveOrigin(axis: string, raw: string): string {
  const value = raw.trim();
  if (WILDCARD_TOKENS.has(value) || value.includes('*')) {
    // A wildcard cannot be narrowed to a grounded origin — fail closed (NFR-003).
    throw new FailClosedCspError(axis, raw);
  }

  // Full origin? Parse and take the host. A scheme-only / malformed value fails closed. We then
  // re-validate the extracted host against BARE_HOST so an exotic-but-parseable authority (e.g. an
  // IPv6-bracketed or userinfo-bearing URL) cannot smuggle an unexpected token into the allow-list.
  if (value.includes('://')) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new FailClosedCspError(axis, raw);
    }
    if (!url.host || !BARE_HOST.test(url.host)) throw new FailClosedCspError(axis, raw);
    return url.host;
  }

  // Bare host. Must match the conservative host shape (no path/space/@, no malformed dots) —
  // otherwise fail closed. This subsumes the previous path/space/empty checks and tightens them.
  if (!BARE_HOST.test(value)) {
    throw new FailClosedCspError(axis, raw);
  }
  return value;
}

/** Derive one axis: resolve each grounded source, preserving order, de-duplicating. */
function deriveAxis(axis: string, sources: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const src of sources) {
    const origin = resolveOrigin(axis, src);
    if (!seen.has(origin)) {
      seen.add(origin);
      out.push(origin);
    }
  }
  return out;
}

/**
 * Derive the four CSP allow-lists from the grounded sources. Restrictive by default: any axis the
 * component does not read yields `[]`. Never emits `*`. Fails closed on an unresolvable origin.
 */
export function deriveCsp(grounding: GroundingContext): CspAllowLists {
  const { sources } = grounding;
  return {
    connectDomains: deriveAxis('connect', sources.connect),
    resourceDomains: deriveAxis('resource', sources.resource),
    frameDomains: deriveAxis('frame', sources.frame),
    baseUriDomains: deriveAxis('base-uri', sources.baseUri),
  };
}

/**
 * Defence-in-depth guard: assert no derived axis contains a wildcard. Called after derivation so a
 * regression that smuggles `*` into an allow-list trips here as well as at the source (NFR-003,
 * plan "CSP derivation is load-bearing").
 */
export function assertNoWildcard(csp: CspAllowLists): void {
  for (const [axis, list] of Object.entries(csp)) {
    for (const origin of list) {
      if (WILDCARD_TOKENS.has(origin) || origin.includes('*')) {
        throw new FailClosedCspError(axis, origin);
      }
    }
  }
}

/**
 * The behavior when a grounded origin cannot be resolved (`ever.schema.json#failClosedCsp`, D3):
 *   - `deny`          — fail CLOSED: throw, never emit a permissive CSP (the default, NFR-003).
 *   - `json-fallback` — degrade to the SAFE JSON/Markdown projection (no inert HTML to widen).
 */
export type FailClosedCspMode = 'deny' | 'json-fallback';

/** The default policy: fail CLOSED, never widen (NFR-003) — until Governance rules otherwise (D3). */
export const DEFAULT_FAIL_CLOSED_CSP: FailClosedCspMode = 'deny';

/**
 * The outcome of {@link deriveCspOrFallback}: either a derived CSP (the inert-HTML surface CAN ship),
 * or a directive to fall back to the JSON/Markdown projection (an origin was unresolvable AND the
 * policy is `json-fallback`). Discriminated on `mode` so the caller switches exhaustively.
 */
export type CspDerivation =
  | { readonly mode: 'csp'; readonly csp: CspAllowLists }
  | { readonly mode: 'json-fallback'; readonly reason: FailClosedCspError };

/**
 * Apply the `failClosedCsp` policy to CSP derivation (D3, FR-020). This is the realized json-fallback
 * branch the contribution acts on:
 *   - `deny` (default)  — re-throws the {@link FailClosedCspError} from {@link deriveCsp}: the inert
 *     HTML bundle is NOT emitted with a permissive CSP (fail-closed, unchanged, NFR-003).
 *   - `json-fallback`   — on an unresolvable origin, returns `{ mode: 'json-fallback', reason }`
 *     instead of throwing, so the projection degrades to the SAFE JSON/Markdown projection of the
 *     SAME plan. No `ui://` inert HTML is produced, so there is no CSP allow-list to widen — a `*` is
 *     STILL never emitted under either policy. A grounding that resolves cleanly always yields
 *     `{ mode: 'csp', csp }` regardless of policy.
 *
 * @param grounding the grounded sources to derive from
 * @param mode      the `failClosedCsp` policy (default {@link DEFAULT_FAIL_CLOSED_CSP} = `deny`)
 */
export function deriveCspOrFallback(
  grounding: GroundingContext,
  mode: FailClosedCspMode = DEFAULT_FAIL_CLOSED_CSP,
): CspDerivation {
  try {
    return { mode: 'csp', csp: deriveCsp(grounding) };
  } catch (err) {
    // Only a fail-closed CSP error is eligible for the json-fallback degrade; any other error
    // (a real bug) propagates unchanged.
    if (mode === 'json-fallback' && err instanceof FailClosedCspError) {
      return { mode: 'json-fallback', reason: err };
    }
    throw err;
  }
}
