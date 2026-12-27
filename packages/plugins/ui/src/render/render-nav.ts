/**
 * Registry-derived navigation (spec 048 FR-010) + the serve-side composition seam (FR-033).
 *
 * `buildNav` derives ONE `NavNode` from the registry's pages' `nav` metadata — so a contributed
 * page with `nav: { group, label }` appears in the dashboard chrome with no extra wiring
 * (invariant I9). An exact-routed page is always listed (href = its route); a PATTERN-routed page
 * (e.g. `/projects/<name>`) has no static href, so it is listed ONLY while ACTIVE, labelled with
 * the decoded path parameter and linking the REQUESTED (percent-encoded) route — stable, crawlable
 * URLs preserved (NFR-008, Principle 11). Items are grouped by first-seen `nav.group`, ordered by
 * `nav.order` ascending (stable; unordered pages append).
 *
 * `composeNav` is the FR-033 composition: serve.ts PREPENDS the nav as the FIRST node of every
 * served view (the well-known chrome slot at index 0) WITHOUT altering the page BODY nodes — so
 * FR-002's body byte-equivalence is preserved and `assertNoIframe` still passes (the nav is inert
 * links only). An EMPTY nav (no page carries nav metadata — e.g. single-project mode) composes
 * NOTHING, keeping that surface byte-identical. A page-authored `nav` node in the body is left
 * untouched (the shipped "always prepend the chrome" default of the nav-dedupe clarification,
 * routed to Governance behind this seam — a host may relocate/de-dupe by swapping composeNav).
 */

import type { NavNode } from './kit/catalog.js';
import type { RenderedView } from './render-dashboard.js';
import type { DashboardPage } from './page-registry.js';

/** What the nav derivation knows about the current request (drives `active` + the pattern item). */
export interface NavActiveContext {
  /** The requested route (percent-encoded, as matched). */
  readonly route: string;
  /** The id of the page the route resolved to (marks `active`). */
  readonly pageId?: string;
  /** The decoded path parameter of an active pattern route (labels the item, e.g. project name). */
  readonly param?: string;
}

/** One derived nav item + its sort keys (internal). */
interface DerivedItem {
  readonly href: string;
  readonly label: string;
  readonly active: boolean;
  readonly group?: string;
  readonly order: number;
  readonly index: number;
}

/**
 * Derive the registry `NavNode` for a request (048 FR-010). Pure: `(pages, active) → NavNode`.
 * With a built-in-only registry this lists exactly `/`, `/settings`, and the ACTIVE
 * `/projects/<name>` — today's surface, no new items until a plugin contributes one (FR-033).
 */
export function buildNav(pages: readonly DashboardPage[], active: NavActiveContext): NavNode {
  const derived: DerivedItem[] = [];
  let index = 0;
  for (const page of pages) {
    if (!page.nav) continue;
    if (typeof page.route === 'string') {
      derived.push({
        href: page.route,
        label: page.nav.label,
        active: page.id === active.pageId,
        group: page.nav.group,
        order: page.nav.order ?? Number.MAX_SAFE_INTEGER,
        index: index++,
      });
    } else if (page.id === active.pageId) {
      // A pattern route has no static href — list it only while active, at the requested route.
      derived.push({
        href: active.route,
        label: active.param ?? page.nav.label,
        active: true,
        group: page.nav.group,
        order: page.nav.order ?? Number.MAX_SAFE_INTEGER,
        index: index++,
      });
    }
  }

  // Stable sort: group (first-seen order) → nav.order ascending → registration order.
  const groupRank = new Map<string, number>();
  for (const item of derived) {
    const key = item.group ?? '';
    if (!groupRank.has(key)) groupRank.set(key, groupRank.size);
  }
  derived.sort((a, b) => {
    const ga = groupRank.get(a.group ?? '')!;
    const gb = groupRank.get(b.group ?? '')!;
    if (ga !== gb) return ga - gb;
    if (a.order !== b.order) return a.order - b.order;
    return a.index - b.index;
  });

  return {
    kind: 'nav',
    items: derived.map((d) => ({
      href: d.href,
      label: d.label,
      active: d.active,
      ...(d.group !== undefined ? { group: d.group } : {}),
    })),
  };
}

/**
 * Compose the registry-derived nav into a served view (048 FR-033): PREPEND it as the FIRST node
 * (the chrome slot at index 0), leaving every page BODY node untouched (FR-002 byte-equivalence
 * holds for `nodes.slice(1)`). An empty nav composes nothing (the view is returned unchanged) —
 * the single-page / no-metadata surface stays byte-identical.
 */
export function composeNav(view: RenderedView, nav: NavNode): RenderedView {
  if (nav.items.length === 0) return view;
  return { ...view, nodes: [nav, ...view.nodes] };
}
