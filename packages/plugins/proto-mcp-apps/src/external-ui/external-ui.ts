/**
 * @ever-zero/proto-mcp-apps — resolve an EXTERNAL-URL `ui://` resource, securely (governance).
 *
 * Governance ratified external-URL `ui://` resources, GATED behind a host allowlist. This module is
 * the orchestrator that turns a foreign URL into a SAFE inert bundle — or a typed reject. It composes
 * the four independent defences, in order, fail-closed at every step:
 *
 *   1. ALLOWLIST (`host-allowlist.ts`): the URL's host MUST be on `externalUiHosts`. Default `[]` ⇒
 *      nothing allowed ⇒ today's first-party-only behaviour. Off-allowlist ⇒ `unsupported` reject.
 *   2. SSRF GUARD (`ssrf-guard.ts`): http(s) only, and the host must NOT resolve to a private/
 *      internal/loopback/link-local/metadata address (DNS-rebinding backstop). Else `unsafe` reject.
 *   3. FETCH (`fetcher.ts`): pull the HTML via the INJECTED fetcher (creds-free; never a global fetch).
 *      A non-2xx / fetch error ⇒ `fetch-failed` reject.
 *   4. SANITIZE (`sanitize-html.ts`): the fetched bytes are UNTRUSTED (Principle 5). They pass the SAME
 *      §58 inert / no-iframe gate as any projected UI; the result is PROVEN inert or the gate throws.
 *      Ever Zero never emits raw external HTML and never an `<iframe>` (Principle 6 / FR-015).
 *
 * The success result carries both the sanitised inert HTML AND its content hash, so the caller can fold
 * the hash into the deterministic cache key (a changed external resource ⇒ a changed key ⇒ a cache
 * miss ⇒ a re-fetch). This resolves the `cache-key.ts` external-content marker.
 *
 * Spec: FR-003, FR-012, FR-015, NFR-003, NFR-005. Constitution Principle 5/6. research.md D7.
 */

import { createHash } from 'node:crypto';
import { isUrlHostAllowed } from './host-allowlist.js';
import { assertSafeFetchUrl, SsrfBlockedError, type HostResolver } from './ssrf-guard.js';
import { sanitizeExternalHtml } from './sanitize-html.js';
import type { ExternalFetcher } from './fetcher.js';

/** Why an external-URL resolution was rejected (each maps to the typed deferred/unsupported reject). */
export type ExternalUiRejectReason =
  /** The host is not on the allowlist (or the list is empty/absent) — today's first-party default. */
  | 'host-not-allowlisted'
  /** The URL failed the SSRF guard (bad scheme, resolve failure, or a private/internal address). */
  | 'unsafe-address'
  /** The fetch itself failed (network error, or a non-2xx HTTP status). */
  | 'fetch-failed'
  /** The fetched content could not be made inert (the §58 sanitiser threw) — fail-closed. */
  | 'unsafe-content';

/** A typed rejection of an external-URL resolution — the existing deferred/unsupported behaviour. */
export class ExternalUiRejected extends Error {
  /** The stable reason code (each maps to the typed deferred/unsupported reject path). */
  readonly reason: ExternalUiRejectReason;

  constructor(
    reason: ExternalUiRejectReason,
    message: string,
    /** The underlying error, when the reject wraps one (SSRF block, sanitiser throw, fetch error). */
    cause?: unknown,
  ) {
    // Pass `cause` through ErrorOptions so it lands on the standard `Error.cause` (no override).
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'ExternalUiRejected';
    this.reason = reason;
  }
}

/** A successfully resolved external-URL resource: sanitised inert HTML + its content hash. */
export interface ResolvedExternalUi {
  /** The sanitised, PROVEN-inert HTML document (safe to emit as the `ui://` bundle body). */
  readonly html: string;
  /**
   * A stable hash of the sanitised content. Folded into the cache key so a changed external resource
   * invalidates (FR-012). SHA-256 hex of the sanitised HTML (the bytes actually emitted).
   */
  readonly contentHash: string;
}

