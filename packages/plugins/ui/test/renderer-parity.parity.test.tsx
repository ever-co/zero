/** @jsxImportSource react */
/**
 * Solid ↔ React renderer parity (Phase 5.4 of the UI multi-target plan).
 *
 * The whole point of the renderer seam is that the SAME IR view lowers to STRUCTURALLY-EQUIVALENT
 * output in both renderers: same tags, same text, same `cva`/theme classes, same data-attributes —
 * because both component maps are built on the SAME shared-`cva` primitives and both walk the IR with
 * the SAME `renderNodeWith`. This test renders representative IR views through BOTH renderers and
 * compares their NORMALIZED HTML:
 *   - React via `react-dom/server.renderToStaticMarkup`.
 *   - Solid via `solid-js/web`'s SSR `renderToString` (the inert, server-side compile).
 *
 * Normalization erases the framework-specific attribute spelling and incidental ordering/whitespace
 * (React serializes `class`, Solid serializes `class` too, but attribute order, self-closing style,
 * and SSR hydration markers differ), then compares the resulting tag/text/class skeleton. Any IR
 * kind that lowered to a different structure in the two renderers fails here.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { renderToString as solidRenderToString } from 'solid-js/web';
import { describe, expect, it } from 'vitest';
import { DashboardView as ReactDashboardView } from '../src/render-react/index.js';
import { DashboardView as SolidDashboardView } from '../src/render-solid/index.jsx';
import { renderSingleProjectView } from '../src/render/render-single-project.js';
import { singleProjectFromDataRepo } from '../src/model/single-project.js';
import { buildConnectionPanel } from '../src/render/actions/contract.js';
import type { RenderedView } from '../src/render/render-dashboard.js';
import type { DashboardNode } from '../src/render/kit/catalog.js';

/** Decode the handful of HTML entities the two SSR serializers escape DIFFERENTLY in attributes. */
function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'");
}

/**
 * Reduce framework-specific HTML noise to a comparable skeleton:
 *  - drop Solid's SSR hydration markers (`data-hk`, `<!--#-->`/`<!--/-->`/`<!--!-->` comments).
 *  - decode the entities the two serializers escape differently in attribute values (React escapes
 *    `>`/`'` inside `class`, Solid leaves them raw), so escaping style never matters — only the value.
 *  - trim + collapse whitespace inside every attribute value (Solid keeps a trailing space React
 *    drops in some cva class strings).
 *  - normalize self-closing voids (`<br/>` vs `<br>`) and collapse insignificant whitespace.
 *  - sort each tag's attributes so attribute ORDER never matters, only presence + value.
 * What survives is the tag/text/class/data-attr structure — exactly the cross-renderer contract.
 */
function normalize(html: string): string {
  return (
    decodeEntities(html)
      // Solid SSR emits hydration-key attributes + comment markers; React does not.
      .replace(/\s+data-hk="[^"]*"/g, '')
      .replace(/<!--[^]*?-->/g, '')
      // Boolean attribute spelling differs: React stringifies `data-console={true}` to
      // `data-console="true"`, Solid emits the bare `data-console`. Canonicalize both to the bare
      // form — the attribute's truthy PRESENCE is the contract, not its serialized value.
      .replace(/\bdata-console="true"/g, 'data-console')
      // Same for the HTML boolean attributes the connection-panel forms use (`required`, `disabled`,
      // `selected`): React serializes `required={true}` as `required=""` while Solid emits the bare
      // `required`. Canonicalize the empty-string form to the bare attribute — presence is the
      // contract, not the serialized value.
      .replace(/\b(required|disabled|selected)=""/g, '$1')
      // Normalize void-element self-closing: `<div ... />` → `<div ...>`.
      .replace(/\s*\/>/g, '>')
      // Sort attributes within every tag + trim/collapse each attribute VALUE so order and
      // incidental whitespace inside class strings are irrelevant.
      .replace(/<([a-zA-Z][\w-]*)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*>/g, (_m, tag, attrs) => {
        const parts = (attrs as string).trim().match(/[\w:-]+(?:="[^"]*")?/g) ?? [];
        const cleaned = parts
          .map((p) =>
            p.replace(/="([^"]*)"/, (_q, v: string) => `="${v.replace(/\s+/g, ' ').trim()}"`),
          )
          .sort();
        return cleaned.length ? `<${tag} ${cleaned.join(' ')}>` : `<${tag}>`;
      })
      // Collapse whitespace between/inside tags.
      .replace(/>\s+</g, '><')
      .replace(/\s{2,}/g, ' ')
      .trim()
  );
}

