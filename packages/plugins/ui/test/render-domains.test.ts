/**
 * 052-domains page projection (FR-010/FR-022, NFR-001/NFR-009/NFR-010) — `renderDomains` projects
 * a `Domain[]` through EXISTING ever-048 kit kinds ONLY: the pool `table` (with the honest
 * `emptyText` first-run state), per-domain `section`s whose verification status is the
 * PRE-EXISTING `status-badge` `{ status; label }` kind (the CLOSED lifecycle enum — the
 * verification word rides in the LABEL, never widening the enum), the DNS record through the 048
 * `key-value` kind, and verify/attach `action`s on stable percent-encoded routes. No iframe, no
 * new/redefined node kind — every node's kind is in the 048 catalog.
 */

import { describe, expect, it } from 'vitest';
import type { Domain } from '@ever-zero/core';

import {
  DOMAINS_EMPTY_TEXT,
  domainDetailRoute,
  domainStatusBadge,
  renderDomainDetail,
  renderDomains,
} from '../src/render/render-domains.js';
import { assertNoIframe, isNodeKind, walkNodes } from '../src/render/kit/catalog.js';
import type { DashboardNode, StatusBadgeNode, TableNode } from '../src/render/kit/catalog.js';
import { RenderTier } from '../src/render/render-dashboard.js';

function domain(overrides: Partial<Domain> = {}): Domain {
  return {
    id: 'dom_1',
    name: 'careers.acme.com',
    status: 'pending',
    challenge: {
      method: 'dns-txt',
      recordName: '_ever-challenge.careers.acme.com',
      recordValue: 'ever-verify=abc123',
    },
    attachedProjectIds: [],
    createdAt: '2026-07-01T00:00:00.000Z',
    updatedAt: '2026-07-01T00:00:00.000Z',
    ...overrides,
  } as Domain;
}

const findKind = <T extends DashboardNode>(nodes: readonly DashboardNode[], kind: string): T[] => {
  const found: T[] = [];
  walkNodes(nodes, (n) => {
    if (n.kind === kind) found.push(n as T);
  });
  return found;
};

describe('renderDomains (FR-010/FR-022)', () => {
  it('projects the pool as a 048 table with one row per domain + detail rowHrefs', () => {
    const view = renderDomains([
      domain(),
      domain({ id: 'dom_2', name: 'docs.acme.com', status: 'verified', verifiedAt: '2026-07-01T01:00:00.000Z', attachedProjectIds: ['docs-site'] }),
    ]);
    expect(view.route).toBe('/domains');
    expect(view.tier).toBe(RenderTier.Cached);
    const [table] = findKind<TableNode>(view.nodes, 'table');
    expect(table).toBeDefined();
    expect(table!.rows).toHaveLength(2);
    expect(table!.rows[0]).toMatchObject({ name: 'careers.acme.com', status: 'pending' });
    expect(table!.rows[1]).toMatchObject({ status: 'verified', projects: 'docs-site' });
    expect(table!.rowHref).toEqual(['/domains/careers.acme.com', '/domains/docs.acme.com']);
    expect(table!.emptyText).toBe(DOMAINS_EMPTY_TEXT);
  });

  it('renders each verification status through the PRE-EXISTING status-badge {status;label} kind', () => {
    const view = renderDomains([
      domain({ status: 'pending' }),
      domain({ id: 'd2', name: 'a.example.com', status: 'verifying' }),
      domain({ id: 'd3', name: 'b.example.com', status: 'verified', verifiedAt: 'x' }),
      domain({ id: 'd4', name: 'c.example.com', status: 'failed' }),
    ]);
    const badges = findKind<StatusBadgeNode>(view.nodes, 'status-badge');
    // The CLOSED enum is reused unchanged; the verification WORD is the label (NFR-010).
    expect(badges.map((b) => [b.status, b.label])).toEqual([
      ['provisioning', 'pending'],
      ['provisioning', 'verifying'],
      ['active', 'verified'],
      ['dangling', 'failed'],
    ]);
    expect(domainStatusBadge('failed')).toEqual({ kind: 'status-badge', status: 'dangling', label: 'failed' });
  });

  it('surfaces the DNS record to publish through the 048 key-value kind + verify/attach actions', () => {
    const view = renderDomains([domain()]);
    const [kv] = findKind<Extract<DashboardNode, { kind: 'key-value' }>>(view.nodes, 'key-value');
    expect(kv!.rows).toEqual([
      { key: 'method', value: 'dns-txt' },
      { key: 'record name', value: '_ever-challenge.careers.acme.com' },
      { key: 'record value', value: 'ever-verify=abc123' },
    ]);
    const actions = findKind<Extract<DashboardNode, { kind: 'action' }>>(view.nodes, 'action');
    // Labels name the CLI verb that performs the mutation (instructive, not a dead button).
    expect(actions[0]!.label).toContain('0 domains verify careers.acme.com');
    expect(actions[1]!.label).toContain('0 domains attach careers.acme.com');
    // Both actions target the domain's OWN detail route (the single-segment DOMAIN_DETAIL_PATTERN) —
    // a REAL, reachable page — NOT the former two-segment `/verify`/`/attach` routes no page served.
    expect(actions[0]!.route).toBe('/domains/careers.acme.com');
    expect(actions[1]!.route).toBe('/domains/careers.acme.com');
    // Route reachability: the detail pattern matches the action target (no dead-end, FR-010).
    expect(/^\/domains\/([^/]+)$/.test(actions[0]!.route!)).toBe(true);
  });

  it('renders the HONEST EMPTY STATE via table.emptyText — never a blank table (FR-020, 048 FR-032)', () => {
    const view = renderDomains([]);
    const [table] = findKind<TableNode>(view.nodes, 'table');
    expect(table!.rows).toEqual([]);
    expect(table!.emptyText).toBe('no domains tracked — run `0 domains add <name>`');
    // No hard "not provisioned" error anywhere in the view.
    walkNodes(view.nodes, (n) => {
      if (n.kind === 'alert') expect(n.title.toLowerCase()).not.toContain('not provisioned');
    });
  });

  it('uses ONLY existing 048 catalog kinds and contains no iframe (FR-022, Principle 6)', () => {
    for (const view of [
      renderDomains([domain(), domain({ id: 'd2', name: 'a.example.com', status: 'verified', verifiedAt: 'x' })]),
      renderDomains([]),
      renderDomainDetail('careers.acme.com', domain()),
      renderDomainDetail('unknown.example.com', undefined),
    ]) {
      assertNoIframe(view.nodes);
      walkNodes(view.nodes, (n) => {
        expect(isNodeKind(n.kind), `"${n.kind}" must be a pre-existing catalog kind`).toBe(true);
      });
    }
  });
});

describe('renderDomainDetail (NFR-009)', () => {
  it('routes are stable + percent-encoded', () => {
    expect(domainDetailRoute('xn--mnchen-3ya.de')).toBe('/domains/xn--mnchen-3ya.de');
    expect(domainDetailRoute('a b')).toBe('/domains/a%20b');
  });

  it('an unknown name renders an honest alert + the add hint, never a fabricated claim', () => {
    const view = renderDomainDetail('nope.example.com', undefined);
    const [alert] = findKind<Extract<DashboardNode, { kind: 'alert' }>>(view.nodes, 'alert');
    expect(alert!.tone).toBe('info');
    expect(alert!.body).toContain('0 domains add nope.example.com');
    expect(findKind(view.nodes, 'status-badge')).toHaveLength(0); // no invented status
  });
});
