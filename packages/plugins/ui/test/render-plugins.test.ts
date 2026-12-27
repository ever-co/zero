/**
 * The /plugins projector (053 T015; FR-010/FR-011/FR-018/FR-026; NFR-002/NFR-008).
 *
 *  - plugins GROUP BY CATEGORY as `section`s of a `table`;
 *  - the enable/disable AFFORDANCE derives from `kind` (provider ⇒ single-select `button-link`
 *    variant `outline`; extension ⇒ checkbox-style `button-link` variant `ghost`; library ⇒ none);
 *  - status renders via the REAL closed-enum `status-badge` + tone `badge` chips;
 *  - the secrets sub-form binds NAMES only — no value ever crosses the IR;
 *  - ONLY catalog node kinds are used and the view passes `assertNoIframe`;
 *  - an EMPTY census renders the 048 `table.emptyText`
 *    "No plugins installed — run `0 add <name>`." — never a blank table.
 */

import { describe, expect, it } from 'vitest';
import type { InstalledPlugin } from '@ever-zero/plugin-admin';

import {
  PLUGINS_EMPTY_TEXT,
  projectPluginDetail,
  projectPluginsList,
  toggleAffordance,
} from '../src/render/render-plugins.js';
import { assertNoIframe, NODE_KINDS, walkNodes } from '../src/render/kit/catalog.js';
import type {
  ButtonLinkNode,
  DashboardNode,
  DetailListNode,
  SectionNode,
  StatusBadgeNode,
  TableNode,
} from '../src/render/kit/catalog.js';
import type { RenderedView } from '../src/render/render-dashboard.js';

const emptyNeeds = {
  network: [],
  filesystem: [],
  secrets: [],
  legs: {},
  raw: {},
} as InstalledPlugin['needs'];

function plugin(partial: Partial<InstalledPlugin> & { name: string }): InstalledPlugin {
  return {
    manifest: { name: partial.name },
    category: 'plugin',
    kind: 'provider',
    enabled: false,
    selectedForLayers: [],
    provides: [],
    contributes: [],
    needs: emptyNeeds,
    secretDescriptors: [],
    staticOnly: true,
    ...partial,
  } as InstalledPlugin;
}

const FIXTURES: InstalledPlugin[] = [
  plugin({
    name: '@ever-zero/git-github',
    category: 'git',
    kind: 'provider',
    enabled: true,
    selectedForLayers: ['git'],
    selectionKey: 'git',
    secretDescriptors: [{ name: 'GITHUB_TOKEN', label: 'GitHub token', required: true }],
  }),
  plugin({
    name: '@ever-zero/deploy-cloudflare',
    category: 'deploy',
    kind: 'provider',
    selectionKey: 'deploy',
    degraded: 'contained at boot',
  }),
  plugin({
    name: '@ever-zero/proto-graphql',
    category: 'proto',
    kind: 'extension',
    enabled: true,
    selectedForLayers: ['extensions'],
    selectionKey: 'extensions',
  }),
  plugin({ name: '@ever-zero/catalog', category: 'library', kind: 'library' }),
];

const findKind = <T extends DashboardNode>(view: RenderedView, kind: string): T[] => {
  const found: T[] = [];
  walkNodes(view.nodes, (n) => {
    if (n.kind === kind) found.push(n as T);
  });
  return found;
};

