/**
 * .ever/demand ledger + serve-time harvest + route-synthesis shapes (028-self-building-routes, §8.1).
 *
 * Exercises the REAL serve-time harvest: the request path only APPENDS a normalized, PII-scrubbed
 * demand event (fire-and-forget, synchronous return, never throws) — all clustering/grounding/
 * synthesis is OFFLINE and NOT on this path (FR-002, Principle 4). The four §8.1 unmet-demand
 * signals, the intent scrub, the viable/unviable route-proposal guardrail, and the no-throw spool
 * invariant are all asserted. No filesystem, no network — the spool is in-memory.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  UNMET_SIGNALS,
  normalizeIntent,
  routeMiss,
  searchNoResult,
  agentAbsentResource,
  lowFaithfulness,
  DemandSpool,
  DemandHarvester,
  isRouteProposal,
  isContentGap,
} from '../src/index.js';
import type {
  DemandCluster,
  DemandEvent,
  DemandSpoolSink,
  RouteProposal,
  ContentGap,
} from '../src/index.js';

describe('the four unmet-demand signals (028 §8.1)', () => {
  it('names exactly the four §8.1 signals', () => {
    expect([...UNMET_SIGNALS]).toEqual([
      'route-miss',
      'search-no-result',
      'agent-absent-resource',
      'low-faithfulness',
    ]);
  });

  it('builds a normalized event per signal carrying the INTENT, never the raw url/query (FR-016)', () => {
    expect(routeMiss('/Jobs/Robotics').kind).toBe('route-miss');
    expect(routeMiss('/Jobs/Robotics').intent).toBe('jobs robotics');
    expect(searchNoResult('Senior   RUST roles').intent).toBe('senior rust roles');
    expect(agentAbsentResource('/api/Widget').kind).toBe('agent-absent-resource');
    const lf = lowFaithfulness('/pricing', 0.41);
    expect(lf.kind).toBe('low-faithfulness');
    expect(lf.meta).toEqual({ faithfulness: 0.41 });
  });
});

describe('normalizeIntent — the light PII scrub (028 §8.1, FR-016)', () => {
  it('strips emails, uuids, and long id runs, keeping the SHAPE of the demand', () => {
    expect(normalizeIntent('/users/jane@acme.com/profile')).toBe('users profile');
    expect(normalizeIntent('/order/550e8400-e29b-41d4-a716-446655440000')).toBe('order');
    expect(normalizeIntent('/jobs/123456/apply')).toBe('jobs apply');
  });

  it('collapses query separators and whitespace and lower-cases', () => {
    expect(normalizeIntent('/Jobs?team=Robotics&level=Senior')).toBe('jobs team robotics level senior');
  });

  it('never leaks an email through the scrubbed intent', () => {
    expect(normalizeIntent('contact bob@example.org now')).not.toMatch(/@/);
  });
});

describe('DemandSpool — append-only, drained offline (028 §8.1)', () => {
  it('appends events and drains them (the offline rollup reads + clears)', () => {
    const spool = new DemandSpool();
    spool.append(routeMiss('/a'));
    spool.append(searchNoResult('b'));
    expect(spool.size()).toBe(2);
    const drained = spool.drain();
    expect(drained).toHaveLength(2);
    expect(spool.size()).toBe(0); // drain clears
  });

  it('peek does not drain', () => {
    const spool = new DemandSpool();
    spool.append(routeMiss('/a'));
    expect(spool.peek()).toHaveLength(1);
    expect(spool.size()).toBe(1);
  });
});

describe('DemandHarvester — the serve-time append wrapper (028 §8.1, FR-002)', () => {
  it('harvest() returns void synchronously and appends to the spool (cache-first, NFR-006)', () => {
    const spool = new DemandSpool();
    const h = new DemandHarvester(spool);
    const ret = h.harvestRouteMiss('/missing');
    expect(ret).toBeUndefined(); // synchronous void — no awaited per-request work
    expect(spool.size()).toBe(1);
    expect(spool.peek()[0]!.kind).toBe('route-miss');
  });

  it('routes each signal helper to the right event kind', () => {
    const spool = new DemandSpool();
    const h = new DemandHarvester(spool);
    h.harvestRouteMiss('/x');
    h.harvestSearchNoResult('q');
    h.harvestAgentAbsentResource('/r');
    h.harvestLowFaithfulness('/route', 0.3);
    expect(spool.peek().map((e) => e.kind)).toEqual([
      'route-miss',
      'search-no-result',
      'agent-absent-resource',
      'low-faithfulness',
    ]);
  });

  it('a FAILING spool MUST NOT break a render — harvesting is a swallowed side-effect (NFR-006)', () => {
    const throwingSink: DemandSpoolSink = {
      append: vi.fn(() => { throw new Error('disk full'); }),
    };
    const h = new DemandHarvester(throwingSink);
    // The harvest must not propagate the spool failure onto the request path.
    expect(() => h.harvestRouteMiss('/x')).not.toThrow();
    expect(throwingSink.append).toHaveBeenCalledOnce();
  });

  it('exposes the underlying spool sink for the offline drain', () => {
    const spool = new DemandSpool();
    const h = new DemandHarvester(spool);
    expect(h.sink).toBe(spool);
  });
});

describe('route-synthesis guardrail — viable proposal vs logged content-gap (028 §8.1, FR-007)', () => {
  const cluster: DemandCluster = {
    candidateIntent: 'remote rust jobs',
    members: [{ intent: 'remote rust jobs', signal: 'route-miss', count: 12, lastSeen: 'now', exemplars: [] }],
    weight: 12,
  };

  it('isRouteProposal recognises a VIABLE proposal (data can back it)', () => {
    const proposal: RouteProposal = {
      url: '/jobs/remote-rust',
      intent: 'remote rust jobs',
      groundingQuery: 'jobs where remote and stack=rust',
      layout: { kit: 'jobs', islands: ['list'] },
      sourceCluster: cluster,
    };
    expect(isRouteProposal(proposal)).toBe(true);
    expect(isContentGap(proposal)).toBe(false);
  });

  it('isContentGap recognises demand the data CANNOT back — logged, never a page (FR-007)', () => {
    const gap: ContentGap = {
      intent: 'remote rust jobs',
      demand: 12,
      reason: 'no-backing-data',
      exemplars: ['/jobs/remote-rust'],
    };
    expect(isContentGap(gap)).toBe(true);
    expect(isRouteProposal(gap)).toBe(false);
  });

  it('only one branch is true for either shape (the load-bearing yes/no)', () => {
    const proposal = { url: '/x', intent: 'i', groundingQuery: 'q', layout: { kit: 'k', islands: [] }, sourceCluster: cluster } as RouteProposal;
    const gap = { intent: 'i', demand: 1, reason: 'below-faithfulness-floor', exemplars: [] } as ContentGap;
    expect(isRouteProposal(proposal)).not.toBe(isContentGap(proposal));
    expect(isRouteProposal(gap)).not.toBe(isContentGap(gap));
  });
});

describe('demand event provenance', () => {
  it('a resolved-hit carries traffic meta (the §8.1 traffic side)', () => {
    const hit: DemandEvent = { kind: 'resolved-hit', intent: 'jobs', at: 'now', meta: { tier: 1, cost: 0 } };
    expect(hit.kind).toBe('resolved-hit');
    expect(hit.meta).toEqual({ tier: 1, cost: 0 });
  });
});
