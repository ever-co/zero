/**
 * DEDICATED unit tests for the SHARED host-independent decision (spec 031, §15.4; P1-3, NFR-001).
 *
 * Sibling to `./decision.ts` — exercises the ONE shared decision (`classify → decideAction → decide`)
 * directly, the policy every `deploy-*` `WatchEdge.decide()` delegates to. These tests lock in:
 *
 *   - Table 39 classification: content / structural / mixed, new-route, coarse fallback (§15.4, D4).
 *   - The PRECISE action mapping: content ⇒ revalidate (data: tags + route paths), structural/mixed
 *     ⇒ rebake (Deploy Hook BY NAME) — FR-005/006/007/014/020.
 *   - The ADDITIVE tuning seam (`ClassifyOptions`: contentRoot, structuralPaths) — defaults preserve
 *     the established behavior; a custom table re-tunes the policy without forking it.
 *   - Fail-fast input validation (malformed PushEvent / missing deploy-hook secret) — clear errors.
 *   - The discriminated-union type guards, including null-safety.
 *
 * PURE — no I/O, no SDK, no network, no fs (CON-001, NFR-001).
 */

import { describe, it, expect } from 'vitest';
import {
  classify,
  decideAction,
  decide,
  isRevalidate,
  isRebake,
  DEFAULT_STRUCTURAL_PATHS,
  type PushEvent,
  type ReRenderAction,
  type RouteDependencyGraph,
  type WatchSecrets,
  type StructuralPathRule,
} from './decision.js';

// ── fixtures ────────────────────────────────────────────────────────────────

const SECRETS: WatchSecrets = { bypassTokenRef: 'BYPASS_TOKEN', deployHookUrlRef: 'DEPLOY_HOOK_URL' };

const knownGraph: RouteDependencyGraph = {
  isKnownFor: () => true,
  routesForDataKey: (k) => (k === 'content/about.md' ? ['/about'] : []),
};

