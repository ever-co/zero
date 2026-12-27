/**
 * Project the dashboard IR ({@link RenderedView}) to INERT, indexable HTML (019 FR-010/FR-017,
 * NFR-002, Acceptance 7).
 *
 * The `RenderEngine` seam is now WIRED (019): when a `RenderEngineRef` is resolved, the IR is streamed
 * through it at request time over the runtime tiers + cache (`render-through-engine.ts`). This module
 * remains the DEPENDENCY-FREE deterministic serializer that (a) is the FALLBACK when no engine is
 * resolved — byte-unchanged — and (b) IS the lowering the package's own default DashboardNode engine
 * (`dashboard-engine.ts`) reuses, so routing THROUGH the engine produces byte-identical HTML for the
 * same view + assets (the difference is provenance: cache-first + a served-tier report). FR-010's bar —
 * rendered AS an Ever Zero app, no hand-written UI in the DATA repo, no iframe — holds on both paths (the IR
 * lives in the package, never the workspace; NFR-001 holds).
 *
 * Invariants (defense-in-depth):
 *   - every model-derived string (heading text, labels, values, titles, link labels) is HTML-escaped
 *     before it reaches markup, so a `<script>` in a registry value can never break out into an
 *     executable context (NFR-002, mirrors kit-html/escape.ts — local to avoid a cross-package dep
 *     the manifest does not declare);
 *   - links are INTERNAL routes only (Principle 11): an absolute/active-scheme href is rejected to a
 *     safe relative form, never an off-site or `javascript:` link;
 *   - NO iframe is ever emitted — there is no iframe node kind, and {@link assertNoIframe} is
 *     re-asserted before serialization (Principle 6, FR-003);
 *   - the streamed console is a `<div data-console>` mount slot carrying the token-gated `ws://` URL,
 *     NEVER an iframe.
 *
 * The output is deterministic (stable attribute order, no timestamps/randomness) so the list/settings
 * views are byte-stable and indexable.
 */

import { assertNoIframe, childNodesOf, MASKED_VALUE_PLACEHOLDER } from './kit/catalog.js';
import type {
  AlertNode,
  BadgeNode,
  ButtonLinkNode,
  CardNode,
  ConnectionPanelNode,
  ConsoleV2PanelNode,
  DashboardNode,
  DetailListNode,
  FieldNode,
  GridNode,
  HeadingNode,
  KeyValueNode,
  LinkNode,
  ListNode,
  LogStreamNode,
  MetricNode,
  NavNode,
  NodeValue,
  SectionNode,
  StatusBadgeNode,
  TableNode,
} from './kit/catalog.js';
import type { ConnectionAffordance, FormField } from './actions/contract.js';
import type { RenderedView } from './render-dashboard.js';

/** The five characters that can break out of an element body or a double-quoted attribute. */
const HTML_ESCAPES: Readonly<Record<string, string>> = Object.freeze({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
});

const HTML_ESCAPE_RE = /[&<>"']/g;

/** Escape text/attribute content so a model-derived value can never break out into markup. */
export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(HTML_ESCAPE_RE, (ch) => HTML_ESCAPES[ch] ?? ch);
}

/** The placeholder rendered for a `null` field value. */
const NULL_VALUE_PLACEHOLDER = '—'; // em-dash

/** Render a primitive node value to its escaped string form (a placeholder for `null`). */
function valueText(value: NodeValue): string {
  if (value === null) return NULL_VALUE_PLACEHOLDER;
  return escapeHtml(value);
}