/** The injected seams + config the external-URL path needs (all creds-free / network-free in tests). */
export interface ExternalUiDeps {
  /** The host allowlist from `ever.yml` (`protocols.mcpApps.externalUiHosts`). Default `[]`. */
  readonly allowlist?: readonly string[];
  /** The `fetch`-like seam used to pull the HTML (production wraps `globalThis.fetch`). */
  readonly fetch: ExternalFetcher;
  /** The DNS-resolution seam for the SSRF guard (production wraps `dns.lookup`). */
  readonly resolve: HostResolver;
}

/** SHA-256 hex of a UTF-8 string — deterministic content hash for the cache key (FR-012). */
export function hashContent(html: string): string {
  return createHash('sha256').update(html, 'utf8').digest('hex');
}

/**
 * Resolve an external-URL `ui://` reference to a safe inert bundle, or reject (typed). Runs the four
 * defences in order; the FIRST failure short-circuits to a typed {@link ExternalUiRejected}. On
 * success the returned HTML is already sanitised AND proven inert by the §58 gate — the caller may
 * emit it directly. NEVER emits or returns raw external HTML; NEVER returns an `<iframe>`.
 *
 * `url` is the external URL named by the resource; `deps` carries the allowlist + the injected fetch /
 * resolve seams. This function performs NO network I/O except through the injected fetcher (and only
 * AFTER the allowlist + SSRF checks have passed).
 */
export async function resolveExternalUi(
  url: string,
  deps: ExternalUiDeps,
): Promise<ResolvedExternalUi> {
  // 1. Allowlist — the first gate. Default empty ⇒ nothing allowed ⇒ first-party-only (unchanged).
  if (!isUrlHostAllowed(url, deps.allowlist)) {
    throw new ExternalUiRejected(
      'host-not-allowlisted',
      `external-UI url "${url}" is not on the externalUiHosts allowlist (default: none allowed) — ` +
        `external-URL ui:// is unsupported for this host`,
    );
  }

  // 2. SSRF guard — scheme + resolved-address backstop (DNS-rebinding defence).
  try {
    await assertSafeFetchUrl(url, deps.resolve);
  } catch (cause) {
    if (cause instanceof SsrfBlockedError) {
      throw new ExternalUiRejected(
        'unsafe-address',
        `external-UI url "${url}" failed the SSRF guard (${cause.reason}): ${cause.message}`,
        cause,
      );
    }
    // `assertSafeFetchUrl` converts EVERY internal failure (incl. a throwing resolver) into an
    // SsrfBlockedError, so it never throws anything else; this re-throw is defense-in-depth (the
    // trailing `}` is v8's closing-brace artifact for the unreachable tail, ignored together).
    /* v8 ignore next 2 */
    throw cause;
  }

  // 3. Fetch via the injected seam (no global fetch; nothing implicit).
  let rawHtml: string;
  try {
    const res = await deps.fetch(url);
    if (res.status < 200 || res.status >= 300) {
      throw new ExternalUiRejected(
        'fetch-failed',
        `external-UI fetch of "${url}" returned HTTP ${res.status}`,
      );
    }
    rawHtml = await res.text();
  } catch (cause) {
    if (cause instanceof ExternalUiRejected) throw cause;
    throw new ExternalUiRejected(
      'fetch-failed',
      `external-UI fetch of "${url}" failed: ${String(cause)}`,
      cause,
    );
  }

  // 4. Sanitise the UNTRUSTED bytes through the §58 inert gate; the gate PROVES inert or throws.
  let html: string;
  try {
    html = sanitizeExternalHtml(rawHtml, url);
    /* v8 ignore start -- `sanitizeExternalHtml` SCRUBS (deletes) every vector and its inert
       assertions then always pass for scrubbed output, so it does not throw for real HTML; this
       fail-closed wrap fires only on a scrub-regression (defense-in-depth, NFR-003), unreachable
       here. */
  } catch (cause) {
    throw new ExternalUiRejected(
      'unsafe-content',
      `external-UI content from "${url}" could not be made inert (failing closed): ${String(cause)}`,
      cause,
    );
  }
  /* v8 ignore stop */

  return { html, contentHash: hashContent(html) };
}
