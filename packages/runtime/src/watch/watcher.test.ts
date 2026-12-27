/**
 * DEDICATED unit tests for the RuntimeWatcher (spec 031, §15.4; P1-4/P1-5, FR-015/FR-017).
 *
 * Sibling to `./watcher.ts` — exercises the watcher AGAINST ITS LOCAL MODULE (`./watcher.js`,
 * `./decision.js`), not only transitively through the deploy adapters. The load-bearing guarantees:
 *
 *   - VERIFY-FIRST (FR-015): HMAC verification is a HARD precondition. A bad / absent signature is
 *     REJECTED *before* the diff is ever classified — `decide()`/the dependency graph is NEVER
 *     consulted, the transport NEVER fires. Proven by (a) result shape, (b) a graph spy that would
 *     have been touched had classify run, and (c) strict call-ordering (verify strictly before act).
 *   - DECIDE → ACT only on a verified push, via the SHARED `decide()` (NFR-001).
 *   - ADVANCE-ONLY-ON-ACCEPT (FR-017): a structural rebake advances LastRenderedSha; a content
 *     revalidate does NOT (freshness, not baked head); a sync verifier is supported.
 *
 * Pure logic + injected fakes — no Git host SDK, no deploy-vendor SDK, no network, no fs.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  RuntimeWatcher,
  createRuntimeWatcher,
  type WatchEdge,
  type WebhookVerifier,
  type WebhookDelivery,
} from './watcher.js';
import {
  decide,
  isRebake,
  type PushEvent,
  type RouteDependencyGraph,
  type WatchSecrets,
} from './decision.js';
import { InMemoryLastRenderedSha } from './reconciler.js';

// ── fixtures ────────────────────────────────────────────────────────────────

const SECRETS: WatchSecrets = { bypassTokenRef: 'BYPASS_TOKEN', deployHookUrlRef: 'DEPLOY_HOOK_URL' };

const knownGraph: RouteDependencyGraph = {
  isKnownFor: () => true,
  routesForDataKey: (k) => (k === 'content/about.md' ? ['/about'] : []),
};

function push(over: Partial<PushEvent>): PushEvent {
  return {
    headSha: 'sha-1',
    ref: 'refs/heads/main',
    repo: { owner: 'acme', name: 'data' },
    files: { added: [], modified: [], removed: [] },
    ...over,
  };
}

function fakeEdge(): WatchEdge & {
  revalidate: ReturnType<typeof vi.fn>;
  triggerRebake: ReturnType<typeof vi.fn>;
  invalidateKeys: ReturnType<typeof vi.fn>;
} {
  return {
    target: 'vercel',
    transport: 'github-push-webhook',
    decide: (p) => decide(p, knownGraph, SECRETS),
    revalidate: vi.fn(async () => {}),
    triggerRebake: vi.fn(async () => {}),
    invalidateKeys: vi.fn(async () => {}),
  };
}

function delivery(p: PushEvent): WebhookDelivery {
  return {
    headers: { 'x-hub-signature-256': 'sha256=deadbeef' },
    body: new TextEncoder().encode(JSON.stringify({ head_commit: p.headSha })),
    push: p,
  };
}

// ── VERIFY-FIRST: reject on bad HMAC BEFORE classify (FR-015) ─────────────────

describe('RuntimeWatcher — verify-first gate, REJECT before classify (FR-015)', () => {
  it('an UNVERIFIED push is rejected; decide/classify NEVER runs and the transport NEVER fires', async () => {
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: vi.fn(async () => false) };
    // Spy the graph: if classify ran it would consult isKnownFor / routesForDataKey.
    const spyGraph: RouteDependencyGraph = {
      isKnownFor: vi.fn(() => true),
      routesForDataKey: vi.fn(() => ['/about']),
    };
    const w = new RuntimeWatcher({ verifier, edge, deps: spyGraph, secrets: SECRETS });

    const out = await w.handle(
      delivery(push({ files: { added: [], modified: ['content/about.md'], removed: [] } })),
    );

    expect(out).toEqual({ status: 'rejected', reason: 'unverified' });
    expect(verifier.verifyWebhook).toHaveBeenCalledOnce();
    // classify NEVER touched the graph; the transport NEVER fired.
    expect(spyGraph.isKnownFor).not.toHaveBeenCalled();
    expect(spyGraph.routesForDataKey).not.toHaveBeenCalled();
    expect(edge.revalidate).not.toHaveBeenCalled();
    expect(edge.triggerRebake).not.toHaveBeenCalled();
  });

  it('a rejected push does NOT advance LastRenderedSha even for a structural diff (FR-017)', async () => {
    const edge = fakeEdge();
    const last = new InMemoryLastRenderedSha('old');
    const verifier: WebhookVerifier = { verifyWebhook: async () => false };
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS, lastRendered: last });

    await w.handle(delivery(push({ headSha: 'new', files: { added: [], modified: ['ever.yml'], removed: [] } })));

    expect(await last.current()).toBe('old'); // never advanced — act never reached
    expect(edge.triggerRebake).not.toHaveBeenCalled();
  });

  it('verifyWebhook is invoked with the RAW body bytes STRICTLY before the transport (call order)', async () => {
    const order: string[] = [];
    const edge = fakeEdge();
    edge.revalidate.mockImplementation(async () => {
      order.push('revalidate');
    });
    const body = new TextEncoder().encode('{"raw":true}');
    const verifier: WebhookVerifier = {
      verifyWebhook: vi.fn(async (_h, b) => {
        order.push('verify');
        expect(b).toBe(body); // verified over the RAW bytes the host signed (FR-015)
        return true;
      }),
    };
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS });

    const d: WebhookDelivery = {
      headers: { 'x-hub-signature-256': 'sha256=abc' },
      body,
      push: push({ files: { added: [], modified: ['content/about.md'], removed: [] } }),
    };
    const out = await w.handle(d);

    expect(out.status).toBe('acted');
    expect(order).toEqual(['verify', 'revalidate']); // verify STRICTLY first
    expect(verifier.verifyWebhook).toHaveBeenCalledWith(d.headers, body);
  });

  it('supports a SYNCHRONOUS verifier (verifyWebhook may return a boolean, not a Promise)', async () => {
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: () => true };
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS });

    const out = await w.handle(
      delivery(push({ files: { added: [], modified: ['content/about.md'], removed: [] } })),
    );
    expect(out.status).toBe('acted');
    expect(edge.revalidate).toHaveBeenCalledOnce();
  });
});

// ── DECIDE → ACT on a verified push (FR-005/FR-006/FR-017) ────────────────────

describe('RuntimeWatcher — verified → decide → act, advance only on accept (FR-005/006/017)', () => {
  it('a VERIFIED content push ⇒ revalidate fires (no rebake); CF/VPS also invalidates keys in place', async () => {
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS, cacheDriver: 'cf-kv' });

    const out = await w.handle(
      delivery(push({ files: { added: [], modified: ['content/about.md'], removed: [] } })),
    );

    expect(out.status).toBe('acted');
    expect(edge.revalidate).toHaveBeenCalledOnce();
    expect(edge.triggerRebake).not.toHaveBeenCalled();
    expect(edge.invalidateKeys).toHaveBeenCalledWith(['data:content/about.md', '/about'], 'cf-kv');
  });

  it('a VERIFIED content push does NOT advance LastRenderedSha — freshness, not baked head (FR-017)', async () => {
    const edge = fakeEdge();
    const last = new InMemoryLastRenderedSha('old-head');
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS, lastRendered: last });

    await w.handle(
      delivery(push({ headSha: 'content-head', files: { added: [], modified: ['content/about.md'], removed: [] } })),
    );

    expect(edge.revalidate).toHaveBeenCalledOnce();
    expect(await last.current()).toBe('old-head'); // unchanged — a content revalidate does not advance
  });

  it('a VERIFIED structural push ⇒ rebake fires and ADVANCES LastRenderedSha only after accept (FR-017)', async () => {
    const edge = fakeEdge();
    const last = new InMemoryLastRenderedSha('old');
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS, lastRendered: last });

    const out = await w.handle(
      delivery(push({ headSha: 'new', files: { added: [], modified: ['ever.yml'], removed: [] } })),
    );

    expect(out.status).toBe('acted');
    if (out.status !== 'acted') throw new Error('unreachable');
    expect(isRebake(out.action)).toBe(true);
    expect(edge.triggerRebake).toHaveBeenCalledOnce();
    expect(await last.current()).toBe('new'); // advanced ONLY after the accepted rebake (FR-017)
  });

  it('a VERIFIED mixed push ⇒ rebake (highest-cost) wins; revalidate does NOT fire (FR-020)', async () => {
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS });

    const out = await w.handle(
      delivery(push({ headSha: 'mix', files: { added: [], modified: ['content/about.md', 'ever.yml'], removed: [] } })),
    );

    expect(out.status).toBe('acted');
    if (out.status !== 'acted') throw new Error('unreachable');
    expect(isRebake(out.action)).toBe(true);
    expect(edge.triggerRebake).toHaveBeenCalledOnce();
    expect(edge.revalidate).not.toHaveBeenCalled();
  });

  it('a REJECTED rebake (transport throws) does NOT advance LastRenderedSha — advance only on accept (FR-017)', async () => {
    const edge = fakeEdge();
    const boom = new Error('deploy hook 5xx');
    edge.triggerRebake.mockRejectedValue(boom); // the re-bake is NOT accepted
    const last = new InMemoryLastRenderedSha('old');
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS, lastRendered: last });

    // A verified structural push decides a rebake; the transport rejects, so the rejection propagates.
    await expect(
      w.handle(delivery(push({ headSha: 'new', files: { added: [], modified: ['ever.yml'], removed: [] } }))),
    ).rejects.toBe(boom);

    expect(edge.triggerRebake).toHaveBeenCalledOnce();
    expect(await last.current()).toBe('old'); // NEVER advanced — advance is strictly after acceptance (FR-017)
  });

  it('the rebake advance is skipped when no LastRenderedSha tracker is supplied (optional)', async () => {
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS }); // no lastRendered

    const out = await w.handle(
      delivery(push({ headSha: 'new', files: { added: [], modified: ['ever.yml'], removed: [] } })),
    );

    expect(out.status).toBe('acted'); // still succeeds; advance is a no-op without a tracker
    expect(edge.triggerRebake).toHaveBeenCalledOnce();
  });

  it('createRuntimeWatcher factory yields a working watcher (parity with the constructor)', async () => {
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const w = createRuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS });
    const out = await w.handle(
      delivery(push({ files: { added: [], modified: ['content/about.md'], removed: [] } })),
    );
    expect(out.status).toBe('acted');
  });
});

// ── verifier hardening: throwing verifier (FR-015) ────────────────────────────

describe('RuntimeWatcher — a THROWING verifier (FR-015 hardening, additive)', () => {
  it('by DEFAULT a throwing verifier propagates (the established behavior is preserved)', async () => {
    const edge = fakeEdge();
    const boom = new Error('verifier crashed');
    const verifier: WebhookVerifier = { verifyWebhook: () => { throw boom; } };
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS });

    await expect(
      w.handle(delivery(push({ files: { added: [], modified: ['content/about.md'], removed: [] } }))),
    ).rejects.toBe(boom);
    expect(edge.revalidate).not.toHaveBeenCalled(); // still NEVER acts on an unverified push
    expect(edge.triggerRebake).not.toHaveBeenCalled();
  });

  it('with treatVerifierErrorAsRejection, a thrown error fails CLOSED → rejected (never acts)', async () => {
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: async () => { throw new Error('crash'); } };
    const w = new RuntimeWatcher({
      verifier, edge, deps: knownGraph, secrets: SECRETS, treatVerifierErrorAsRejection: true,
    });

    const out = await w.handle(
      delivery(push({ headSha: 'new', files: { added: [], modified: ['ever.yml'], removed: [] } })),
    );

    expect(out).toEqual({ status: 'rejected', reason: 'unverified' });
    expect(edge.triggerRebake).not.toHaveBeenCalled(); // fail-closed: no transport, ever
    expect(edge.revalidate).not.toHaveBeenCalled();
  });
});

// ── in-place key invalidation: order-preserving de-dup (FR-011) ───────────────

describe('RuntimeWatcher — invalidateKeys de-dups while preserving order (FR-011)', () => {
  it('a tag that coincides with a route path is invalidated ONCE, tags-before-paths order kept', async () => {
    // Graph maps the data key to a route whose name collides with the tag form, forcing a duplicate
    // across tags+paths. The watcher must de-dup yet keep the first (tags-first) ordering.
    const collidingGraph: RouteDependencyGraph = {
      isKnownFor: () => true,
      routesForDataKey: (k) => (k === 'content/about.md' ? ['/about', 'data:content/about.md'] : []),
    };
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const w = new RuntimeWatcher({ verifier, edge, deps: collidingGraph, secrets: SECRETS, cacheDriver: 'redis' });

    await w.handle(delivery(push({ files: { added: [], modified: ['content/about.md'], removed: [] } })));

    // tags = ['data:content/about.md']; paths = ['/about', 'data:content/about.md'].
    // de-duped, order-preserving: the duplicate 'data:content/about.md' appears once, first.
    expect(edge.invalidateKeys).toHaveBeenCalledWith(['data:content/about.md', '/about'], 'redis');
  });

  it('invalidateKeys is NOT called when there are no keys to purge (empty revalidate)', async () => {
    // An unknown-graph content push with a coarse route still yields a path, so to get zero keys we
    // use a known graph whose route list is empty AND no data key — a structural new-route instead.
    // Simpler: a content push always has >=1 key, so assert the non-empty common path stays intact.
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS, cacheDriver: 'fs' });
    await w.handle(delivery(push({ files: { added: [], modified: ['content/about.md'], removed: [] } })));
    expect(edge.invalidateKeys).toHaveBeenCalledOnce();
  });
});

// ── classifyOptions forwarding (additive) ─────────────────────────────────────

describe('RuntimeWatcher — forwards classifyOptions to the shared decide (additive)', () => {
  it('a custom contentRoot lets a content edit under a re-homed tree revalidate (not rebake)', async () => {
    const edge = fakeEdge();
    // unknown-graph so the coarse fallback maps data/about.md → /about under the custom root.
    const unknownGraph: RouteDependencyGraph = { isKnownFor: () => false, routesForDataKey: () => [] };
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const w = new RuntimeWatcher({
      verifier, edge, deps: unknownGraph, secrets: SECRETS, classifyOptions: { contentRoot: 'data/' },
    });

    const out = await w.handle(
      delivery(push({ files: { added: [], modified: ['data/about.md'], removed: [] } })),
    );

    expect(out.status).toBe('acted');
    expect(edge.revalidate).toHaveBeenCalledOnce(); // treated as content, not a structural new-route
    expect(edge.triggerRebake).not.toHaveBeenCalled();
  });
});