/** Safe-href prefixes an internal dashboard link may carry: relative / fragment / query only. */
const INTERNAL_HREF_PREFIX = /^(?:\/|\.\/|\.\.\/|#|\?)/;

/** Any explicit URL scheme lead-in (`scheme:`) — used to reject a non-relative, off-site link. */
const ANY_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * ASCII control characters (C0 range U+0000–U+001F plus DEL U+007F) that browsers strip from a URL
 * before parsing its scheme. Built from char codes so this source file carries no literal control
 * bytes. Stripping them prevents `java\tscript:` / `java\nscript:` from hiding an active scheme.
 */
const URL_CONTROL_CHARS = new RegExp(
  '[' + String.fromCharCode(0) + '-' + String.fromCharCode(0x1f) + String.fromCharCode(0x7f) + ']',
  'g',
);

/**
 * Constrain a link href to an INTERNAL dashboard route (Principle 11). An absolute, off-site, or
 * active-scheme href (`http:`, `javascript:`, `data:`, …) is rejected to `#`; a relative route or a
 * bare path is allowed. Control chars are stripped first (as a browser does) so an embedded TAB/LF
 * cannot hide an active scheme. The returned value is escaped for a double-quoted attribute.
 */
export function safeInternalHref(value: unknown): string {
  const normalized = String(value ?? '').trim().replace(URL_CONTROL_CHARS, '');
  if (normalized === '') return '#';
  if (INTERNAL_HREF_PREFIX.test(normalized)) return escapeHtml(normalized);
  // A bare path without a scheme (e.g. "projects/acme") is treated as a relative internal route.
  if (!ANY_SCHEME.test(normalized)) return escapeHtml(normalized);
  return '#'; // an absolute/off-site/active-scheme href is never linked
}

/** Only the two web schemes a button-link may target externally. */
const EXTERNAL_SCHEME = /^https?:\/\//i;

/**
 * Constrain an EXTERNAL link href (a `button-link` to e.g. the data repo) to `http(s)` ONLY. Any
 * other scheme (`javascript:`, `data:`, `ws:`, …) or an empty/relative value is rejected to `#`.
 * Control chars are stripped first (as a browser does) so an embedded TAB/LF cannot hide a scheme.
 * The returned value is escaped for a double-quoted attribute. The CALLER adds
 * `rel="noreferrer" target="_blank"` so the new tab cannot reach back into the dashboard.
 */
export function safeExternalHref(value: unknown): string {
  const normalized = String(value ?? '').trim().replace(URL_CONTROL_CHARS, '');
  if (normalized === '') return '#';
  if (EXTERNAL_SCHEME.test(normalized)) return escapeHtml(normalized);
  return '#';
}

/** Render one node to HTML; container kinds recurse over their children. */
function renderNode(node: DashboardNode): string {
  switch (node.kind) {
    case 'heading': {
      const h = node as HeadingNode;
      return `<h${h.level}>${escapeHtml(h.text)}</h${h.level}>`;
    }
    case 'text':
      return `<p>${escapeHtml(node.text)}</p>`;
    case 'link': {
      const l = node as LinkNode;
      return `<a href="${safeInternalHref(l.href)}">${escapeHtml(l.label)}</a>`;
    }
    case 'field': {
      const f = node as FieldNode;
      return `<div class="field"><span class="label">${escapeHtml(f.label)}</span><span class="value">${valueText(f.value)}</span></div>`;
    }
    case 'list': {
      const items = (node as ListNode).items.map((c) => `<li>${renderNode(c)}</li>`).join('');
      return `<ul>${items}</ul>`;
    }
    case 'card': {
      const c = node as CardNode;
      const body = c.body.map(renderNode).join('');
      return `<section class="card"><h3>${escapeHtml(c.title)}</h3>${body}</section>`;
    }
    case 'badge': {
      const b = node as BadgeNode;
      return `<span class="badge badge-${escapeHtml(b.tone)}">${escapeHtml(b.text)}</span>`;
    }
    case 'console-mount':
      // A DOM terminal mount slot — NEVER an iframe (Principle 6, FR-003). The browser bundle wires
      // wterm to the token-gated socket read from `data-socket`.
      return `<div data-console data-project="${escapeHtml(node.projectName)}" data-socket="${escapeHtml(node.socketUrl)}"></div>`;
    case 'action':
      // A primary action is a stable internal ROUTE (a form/link), never inline script (FR-011).
      return `<a class="action" href="${safeInternalHref(node.route)}">${escapeHtml(node.label)}</a>`;
    case 'section': {
      const s = node as SectionNode;
      const head = s.title ? `<h2>${escapeHtml(s.title)}</h2>` : '';
      const desc = s.description ? `<p class="section-description">${escapeHtml(s.description)}</p>` : '';
      const body = s.body.map(renderNode).join('');
      return `<section class="section">${head}${desc}${body}</section>`;
    }
    case 'grid': {
      const g = node as GridNode;
      const items = g.items.map(renderNode).join('');
      return `<div class="grid grid-cols-${g.columns}">${items}</div>`;
    }
    case 'detail-list': {
      const d = node as DetailListNode;
      const rows = d.rows
        .map((r) => {
          const value =
            r.href !== undefined
              ? `<a href="${safeInternalHref(r.href)}">${valueText(r.value)}</a>`
              : valueText(r.value);
          return `<dt>${escapeHtml(r.label)}</dt><dd>${value}</dd>`;
        })
        .join('');
      return `<dl class="detail-list">${rows}</dl>`;
    }
    case 'status-badge': {
      const sb = node as StatusBadgeNode;
      return `<span class="status-badge status-${escapeHtml(sb.status)}">${escapeHtml(sb.label)}</span>`;
    }
    case 'alert': {
      const a = node as AlertNode;
      const body = a.body ? `<p class="alert-body">${escapeHtml(a.body)}</p>` : '';
      return `<div role="alert" class="alert alert-${escapeHtml(a.tone)}"><strong class="alert-title">${escapeHtml(a.title)}</strong>${body}</div>`;
    }
    case 'button-link': {
      const bl = node as ButtonLinkNode;
      // External links are scheme-restricted to http(s) and isolated (noreferrer + new tab);
      // internal links stay constrained to dashboard routes (Principle 11).
      const href = bl.external ? safeExternalHref(bl.href) : safeInternalHref(bl.href);
      const rel = bl.external ? ' rel="noreferrer" target="_blank"' : '';
      return `<a class="button-link button-${escapeHtml(bl.variant)}" href="${href}"${rel}>${escapeHtml(bl.label)}</a>`;
    }
    case 'console-v2-panel': {
      const cp = node as ConsoleV2PanelNode;
      // Inert affordance slot — the renderer hydrates it; the data is NOT serialized as markup.
      return `<div class="console-v2-panel" data-panel="${escapeHtml(cp.panel)}"></div>`;
    }
    case 'connection-panel':
      return renderConnectionPanel(node as ConnectionPanelNode);
    case 'nav': {
      // The composed chrome region (048 FR-010/FR-033): inert internal links only (Principle 11).
      const n = node as NavNode;
      const items = n.items
        .map((it) => {
          const active = it.active ? ' nav-active' : '';
          const current = it.active ? ' aria-current="page"' : '';
          const group = it.group !== undefined ? ` data-group="${escapeHtml(it.group)}"` : '';
          return `<a class="nav-item${active}" href="${safeInternalHref(it.href)}"${current}${group}>${escapeHtml(it.label)}</a>`;
        })
        .join('');
      return `<nav class="nav">${items}</nav>`;
    }
    case 'table': {
      // The shared tabular kind (048 FR-012/FR-015): primitive cells; empty ⇒ a usable first-run
      // state, never a blank table. `rowHref` links the FIRST cell to a stable internal route.
      const t = node as TableNode;
      if (t.rows.length === 0) {
        return `<div class="table-empty">${escapeHtml(t.emptyText ?? 'No rows yet.')}</div>`;
      }
      const head = t.columns.map((c) => `<th>${escapeHtml(c.label)}</th>`).join('');
      const body = t.rows
        .map((row, i) => {
          const cells = t.columns
            .map((c, ci) => {
              const text = valueText(row[c.key] ?? null);
              const href = ci === 0 ? t.rowHref?.[i] : undefined;
              const content =
                typeof href === 'string' ? `<a href="${safeInternalHref(href)}">${text}</a>` : text;
              return `<td>${content}</td>`;
            })
            .join('');
          return `<tr>${cells}</tr>`;
        })
        .join('');
      return `<table class="table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
    }
    case 'key-value': {
      // Masked rows present the redacted placeholder BY CONSTRUCTION — the row's `value` is never
      // read when `masked` is set, so a secret can never be painted (048 FR-014, NFR-005).
      const kv = node as KeyValueNode;
      const rows = kv.rows
        .map(
          (r) =>
            `<dt>${escapeHtml(r.key)}</dt><dd${r.masked ? ' class="masked"' : ''}>${r.masked ? MASKED_VALUE_PLACEHOLDER : valueText(r.value)}</dd>`,
        )
        .join('');
      return `<dl class="key-value">${rows}</dl>`;
    }
    case 'log-stream': {
      // An inert DOM stream mount like console-mount — NEVER an iframe (Principle 6, 048 FR-016).
      const ls = node as LogStreamNode;
      const seed =
        ls.seed && ls.seed.length > 0
          ? `<pre class="log-seed">${ls.seed.map((l) => escapeHtml(l)).join('\n')}</pre>`
          : '';
      return `<div class="log-stream" data-stream-id="${escapeHtml(ls.streamId)}" data-socket="${escapeHtml(ls.socketUrl)}">${seed}</div>`;
    }
    case 'metric': {
      const m = node as MetricNode;
      const delta = m.delta
        ? `<span class="metric-delta metric-delta-${escapeHtml(m.delta.direction)}">${valueText(m.delta.value)}</span>`
        : '';
      return `<div class="metric"><span class="metric-label">${escapeHtml(m.label)}</span><span class="metric-value">${valueText(m.value)}</span>${delta}</div>`;
    }
    default: {
      // Exhaustiveness: an unknown kind is dropped rather than emitted as untyped markup.
      const _exhaustive: never = node;
      void _exhaustive;
      return '';
    }
  }
}

/** A single intent's human label for the form's submit button + heading. */
const INTENT_LABEL: Readonly<Record<ConnectionAffordance['intent'], string>> = Object.freeze({
  'connection.connect': 'Connect',
  'connection.change': 'Change connection',
  'connection.disconnect': 'Disconnect',
});

/** Serialize one form field to an inert `<input>`/`<select>`, escaping every model-derived value. */
function renderFormField(field: FormField): string {
  const labelId = `f-${escapeHtml(field.name)}`;
  const required = field.required ? ' required' : '';
  if (field.kind === 'hidden') {
    return `<input type="hidden" name="${escapeHtml(field.name)}" value="${escapeHtml(field.value ?? '')}">`;
  }
  if (field.kind === 'select') {
    const options = (field.options ?? [])
      .map(
        (o) =>
          `<option value="${escapeHtml(o.value)}"${o.value === field.value ? ' selected' : ''}>${escapeHtml(o.label)}</option>`,
      )
      .join('');
    // Statically-emitted disabled options (e.g. SOON providers): the user SEES the roadmap but the
    // `<option disabled>` cannot be selected. Never marked `selected` (a disabled option is unpickable).
    const disabledOptions = (field.disabledOptions ?? [])
      .map((o) => `<option value="${escapeHtml(o.value)}" disabled>${escapeHtml(o.label)}</option>`)
      .join('');
    // `data-async-source` exposes the host-fill hint in the inert markup (no behaviour — a data attr).
    const asyncAttr = field.asyncSource !== undefined ? ` data-async-source="${escapeHtml(field.asyncSource)}"` : '';
    return (
      `<label class="form-field"><span class="label">${escapeHtml(field.label)}</span>` +
      `<select id="${labelId}" name="${escapeHtml(field.name)}"${required}${asyncAttr}>${options}${disabledOptions}</select></label>`
    );
  }
  const placeholder = field.placeholder !== undefined ? ` placeholder="${escapeHtml(field.placeholder)}"` : '';
  return (
    `<label class="form-field"><span class="label">${escapeHtml(field.label)}</span>` +
    `<input id="${labelId}" type="text" name="${escapeHtml(field.name)}" value="${escapeHtml(field.value ?? '')}"${placeholder}${required}></label>`
  );
}

/**
 * Serialize one affordance to a real, inert `<form method=post>` (the progressive-enhancement
 * baseline — works with JS disabled, no inline script). An UNAVAILABLE affordance renders a disabled
 * fieldset + the read-only reason instead of a live form. When the action has no `endpoint`, the form
 * omits `action` (posts to the current URL) and carries `data-intent` so a live host can intercept.
 */
function renderAffordanceForm(aff: ConnectionAffordance): string {
  const action = aff.action;
  const heading = `<h3 class="affordance-title">${escapeHtml(INTENT_LABEL[aff.intent])}</h3>`;
  if (!aff.available) {
    const reason = aff.readOnlyReason
      ? `<p class="readonly-reason">${escapeHtml(aff.readOnlyReason)}</p>`
      : '';
    return (
      `<div class="affordance affordance-readonly" data-intent="${escapeHtml(aff.intent)}" data-available="false">` +
      `${heading}${reason}` +
      `<button type="button" disabled>${escapeHtml(INTENT_LABEL[aff.intent])}</button></div>`
    );
  }
  const actionAttr = action.endpoint !== undefined ? ` action="${safeInternalHref(action.endpoint)}"` : '';
  const fields = action.fields.map(renderFormField).join('');
  // Type-to-confirm (disconnect only): an extra required input whose expected value is shown.
  const confirm = action.confirm
    ? `<label class="form-field confirm"><span class="label">${escapeHtml(action.confirm.label)}</span>` +
      `<input type="text" name="confirm" required pattern="${escapeHtml(action.confirm.match)}"></label>`
    : '';
  return (
    `<form class="affordance" method="post"${actionAttr} data-intent="${escapeHtml(aff.intent)}" data-available="true">` +
    `${heading}${fields}${confirm}` +
    `<button type="submit">${escapeHtml(INTENT_LABEL[aff.intent])}</button></form>`
  );
}

/**
 * Serialize a {@link ConnectionPanelNode} to inert HTML: the connection facts + one `<form method=post>`
 * per available affordance (an explained disabled control for an unavailable one). NO inline script,
 * NO iframe — a real, crawlable, progressively-enhanced surface (Principle 6, NFR-002). Every
 * model-derived value (owner/repo/branch/host) is escaped.
 */
function renderConnectionPanel(node: ConnectionPanelNode): string {
  const c = node.connection;
  const facts =
    `<dl class="connection-facts">` +
    `<dt>Scope</dt><dd>${escapeHtml(node.scope)}</dd>` +
    `<dt>Host</dt><dd>${escapeHtml(c.host)}</dd>` +
    `<dt>Owner</dt><dd>${escapeHtml(c.owner)}</dd>` +
    `<dt>Repository</dt><dd>${escapeHtml(c.repo)}</dd>` +
    (c.branch !== undefined ? `<dt>Branch</dt><dd>${escapeHtml(c.branch)}</dd>` : '') +
    (c.visibility !== undefined ? `<dt>Visibility</dt><dd>${escapeHtml(c.visibility)}</dd>` : '') +
    `<dt>Status</dt><dd>${escapeHtml(c.status)}</dd>` +
    `<dt>Access</dt><dd>${escapeHtml(c.access)}</dd>` +
    `</dl>`;
  const forms = node.affordances.map(renderAffordanceForm).join('');
  return `<section class="connection-panel" data-scope="${escapeHtml(node.scope)}">${facts}${forms}</section>`;
}

/** Re-assert no iframe smuggled into the tree (the union forbids it; this is defense-in-depth). */
function assertSafe(nodes: readonly DashboardNode[]): void {
  assertNoIframe(nodes);
  for (const node of nodes) {
    // `assertNoIframe(nodes)` above already throws on any iframe node, so this per-node re-check is
    // belt-and-braces defense-in-depth that the same input never reaches (Principle 6).
    /* v8 ignore next 3 */
    if ((node.kind as string) === 'iframe') {
      throw new Error('Principle 6 violation: an iframe node reached HTML projection.');
    }
    assertSafe(childNodesOf(node));
  }
}

/**
 * Optional hydration wiring for {@link projectDashboardHtml}. When supplied, the document additionally
 * carries the client CSS `<link>`, the embedded view IR (`<script id="__ever_view">`), and the client
 * module `<script>` — so the browser bundle can mount the live Solid UI + console over the inert
 * baseline. Absent → the document is exactly the dependency-free inert HTML (unchanged behaviour).
 */
export interface HydrationAssets {
  /** URL of the built client JS module (token-gated), e.g. `/_ever/client.js?t=…`. */
  readonly clientJsUrl: string;
  /** URL of the built client CSS (token-gated), e.g. `/_ever/client.css?t=…`. */
  readonly clientCssUrl: string;
}

/**
 * Escape a JSON string for safe embedding inside a `<script type="application/json">` element. Only
 * `<` needs neutralising (so a `</script>` or `<!--` inside a model value can never terminate the
 * script context); `&` is escaped too so the value round-trips losslessly through HTML parsing.
 */
function escapeJsonForScript(json: string): string {
  return json.replace(/&/g, '\\u0026').replace(/</g, '\\u003c');
}

/**
 * Project a {@link RenderedView} to a complete inert HTML document. Deterministic + dependency-free;
 * the body is the serialized IR, wrapped in a minimal `<!doctype html>` shell titled from the view.
 * Wired into the serve() request handler (R1) so a real HTTP GET returns this HTML.
 *
 * When `assets` is supplied (Phase 4.5), the document also carries the client CSS link, the embedded
 * view JSON, and the client module script so the browser hydrates the inert markup into the live
 * Solid UI + console. Without `assets`, the output is byte-identical to before (the cache-first
 * baseline), so existing callers + the inert-HTML tests are unaffected.
 */
export function projectDashboardHtml(view: RenderedView, assets?: HydrationAssets): string {
  assertSafe(view.nodes);
  const body = view.nodes.map(renderNode).join('');
  const cssLink = assets
    ? `<link rel="stylesheet" href="${escapeHtml(assets.clientCssUrl)}">`
    : '';
  const viewJson = assets
    ? `<script id="__ever_view" type="application/json">${escapeJsonForScript(JSON.stringify(view))}</script>`
    : '';
  const clientScript = assets
    ? `<script type="module" src="${escapeHtml(assets.clientJsUrl)}"></script>`
    : '';
  return (
    `<!doctype html>` +
    `<html lang="en">` +
    `<head>` +
    `<meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<title>${escapeHtml(view.title)}</title>` +
    cssLink +
    `</head>` +
    `<body data-route="${escapeHtml(view.route)}" data-tier="${escapeHtml(view.tier)}">` +
    `<main>${body}</main>` +
    viewJson +
    clientScript +
    `</body>` +
    `</html>`
  );
}
