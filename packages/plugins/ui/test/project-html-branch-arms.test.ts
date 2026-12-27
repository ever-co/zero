/**
 * @ever-zero/plugin-ui — honest branch-arm closure for the inert HTML serializer (render/project-html.ts)
 * and the dashboard view builders (render/render-dashboard.ts). Each case pins observable serialized
 * output for a specific input that reaches a so-far-unreached conditional arm.
 */
import { describe, expect, it } from 'vitest';

import {
  projectDashboardHtml,
  safeInternalHref,
  safeExternalHref,
} from '../src/render/project-html.js';
import { renderProjectList, renderSettings, DEFAULT_RENDERER, UNSET_PLACEHOLDER } from '../src/render/render-dashboard.js';
import type { Workspace } from '../src/workspace/model.js';
import type { RenderedView } from '../src/render/render-dashboard.js';

const view = (nodes: RenderedView['nodes']): RenderedView => ({
  route: '/',
  title: 'T',
  tier: 'cached' as RenderedView['tier'],
  nodes,
});

describe('safeInternalHref / safeExternalHref — the `value ?? ""` nullish arms', () => {
  it('treats null / undefined as the empty href "#" (the `?? ""` true arm)', () => {
    expect(safeInternalHref(null)).toBe('#');
    expect(safeInternalHref(undefined)).toBe('#');
    expect(safeExternalHref(null)).toBe('#');
    expect(safeExternalHref(undefined)).toBe('#');
  });

  it('keeps a real string href (the `?? ""` false arm)', () => {
    expect(safeInternalHref('/projects/x')).toBe('/projects/x');
    expect(safeExternalHref('https://example.com')).toBe('https://example.com');
  });
});

describe('project-html section — title/description presence arms', () => {
  it('renders a heading for a section WITH a title and a description', () => {
    const html = projectDashboardHtml(
      view([{ kind: 'section', title: 'Sec', description: 'desc here', body: [] }]),
    );
    expect(html).toContain('<h2>Sec</h2>');
    expect(html).toContain('section-description');
    expect(html).toContain('desc here');
  });

  it('omits the heading + description for a section with NEITHER (the empty-head/empty-desc arms)', () => {
    const html = projectDashboardHtml(view([{ kind: 'section', body: [{ kind: 'text', text: 'b' }] }]));
    expect(html).not.toContain('<h2>');
    expect(html).not.toContain('section-description');
    expect(html).toContain('<p>b</p>');
  });
});

describe('project-html alert — body presence arms', () => {
  it('renders the alert body paragraph when a body is present', () => {
    const html = projectDashboardHtml(
      view([{ kind: 'alert', tone: 'warn', title: 'Heads up', body: 'details' }]),
    );
    expect(html).toContain('alert-body');
    expect(html).toContain('details');
  });

  it('omits the body paragraph when the alert has no body (the empty-body arm)', () => {
    const html = projectDashboardHtml(view([{ kind: 'alert', tone: 'info', title: 'Just a title' }]));
    expect(html).toContain('alert-title');
    expect(html).not.toContain('alert-body');
  });
});

describe('render-dashboard — host-prefix + defaults fallback arms', () => {
  const baseWs = (overrides: Partial<Workspace> = {}): Workspace => ({
    config: { team: 'acme' },
    team: { members: [{ handle: 'jane', role: 'owner' }] },
    projects: [],
    state: { files: {} },
    ...overrides,
  });

  it('prefixes a NON-github host as host:owner/repo, and omits the prefix for github', () => {
    const ws = baseWs({
      projects: [
        {
          name: 'gl',
          dataRepo: { host: 'gitlab', owner: 'a', repo: 'gl' },
          setup: {},
        },
        {
          name: 'gh',
          dataRepo: { host: 'github', owner: 'a', repo: 'gh' },
          setup: {},
        },
      ],
    });
    const html = projectDashboardHtml(renderProjectList(ws));
    expect(html).toContain('gitlab:a/gl'); // non-github → prefixed (the `host !== IMPLICIT_HOST` arm)
    expect(html).toContain('a/gh'); // github → unprefixed (the else arm)
    expect(html).not.toContain('github:a/gh');
  });

  it('falls back to the workspace-default then DEFAULT_RENDERER for a project with no renderer', () => {
    // No project renderer, no workspace default → DEFAULT_RENDERER (the last `??` arm).
    const ws = baseWs({
      projects: [{ name: 'p', dataRepo: { host: 'github', owner: 'a', repo: 'p' }, setup: {} }],
    });
    const html = projectDashboardHtml(renderProjectList(ws));
    expect(html).toContain(DEFAULT_RENDERER);
  });

  it('settings shows the workspace defaults, and the placeholders when defaults are unset', () => {
    // No defaults block → renderer falls back to DEFAULT_RENDERER, deploy target → UNSET_PLACEHOLDER,
    // visibility → "private" (each `??` fallback arm).
    const html = projectDashboardHtml(renderSettings(baseWs()));
    expect(html).toContain(DEFAULT_RENDERER);
    expect(html).toContain(UNSET_PLACEHOLDER);
    expect(html).toContain('private');

    // WITH defaults set → the non-fallback arms render the configured values.
    const wsWithDefaults = baseWs({
      config: {
        team: 'acme',
        defaults: { renderer: 'react', deployTarget: 'node', visibility: 'public' },
      },
    });
    const html2 = projectDashboardHtml(renderSettings(wsWithDefaults));
    expect(html2).toContain('react');
    expect(html2).toContain('node');
    expect(html2).toContain('public');
  });
});
