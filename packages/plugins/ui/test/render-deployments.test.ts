/**
 * 049-deployments — the pure IR projectors (T010/T011; FR-014/FR-015/FR-016/FR-021, NFR-002/
 * NFR-003/NFR-007).
 *
 *   - KINDS DISCIPLINE (I1): the projected views emit ONLY existing catalog kinds — the 048-added
 *     `table`/`metric`/`log-stream` plus the PRE-EXISTING `badge`/`heading`/`grid`/`section`/
 *     `field`/`detail-list` — NO new kind, and NO redefined `status-badge` (`{tone;text}` never
 *     appears under the `status-badge` kind);
 *   - TWO-AXES (FR-021): the lifecycle `status` and the url state render as SEPARATE badges/cells;
 *   - EMPTY STATE (FR-004/FR-016): a zero-deployment model renders the table's `emptyText`;
 *   - HONEST URL (NFR-006): an unknown url renders `pending (<reason>)`, never a link;
 *   - TIERS (NFR-003): list = `cached`, detail = `live`;
 *   - NO IFRAME (NFR-007): every projected view passes `assertNoIframe`;
 *   - DETERMINISM (NFR-002): same read-model ⇒ deep-equal views (golden-snapshottable).
 */

import { describe, expect, it } from 'vitest';
import {
  assertNoIframe,
  isNodeKind,
  walkNodes,
} from '../src/render/kit/catalog.js';
import type { BadgeNode, DashboardNode, TableNode } from '../src/render/kit/catalog.js';
import {
  DEPLOYMENTS_EMPTY_TEXT,
  DEPLOYMENTS_ROUTE,
  projectDeploymentDetail,
  projectDeploymentsList,
} from '../src/render/render-deployments.js';
import type {
  DeploymentRecordView,
  DeploymentsReadModel,
} from '../src/render/render-deployments.js';
import { lifecycleBadge, urlBadge } from '../src/render/deployment-badges.js';

/* ── the golden fixtures (ready+provisioned, ready+pending-url, error, canceled, rolled-back) ── */

function fixture(id: string, over: Partial<DeploymentRecordView> = {}): DeploymentRecordView {
  return {
    id,
    env: 'production',
    target: 'node',
    status: 'ready',
    url: `https://fake.zero.ever.co/${id}`,
    provisioning: { status: 'provisioned', url: `https://fake.zero.ever.co/${id}` },
    createdAt: '2026-07-01T00:00:00.000Z',
    readyAt: '2026-07-01T00:00:05.000Z',
    source: 'cli',
    render: { id: `rndr_${id}`, commit: `commit_${id}` },
    ...over,
  };
}

const readyProvisioned = fixture('dpl_ready');
const readyPendingUrl = fixture('dpl_pending', {
  url: undefined,
  provisioning: { status: 'pending', reason: 'publish-not-run' },
});
const errored = fixture('dpl_error', {
  status: 'error',
  url: undefined,
  provisioning: undefined,
  readyAt: undefined,
});
const canceled = fixture('dpl_canceled', { status: 'canceled' });

/** The rolled-back pair: production serves the OLDER deployment (current ≠ latest, FR-018). */
const rolledBackModel: DeploymentsReadModel = {
  project: 'acme',
  deployments: [readyProvisioned, readyPendingUrl, errored, canceled],
  current: [
    {
      env: 'production',
      current: fixture('dpl_older', { aliasedAs: ['example.com'] }),
      latest: readyProvisioned,
      rolledBack: true,
    },
  ],
};

const populatedModel: DeploymentsReadModel = {
  project: 'acme',
  deployments: [readyProvisioned, readyPendingUrl, errored, canceled],
  current: [
    { env: 'production', current: readyProvisioned, latest: readyProvisioned, rolledBack: false },
  ],
};

const emptyModel: DeploymentsReadModel = { project: 'acme', deployments: [], current: [] };

/** The kinds 049 is allowed to emit — existing catalog kinds ONLY (I1). */
const ALLOWED_KINDS = new Set([
  'heading',
  'grid',
  'metric',
  'badge',
  'table',
  'detail-list',
  'section',
  'field',
  'log-stream',
  'alert',
  'text',
]);