describe('projectPluginsList (053 FR-010/FR-018)', () => {
  it('groups by category (sorted sections), each with a table + rowHrefs to the detail route', () => {
    const view = projectPluginsList(FIXTURES);
    const sections = findKind<SectionNode>(view, 'section');
    expect(sections.map((s) => s.title)).toEqual(['deploy', 'git', 'library', 'proto']);
    const tables = findKind<TableNode>(view, 'table');
    expect(tables).toHaveLength(4);
    const gitTable = tables[1]!;
    expect(gitTable.rows[0]).toEqual(
      expect.objectContaining({ name: '@ever-zero/git-github', kind: 'provider', enabled: true, layer: 'git' }),
    );
    expect(gitTable.rowHref![0]).toBe('/plugins/%40ever-zero%2Fgit-github');
  });

  it('derives the affordance from kind — never hard-coded per plugin (FR-018, §32)', () => {
    // provider ⇒ single-select (variant outline, "Select …" — one wins per layer).
    const providerToggle = toggleAffordance(FIXTURES[0]!)!;
    expect(providerToggle.kind).toBe('button-link');
    expect(providerToggle.variant).toBe('outline');
    expect(providerToggle.label).toMatch(/Select @ever-zero\/git-github \(one git provider wins\)/);
    // extension ⇒ checkbox (variant ghost, ☑/☐ Enable/Disable — accumulate).
    const extensionToggle = toggleAffordance(FIXTURES[2]!)!;
    expect(extensionToggle.variant).toBe('ghost');
    expect(extensionToggle.label).toMatch(/^☑ Disable @ever-zero\/proto-graphql$/);
    const disabledExtension = toggleAffordance(plugin({ name: '@ever-zero/proto-rest', kind: 'extension' }))!;
    expect(disabledExtension.label).toMatch(/^☐ Enable @ever-zero\/proto-rest$/);
    // library/docs ⇒ NO toggle (excluded from the selectable surface, FR-022).
    expect(toggleAffordance(FIXTURES[3]!)).toBeUndefined();
    // The list view carries exactly the three toggles (library contributes none).
    const view = projectPluginsList(FIXTURES);
    expect(findKind<ButtonLinkNode>(view, 'button-link')).toHaveLength(3);
  });

  it('uses ONLY catalog node kinds, passes the no-iframe guard, and states next-boot apply', () => {
    const view = projectPluginsList(FIXTURES);
    expect(() => assertNoIframe(view.nodes)).not.toThrow();
    walkNodes(view.nodes, (n) => {
      expect(NODE_KINDS).toContain(n.kind);
    });
    // The no-hot-toggle honesty note (FR-020/NFR-004).
    const alerts = findKind(view, 'alert');
    expect(alerts.some((a) => (a as { title: string }).title.includes('next kernel boot'))).toBe(true);
  });

  it('an EMPTY census renders the honest emptyText first-run state (FR-026)', () => {
    const view = projectPluginsList([]);
    const [table] = findKind<TableNode>(view, 'table');
    expect(table!.rows).toEqual([]);
    expect(table!.emptyText).toBe(PLUGINS_EMPTY_TEXT);
    expect(PLUGINS_EMPTY_TEXT).toBe('No plugins installed — run `0 add <name>`.');
    // Never a "not provisioned" error.
    walkNodes(view.nodes, (n) => {
      if (n.kind === 'alert') {
        expect((n as { title: string }).title.toLowerCase()).not.toContain('not provisioned');
      }
    });
  });
});

describe('projectPluginDetail (053 FR-011/FR-019; NFR-002)', () => {
  it('renders health via the real status-badge, category/kind badges, and the grounded facts', () => {
    const healthy = projectPluginDetail(FIXTURES[0]!, '/plugins/@ever-zero/git-github');
    const [statusBadge] = findKind<StatusBadgeNode>(healthy, 'status-badge');
    expect(statusBadge!.status).toBe('active');
    const degraded = projectPluginDetail(FIXTURES[1]!, '/plugins/@ever-zero/deploy-cloudflare');
    const [degradedBadge] = findKind<StatusBadgeNode>(degraded, 'status-badge');
    expect(degradedBadge!.status).toBe('dangling');
    expect(degradedBadge!.label).toMatch(/degraded: contained at boot/);
  });

  it('the secrets sub-form binds NAMES only — no value field anywhere in the IR (I7)', () => {
    const view = projectPluginDetail(FIXTURES[0]!, '/plugins/@ever-zero/git-github');
    const lists = findKind<DetailListNode>(view, 'detail-list');
    const secretRows = lists.flatMap((l) => l.rows).filter((r) => r.value === 'GITHUB_TOKEN');
    expect(secretRows).toHaveLength(1); // the NAME row…
    // …and no node anywhere carries a value-like secret payload; the whole view serializes
    // without any high-entropy literal (names only, NFR-002).
    expect(JSON.stringify(view)).not.toMatch(/ghp_[A-Za-z0-9]{20,}/);
    expect(() => assertNoIframe(view.nodes)).not.toThrow();
  });
});
