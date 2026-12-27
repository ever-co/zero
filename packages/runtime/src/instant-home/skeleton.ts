/**
 * The per-route skeleton — a stable, crawlable placeholder for a not-yet-built route (030, §60).
 *
 * A still-building route serves a 200 with an INDEXABLE placeholder — NEVER a 404 or a redirect
 * (NFR-006, Principle 11): every declared URL is live and crawlable from the moment the preview is
 * live. The skeleton is replaced IN PLACE by the finished render once its background build completes
 * (delta → preview → final per route, §60).
 *
 * Grounding: §60 ("Other routes preview as skeletons and resolve as the background build completes"),
 * §41, FR-003, NFR-006, Principle 11.
 */

import type { DeclaredRoute } from './select-home.js';

/** A rendered response — a 200 with a body + headers (a skeleton is NEVER a 404/redirect). */
export interface RenderedResponse {
  status: number;
  body: string;
  headers: Record<string, string>;
}

/**
 * Render the cheap, stable, crawlable skeleton for a route. Returns a 200 with an indexable
 * placeholder carrying the route's intent (so a crawler sees a real, addressable page) — replaced
 * in place by the finished render (FR-003, NFR-006).
 */
export function renderSkeleton(route: DeclaredRoute): RenderedResponse {
  const body =
    `<!doctype html><html lang="en"><head>` +
    `<meta charset="utf-8"><title>${escapeHtml(route.intent)}</title>` +
    // an indexable skeleton — crawlable, never noindex by default (Principle 11).
    `<meta name="robots" content="index,follow">` +
    `</head><body><main data-ever-skeleton="true" data-ever-route="${escapeHtml(route.path)}">` +
    `<h1>${escapeHtml(route.intent)}</h1>` +
    `<p data-ever-state="building">This page is being prepared.</p>` +
    `</main></body></html>`;
  return {
    status: 200, // a still-building route is a real, indexable URL (NFR-006, Principle 11)
    body,
    headers: { 'content-type': 'text/html; charset=utf-8', 'x-ever-build-state': 'building' },
  };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
