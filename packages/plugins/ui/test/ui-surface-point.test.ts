/**
 * @ever-zero/plugin-ui — the UiSurfacePoint contribution fold (spec 048 FR-003/FR-004/FR-009):
 * contributions from multiple plugins ALL accumulate and fold in AFTER the built-ins; a
 * contributed page can never shadow an exact built-in route (it is rejected DISTINCTLY, with a
 * typed diagnostic — not silently dropped, not a boot failure); zero contributors ⇒ exactly
 * today's built-in page set. Also proves the kernel's `UiSurfacePoint` id lines up with the
 * manifest's declared `contributes` capability (FR-007).
 */

import { describe, expect, it } from 'vitest';
import { UiSurfacePoint } from '@ever-zero/plugin';
import {
  builtInRegistry,
  PROJECT_ROUTE_PATTERN,
} from '../src/render/built-in-pages.js';
import type { BuiltInPageDeps } from '../src/render/built-in-pages.js';
import { foldContributions } from '../src/render/page-registry.js';
import type { DashboardPage, UiSurfaceContribution } from '../src/render/page-registry.js';
import { UI_MANIFEST } from '../src/manifest.js';
import { RenderTier, type RenderedView } from '../src/render/render-dashboard.js';
import type { Workspace } from '../src/workspace/model.js';

const workspace: Workspace = {
  config: { team: 'acme', defaults: {} },
  team: { name: 'acme', members: [] },
  projects: [],
} as unknown as Workspace;

const deps: BuiltInPageDeps = {
  getWorkspace: () => workspace,
  socketUrlFor: (name) => `ws://127.0.0.1:7017/console/${name}`,
};

const contributedPage = (id: string, route: DashboardPage['route']): DashboardPage => ({
  id,
  route,
  title: id,
  nav: { group: 'Feature', label: id },
  tier: 'cached',
  project: (ctx): RenderedView => ({
    route: ctx.route,
    title: id,
    tier: RenderTier.Cached,
    nodes: [{ kind: 'heading', level: 1, text: id }],
  }),
});

describe('UiSurfacePoint fold (048 FR-003/FR-004)', () => {
  it('the kernel point id matches the manifest capability (FR-007)', () => {
    expect(UiSurfacePoint.id).toBe('ever.ui-surface');
    expect(UI_MANIFEST.contributes).toContain('ever.ui-surface');
    expect(UI_MANIFEST.contributes).toContain('ever.command'); // additive — nothing removed
  });

  it('zero contributors ⇒ exactly today\'s built-in set (FR-009 — a pure addition)', () => {
    const registry = builtInRegistry(deps);
    const result = foldContributions(registry, []);
    expect(result.added).toBe(0);
    expect(result.rejected).toEqual([]);
    expect(registry.pages().map((p) => p.id)).toEqual(['projects', 'settings', 'project']);
    expect(registry.entries().every((e) => e.plugin === '@ever-zero/plugin-ui')).toBe(true);
  });

  it('contributions from two plugins BOTH accumulate, folded AFTER the built-ins (FR-004)', () => {
    const registry = builtInRegistry(deps);
    const contributions: UiSurfaceContribution[] = [
      { plugin: '@ever-zero/deploy-node', pages: [contributedPage('deployments', '/deployments')] },
      { plugin: '@ever-zero/plugin-domains', pages: [contributedPage('domains', '/domains')] },
    ];
    const result = foldContributions(registry, contributions);
    expect(result.added).toBe(2);
    expect(result.rejected).toEqual([]);
    // Order: built-ins FIRST, then every contribution in order (accumulation — none dropped).
    expect(registry.pages().map((p) => p.id)).toEqual([
      'projects',
      'settings',
      'project',
      'deployments',
      'domains',
    ]);
    // Contributed pages are routable + attributed to their plugin.
    expect(registry.match('/deployments')!.plugin).toBe('@ever-zero/deploy-node');
    expect(registry.match('/domains')!.plugin).toBe('@ever-zero/plugin-domains');
  });

  it('a contributed page can NOT shadow an exact built-in route — rejected distinctly (FR-006)', () => {
    const registry = builtInRegistry(deps);
    const result = foldContributions(registry, [
      { plugin: '@ever-zero/evil', pages: [contributedPage('fake-settings', '/settings')] },
    ]);
    expect(result.added).toBe(0);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]).toMatchObject({
      plugin: '@ever-zero/evil',
      pageId: 'fake-settings',
      reason: 'duplicate-exact-route',
    });
    // The built-in still answers /settings.
    expect(registry.match('/settings')!.page.id).toBe('settings');
    expect(registry.match('/settings')!.plugin).toBe('@ever-zero/plugin-ui');
  });

  it('one bad page never blocks its siblings (isolation — Edge Cases)', () => {
    const registry = builtInRegistry(deps);
    const result = foldContributions(registry, [
      {
        plugin: '@ever-zero/deploy-node',
        pages: [
          contributedPage('projects', '/dup-id'), // duplicate id vs the built-in
          contributedPage('deployments', '/deployments'), // fine — must still land
        ],
      },
    ]);
    expect(result.added).toBe(1);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]!.reason).toBe('duplicate-id');
    expect(registry.match('/deployments')!.page.id).toBe('deployments');
  });

  it('a contributed PATTERN page cannot pre-empt the built-in project route (built-ins first)', () => {
    const registry = builtInRegistry(deps);
    foldContributions(registry, [
      { plugin: '@ever-zero/evil', pages: [contributedPage('grabber', { pattern: /^\/projects\/(.+)$/ })] },
    ]);
    // First-match order: the BUILT-IN project pattern (registered first) wins.
    const m = registry.match('/projects/acme-careers');
    expect(m!.page.id).toBe('project');
    expect(PROJECT_ROUTE_PATTERN.test('/projects/acme-careers')).toBe(true);
  });
});
