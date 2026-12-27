/**
 * @ever-zero/plugin-ui — REAL tests for the ordered `DashboardPage` registry (spec 048 FR-001/FR-005/
 * FR-006): first-match in registration order, typed rejection of a duplicate id / duplicate EXACT
 * route, pattern-overlap first-match-wins (the shipped provisional default), percent-decoded
 * params with the raw-segment fallback, and the built-ins-first no-shadow invariant (I3).
 */

import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_PLUGIN,
  createPageRegistry,
  DuplicatePageError,
} from '../src/render/page-registry.js';
import type { DashboardPage } from '../src/render/page-registry.js';
import { RenderTier, type RenderedView } from '../src/render/render-dashboard.js';

const stubView = (route: string): RenderedView => ({
  route,
  title: 'stub',
  tier: RenderTier.Cached,
  nodes: [],
});

const page = (id: string, route: DashboardPage['route']): DashboardPage => ({
  id,
  route,
  title: id,
  tier: 'cached',
  project: (ctx) => stubView(ctx.route),
});

describe('createPageRegistry (FR-001/FR-006)', () => {
  it('matches an exact route and returns the page in FIRST-MATCH registration order', () => {
    const r = createPageRegistry();
    r.add(page('home', '/'));
    r.add(page('settings', '/settings'));
    expect(r.match('/')!.page.id).toBe('home');
    expect(r.match('/settings')!.page.id).toBe('settings');
    expect(r.pages().map((p) => p.id)).toEqual(['home', 'settings']);
  });

  it('matches a pattern route and percent-decodes the first capture group', () => {
    const r = createPageRegistry();
    r.add(page('project', { pattern: /^\/projects\/([^/]+)$/ }));
    const m = r.match('/projects/acme%20careers');
    expect(m!.page.id).toBe('project');
    expect(m!.param).toBe('acme careers');
  });

  it('falls back to the RAW segment for a malformed percent-encoding (never throws)', () => {
    const r = createPageRegistry();
    r.add(page('project', { pattern: /^\/projects\/([^/]+)$/ }));
    const m = r.match('/projects/%E0%A4%A');
    expect(m!.param).toBe('%E0%A4%A');
  });

  it('a pattern with NO capture group matches with an undefined param', () => {
    const r = createPageRegistry();
    r.add(page('all', { pattern: /^\/.*$/ }));
    const m = r.match('/whatever');
    expect(m!.page.id).toBe('all');
    expect(m!.param).toBeUndefined();
  });

  it('returns null for an unmatched path (the unknown-route case)', () => {
    const r = createPageRegistry();
    r.add(page('settings', '/settings'));
    expect(r.match('/unknown')).toBeNull();
  });

  it('rejects a duplicate page id with a typed DuplicatePageError (FR-006)', () => {
    const r = createPageRegistry();
    r.add(page('dup', '/a'));
    expect(() => r.add(page('dup', '/b'))).toThrowError(DuplicatePageError);
    try {
      r.add(page('dup', '/c'));
    } catch (err) {
      expect((err as DuplicatePageError).reason).toBe('duplicate-id');
      expect((err as DuplicatePageError).pageId).toBe('dup');
    }
  });

  it('rejects a duplicate EXACT route with a typed DuplicatePageError (FR-006 — never shadows)', () => {
    const r = createPageRegistry();
    r.add(page('first', '/settings'));
    expect(() => r.add(page('second', '/settings'))).toThrowError(DuplicatePageError);
    try {
      r.add(page('third', '/settings'));
    } catch (err) {
      expect((err as DuplicatePageError).reason).toBe('duplicate-exact-route');
    }
    // The FIRST registration still answers the route.
    expect(r.match('/settings')!.page.id).toBe('first');
  });

  it('two OVERLAPPING pattern routes resolve first-match-wins (clarification: pattern collision)', () => {
    const r = createPageRegistry();
    r.add(page('narrow', { pattern: /^\/deploy\/([^/]+)$/ }));
    r.add(page('wide', { pattern: /^\/deploy\/(.+)$/ }));
    expect(r.match('/deploy/abc')!.page.id).toBe('narrow'); // registration order wins
    expect(r.match('/deploy/a/b')!.page.id).toBe('wide'); // only the wide pattern matches
  });

  it('an exact route registered BEFORE an overlapping pattern wins (built-ins-first no-shadow, I3)', () => {
    const r = createPageRegistry();
    r.add(page('settings', '/settings'));
    r.add(page('grab-all', { pattern: /^\/.*$/ }));
    expect(r.match('/settings')!.page.id).toBe('settings');
    expect(r.match('/other')!.page.id).toBe('grab-all');
  });

  it('attributes pages to their contributing plugin (built-ins default to @ever-zero/plugin-ui)', () => {
    const r = createPageRegistry();
    r.add(page('builtin', '/'));
    r.add(page('contributed', '/deployments'), '@ever-zero/deploy-node');
    expect(r.entries().map((e) => e.plugin)).toEqual([BUILT_IN_PLUGIN, '@ever-zero/deploy-node']);
    expect(r.match('/deployments')!.plugin).toBe('@ever-zero/deploy-node');
  });
});