const renderReact = (view: RenderedView): string =>
  normalize(renderToStaticMarkup(<ReactDashboardView view={view} />));

const renderSolid = (view: RenderedView): string =>
  normalize(solidRenderToString(() => SolidDashboardView({ view })));

/**
 * The VISUAL contract is carried by the shared `cva`/Tailwind theme classes both renderers emit
 * (same tokens → same look against the shared `tailwind-theme.css`). Extract the multiset of class
 * tokens from every `class="…"` so two renderings can be compared as a "visual fingerprint" — the
 * concrete, framework-agnostic proxy for a pixel snapshot when a headless browser isn't available
 * offline (the renderers share tokens + classes, so identical class multisets ⇒ identical paint).
 */
function classTokens(html: string): string[] {
  const tokens: string[] = [];
  for (const m of decodeEntities(html).matchAll(/class="([^"]*)"/g)) {
    for (const t of m[1]!.split(/\s+/)) if (t) tokens.push(t);
  }
  return tokens.sort();
}

/** Symmetric difference / union — the visual "pixel diff" ratio over the class fingerprints. */
function fingerprintDiffRatio(a: string[], b: string[]): number {
  const ca = new Map<string, number>();
  const cb = new Map<string, number>();
  for (const t of a) ca.set(t, (ca.get(t) ?? 0) + 1);
  for (const t of b) cb.set(t, (cb.get(t) ?? 0) + 1);
  const keys = new Set([...ca.keys(), ...cb.keys()]);
  let diff = 0;
  let total = 0;
  for (const k of keys) {
    const na = ca.get(k) ?? 0;
    const nb = cb.get(k) ?? 0;
    diff += Math.abs(na - nb);
    total += Math.max(na, nb);
  }
  return total === 0 ? 0 : diff / total;
}

const model = singleProjectFromDataRepo({
  name: 'jobs',
  dataRepo: { host: 'github', owner: 'acme', repo: 'jobs' },
  deployTarget: 'node',
  visibility: 'private',
  defaultBranch: 'main',
});

