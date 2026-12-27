/**
 * @ever-zero/plugin-ui — REAL tests for the inert-HTML serializers of the five 048 surface kinds
 * (`nav` / `table` / `key-value` / `log-stream` / `metric` — spec 048 FR-012..FR-016).
 * `projectDashboardHtml` accepts a node array directly, so these drive the exact serializer cases:
 * escaped model values, safe internal hrefs, the FR-015 table empty state, the FR-014 masked
 * key-value redaction (never the value), and the FR-016 no-iframe log-stream mount.
 */

import { describe, expect, it } from 'vitest';
import { projectDashboardHtml } from '../src/render/project-html.js';
import { MASKED_VALUE_PLACEHOLDER } from '../src/render/kit/catalog.js';
import { RenderTier, type RenderedView } from '../src/render/render-dashboard.js';
import type { DashboardNode } from '../src/render/kit/catalog.js';

function view(nodes: DashboardNode[]): RenderedView {
  return { route: '/x', title: 'X', tier: RenderTier.Cached, nodes };
}

describe('project-html — 048 surface kinds (FR-013)', () => {
  it('serializes a nav as inert internal links, marking the active item (FR-010/FR-033)', () => {
    const html = projectDashboardHtml(
      view([
        {
          kind: 'nav',
          items: [
            { href: '/', label: 'Projects', active: true, group: 'Workspace' },
            { href: '/settings', label: 'Set & tings', active: false },
            { href: 'javascript:alert(1)', label: 'evil', active: false },
          ],
        },
      ]),
    );
    expect(html).toContain('<nav class="nav">');
    expect(html).toContain('class="nav-item nav-active" href="/" aria-current="page"');
    expect(html).toContain('data-group="Workspace"');
    expect(html).toContain('Set &amp; tings'); // labels escaped
    expect(html).toContain('href="#"'); // an active-scheme href is never linked
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<iframe');
  });

  it('serializes a table with escaped cells and a first-cell rowHref link (FR-012)', () => {
    const html = projectDashboardHtml(
      view([
        {
          kind: 'table',
          columns: [
            { key: 'id', label: 'Deployment' },
            { key: 'status', label: '<Status>' },
          ],
          rows: [
            { id: 'dep-<1>', status: 'ready' },
            { id: 'dep-2', status: null },
          ],
          rowHref: ['/deployments/dep-1', null],
        },
      ]),
    );
    expect(html).toContain('<table class="table">');
    expect(html).toContain('<th>&lt;Status&gt;</th>'); // column labels escaped
    expect(html).toContain('<a href="/deployments/dep-1">dep-&lt;1&gt;</a>'); // linked first cell
    expect(html).toContain('<td>dep-2</td>'); // null rowHref -> plain cell
    expect(html).toContain('<td>—</td>'); // null cell -> placeholder
  });

  it('renders the table EMPTY state (emptyText) instead of a blank table (FR-015)', () => {
    const html = projectDashboardHtml(
      view([
        { kind: 'table', columns: [{ key: 'id', label: 'Id' }], rows: [], emptyText: 'No deployments yet.' },
      ]),
    );
    expect(html).toContain('class="table-empty"');
    expect(html).toContain('No deployments yet.');
    expect(html).not.toContain('<table');
    // …and the default empty text when none is supplied.
    const dflt = projectDashboardHtml(
      view([{ kind: 'table', columns: [{ key: 'id', label: 'Id' }], rows: [] }]),
    );
    expect(dflt).toContain('No rows yet.');
  });

  it('a masked key-value row presents ONLY the redacted placeholder, never the value (FR-014)', () => {
    const html = projectDashboardHtml(
      view([
        {
          kind: 'key-value',
          rows: [
            { key: 'NODE_ENV', value: 'production' },
            { key: 'API_KEY', value: 'sk-live-SECRET-VALUE', masked: true },
          ],
        },
      ]),
    );
    expect(html).toContain('<dl class="key-value">');
    expect(html).toContain('<dt>NODE_ENV</dt><dd>production</dd>');
    expect(html).toContain(`<dd class="masked">${MASKED_VALUE_PLACEHOLDER}</dd>`);
    // The masked value NEVER reaches the markup — redaction is by construction.
    expect(html).not.toContain('sk-live-SECRET-VALUE');
  });

  it('serializes a log-stream as an inert DOM mount slot with optional seed lines (FR-016)', () => {
    const html = projectDashboardHtml(
      view([
        {
          kind: 'log-stream',
          streamId: 'dep-1',
          socketUrl: 'ws://127.0.0.1:7017/logs/dep-1?t=tok',
          seed: ['boot ok', '<script>x</script>'],
        },
      ]),
    );
    expect(html).toContain('class="log-stream"');
    expect(html).toContain('data-stream-id="dep-1"');
    expect(html).toContain('data-socket="ws://127.0.0.1:7017/logs/dep-1?t=tok"');
    expect(html).toContain('boot ok');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;'); // seed lines escaped
    expect(html).not.toContain('<iframe'); // a DOM slot like console-mount, never a frame
    // No seed -> the bare mount slot.
    const bare = projectDashboardHtml(
      view([{ kind: 'log-stream', streamId: 'd2', socketUrl: 'ws://127.0.0.1:1/l' }]),
    );
    expect(bare).not.toContain('log-seed');
  });

  it('serializes a metric tile with label, value, and the optional signed delta', () => {
    const html = projectDashboardHtml(
      view([
        { kind: 'metric', label: 'Deployments', value: 12 },
        { kind: 'metric', label: 'Errors', value: 2, delta: { value: -1, direction: 'down' } },
      ]),
    );
    expect(html).toContain('<span class="metric-label">Deployments</span>');
    expect(html).toContain('<span class="metric-value">12</span>');
    expect(html).toContain('class="metric-delta metric-delta-down"');
    expect(html).toContain('>-1</span>');
  });
});
