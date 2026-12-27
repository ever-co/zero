/**
 * @ever-zero/deploy-node — the Tier-0 route → static file path mapping (§15.3 d).
 *
 * Extracted into its own leaf module so BOTH the deploy packaging (`target.ts`) and the real Nitro
 * bake (`bake.ts`) can map a route onto its static head path without a circular import between
 * them. `target.ts` re-exports `staticPathFor` so the public named export stays stable.
 */

/**
 * Map a Tier-0 route onto a static file path beneath the public dir ("/" → "index.html",
 * "/docs" → "docs/index.html", "/sitemap.xml" → "sitemap.xml"). Directory-style routes get an
 * `index.html` so the static fast path resolves cleanly behind any reverse proxy (§15.3 d).
 */
export function staticPathFor(route: string): string {
  const trimmed = route.replace(/^\/+/, "").replace(/\/+$/, "");
  if (trimmed === "") return "index.html";
  return /\.[a-z0-9]+$/i.test(trimmed) ? trimmed : `${trimmed}/index.html`;
}

/** One committed Tier-0 head: a stable route + the verbatim HTML the bake writes to `public/`. */
export interface Tier0Head {
  readonly route: string;
  readonly html: string;
}

/**
 * Project a set of committed Tier-0 heads onto the `<staticPath> → html` map the deploy bake writes
 * VERBATIM under `public/` (§15.3 d, FR-009/FR-010). This is the SINGLE shared projection the node
 * bake (`scaffoldNitroSource`) applies — extracted as a pure, exported function so the cross-target
 * determinism guarantee (FR-009 / Acceptance #5: "the same request produces the same projected
 * response on both targets") can be asserted byte-for-byte: the Cloudflare bake maps heads through the
 * IDENTICAL `staticPathFor` rule and writes the SAME `route.html` verbatim, so both targets project the
 * same map. Deterministic: the same heads yield the same map regardless of input order (a Map keyed on
 * the static path; a later duplicate route wins, matching the last-writer-wins `writeFile`).
 */
export function projectTier0StaticHeads(heads: readonly Tier0Head[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const head of heads) out.set(staticPathFor(head.route), head.html);
  return out;
}
