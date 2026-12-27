/**
 * IR → inert HTML projection (019 FR-010/FR-017, NFR-002, Acceptance 7).
 *
 * Pure + creds-free: for every `DashboardNode` kind assert the emitted HTML is correct AND escaped,
 * that NO `<iframe` substring ever appears, that the console-mount emits the token-gated `data-socket`
 * (never an iframe src), that an off-site/active-scheme link is neutralized, and that the list +
 * settings views are byte-stable (indexable). The R1 serve e2e then proves this travels over a real
 * HTTP GET.
 */

import { describe, expect, it } from 'vitest';

import {
  projectDashboardHtml,
  escapeHtml,
  safeInternalHref,
} from '../src/render/project-html.js';
import {
  renderProjectList,
  renderProjectView,
  renderSettings,
  RenderTier,
} from '../src/render/render-dashboard.js';
import type { RenderedView } from '../src/render/render-dashboard.js';
import type { DashboardNode } from '../src/render/kit/catalog.js';
import type { Workspace } from '../src/workspace/model.js';

/** Wrap a node list as a RenderedView so each kind can be projected in isolation. */
const view = (nodes: DashboardNode[], title = 'T', route = '/t'): RenderedView => ({
  route,
  title,
  tier: RenderTier.Cached,
  nodes,
});

/** A small but realistic workspace model for the determinism snapshots. */
const WS: Workspace = {
  config: { team: 'acme', defaults: { deployTarget: 'vercel', visibility: 'private', renderer: 'solid' } },
  team: { members: [{ handle: 'jane', role: 'owner' }, { handle: 'contributor-1', role: 'member' }] },
  projects: [
    {
      name: 'acme-careers',
      dataRepo: { host: 'github', owner: 'acme', repo: 'acme-careers' },
      setup: { seededFrom: 'import' },
      render: { renderer: 'solid' },
      deploy: { target: 'vercel', domain: 'careers.acme.example' },
    },
  ],
  state: { files: {} },
};

describe('escapeHtml — the sanitization choke point', () => {
  it('escapes the five breakout characters', () => {
    expect(escapeHtml(`<script>"&'`)).toBe('&lt;script&gt;&quot;&amp;&#39;');
  });
  it('renders null/undefined as empty (never the literal word)', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
  });
});

describe('safeInternalHref — internal routes only (Principle 11)', () => {
  it('keeps relative / fragment / query routes', () => {
    expect(safeInternalHref('/projects/acme')).toBe('/projects/acme');
    expect(safeInternalHref('./x')).toBe('./x');
    expect(safeInternalHref('#frag')).toBe('#frag');
    expect(safeInternalHref('projects/acme')).toBe('projects/acme'); // bare path → relative
  });
  it('rejects an off-site or active-scheme href to "#"', () => {
    expect(safeInternalHref('https://evil.example/x')).toBe('#');
    expect(safeInternalHref('javascript:alert(1)')).toBe('#');
    expect(safeInternalHref('data:text/html,x')).toBe('#');
    expect(safeInternalHref('')).toBe('#');
  });
  it('strips control chars so "java\\tscript:" cannot hide an active scheme', () => {
    expect(safeInternalHref('java\tscript:alert(1)')).toBe('#');
    expect(safeInternalHref('java\nscript:alert(1)')).toBe('#');
  });
});

