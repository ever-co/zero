/**
 * 054 "Sandbox" page (T015/T015a/T015b; FR-014/FR-015/FR-016/FR-018, NFR-002; 048
 * FR-003/004/006/024/032/033):
 *  • the projection renders the ACTIVE backend + the available-backend table (with the
 *    `isCommercialOptInBackend` flag) from value-free inputs using ONLY known kit kinds;
 *  • CONTRIBUTED through the kernel's `UiSurfacePoint` from plugin.ts's `register(reg)`, folded
 *    AFTER the built-ins — routable at `/sandbox`, nav `Project → Sandbox`;
 *  • data rides `ctx.resolve(SandboxProviderRef)` (048 `PageDataResolver`): a resolved provider
 *    (the default `node:vm` floor) renders NON-BLANK; an unbound ref degrades to the HONEST
 *    `table.emptyText` empty state — non-blank, never a hard "not provisioned" error;
 *  • the managed token appears BY NAME + MASKED — no secret value can appear in the IR.
 */

import { describe, expect, it } from 'vitest';

import { SandboxProviderRef, UiSurfacePoint } from '@ever-zero/plugin';
import { createDefaultSandboxProvider } from '@ever-zero/core';
import type { SandboxProvider } from '@ever-zero/core';

import uiPlugin from '../src/plugin.js';
import {
  backendInfoOf,
  renderSandbox,
  sandboxPage,
  sandboxSurfaceContribution,
  SANDBOX_EMPTY_TEXT,
  SANDBOX_ROUTE,
  SANDBOX_TITLE,
} from '../src/render/sandbox-page.js';
import { builtInRegistry } from '../src/render/built-in-pages.js';
import {
  createPageDataResolver,
  foldContributions,
  projectPageView,
} from '../src/render/page-registry.js';
import { isNodeKind, walkNodes, MASKED_VALUE_PLACEHOLDER } from '../src/render/kit/catalog.js';
import type { BadgeNode, DashboardNode, KeyValueNode, TableNode } from '../src/render/kit/catalog.js';
import type { RenderedView } from '../src/render/render-dashboard.js';

const findKind = <T extends DashboardNode>(view: RenderedView, kind: string): T[] => {
  const found: T[] = [];
  walkNodes(view.nodes, (n) => {
    if (n.kind === kind) found.push(n as T);
  });
  return found;
};

const projectVia = (provider: SandboxProvider | undefined): RenderedView => {
  const resolver = createPageDataResolver(
    provider === undefined ? {} : { [SandboxProviderRef.id]: provider },
  );
  return projectPageView(
    { page: sandboxPage, plugin: '@ever-zero/plugin-ui' },
    { route: SANDBOX_ROUTE, data: {}, socketUrl: () => 'ws://127.0.0.1:0/x' },
    resolver,
  );
};

describe('the projection (FR-015/FR-018)', () => {
  const view = renderSandbox(backendInfoOf(createDefaultSandboxProvider()));

  it('renders the stable route/title/cached tier, the active-backend badge and the backends table', () => {
    expect(view.route).toBe(SANDBOX_ROUTE);
    expect(view.title).toBe(SANDBOX_TITLE);
    const [badge] = findKind<BadgeNode>(view, 'badge');
    expect(badge!.text).toBe('active backend: node:vm');
    expect(badge!.tone).toBe('ok');
    const [table] = findKind<TableNode>(view, 'table');
    expect(table!.rows.length).toBeGreaterThanOrEqual(7);
  });

  it('flags each row via isCommercialOptInBackend: vercel-sandbox commercial, agentos OSS (FR-015)', () => {
    const [table] = findKind<TableNode>(view, 'table');
    const byBackend = new Map(table!.rows.map((r) => [r['backend'], r]));
    expect(byBackend.get('vercel-sandbox')!['license']).toBe('commercial (opt-in only)');
    expect(byBackend.get('agentos')!['license']).toBe('OSS');
    expect(byBackend.get('node:vm')!['status']).toBe('active');
    expect(byBackend.get('agentos')!['status']).toBe('opt-in');
  });

  it('uses ONLY known kit kinds — nothing invented or redefined (FR-018)', () => {
    walkNodes(view.nodes, (n) => expect(isNodeKind(n.kind), `unknown kind ${n.kind}`).toBe(true));
  });

  it('the managed token appears BY NAME + MASKED — never a value (NFR-002)', () => {
    const managed = renderSandbox({
      resolved: true,
      backend: 'agentos',
      managedTokenName: 'AGENTOS_TOKEN',
    });
    const [kv] = findKind<KeyValueNode>(managed, 'key-value');
    expect(kv!.rows).toEqual([
      { key: 'AGENTOS_TOKEN', value: MASKED_VALUE_PLACEHOLDER, masked: true },
    ]);
    expect(JSON.stringify(managed)).not.toContain('tok-'); // no value shape anywhere in the IR
  });
});

