/**
 * DEDICATED unit tests for the Reconciler drift loop (spec 031, §15.4; P1-2/P1-5, FR-016/FR-017).
 *
 * Sibling to `./reconciler.ts` — exercises the reconciler AGAINST ITS LOCAL MODULE (`./reconciler.js`,
 * `./decision.js`, `./watcher.js`), the self-heal for a dropped / never-delivered webhook. The
 * load-bearing guarantees:
 *
 *   - HEAD-SHA vs lastRenderedSha DRIFT (FR-016): on a mismatch, reconstruct the equivalent
 *     `PushEvent` (from=baseline → to=HEAD on the tracked ref), run the SAME shared `decide()` a
 *     webhook would, and dispatch via the SAME transport edge — byte-identical action (NFR-001/007).
 *   - HEAD == baseline ⇒ idempotent NO-OP (NFR-007): the steady state and the post-webhook state.
 *   - ADVANCE-ONLY-ON-ACCEPT (FR-017): a structural rebake advances LastRenderedSha; a content
 *     revalidate does NOT advance the baked-head baseline (freshness only).
 *   - The reconciler does NOT verify an HMAC — there is no inbound payload (trusted GitProvider path).
 *
 * Pure logic + injected fakes — no Git host SDK, no deploy-vendor SDK, no network, no fs.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  Reconciler,
  createReconciler,
  InMemoryLastRenderedSha,
  type HeadPoller,
  type DiffResolver,
} from './reconciler.js';
import {
  decide,
  isRebake,
  isRevalidate,
  type PushEvent,
  type ReRenderAction,
  type RouteDependencyGraph,
  type WatchSecrets,
} from './decision.js';
import type { WatchEdge } from './watcher.js';

// ── fixtures ────────────────────────────────────────────────────────────────

const ref = 'refs/heads/main';
const SECRETS: WatchSecrets = { bypassTokenRef: 'BYPASS_TOKEN', deployHookUrlRef: 'DEPLOY_HOOK_URL' };

const knownGraph: RouteDependencyGraph = {
  isKnownFor: () => true,
  routesForDataKey: (k) => (k === 'content/about.md' ? ['/about'] : []),
};

function push(over: Partial<PushEvent>): PushEvent {
  return {
    headSha: 'sha-1',
    ref,
    repo: { owner: 'acme', name: 'data' },
    files: { added: [], modified: [], removed: [] },
    ...over,
  };
}

function fakeEdge(): WatchEdge & {
  revalidate: ReturnType<typeof vi.fn>;
  triggerRebake: ReturnType<typeof vi.fn>;
} {
  return {
    target: 'node',
    transport: 'process-receiver',
    decide: (p) => decide(p, knownGraph, SECRETS),
    revalidate: vi.fn(async () => {}),
    triggerRebake: vi.fn(async () => {}),
  };
}

// ── no drift ──────────────────────────────────────────────────────────────────

describe('Reconciler — HEAD == last-rendered ⇒ no-op (NFR-007)', () => {
  it('polls HEAD, sees it equals the baseline, and does nothing (the steady state)', async () => {
    const edge = fakeEdge();
    const poller: HeadPoller = { dataVersion: vi.fn(async () => 'same') };
    const diff = vi.fn(async () => push({}));
    const r = new Reconciler({
      poller,
      diffResolver: { diff },
      lastRendered: new InMemoryLastRenderedSha('same'),
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      ref,
    });

    const res = await r.reconcileOnce();

    expect(res.drifted).toBe(false);
    expect(poller.dataVersion).toHaveBeenCalledWith(ref);
    expect(diff).not.toHaveBeenCalled(); // no drift ⇒ no diff reconstruction
    expect(edge.revalidate).not.toHaveBeenCalled();
    expect(edge.triggerRebake).not.toHaveBeenCalled();
  });
});

// ── drift → reconcile (FR-016/FR-017) ──────────────────────────────────────────

describe('Reconciler — drift ⇒ rebake + SHA advance (FR-016/FR-017)', () => {
  it('a missed STRUCTURAL push ⇒ reconstructs from→to, rebakes, and advances the baseline', async () => {
    const edge = fakeEdge();
    const poller: HeadPoller = { dataVersion: vi.fn(async () => 'head-new') };
    const missed = push({ headSha: 'head-new', files: { added: [], modified: ['ever.yml'], removed: [] } });
    const diff = vi.fn(async () => missed);
    const last = new InMemoryLastRenderedSha('head-old');
    const r = new Reconciler({
      poller,
      diffResolver: { diff },
      lastRendered: last,
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      ref,
    });

    const res = await r.reconcileOnce();

    expect(res.drifted).toBe(true);
    if (!res.drifted) throw new Error('unreachable');
    expect(isRebake(res.action)).toBe(true);
    expect(res.to).toBe('head-new');
    // the diff is reconstructed from=baseline → to=HEAD on the tracked ref (FR-016).
    expect(diff).toHaveBeenCalledWith({ ref, from: 'head-old', to: 'head-new' });
    expect(edge.triggerRebake).toHaveBeenCalledOnce();
    expect(await last.current()).toBe('head-new'); // advanced only after acceptance (FR-017)
  });

  it('a missed CONTENT push ⇒ revalidate, and does NOT advance the baked-head baseline (FR-017)', async () => {
    const edge = fakeEdge();
    const poller: HeadPoller = { dataVersion: async () => 'head-new' };
    const missed = push({ headSha: 'head-new', files: { added: [], modified: ['content/about.md'], removed: [] } });
    const last = new InMemoryLastRenderedSha('head-old');
    const r = new Reconciler({
      poller,
      diffResolver: { diff: async () => missed },
      lastRendered: last,
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      ref,
    });

    const res = await r.reconcileOnce();

    expect(res.drifted).toBe(true);
    if (!res.drifted) throw new Error('unreachable');
    expect(isRevalidate(res.action)).toBe(true);
    expect(edge.revalidate).toHaveBeenCalledOnce();
    expect(edge.triggerRebake).not.toHaveBeenCalled();
    expect(await last.current()).toBe('head-old'); // a content revalidate never advances the baked head
  });

  it('reconciles the SAME action a webhook would for the same missed push (NFR-001/NFR-007)', async () => {
    const missed = push({ headSha: 'head-new', files: { added: [], modified: ['content/about.md'], removed: [] } });
    const webhookAction: ReRenderAction = decide(missed, knownGraph, SECRETS);

    const edge = fakeEdge();
    const r = new Reconciler({
      poller: { dataVersion: async () => 'head-new' },
      diffResolver: { diff: async () => missed },
      lastRendered: new InMemoryLastRenderedSha('head-old'),
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      ref,
    });

    const res = await r.reconcileOnce();
    expect(res.drifted).toBe(true);
    if (!res.drifted) throw new Error('unreachable');
    expect(res.action).toEqual(webhookAction); // byte-identical to the missed webhook's action
  });

  it('first-run reconcile from an EMPTY baseline still detects drift and reconciles', async () => {
    const edge = fakeEdge();
    const missed = push({ headSha: 'genesis', files: { added: ['content/about.md'], modified: [], removed: [] } });
    const r = new Reconciler({
      poller: { dataVersion: async () => 'genesis' },
      diffResolver: { diff: async () => missed },
      lastRendered: new InMemoryLastRenderedSha(''), // never rendered yet
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      ref,
    });

    const res = await r.reconcileOnce();
    expect(res.drifted).toBe(true);
    if (!res.drifted) throw new Error('unreachable');
    expect(res.to).toBe('genesis');
  });

  it('a second reconcile pass after an accepted rebake is a NO-OP (HEAD now == baseline, NFR-007)', async () => {
    const edge = fakeEdge();
    const last = new InMemoryLastRenderedSha('head-old');
    const missed = push({ headSha: 'head-new', files: { added: [], modified: ['ever.yml'], removed: [] } });
    const r = new Reconciler({
      poller: { dataVersion: async () => 'head-new' },
      diffResolver: { diff: async () => missed },
      lastRendered: last,
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      ref,
    });

    const first = await r.reconcileOnce();
    expect(first.drifted).toBe(true);
    expect(edge.triggerRebake).toHaveBeenCalledOnce();
    expect(await last.current()).toBe('head-new');

    // HEAD now equals the advanced baseline — the second pass must not re-fire (idempotent).
    const second = await r.reconcileOnce();
    expect(second.drifted).toBe(false);
    expect(edge.triggerRebake).toHaveBeenCalledOnce(); // STILL once
  });

  it('pollHead exposes the raw HEAD poll for an external scheduler (research D7)', async () => {
    const r = createReconciler({
      poller: { dataVersion: async () => 'HEAD-abc' },
      diffResolver: { diff: async () => push({}) },
      lastRendered: new InMemoryLastRenderedSha('HEAD-abc'),
      edge: fakeEdge(),
      deps: knownGraph,
      secrets: SECRETS,
      ref,
    });
    expect(await r.pollHead()).toBe('HEAD-abc');
  });

  it('a REJECTED rebake (transport throws) does NOT advance the baseline — advance only on accept (FR-017)', async () => {
    const edge = fakeEdge();
    const boom = new Error('deploy hook 5xx');
    edge.triggerRebake.mockRejectedValue(boom); // the re-bake is NOT accepted
    const last = new InMemoryLastRenderedSha('head-old');
    const missed = push({ headSha: 'head-new', files: { added: [], modified: ['ever.yml'], removed: [] } });
    const r = new Reconciler({
      poller: { dataVersion: async () => 'head-new' },
      diffResolver: { diff: async () => missed },
      lastRendered: last,
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      ref,
    });

    await expect(r.reconcileOnce()).rejects.toBe(boom); // the rejection propagates
    expect(edge.triggerRebake).toHaveBeenCalledOnce();
    expect(await last.current()).toBe('head-old'); // NEVER advanced — advance is strictly after acceptance (FR-017)
  });
});

// ── non-reentrancy: a too-eager scheduler does not double-fire (NFR-007) ──────

describe('Reconciler — non-reentrant: overlapping passes coalesce (NFR-007)', () => {
  it('two CONCURRENT reconcileOnce() calls share one pass — the transport fires once', async () => {
    const edge = fakeEdge();
    const last = new InMemoryLastRenderedSha('head-old');
    const missed = push({ headSha: 'head-new', files: { added: [], modified: ['ever.yml'], removed: [] } });
    // A diff that resolves on the next microtask, so a second call can overlap the first in-flight pass.
    let resolveDiff!: (p: PushEvent) => void;
    const diff = vi.fn(() => new Promise<PushEvent>((res) => { resolveDiff = res; }));
    const r = new Reconciler({
      poller: { dataVersion: async () => 'head-new' },
      diffResolver: { diff },
      lastRendered: last,
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      ref,
    });

    const first = r.reconcileOnce();
    const second = r.reconcileOnce(); // overlaps the still-in-flight first pass
    expect(first).toBe(second); // coalesced onto the same promise — no second pass started

    // Let the first pass advance to (and park at) the diff await, then release it. The number of
    // intervening microtasks (poll → current → diff) is an implementation detail, so spin until the
    // resolver is wired rather than counting ticks.
    while (typeof resolveDiff !== 'function') {
      await Promise.resolve();
    }
    resolveDiff(missed);
    const [a, b] = await Promise.all([first, second]);

    expect(a).toBe(b);
    expect(diff).toHaveBeenCalledOnce(); // only ONE reconstruction
    expect(edge.triggerRebake).toHaveBeenCalledOnce(); // only ONE rebake — no double-fire
    expect(await last.current()).toBe('head-new');
  });

  it('a sequential pass AFTER the previous settles runs fresh (the in-flight latch clears)', async () => {
    const edge = fakeEdge();
    const poller: HeadPoller = { dataVersion: vi.fn(async () => 'same') };
    const r = new Reconciler({
      poller,
      diffResolver: { diff: async () => push({}) },
      lastRendered: new InMemoryLastRenderedSha('same'),
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      ref,
    });

    await r.reconcileOnce();
    await r.reconcileOnce(); // must actually run again (not return a stale cached promise)
    expect(poller.dataVersion).toHaveBeenCalledTimes(2);
  });
});

// ── classifyOptions forwarding (additive) ─────────────────────────────────────

describe('Reconciler — forwards classifyOptions to the shared decide (additive)', () => {
  it('a custom contentRoot makes a re-homed content drift revalidate, not rebake', async () => {
    const edge = fakeEdge();
    const unknownGraph: RouteDependencyGraph = { isKnownFor: () => false, routesForDataKey: () => [] };
    const missed = push({ headSha: 'head-new', files: { added: [], modified: ['data/about.md'], removed: [] } });
    const r = new Reconciler({
      poller: { dataVersion: async () => 'head-new' },
      diffResolver: { diff: async () => missed },
      lastRendered: new InMemoryLastRenderedSha('head-old'),
      edge,
      deps: unknownGraph,
      secrets: SECRETS,
      ref,
      classifyOptions: { contentRoot: 'data/' },
    });

    const res = await r.reconcileOnce();
    expect(res.drifted).toBe(true);
    if (!res.drifted) throw new Error('unreachable');
    expect(isRevalidate(res.action)).toBe(true);
    expect(edge.revalidate).toHaveBeenCalledOnce();
    expect(edge.triggerRebake).not.toHaveBeenCalled();
  });
});

// ── the in-memory tracker ───────────────────────────────────────────────────

describe('InMemoryLastRenderedSha — the in-process default (FR-017)', () => {
  it('starts empty by default, returns the current SHA, and advances forward', async () => {
    const last = new InMemoryLastRenderedSha();
    expect(await last.current()).toBe('');
    await last.advance('v1');
    expect(await last.current()).toBe('v1');
    await last.advance('v2');
    expect(await last.current()).toBe('v2');
  });
});
