import { describe, expect, it } from 'vitest';
import {
  NODE_KINDS,
  CATALOG,
  isNodeKind,
  childNodesOf,
  walkNodes,
  assertNoIframe,
} from '../src/render/kit/catalog.js';
import type { ConnectionPanelNode } from '../src/render/kit/catalog.js';
import { buildConnectionPanel } from '../src/render/actions/contract.js';

describe('catalog expansion (additive)', () => {
  it('keeps all 9 original kinds', () => {
    for (const k of ['heading', 'text', 'link', 'field', 'list', 'card', 'badge', 'console-mount', 'action'])
      expect(NODE_KINDS).toContain(k);
  });

  it('adds the new single-project kinds', () => {
    for (const k of ['section', 'grid', 'detail-list', 'status-badge', 'alert', 'button-link', 'console-v2-panel'])
      expect(NODE_KINDS).toContain(k);
  });

  it('adds the 17th connection-panel kind (the Git connection surface)', () => {
    expect(NODE_KINDS).toContain('connection-panel');
    expect(isNodeKind('connection-panel')).toBe(true);
  });

  it('adds the five 048 surface-contribution kinds (nav/table/key-value/log-stream/metric — FR-012)', () => {
    for (const k of ['nav', 'table', 'key-value', 'log-stream', 'metric']) {
      expect(NODE_KINDS).toContain(k);
      expect(isNodeKind(k)).toBe(true);
    }
  });

  it('keeps NODE_KINDS as the exhaustive 22-kind set (17 prior + the five 048 surface kinds)', () => {
    expect([...NODE_KINDS].sort()).toEqual(
      [
        'action',
        'alert',
        'badge',
        'button-link',
        'card',
        'connection-panel',
        'console-mount',
        'console-v2-panel',
        'detail-list',
        'field',
        'grid',
        'heading',
        'key-value',
        'link',
        'list',
        'log-stream',
        'metric',
        'nav',
        'section',
        'status-badge',
        'table',
        'text',
      ].sort(),
    );
    expect(NODE_KINDS).toHaveLength(22);
    // CATALOG.nodes mirrors NODE_KINDS (the registered vocabulary).
    expect(CATALOG.nodes).toEqual(NODE_KINDS);
  });

  it('bumps the catalog version to 0.3.0 (the additive 048 widening — FR-012/FR-013)', () => {
    expect(CATALOG.version).toBe('0.3.0');
  });

  it('never grows an iframe kind (FR-016, Principle 6)', () => {
    expect(NODE_KINDS).not.toContain('iframe');
    expect(isNodeKind('iframe')).toBe(false);
  });

  it('isNodeKind recognises the new kinds', () => {
    expect(isNodeKind('section')).toBe(true);
    expect(isNodeKind('button-link')).toBe(true);
    expect(isNodeKind('nope')).toBe(false);
  });

  it('childNodesOf recurses section/grid', () => {
    expect(childNodesOf({ kind: 'section', title: 's', body: [{ kind: 'text', text: 'x' }] } as any)).toHaveLength(1);
    expect(childNodesOf({ kind: 'grid', columns: 2, items: [{ kind: 'text', text: 'a' }, { kind: 'text', text: 'b' }] } as any)).toHaveLength(2);
  });

  it('leaf kinds (detail-list, status-badge, alert, button-link, console-v2-panel) have no children', () => {
    expect(childNodesOf({ kind: 'detail-list', rows: [] } as any)).toHaveLength(0);
    expect(childNodesOf({ kind: 'status-badge', status: 'active', label: 'x' } as any)).toHaveLength(0);
    expect(childNodesOf({ kind: 'alert', tone: 'info', title: 't' } as any)).toHaveLength(0);
    expect(childNodesOf({ kind: 'button-link', label: 'l', href: '/', variant: 'default' } as any)).toHaveLength(0);
    expect(childNodesOf({ kind: 'console-v2-panel', panel: 'plan', data: {} } as any)).toHaveLength(0);
  });

  it('walkNodes descends through section/grid containers', () => {
    let count = 0;
    walkNodes(
      [{ kind: 'section', title: 's', body: [{ kind: 'grid', columns: 2, items: [{ kind: 'text', text: 'x' }] }] } as any],
      () => {
        count += 1;
      },
    );
    expect(count).toBe(3); // section + grid + text
  });

  // The connection-panel is a LEAF: its body is structured data (facts + affordances), not child
  // nodes, so childNodesOf returns [] and the structural walk treats it as terminal.
  const panel: ConnectionPanelNode = buildConnectionPanel({
    scope: 'project',
    connection: { host: 'github', owner: 'acme', repo: 'jobs', status: 'connected', access: 'ok' },
    caps: { canConnect: true, canChange: true, canDisconnect: true },
  });

  it('childNodesOf(connection-panel) === [] (it is a leaf, structured body not child nodes)', () => {
    expect(childNodesOf(panel)).toHaveLength(0);
    expect(childNodesOf(panel)).toEqual([]);
  });

  it('walkNodes visits a connection-panel once and does NOT descend into affordances', () => {
    let count = 0;
    walkNodes([panel], () => {
      count += 1;
    });
    expect(count).toBe(1); // just the panel — affordances are data, not nodes
  });

  it('assertNoIframe passes for a tree containing a connection-panel', () => {
    expect(() =>
      assertNoIframe([
        { kind: 'section', title: 'Connection', body: [panel] } as any,
      ]),
    ).not.toThrow();
  });

  // The five 048 surface kinds are ALL LEAVES: their bodies are primitive descriptors (link items /
  // cell records / masked rows / seed lines / a KPI value), never nested DashboardNodes (FR-013).
  const surfaceNodes = [
    { kind: 'nav', items: [{ href: '/', label: 'Projects', active: true }] },
    { kind: 'table', columns: [{ key: 'id', label: 'Id' }], rows: [{ id: 'd1' }], emptyText: 'none' },
    { kind: 'key-value', rows: [{ key: 'API_KEY', value: '••••••••', masked: true }] },
    { kind: 'log-stream', streamId: 'd1', socketUrl: 'ws://127.0.0.1:7017/console/x' },
    { kind: 'metric', label: 'Deploys', value: 4, delta: { value: 1, direction: 'up' } },
  ] as any[];

  it('the five 048 surface kinds are leaves (childNodesOf === [])', () => {
    for (const n of surfaceNodes) expect(childNodesOf(n)).toEqual([]);
  });

  it('walkNodes visits each 048 surface kind once (no descent into descriptors)', () => {
    let count = 0;
    walkNodes(surfaceNodes, () => {
      count += 1;
    });
    expect(count).toBe(surfaceNodes.length);
  });

  it('assertNoIframe passes for a tree containing every 048 surface kind (FR-016)', () => {
    expect(() =>
      assertNoIframe([{ kind: 'section', title: 'Surface', body: surfaceNodes } as any]),
    ).not.toThrow();
  });
});