describe('projectDashboardHtml — per-node-kind projection', () => {
  it('heading → <h{level}>, escaped', () => {
    const html = projectDashboardHtml(view([{ kind: 'heading', level: 2, text: 'A & B' }]));
    expect(html).toContain('<h2>A &amp; B</h2>');
  });

  it('text → <p>, and a <script> in a text node comes out escaped (NFR-002)', () => {
    const html = projectDashboardHtml(view([{ kind: 'text', text: '<script>alert(1)</script>' }]));
    expect(html).toContain('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
    expect(html).not.toContain('<script>'); // never an executable context
  });

  it('link → <a href>, internal only; an off-site link is neutralized', () => {
    const ok = projectDashboardHtml(view([{ kind: 'link', href: '/projects/x', label: 'open' }]));
    expect(ok).toContain('<a href="/projects/x">open</a>');
    const evil = projectDashboardHtml(view([{ kind: 'link', href: 'https://evil/x', label: 'go' }]));
    expect(evil).toContain('<a href="#">go</a>');
  });

  it('field → label/value row; a null value renders the placeholder, a value is escaped', () => {
    const html = projectDashboardHtml(
      view([
        { kind: 'field', label: 'repo', value: 'a/b<c' },
        { kind: 'field', label: 'deploy', value: null },
      ]),
    );
    expect(html).toContain('<span class="label">repo</span><span class="value">a/b&lt;c</span>');
    expect(html).toContain('<span class="value">—</span>');
  });

  it('list → <ul><li>, card → <section><h3>, both recurse + escape', () => {
    const html = projectDashboardHtml(
      view([
        {
          kind: 'list',
          items: [{ kind: 'card', title: 'C<1', body: [{ kind: 'text', text: 'b' }] }],
        },
      ]),
    );
    expect(html).toContain('<ul><li><section class="card"><h3>C&lt;1</h3><p>b</p></section></li></ul>');
  });

  it('badge → toned span, action → stable internal route (never inline JS)', () => {
    const html = projectDashboardHtml(
      view([
        { kind: 'badge', tone: 'warn', text: 'denied' },
        { kind: 'action', label: 'New', route: '/projects/new' },
      ]),
    );
    expect(html).toContain('<span class="badge badge-warn">denied</span>');
    expect(html).toContain('<a class="action" href="/projects/new">New</a>');
  });

  it('console-mount → data-socket mount slot carrying the ws:// URL, NEVER an iframe', () => {
    const socketUrl = 'ws://127.0.0.1:7017/console/acme-careers?t=abc';
    const html = projectDashboardHtml(
      view([{ kind: 'console-mount', projectName: 'acme-careers', socketUrl }]),
    );
    expect(html).toContain('data-console');
    expect(html).toContain(`data-socket="${socketUrl}"`);
    expect(html).toContain('data-project="acme-careers"');
    expect(html).not.toContain('<iframe');
  });

  it('wraps the body in a doctype shell titled from the view, never emitting an iframe', () => {
    const html = projectDashboardHtml(view([{ kind: 'heading', level: 1, text: 'Hi' }], 'My Title', '/'));
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<title>My Title</title>');
    expect(html).toContain('data-route="/"');
    expect(html).not.toContain('<iframe');
  });
});

describe('whole-view projection over the real render-dashboard IR', () => {
  it('the project view emits the token-gated ws:// console mount and the access badge', () => {
    const v = renderProjectView(WS, 'acme-careers', {
      socketUrl: 'ws://127.0.0.1:7017/console/acme-careers?t=tok',
      dataRepo: { pointer: WS.projects[0]!.dataRepo, access: 'unauthorized' },
    });
    const html = projectDashboardHtml(v);
    expect(html).toContain('data-socket="ws://127.0.0.1:7017/console/acme-careers?t=tok"');
    expect(html).toContain('badge-warn'); // unauthorized access surfaced distinctly
    expect(html).not.toContain('<iframe');
  });

  it('the project-list + settings views are byte-stable (determinism / NFR-002 indexable HTML)', () => {
    expect(projectDashboardHtml(renderProjectList(WS))).toMatchInlineSnapshot(
      `"<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Projects</title></head><body data-route="/" data-tier="cached"><main><h1>acme — projects</h1><a class="action" href="/projects/new">New project</a><ul><li><section class="card"><h3>acme-careers</h3><div class="field"><span class="label">data repo</span><span class="value">acme/acme-careers</span></div><div class="field"><span class="label">renderer</span><span class="value">solid</span></div><div class="field"><span class="label">deploy</span><span class="value">vercel</span></div><a href="/projects/acme-careers">open console</a></section></li></ul></main></body></html>"`,
    );
    // Re-projecting the same model is byte-identical (no randomness/timestamps).
    expect(projectDashboardHtml(renderProjectList(WS))).toBe(projectDashboardHtml(renderProjectList(WS)));
    expect(projectDashboardHtml(renderSettings(WS))).toBe(projectDashboardHtml(renderSettings(WS)));
  });
});