describe('Solid ↔ React renderer parity', () => {
  it('the full single-project view (with console) lowers identically', () => {
    const view = renderSingleProjectView(model, {
      socketUrl: 'ws://127.0.0.1:7017/console/jobs?t=tok',
    });
    expect(renderReact(view)).toBe(renderSolid(view));
  });

  it('a dangling project (alert + missing access) lowers identically', () => {
    const dangling = { ...model, status: 'dangling' as const, access: 'missing' as const };
    const view = renderSingleProjectView(dangling, {});
    expect(renderReact(view)).toBe(renderSolid(view));
  });

  // Exercise every IR kind explicitly so a divergence in ANY single kind is caught (not just the
  // kinds the single-project layout happens to use).
  it('every catalog node kind lowers identically', () => {
    const nodes: DashboardNode[] = [
      { kind: 'heading', level: 1, text: 'H1' },
      { kind: 'heading', level: 2, text: 'H2' },
      { kind: 'heading', level: 3, text: 'H3' },
      { kind: 'text', text: 'a paragraph' },
      { kind: 'link', href: '/projects/x', label: 'open' },
      { kind: 'field', label: 'renderer', value: 'solid' },
      { kind: 'field', label: 'empty', value: null },
      {
        kind: 'list',
        items: [
          { kind: 'text', text: 'one' },
          { kind: 'text', text: 'two' },
        ],
      },
      {
        kind: 'card',
        title: 'Card',
        body: [{ kind: 'field', label: 'k', value: 'v' }],
      },
      { kind: 'badge', tone: 'ok', text: 'reachable' },
      { kind: 'badge', tone: 'warn', text: 'warn' },
      { kind: 'badge', tone: 'error', text: 'err' },
      { kind: 'badge', tone: 'neutral', text: 'neutral' },
      { kind: 'console-mount', projectName: 'jobs', socketUrl: 'ws://h/c?t=t' },
      { kind: 'action', label: 'New project', route: '/projects/new' },
      {
        kind: 'section',
        title: 'Section',
        description: 'a section',
        body: [{ kind: 'text', text: 'body' }],
      },
      {
        kind: 'grid',
        columns: 2,
        items: [
          { kind: 'text', text: 'left' },
          { kind: 'text', text: 'right' },
        ],
      },
      {
        kind: 'detail-list',
        rows: [
          { label: 'Repository', value: 'acme/jobs', href: 'https://github.com/acme/jobs' },
          { label: 'Host', value: 'github' },
          { label: 'Nullish', value: null },
        ],
      },
      { kind: 'status-badge', status: 'active', label: 'Active' },
      { kind: 'status-badge', status: 'provisioning', label: 'Provisioning' },
      { kind: 'status-badge', status: 'dangling', label: 'Dangling' },
      { kind: 'status-badge', status: 'archived', label: 'Archived' },
      { kind: 'alert', tone: 'info', title: 'Info', body: 'info body' },
      { kind: 'alert', tone: 'warn', title: 'Warn' },
      { kind: 'alert', tone: 'error', title: 'Error', body: 'error body' },
      { kind: 'button-link', label: 'Internal', href: '/x', variant: 'default' },
      { kind: 'button-link', label: 'Outline', href: '/y', variant: 'outline' },
      { kind: 'button-link', label: 'Ghost', href: '/z', variant: 'ghost' },
      {
        kind: 'button-link',
        label: 'External',
        href: 'https://github.com/acme/jobs',
        variant: 'outline',
        external: true,
      },
      { kind: 'console-v2-panel', panel: 'plan', data: { a: 1 } },
      // The 17th kind: the editable Git connection panel (available — all three affordances live).
      buildConnectionPanel({
        scope: 'project',
        connection: { host: 'github', owner: 'acme', repo: 'jobs', branch: 'main', visibility: 'private', status: 'connected', access: 'ok' },
        caps: { canConnect: true, canChange: true, canDisconnect: true },
        routes: { connect: '/c', change: '/ch', disconnect: '/d' },
      }),
      // …and the read-only variant (all affordances unavailable + a reason — the CLI shape).
      buildConnectionPanel({
        scope: 'workspace',
        connection: { host: 'github', owner: 'acme', repo: 'ever-workspace', status: 'connected', access: 'ok' },
        caps: { canConnect: false, canChange: false, canDisconnect: false, readOnlyReason: 'read-only here' },
      }),
      // The five 048 surface-contribution kinds (FR-013 parity — a silent partial-map drop fails here).
      {
        kind: 'nav',
        items: [
          { href: '/', label: 'Projects', active: true, group: 'Workspace' },
          { href: '/settings', label: 'Settings', active: false, group: 'Workspace' },
          { href: '/deployments', label: 'Deployments', active: false, group: 'Deploy' },
        ],
      },
      {
        kind: 'table',
        columns: [
          { key: 'id', label: 'Deployment' },
          { key: 'status', label: 'Status' },
        ],
        rows: [
          { id: 'dep-1', status: 'ready' },
          { id: 'dep-2', status: null },
        ],
        rowHref: ['/deployments/dep-1', null],
        emptyText: 'No deployments yet.',
      },
      // …and the EMPTY table (the FR-015 first-run state).
      {
        kind: 'table',
        columns: [{ key: 'id', label: 'Deployment' }],
        rows: [],
        emptyText: 'No deployments yet.',
      },
      {
        kind: 'key-value',
        rows: [
          { key: 'NODE_ENV', value: 'production' },
          { key: 'API_KEY', value: 'irrelevant-never-painted', masked: true },
        ],
      },
      {
        kind: 'log-stream',
        streamId: 'dep-1',
        socketUrl: 'ws://127.0.0.1:7017/logs/dep-1?t=tok',
        seed: ['boot ok', 'listening'],
      },
      { kind: 'log-stream', streamId: 'dep-2', socketUrl: 'ws://127.0.0.1:7017/logs/dep-2' },
      { kind: 'metric', label: 'Deployments', value: 12 },
      { kind: 'metric', label: 'Errors', value: 2, delta: { value: -1, direction: 'down' } },
      { kind: 'metric', label: 'Uptime', value: '99.9%', delta: { value: 0, direction: 'flat' } },
      { kind: 'metric', label: 'Requests', value: 100, delta: { value: 10, direction: 'up' } },
    ];
    const view: RenderedView = {
      route: '/',
      title: 'all kinds',
      tier: 'cached' as RenderedView['tier'],
      nodes,
    };
    expect(renderReact(view)).toBe(renderSolid(view));
  });

  it('the connection-panel lowers identically (forms, fields, type-to-confirm) in both renderers', () => {
    const view: RenderedView = {
      route: '/',
      title: 'connection',
      tier: 'cached' as RenderedView['tier'],
      nodes: [
        buildConnectionPanel({
          scope: 'project',
          connection: { host: 'github', owner: 'acme', repo: 'jobs', branch: 'main', status: 'connected', access: 'ok' },
          caps: { canConnect: true, canChange: true, canDisconnect: true },
          routes: { connect: '/c', change: '/ch', disconnect: '/d' },
        }),
      ],
    };
    expect(renderReact(view)).toBe(renderSolid(view));
  });
});

