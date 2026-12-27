/**
 * `parseRenderedView` + `serializeView` (spec 048 FR-027/FR-029, invariants I6/I7; T011).
 * Pure unit tests — no server:
 *   - ROUND-TRIP: `parseRenderedView(serializeView(v, kv).data)` is `{ ok: true }` deep-equal to
 *     `v` for the REAL built-in views (project list / settings / project view over the fixture
 *     registry) and for a hand-built view exercising every one of the 22 catalog kinds;
 *   - FAIL-CLOSED: a `kind: 'iframe'` node is rejected wherever it hides (Principle 6); an unknown
 *     kind is rejected with the offending kind carried in `issues` (the shipped FR-029 default);
 *   - STRUCTURAL: non-objects, missing/empty route/title, a bad tier, a `table` without `columns`,
 *     a bad `key-value` row are all rejected with pathed issues;
 *   - NEVER THROWS: hostile input (including a poisoned getter) yields `{ ok: false }`, not a throw.
 */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseRenderedView, serializeView, UI_API_VERSION } from '../src/validate/parse-rendered-view.js';
import { readRegistry } from '../src/workspace/read-registry.js';
import {
  renderProjectList,
  renderProjectView,
  renderSettings,
  RenderTier,
} from '../src/render/render-dashboard.js';
import type { RenderedView } from '../src/render/render-dashboard.js';
import { CATALOG, MASKED_VALUE_PLACEHOLDER } from '../src/render/kit/catalog.js';
import type { DashboardNode } from '../src/render/kit/catalog.js';

const FIXTURE_WORKSPACE = join(
  fileURLToPath(new URL('../fixtures', import.meta.url)),
  'ever-workspace',
);

const workspace = () =>
  readRegistry({
    root: FIXTURE_WORKSPACE,
    configPath: `${FIXTURE_WORKSPACE}/ever.yml`,
    projectsDir: `${FIXTURE_WORKSPACE}/projects`,
    stateDir: `${FIXTURE_WORKSPACE}/.ever`,
  });

/** Round-trip a view through the JSON WIRE (serialize → stringify → parse → validate). */
function roundTrip(view: RenderedView): ReturnType<typeof parseRenderedView> {
  const envelope = JSON.parse(JSON.stringify(serializeView(view, CATALOG.version))) as {
    apiVersion: string;
    kitVersion: string;
    data: unknown;
  };
  expect(envelope.apiVersion).toBe(UI_API_VERSION);
  expect(envelope.kitVersion).toBe(CATALOG.version);
  return parseRenderedView(envelope.data);
}

/** A view exercising EVERY catalog kind (all 22), incl. the five 048 surface kinds. */
function allKindsView(): RenderedView {
  const nodes: DashboardNode[] = [
    { kind: 'nav', items: [{ href: '/', label: 'Projects', active: true, group: 'Workspace' }] },
    { kind: 'heading', level: 1, text: 'Everything' },
    { kind: 'text', text: 'One of each node kind.' },
    { kind: 'link', href: '/settings', label: 'Settings' },
    { kind: 'field', label: 'team', value: 'acme' },
    {
      kind: 'list',
      items: [{ kind: 'card', title: 'Nested', body: [{ kind: 'badge', tone: 'ok', text: 'live' }] }],
    },
    { kind: 'console-mount', projectName: 'acme-careers', socketUrl: 'ws://127.0.0.1:1/console/acme-careers' },
    { kind: 'action', label: 'New project', route: '/projects/new' },
    {
      kind: 'section',
      title: 'Section',
      body: [{ kind: 'grid', columns: 2, items: [{ kind: 'text', text: 'cell' }] }],
    },
    { kind: 'detail-list', rows: [{ label: 'repo', value: 'acme/docs', href: '/projects/docs-site' }] },
    { kind: 'status-badge', status: 'active', label: 'Active' },
    { kind: 'alert', tone: 'warn', title: 'Heads up', body: 'Detail.' },
    { kind: 'button-link', label: 'Open', href: 'https://example.com', variant: 'outline', external: true },
    { kind: 'console-v2-panel', panel: 'plan', data: { steps: 3 } },
    {
      kind: 'connection-panel',
      scope: 'project',
      connection: { host: 'github', owner: 'acme', repo: 'docs', status: 'connected' } as never,
      affordances: [],
    },
    {
      kind: 'table',
      columns: [{ key: 'id', label: 'Id' }, { key: 'state', label: 'State' }],
      rows: [{ id: 'dep_1', state: 'ready' }],
      rowHref: ['/deployments/dep_1'],
      emptyText: 'No deployments yet.',
    },
    {
      kind: 'key-value',
      rows: [
        { key: 'PUBLIC_URL', value: 'https://example.com' },
        { key: 'API_TOKEN', value: MASKED_VALUE_PLACEHOLDER, masked: true },
      ],
    },
    { kind: 'log-stream', streamId: 'dep_1', socketUrl: 'ws://127.0.0.1:1/logs/dep_1', seed: ['boot ok'] },
    { kind: 'metric', label: 'Requests', value: 1204, delta: { value: 12, direction: 'up' } },
  ];
  return { route: '/everything', title: 'Everything', tier: RenderTier.Cached, nodes };
}