function collectKinds(nodes: readonly DashboardNode[]): string[] {
  const kinds: string[] = [];
  walkNodes(nodes, (n) => {
    kinds.push(n.kind);
  });
  return kinds;
}

function findTable(nodes: readonly DashboardNode[]): TableNode {
  const table = nodes.find((n): n is TableNode => n.kind === 'table');
  expect(table).toBeDefined();
  return table!;
}

describe('projectDeploymentsList — the cached list view (FR-014/FR-016/FR-021)', () => {
  it('emits ONLY existing catalog kinds (048-added table/metric + pre-existing badge; no new kind, I1)', () => {
    const view = projectDeploymentsList(populatedModel);
    const kinds = collectKinds(view.nodes);
    for (const kind of kinds) {
      expect(isNodeKind(kind), `unknown kind '${kind}'`).toBe(true);
      expect(ALLOWED_KINDS.has(kind), `disallowed kind '${kind}'`).toBe(true);
    }
    expect(kinds).toContain('table');
    expect(kinds).toContain('metric');
    expect(kinds).toContain('badge');
    // NO redefined status-badge: the kind never appears in a 049 projection (I1).
    expect(kinds).not.toContain('status-badge');
  });

  it('renders newest-first rows with the TWO AXES as SEPARATE cells (status + honest url, FR-021)', () => {
    const view = projectDeploymentsList(populatedModel);
    const table = findTable(view.nodes);
    expect(table.columns.map((c) => c.key)).toContain('status');
    expect(table.columns.map((c) => c.key)).toContain('url');
    expect(table.rows.map((r) => r.id)).toEqual([
      'dpl_ready',
      'dpl_pending',
      'dpl_error',
      'dpl_canceled',
    ]);
    // The two-axes row: lifecycle READY while the url is still an honest typed pending state.
    const pendingRow = table.rows[1]!;
    expect(pendingRow.status).toBe('ready');
    expect(pendingRow.url).toBe('pending (publish-not-run)');
    // A known url is verbatim; the error row's unknown url is never fabricated.
    expect(table.rows[0]!.url).toBe('https://fake.zero.ever.co/dpl_ready');
    expect(table.rows[2]!.url).toBe('pending (unknown)');
    // Every row links to the stable detail route (Principle 11; id percent-encoded).
    expect(table.rowHref).toEqual([
      '/deployments/dpl_ready',
      '/deployments/dpl_pending',
      '/deployments/dpl_error',
      '/deployments/dpl_canceled',
    ]);
  });

  it('an EMPTY model renders the honest emptyText first-run state, never a blank/broken view (FR-016)', () => {
    const view = projectDeploymentsList(emptyModel);
    const table = findTable(view.nodes);
    expect(table.rows).toEqual([]);
    expect(table.emptyText).toBe(DEPLOYMENTS_EMPTY_TEXT);
    expect(() => assertNoIframe(view.nodes)).not.toThrow();
  });

  it('the ROLLED-BACK production pointer is shown DISTINCTLY from "latest is live" (FR-018)', () => {
    const rolled = projectDeploymentsList(rolledBackModel);
    const badges = rolled.nodes.filter((n): n is BadgeNode => n.kind === 'badge');
    expect(badges.some((b) => b.tone === 'warn' && /rolled back/i.test(b.text))).toBe(true);

    const live = projectDeploymentsList(populatedModel);
    const liveBadges = live.nodes.filter((n): n is BadgeNode => n.kind === 'badge');
    expect(liveBadges.some((b) => b.tone === 'ok' && /latest ready/i.test(b.text))).toBe(true);
  });

  it('is tier CACHED (a deterministic store derivation), deterministic, and iframe-free (NFR-002/003/007)', () => {
    const a = projectDeploymentsList(populatedModel);
    const b = projectDeploymentsList(populatedModel);
    expect(a.tier).toBe('cached');
    expect(a.route).toBe(DEPLOYMENTS_ROUTE);
    expect(a).toEqual(b); // pure: same read-model ⇒ same view (golden-snapshottable).
    expect(() => assertNoIframe(a.nodes)).not.toThrow();
  });
});

