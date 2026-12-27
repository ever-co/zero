/**
 * @ever-zero/proto-mcp-apps — the external-content fetcher SEAM (creds-free; injected, never implicit).
 *
 * The external-URL `ui://` path needs to fetch HTML from a (host-allowlisted, SSRF-checked) URL. So
 * the plugin does NOT reach for a global `fetch` itself — it accepts an INJECTED `ExternalFetcher`, a
 * `fetch`-like seam. This keeps every test creds-free and network-free (a fake is passed in) and keeps
 * the plugin's least-privilege manifest honest (NFR-005): it declares no network grant of its own; the
 * runtime supplies a fetcher bound to the resolved network capability.
 *
 * The seam is intentionally a SUBSET of the WHATWG `fetch` contract — just what the projection needs:
 * a URL in, an awaited `{ status, text() }` out. A production adapter is a one-liner over `globalThis.
 * fetch` (with the runtime's timeout/redirect policy applied); the SSRF guard runs BEFORE the fetcher
 * is ever called, on the post-allowlist URL.
 *
 * Spec: NFR-005 (least privilege), FR (025 external-URL). research.md D7.
 */

/** The minimal response shape the projection reads from a fetch. */
export interface ExternalFetchResponse {
  /** HTTP status code. The projection treats a non-2xx as a fetch failure (typed reject). */
  readonly status: number;
  /** Resolve the response body as text (the HTML). */
  text(): Promise<string>;
}

/**
 * A `fetch`-like seam: given an (already host-allowlisted + SSRF-checked) URL, return a response. The
 * implementation is INJECTED — production wraps `globalThis.fetch`; tests pass a fake that returns
 * canned HTML. The projection NEVER constructs a fetcher itself, so no test touches the network.
 */
export type ExternalFetcher = (url: string) => Promise<ExternalFetchResponse>;
