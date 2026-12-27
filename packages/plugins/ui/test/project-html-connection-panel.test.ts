/**
 * Inert-HTML serialization of the connection-panel (Feature (a)/(c)): a REAL `<form method=post>` per
 * available affordance, every model-derived value HTML-escaped, the type-to-confirm input ONLY on
 * disconnect, NO `<script>` / NO `<iframe>` (Principle 6), byte-stable, and malicious values escaped.
 */

import { describe, expect, it } from 'vitest';
import { projectDashboardHtml } from '../src/render/project-html.js';
import { renderConnectionSection } from '../src/render/render-single-project.js';
import { buildConnectionPanel } from '../src/render/actions/contract.js';
import type { ConnectionFacts, ConnectionCaps } from '../src/render/actions/contract.js';
import { RenderTier } from '../src/render/render-dashboard.js';
import type { RenderedView } from '../src/render/render-dashboard.js';
import type { DashboardNode } from '../src/render/kit/catalog.js';

const FACTS: ConnectionFacts = {
  host: 'github',
  owner: 'acme',
  repo: 'jobs',
  branch: 'main',
  visibility: 'private',
  status: 'connected',
  access: 'ok',
};

const ALL_CAPS: ConnectionCaps = { canConnect: true, canChange: true, canDisconnect: true };

/** Wrap a single connection-panel node into a minimal RenderedView and serialize it. */
function html(node: DashboardNode): string {
  const view: RenderedView = { route: '/', title: 't', tier: RenderTier.Cached, nodes: [node] };
  return projectDashboardHtml(view);
}

describe('connection-panel inert HTML', () => {
  it('serializes one <form method="post"> per available affordance, with the facts', () => {
    const panel = buildConnectionPanel({
      scope: 'project',
      connection: FACTS,
      caps: ALL_CAPS,
      routes: { connect: '/c', change: '/ch', disconnect: '/d' },
    });
    const out = html(panel);
    // Facts surface.
    expect(out).toContain('class="connection-panel"');
    expect(out).toContain('data-scope="project"');
    expect(out).toContain('>acme<');
    expect(out).toContain('>jobs<');
    // A real, crawlable POST form per affordance (progressive-enhancement baseline).
    const forms = out.match(/<form /g) ?? [];
    expect(forms).toHaveLength(3);
    expect(out).toContain('method="post"');
    expect(out).toContain('action="/c"');
    expect(out).toContain('action="/d"');
    expect(out).toContain('data-intent="connection.connect"');
    expect(out).toContain('data-intent="connection.disconnect"');
  });

  it('emits NO <script> and NO <iframe> (Principle 6, no inline behaviour)', () => {
    const panel = buildConnectionPanel({ scope: 'project', connection: FACTS, caps: ALL_CAPS });
    const out = html(panel);
    expect(out).not.toContain('<script');
    expect(out).not.toContain('<iframe');
  });

  it('renders the type-to-confirm input ONLY on the disconnect form', () => {
    const panel = buildConnectionPanel({ scope: 'project', connection: FACTS, caps: ALL_CAPS });
    const out = html(panel);
    // Exactly one confirm input across the whole panel, and it lives in the disconnect form.
    const confirmInputs = out.match(/name="confirm"/g) ?? [];
    expect(confirmInputs).toHaveLength(1);
    // The disconnect form carries the type-to-confirm input + the expected owner/repo to type.
    const disconnect = out.slice(out.indexOf('data-intent="connection.disconnect"'));
    expect(disconnect).toContain('name="confirm"');
    expect(disconnect).toContain('acme/jobs'); // the confirm label shows what to type
    // The connect form does NOT.
    const connect = out.slice(
      out.indexOf('data-intent="connection.connect"'),
      out.indexOf('data-intent="connection.change"'),
    );
    expect(connect).not.toContain('name="confirm"');
  });

  it('renders an UNAVAILABLE affordance as a disabled control + the read-only reason (no form)', () => {
    const panel = buildConnectionPanel({
      scope: 'project',
      connection: FACTS,
      caps: {
        canConnect: false,
        canChange: false,
        canDisconnect: false,
        readOnlyReason: 'one data repo has no connect/change concept; edit ever.yml / git remote',
      },
    });
    const out = html(panel);
    // No live forms — all three affordances are read-only.
    expect(out.match(/<form /g)).toBeNull();
    expect(out).toContain('class="affordance affordance-readonly"');
    expect(out).toContain('disabled');
    expect(out).toContain('one data repo has no connect/change concept');
  });

  it('escapes malicious owner/repo/branch values (never breaks out of markup)', () => {
    const evil: ConnectionFacts = {
      host: 'github',
      owner: '<script>alert(1)</script>',
      repo: '"><img src=x onerror=alert(1)>',
      branch: '</form><script>',
      status: 'connected',
      access: 'ok',
    };
    const panel = buildConnectionPanel({ scope: 'project', connection: evil, caps: ALL_CAPS });
    const out = html(panel);
    expect(out).not.toContain('<script>alert(1)</script>');
    expect(out).not.toContain('<img src=x');
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    // The escaped value appears in a field value attribute; no raw breakout.
    expect(out).toContain('&quot;&gt;&lt;img');
    // Still exactly the three forms — the injected </form> did not split the markup.
    expect((out.match(/<form /g) ?? []).length).toBe(3);
  });

  it('is byte-stable (deterministic) for a fixed input', () => {
    const node = renderConnectionSection('project', FACTS, { caps: ALL_CAPS, routes: { connect: '/c' } });
    const a = html(node);
    const b = html(node);
    expect(a).toBe(b);
  });

  it('renderConnectionSection wraps the panel in a "Connection" section', () => {
    const node = renderConnectionSection('workspace', FACTS, { caps: ALL_CAPS });
    expect(node.kind).toBe('section');
    const out = html(node);
    expect(out).toContain('Connection');
    expect(out).toContain('data-scope="workspace"'); // scope-agnostic reuse for Feature (c)
  });
});