describe('serializeView → parseRenderedView round-trip (FR-027, I6)', () => {
  it('round-trips the REAL built-in views over the fixture workspace, deep-equal', () => {
    const ws = workspace();
    const views = [
      renderProjectList(ws),
      renderSettings(ws),
      renderProjectView(ws, 'acme-careers', { socketUrl: 'ws://127.0.0.1:1/console/acme-careers' }),
    ];
    for (const view of views) {
      const parsed = roundTrip(view);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) expect(parsed.value).toEqual(JSON.parse(JSON.stringify(view)));
    }
  });

  it('round-trips a view carrying EVERY catalog kind (incl. the five 048 surface kinds)', () => {
    const view = allKindsView();
    const parsed = roundTrip(view);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value).toEqual(JSON.parse(JSON.stringify(view)));
  });
});

describe('parseRenderedView fails closed (FR-029, Principle 6, I7)', () => {
  const base = { route: '/x', title: 'X', tier: 'cached' };

  it("rejects a top-level node with kind 'iframe' — never lowered", () => {
    const parsed = parseRenderedView({ ...base, nodes: [{ kind: 'iframe', src: 'https://evil.example' }] });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.issues.some((i) => i.message.includes("'iframe'"))).toBe(true);
      expect(parsed.issues[0]!.path).toBe('$.nodes[0].kind');
    }
  });

  it("rejects an iframe SMUGGLED inside a container (card body)", () => {
    const parsed = parseRenderedView({
      ...base,
      nodes: [{ kind: 'card', title: 'looks fine', body: [{ kind: 'iframe', src: 'x' }] }],
    });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.issues.some((i) => i.message.includes("'iframe'"))).toBe(true);
  });

  it('rejects an UNKNOWN kind, carrying the offending kind in issues (shipped FR-029 default)', () => {
    const parsed = parseRenderedView({ ...base, nodes: [{ kind: 'sparkline', points: [1, 2] }] });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      const issue = parsed.issues.find((i) => i.message.includes("'sparkline'"));
      expect(issue).toBeDefined();
      expect(issue!.path).toBe('$.nodes[0].kind');
    }
  });

  it('rejects non-objects, missing/empty route/title, a bad tier, and a non-array nodes', () => {
    for (const bad of [null, 42, 'view', [], undefined]) {
      const parsed = parseRenderedView(bad);
      expect(parsed.ok).toBe(false);
    }
    expect(parseRenderedView({ ...base, route: '', nodes: [] }).ok).toBe(false);
    expect(parseRenderedView({ ...base, title: '', nodes: [] }).ok).toBe(false);
    expect(parseRenderedView({ ...base, tier: 'warm', nodes: [] }).ok).toBe(false);
    expect(parseRenderedView({ ...base, nodes: 'nope' }).ok).toBe(false);
  });

  it('rejects per-kind structural violations with pathed issues', () => {
    // A table WITHOUT columns (the spec's canonical example).
    const table = parseRenderedView({ ...base, nodes: [{ kind: 'table', rows: [] }] });
    expect(table.ok).toBe(false);
    if (!table.ok) expect(table.issues.some((i) => i.path === '$.nodes[0].columns')).toBe(true);
    // A key-value row with a non-primitive value.
    const kv = parseRenderedView({
      ...base,
      nodes: [{ kind: 'key-value', rows: [{ key: 'K', value: { nested: true } }] }],
    });
    expect(kv.ok).toBe(false);
    // A heading with an out-of-range level; a metric with a bad delta direction.
    expect(parseRenderedView({ ...base, nodes: [{ kind: 'heading', level: 7, text: 'x' }] }).ok).toBe(false);
    expect(
      parseRenderedView({
        ...base,
        nodes: [{ kind: 'metric', label: 'r', value: 1, delta: { value: 1, direction: 'sideways' } }],
      }).ok,
    ).toBe(false);
    // A nav item missing its boolean `active`.
    expect(
      parseRenderedView({ ...base, nodes: [{ kind: 'nav', items: [{ href: '/', label: 'Home' }] }] }).ok,
    ).toBe(false);
  });

  it('NEVER throws — hostile input (poisoned getter) degrades to { ok: false }', () => {
    const poisoned = {
      get route(): string {
        throw new Error('gotcha');
      },
      title: 'X',
      tier: 'cached',
      nodes: [],
    };
    expect(() => parseRenderedView(poisoned)).not.toThrow();
    expect(parseRenderedView(poisoned).ok).toBe(false);
    expect(() => parseRenderedView(Object.create(null))).not.toThrow();
  });
});