describe('projectDeploymentDetail — the live detail view (FR-015/FR-021, NFR-006/NFR-007)', () => {
  const socket = { socketUrl: (name: string) => `ws://127.0.0.1:7017/${name}?t=tok` };

  it('emits the TWO axis badges SEPARATELY (pre-existing badge kind, not a redefined status-badge)', () => {
    const view = projectDeploymentDetail({ deployment: readyPendingUrl }, socket);
    const badges = view.nodes.filter((n): n is BadgeNode => n.kind === 'badge');
    expect(badges).toHaveLength(2);
    // Axis 1 — lifecycle: ready ⇒ ok tone. Axis 2 — url: pending ⇒ warn tone with the typed reason.
    expect(badges[0]).toEqual(lifecycleBadge(readyPendingUrl));
    expect(badges[1]).toEqual(urlBadge(readyPendingUrl));
    expect(badges[0]!.tone).toBe('ok');
    expect(badges[1]!.tone).toBe('warn');
    expect(badges[1]!.text).toBe('url: pending (publish-not-run)');
    expect(collectKinds(view.nodes)).not.toContain('status-badge');
  });

  it('an unknown url renders "pending (<reason>)" in the detail-list — NEVER a link (NFR-006)', () => {
    const view = projectDeploymentDetail({ deployment: readyPendingUrl }, socket);
    const detail = view.nodes.find((n) => n.kind === 'detail-list') as {
      rows: { label: string; value: unknown; href?: string }[];
    };
    const urlRow = detail.rows.find((r) => r.label === 'URL')!;
    expect(urlRow.value).toBe('pending (publish-not-run)');
    expect(urlRow.href).toBeUndefined();
    // A KNOWN url links out honestly.
    const known = projectDeploymentDetail({ deployment: readyProvisioned }, socket);
    const knownDetail = known.nodes.find((n) => n.kind === 'detail-list') as {
      rows: { label: string; value: unknown; href?: string }[];
    };
    const knownUrl = knownDetail.rows.find((r) => r.label === 'URL')!;
    expect(knownUrl.href).toBe('https://fake.zero.ever.co/dpl_ready');
  });

  it('mounts a log-stream over the token-gated socket (a DOM mount, NEVER an iframe — NFR-007) and is tier LIVE', () => {
    const view = projectDeploymentDetail(
      { deployment: readyProvisioned, logSeed: ['line 1', 'line 2'] },
      socket,
    );
    expect(view.tier).toBe('live');
    const stream = view.nodes.find((n) => n.kind === 'log-stream') as {
      streamId: string;
      socketUrl: string;
      seed?: readonly string[];
    };
    expect(stream).toBeDefined();
    expect(stream.streamId).toBe('dpl_ready');
    expect(stream.socketUrl).toBe('ws://127.0.0.1:7017/deploy-logs/dpl_ready?t=tok');
    expect(stream.seed).toEqual(['line 1', 'line 2']);
    expect(() => assertNoIframe(view.nodes)).not.toThrow();
  });

  it('surfaces the inspect metadata (routes / tier mix / resolved providers) when present (FR-015)', () => {
    const view = projectDeploymentDetail(
      {
        deployment: readyProvisioned,
        inspect: {
          routes: ['/', '/about'],
          tierMix: { static: 1, synthesis: 1 },
          resolvedProviders: { agent: 'fake-model', deploy: 'fake-target' },
        },
      },
      socket,
    );
    const kinds = collectKinds(view.nodes);
    expect(kinds).toContain('section');
    expect(kinds).toContain('field');
    const section = view.nodes.find((n) => n.kind === 'section') as {
      title?: string;
      body: { kind: string; label: string; value: unknown }[];
    };
    expect(section.title).toBe('Inspect');
    expect(section.body.find((f) => f.label === 'Routes')!.value).toBe('/, /about');
  });

  it('emits ONLY existing catalog kinds in the detail view too (I1)', () => {
    const view = projectDeploymentDetail(
      { deployment: errored, inspect: { routes: [], tierMix: {}, resolvedProviders: {} } },
      socket,
    );
    for (const kind of collectKinds(view.nodes)) {
      expect(isNodeKind(kind), `unknown kind '${kind}'`).toBe(true);
      expect(ALLOWED_KINDS.has(kind), `disallowed kind '${kind}'`).toBe(true);
    }
  });
});
