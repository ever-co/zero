/**
 * @ever-zero/plugin contribution-point test for the 048 dashboard UI-surface seam (spec 048 FR-003,
 * FR-004, FR-009).
 *
 * Dashboard PAGES register as CONTRIBUTIONS ("what else?" — many accumulate, all stay active), NOT
 * as a provider ("which one?" — one wins). This asserts the RUNTIME surface of `UiSurfacePoint`
 * (stable `ever.ui-surface` id, phantom-erased, frozen, accumulates exactly like `CommandPoint`)
 * and that contributions from multiple plugins ALL accumulate in registration order — the item
 * shape (`UiSurfaceContribution { plugin, pages }`) is self-contained in @ever-zero/plugin (no import
 * of the optional @ever-zero/plugin-ui dashboard).
 */

import { describe, it, expect } from 'vitest';
import {
  UiSurfacePoint,
  CommandPoint,
  definePlugin,
  definePoint,
  type ExtensionPoint,
  type Registrar,
  type UiSurfaceContribution,
  type UiSurfacePage,
} from '../src/index.js';

// A minimal fake accumulator that records what was added, per point id (mirrors the kernel).
function fakeRegistrar(store: Map<string, unknown[]>): Registrar {
  return {
    get: (point) => ({
      add: (item) => {
        const list = store.get(point.id) ?? [];
        list.push(item);
        store.set(point.id, list);
      },
    }),
  };
}

/** A minimal structural page fixture (no plugin-ui import — the kernel seam is self-contained). */
function fakePage(id: string, route: string): UiSurfacePage {
  return {
    id,
    route,
    title: id,
    tier: 'cached',
    nav: { group: 'Feature', label: id },
    project: (ctx) => ({ route: ctx.route, title: id, tier: 'cached', nodes: [] }),
  };
}

describe('@ever-zero/plugin UiSurfacePoint (048, FR-003)', () => {
  it('is an extension point with the stable "ever.ui-surface" id', () => {
    expect(UiSurfacePoint).toBeDefined();
    expect(UiSurfacePoint.id).toBe('ever.ui-surface');
  });

  it('carries the id and nothing else at runtime (phantom type is erased) and is frozen', () => {
    expect(Object.keys(UiSurfacePoint)).toEqual(['id']);
    expect(Object.isFrozen(UiSurfacePoint)).toBe(true);
  });

  it('has an id distinct from the other points (e.g. ever.command)', () => {
    expect(UiSurfacePoint.id).not.toBe(CommandPoint.id);
  });

  it('accumulates every contribution from multiple plugins (all kept, none overrides — FR-004)', () => {
    const a = definePlugin({
      name: 'ever-plugin-deploy-a',
      register(reg) {
        reg.get(UiSurfacePoint).add({ plugin: 'ever-plugin-deploy-a', pages: [fakePage('deployments', '/deployments')] });
      },
    });
    const b = definePlugin({
      name: 'ever-plugin-domains-b',
      register(reg) {
        reg.get(UiSurfacePoint).add({ plugin: 'ever-plugin-domains-b', pages: [fakePage('domains', '/domains')] });
        reg.get(UiSurfacePoint).add({ plugin: 'ever-plugin-domains-b', pages: [] }); // zero pages = no-op, still kept
      },
    });

    const store = new Map<string, unknown[]>();
    for (const p of [a, b]) p.register?.(fakeRegistrar(store));

    const contributions = (store.get(UiSurfacePoint.id) ?? []) as UiSurfaceContribution[];
    expect(contributions).toHaveLength(3);
    expect(contributions.map((c) => c.plugin)).toEqual([
      'ever-plugin-deploy-a',
      'ever-plugin-domains-b',
      'ever-plugin-domains-b',
    ]);
    expect(contributions[0]!.pages.map((p) => p.id)).toEqual(['deployments']);
    expect(contributions[1]!.pages.map((p) => p.id)).toEqual(['domains']);
  });

  it('a contributed page projects a view from its context (structural, no plugin-ui import)', () => {
    const page = fakePage('deployments', '/deployments');
    const view = page.project({
      route: '/deployments',
      data: {},
      socketUrl: (name) => `ws://127.0.0.1:1/${name}`,
      resolve: () => undefined, // unbound ref → undefined (the page degrades honestly — FR-032)
    }) as { route: string; tier: string };
    expect(view.route).toBe('/deployments');
    expect(view.tier).toBe('cached');
  });

  it('is usable wherever an ExtensionPoint<UiSurfaceContribution> is expected (type-level + minted twin)', () => {
    const point: ExtensionPoint<UiSurfaceContribution> = UiSurfacePoint;
    expect(point.id).toBe('ever.ui-surface');
    const custom = definePoint<UiSurfaceContribution>('acme.ui-surface');
    expect(custom.id).toBe('acme.ui-surface');
  });
});