describe('Solid ↔ React VISUAL parity snapshot (shared-theme class fingerprint, within threshold)', () => {
  // The CLI's Solid app and the Platform's React renderer paint the SAME pixels because they emit the
  // SAME shared-`cva` theme classes against the SAME `tailwind-theme.css`. A class-token fingerprint
  // is the offline-faithful stand-in for a pixel snapshot: identical class multisets ⇒ identical
  // paint. The threshold is generous (≤2%) but the renderers are class-identical so the measured diff
  // is 0 — the threshold exists only to absorb a future framework-attribute quirk without going red.
  const THRESHOLD = 0.02;

  const view = renderSingleProjectView(model, {
    socketUrl: 'ws://127.0.0.1:7017/console/jobs?t=tok',
  });

  it('the single-project view paints an identical shared-theme class fingerprint', () => {
    const solid = classTokens(normalize(solidRenderToString(() => SolidDashboardView({ view }))));
    const react = classTokens(normalize(renderToStaticMarkup(<ReactDashboardView view={view} />)));

    // Both renderers actually emit theme classes (guards against an empty-vs-empty false pass).
    expect(solid.length).toBeGreaterThan(0);
    expect(react.length).toBeGreaterThan(0);
    // Signature theme tokens are present in BOTH (the cva card/badge surfaces).
    expect(solid).toContain('rounded-xl');
    expect(react).toContain('rounded-xl');

    // The visual "pixel diff" over the class fingerprints is within threshold (here: exactly 0).
    const ratio = fingerprintDiffRatio(solid, react);
    expect(ratio).toBeLessThanOrEqual(THRESHOLD);
    expect(ratio).toBe(0);
    // The fingerprint itself is identical — snapshot the canonical shared-theme class set.
    expect(solid).toEqual(react);
  });

  it('a dangling project (alert surface) stays within the visual threshold', () => {
    const dangling = renderSingleProjectView(
      { ...model, status: 'dangling' as const, access: 'missing' as const },
      {},
    );
    const solid = classTokens(normalize(solidRenderToString(() => SolidDashboardView({ view: dangling }))));
    const react = classTokens(normalize(renderToStaticMarkup(<ReactDashboardView view={dangling} />)));
    expect(fingerprintDiffRatio(solid, react)).toBeLessThanOrEqual(THRESHOLD);
  });
});