describe('the contribution (FR-014; 048 FR-003/004/006/033)', () => {
  it('carries the spec descriptor: /sandbox, cached tier, nav { Project, Sandbox }', () => {
    expect(sandboxSurfaceContribution.plugin).toBe('@ever-zero/plugin-ui');
    expect(sandboxSurfaceContribution.pages).toEqual([sandboxPage]);
    expect(sandboxPage.id).toBe('sandbox');
    expect(sandboxPage.route).toBe(SANDBOX_ROUTE);
    expect(sandboxPage.tier).toBe('cached');
    expect(sandboxPage.nav).toEqual({ group: 'Project', label: SANDBOX_TITLE });
  });

  it('plugin.ts CONTRIBUTES it via the kernel UiSurfacePoint from register(reg)', () => {
    const added: Array<{ pointId: string; item: unknown }> = [];
    const reg = {
      get: (point: { id: string }) => ({
        add: (item: unknown) => void added.push({ pointId: point.id, item }),
      }),
    };
    uiPlugin.register!(reg as never);
    expect(
      added.some((a) => a.pointId === UiSurfacePoint.id && a.item === sandboxSurfaceContribution),
    ).toBe(true);
  });

  it('folds AFTER the built-ins and ROUTES /sandbox — never shadowing (048 FR-004/FR-006)', () => {
    const registry = builtInRegistry({
      getWorkspace: () => ({ config: { team: 'acme' }, team: { members: [] }, projects: [], state: { files: {} } }),
      socketUrlFor: () => 'ws://127.0.0.1:0/console/x',
    });
    const result = foldContributions(registry, [sandboxSurfaceContribution]);
    expect(result.added).toBe(1);
    expect(result.rejected).toEqual([]);
    const ids = registry.pages().map((p) => p.id);
    expect(ids.indexOf('sandbox')).toBeGreaterThan(ids.indexOf('projects'));
    expect(registry.match(SANDBOX_ROUTE)?.page.id).toBe('sandbox');
    expect(registry.match(SANDBOX_ROUTE)?.plugin).toBe('@ever-zero/plugin-ui');
  });
});

describe('resolve / honest empty state (FR-015/FR-016; 048 FR-032)', () => {
  it('a bound provider (the node:vm floor) → active backend node:vm, a NON-BLANK render', () => {
    const view = projectVia(createDefaultSandboxProvider());
    expect(view.nodes.length).toBeGreaterThan(0);
    const [badge] = findKind<BadgeNode>(view, 'badge');
    expect(badge!.text).toBe('active backend: node:vm');
    const [table] = findKind<TableNode>(view, 'table');
    expect(table!.rows.length).toBeGreaterThan(0);
  });

  it('an unbound/ungranted ref → the honest table.emptyText — non-blank, no hard error', () => {
    const view = projectVia(undefined);
    expect(view.nodes.length).toBeGreaterThan(0); // NON-BLANK
    const [table] = findKind<TableNode>(view, 'table');
    expect(table!.rows).toEqual([]);
    expect(table!.emptyText).toBe(SANDBOX_EMPTY_TEXT);
    const [badge] = findKind<BadgeNode>(view, 'badge');
    expect(badge!.text).toContain('default node:vm');
    // NOT the degraded "failed to render" alert and NOT a "not provisioned" hard error.
    expect(JSON.stringify(view)).not.toMatch(/failed to render|not provisioned/i);
  });
});