/** A graph that knows nothing fresh ⇒ forces the coarse path fallback (research D4). */
const unknownGraph: RouteDependencyGraph = {
  isKnownFor: () => false,
  routesForDataKey: () => [],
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

// ── classify — Table 39 (§15.4) ───────────────────────────────────────────────

describe('classify — content / structural / mixed (Table 39, §15.4)', () => {
  it('a content edit on a KNOWN route ⇒ class "content", precise touched route + data key', () => {
    const c = classify(push({ files: { added: [], modified: ['content/about.md'], removed: [] } }), knownGraph);
    expect(c.class).toBe('content');
    expect(c.changedDataKeys).toEqual(['content/about.md']);
    expect(c.touchedRoutes).toEqual(['/about']);
    expect(c.structuralReasons).toBeUndefined();
  });

  it('a content file on an UNKNOWN-graph ⇒ coarse route fallback (over-invalidate, never under) (D4)', () => {
    const c = classify(push({ files: { added: [], modified: ['content/blog/post.md'], removed: [] } }), unknownGraph);
    expect(c.class).toBe('content');
    expect(c.touchedRoutes).toEqual(['/blog']); // coarse: nearest section, not the leaf
  });

  it('a content file under no existing route ⇒ structural "new-route"', () => {
    const c = classify(push({ files: { added: ['content/brand-new.md'], modified: [], removed: [] } }), knownGraph);
    expect(c.class).toBe('structural');
    expect(c.structuralReasons).toContain('new-route');
  });

  it('an ever.yml edit ⇒ structural "ever.yml"; ever.yaml maps to the same reason', () => {
    expect(classify(push({ files: { added: [], modified: ['ever.yml'], removed: [] } }), knownGraph).structuralReasons)
      .toContain('ever.yml');
    expect(classify(push({ files: { added: [], modified: ['ever.yaml'], removed: [] } }), knownGraph).structuralReasons)
      .toContain('ever.yml');
  });

  it('content + structural in one push ⇒ class "mixed"', () => {
    const c = classify(push({ files: { added: [], modified: ['content/about.md', 'ever.yml'], removed: [] } }), knownGraph);
    expect(c.class).toBe('mixed');
    expect(c.changedDataKeys).toEqual(['content/about.md']);
    expect(c.structuralReasons).toContain('ever.yml');
  });

  it('normalises back-slash and "./"-prefixed paths to the repo POSIX convention', () => {
    const c = classify(push({ files: { added: [], modified: ['.\\content\\about.md'], removed: [] } }), knownGraph);
    expect(c.class).toBe('content');
    expect(c.changedDataKeys).toEqual(['content/about.md']);
  });

  it('maps every default structural subtree (.ever/kit, instructions, skills, traffic)', () => {
    const cases: Array<[string, string]> = [
      ['.ever/kit/logo.svg', 'kit-asset'],
      ['.ever/instructions/voice.md', 'instructions'],
      ['.ever/skills/quote.md', 'skills'],
      ['.ever/traffic/summary.json', 'hot-set-shift'],
    ];
    for (const [file, reason] of cases) {
      const c = classify(push({ files: { added: [], modified: [file], removed: [] } }), knownGraph);
      expect(c.structuralReasons).toContain(reason);
    }
  });
});

// ── classify — ADDITIVE ClassifyOptions tuning (defaults preserve behavior) ───

describe('classify — configurable contentRoot / structuralPaths (additive; defaults unchanged)', () => {
  it('omitting options behaves identically to the established default policy', () => {
    const files = { added: [], modified: ['content/about.md'], removed: [] };
    expect(classify(push({ files }), knownGraph)).toEqual(classify(push({ files }), knownGraph, {}));
  });

  it('a custom contentRoot re-homes the content tree (e.g. "data/")', () => {
    const c = classify(push({ files: { added: [], modified: ['data/about.md'], removed: [] } }), unknownGraph, {
      contentRoot: 'data/',
    });
    expect(c.class).toBe('content');
    expect(c.changedDataKeys).toEqual(['data/about.md']);
    expect(c.touchedRoutes).toEqual(['/about']);
  });

  it('contentRoot is tolerant of a missing trailing slash', () => {
    const c = classify(push({ files: { added: [], modified: ['data/about.md'], removed: [] } }), unknownGraph, {
      contentRoot: 'data',
    });
    expect(c.class).toBe('content');
  });

  it('extending DEFAULT_STRUCTURAL_PATHS adds a new structural signal without dropping the defaults', () => {
    const extra: StructuralPathRule[] = [...DEFAULT_STRUCTURAL_PATHS, { match: 'redirects.json', reason: 'ever.yml' }];
    const c = classify(push({ files: { added: [], modified: ['redirects.json'], removed: [] } }), knownGraph, {
      structuralPaths: extra,
    });
    expect(c.class).toBe('structural');
    // the defaults still apply alongside the new rule
    const stillDefault = classify(push({ files: { added: [], modified: ['ever.yml'], removed: [] } }), knownGraph, {
      structuralPaths: extra,
    });
    expect(stillDefault.structuralReasons).toContain('ever.yml');
  });

  it('DEFAULT_STRUCTURAL_PATHS is frozen (a stable, shared default policy)', () => {
    expect(Object.isFrozen(DEFAULT_STRUCTURAL_PATHS)).toBe(true);
  });
});

// ── decideAction / decide — the precise action mapping (FR-005/006/007/014/020) ─

describe('decide — content ⇒ revalidate, structural/mixed ⇒ rebake (FR-005/006/007/014/020)', () => {
  it('content ⇒ revalidate with data: tags, route paths, and the head dataVersion (precise, FR-007)', () => {
    const action = decide(push({ headSha: 'h1', files: { added: [], modified: ['content/about.md'], removed: [] } }), knownGraph, SECRETS);
    expect(isRevalidate(action)).toBe(true);
    if (!isRevalidate(action)) throw new Error('unreachable');
    expect(action.tags).toEqual(['data:content/about.md']);
    expect(action.paths).toEqual(['/about']);
    expect(action.dataVersion).toBe('h1');
  });

  it('structural ⇒ rebake referencing the Deploy Hook BY NAME (never inlined, FR-014)', () => {
    const action = decide(push({ headSha: 'h2', files: { added: [], modified: ['ever.yml'], removed: [] } }), knownGraph, SECRETS);
    expect(isRebake(action)).toBe(true);
    if (!isRebake(action)) throw new Error('unreachable');
    expect(action.deployHookRef).toBe('DEPLOY_HOOK_URL');
    expect(action.forSha).toBe('h2');
  });

  it('the same head SHA always yields the same action (idempotent input → output, NFR-007)', () => {
    const p = push({ headSha: 'stable', files: { added: [], modified: ['content/about.md'], removed: [] } });
    expect(decide(p, knownGraph, SECRETS)).toEqual(decide(p, knownGraph, SECRETS));
  });

  it('decideAction throws a clear TypeError when a structural rebake lacks a deploy-hook secret', () => {
    const classification = classify(push({ files: { added: [], modified: ['ever.yml'], removed: [] } }), knownGraph);
    expect(() => decideAction(push({}), classification, { bypassTokenRef: 'B', deployHookUrlRef: '' }))
      .toThrow(/deployHookUrlRef/);
  });

  it('a content decide does NOT require the deploy-hook secret (only a rebake does)', () => {
    const action = decide(
      push({ files: { added: [], modified: ['content/about.md'], removed: [] } }),
      knownGraph,
      { bypassTokenRef: 'B', deployHookUrlRef: '' }, // empty hook ref is fine for a revalidate
    );
    expect(isRevalidate(action)).toBe(true);
  });
});

// ── fail-fast input validation ────────────────────────────────────────────────

describe('classify — fail-fast validation of a malformed PushEvent (clear errors)', () => {
  it('throws when push is null/undefined', () => {
    expect(() => classify(null as unknown as PushEvent, knownGraph)).toThrow(TypeError);
  });

  it('throws when headSha is empty', () => {
    expect(() => classify(push({ headSha: '' }), knownGraph)).toThrow(/headSha/);
  });

  it('throws when files.modified is not an array', () => {
    const bad = { ...push({}), files: { added: [], modified: undefined as unknown as string[], removed: [] } };
    expect(() => classify(bad, knownGraph)).toThrow(/modified/);
  });

  it('throws when deps is not a RouteDependencyGraph', () => {
    expect(() => classify(push({}), {} as RouteDependencyGraph)).toThrow(/RouteDependencyGraph/);
  });
});

// ── type guards (incl. null-safety) ──────────────────────────────────────────

describe('isRevalidate / isRebake — discriminated-union guards (null-safe)', () => {
  it('discriminate the two action kinds', () => {
    const reval: ReRenderAction = { kind: 'revalidate', tags: [], paths: [], dataVersion: 'x' };
    const rebake: ReRenderAction = { kind: 'rebake', deployHookRef: 'R', forSha: 'x' };
    expect(isRevalidate(reval)).toBe(true);
    expect(isRebake(reval)).toBe(false);
    expect(isRebake(rebake)).toBe(true);
    expect(isRevalidate(rebake)).toBe(false);
  });

  it('return false (never throw) for a null/undefined action', () => {
    expect(isRevalidate(null as unknown as ReRenderAction)).toBe(false);
    expect(isRebake(undefined as unknown as ReRenderAction)).toBe(false);
  });
});
