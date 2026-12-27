/**
 * @ever-zero/git-core — mock-based unit tests for the canonical data-plane's OWN logic (008 T061).
 *
 * Every isomorphic-git call is stubbed (no real git, no fs), so these pin the data-plane's branching
 * — the facts guard, the three dataVersion derivations, the commit branch/author strategies, the
 * push concurrency policy (auto-rebase / fail-safe / force), and the remote-ref/onAuth strategy —
 * all binary-lessly. The REAL end-to-end round-trip lives in data-plane.iso-git.test.ts.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import * as git from 'isomorphic-git';

import {
  IsomorphicDataPlane,
  FactsOnlyViolation,
  makeFactsGuard,
  isCodePath,
  assertFactsOnly,
  assertFactPath,
  dataVersionFromOid,
  dataVersionFromTreeOid,
  makeDataVersion,
  toCoreDataVersion,
  DEFAULT_AUTHOR,
  DEFAULT_CONCURRENCY_POLICY,
  DEFAULT_REBASE_RETRIES,
  isRealMergeConflict,
  normalizeRepoPath,
  type GitAuth,
} from '../src/index.js';

const auth: GitAuth = {
  token: () => 'tok',
  webhookSecret: () => 'wh',
  https: () => ({ username: 'x-access-token', password: 'tok' }),
};

afterEach(() => vi.restoreAllMocks());

// ═══════════════════════════ facts-only guard (canonical) ═══════════════════════════

describe('facts-only guard', () => {
  it('treats prose/records/config/state/assets as facts and rejects code', () => {
    for (const p of ['docs/g.md', 'data/r.yaml', 'c.json', 'ever.yml', '.gitignore', 'README']) {
      expect(isCodePath(p)).toBe(false);
    }
    for (const p of ['src/a.ts', 'b.tsx', 'x.js', 's.py', 'l.rs', 'App.java', 'r.sh', 'o.wasm', 'a.js.map']) {
      expect(isCodePath(p)).toBe(true);
    }
  });

  it('matches the extension case-insensitively', () => {
    expect(isCodePath('Foo.TS')).toBe(true);
    expect(isCodePath('Bar.Js')).toBe(true);
  });

  it('assertFactsOnly / assertFactPath throw the canonical FactsOnlyViolation on a code path', () => {
    expect(() => assertFactPath('src/x.ts')).toThrow(FactsOnlyViolation);
    expect(() => assertFactsOnly([{ path: 'ok.md' }, { path: 'evil.ts' }])).toThrow(FactsOnlyViolation);
    try {
      assertFactPath('deep/evil.py');
    } catch (e) {
      expect((e as FactsOnlyViolation).path).toBe('deep/evil.py');
    }
    expect(() => assertFactsOnly([{ path: 'ok.md' }])).not.toThrow();
  });

  it('makeFactsGuard throws the injected host error (message + type preserved)', () => {
    class HostErr extends Error {
      constructor(readonly path: string) {
        super(`FACTS only: ${path}`);
      }
    }
    const guard = makeFactsGuard((p) => new HostErr(p));
    expect(() => guard([{ path: 'x.ts' }])).toThrow(HostErr);
    expect(() => guard([{ path: 'x.ts' }])).toThrow(/FACTS only/);
    expect(() => guard([{ path: 'x.md' }])).not.toThrow();
  });
});

// ═══════════════════════════ dataVersion derivations ═══════════════════════════

describe('dataVersion derivations', () => {
  it('commit-oid / tree-oid use the id directly; tree-sha256 hashes it (64 hex)', () => {
    expect(dataVersionFromOid('main', 'abc')).toEqual({ ref: 'main', hash: 'abc' });
    expect(dataVersionFromTreeOid('main', 'def')).toEqual({ ref: 'main', hash: 'def' });
    const dv = makeDataVersion('main', '4b825dc642cb6eb9a060e54bf8d69288fbee4904');
    expect(dv.hash).toMatch(/^[0-9a-f]{64}$/);
    // deterministic + independent of the ref string
    expect(makeDataVersion('other', '4b825dc642cb6eb9a060e54bf8d69288fbee4904').hash).toBe(dv.hash);
  });

  it('toCoreDataVersion collapses to the opaque hash string', () => {
    expect(toCoreDataVersion({ ref: 'main', hash: 'thehash' })).toBe('thehash');
  });

  it("plane.dataVersion honors dataVersionKind='commit-oid' (default)", async () => {
    vi.spyOn(git, 'resolveRef').mockResolvedValue('a'.repeat(40) as never);
    const plane = new IsomorphicDataPlane({ auth, dir: '/w' });
    expect(await plane.dataVersion('main')).toEqual({ ref: 'main', hash: 'a'.repeat(40) });
  });

  it("plane.dataVersion honors dataVersionKind='tree-oid' (resolve→readCommit tree)", async () => {
    vi.spyOn(git, 'resolveRef').mockResolvedValue('commit1' as never);
    vi.spyOn(git, 'readCommit').mockResolvedValue({ commit: { tree: 'treeoid42' } } as never);
    const plane = new IsomorphicDataPlane({ auth, dir: '/w', dataVersionKind: 'tree-oid' });
    expect(await plane.dataVersion('refs/heads/main')).toEqual({ ref: 'refs/heads/main', hash: 'treeoid42' });
  });

  it("plane.dataVersion honors dataVersionKind='tree-sha256' (sha256 over the tree oid)", async () => {
    vi.spyOn(git, 'resolveRef').mockResolvedValue('commit1' as never);
    vi.spyOn(git, 'readCommit').mockResolvedValue({ commit: { tree: 'treeoid42' } } as never);
    const plane = new IsomorphicDataPlane({ auth, dir: '/w', dataVersionKind: 'tree-sha256' });
    const dv = await plane.dataVersion('main');
    expect(dv.hash).toBe(makeDataVersion('main', 'treeoid42').hash);
    expect(dv.hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

// ═══════════════════════════ ratified defaults + classifier ═══════════════════════════

describe('concurrency defaults + conflict classifier', () => {
  it("DEFAULT_CONCURRENCY_POLICY is 'auto-rebase'; retry bound ≥ 1", () => {
    expect(DEFAULT_CONCURRENCY_POLICY).toBe('auto-rebase');
    expect(DEFAULT_REBASE_RETRIES).toBeGreaterThanOrEqual(1);
  });
  it('isRealMergeConflict is true ONLY for iso-git merge-conflict codes', () => {
    expect(isRealMergeConflict({ code: 'MergeConflictError' })).toBe(true);
    expect(isRealMergeConflict({ code: 'MergeNotSupportedError' })).toBe(true);
    expect(isRealMergeConflict({ code: 'HttpError' })).toBe(false);
    expect(isRealMergeConflict(null)).toBe(false);
    expect(isRealMergeConflict('MergeConflictError')).toBe(false);
  });
  it('DEFAULT_AUTHOR is the ever identity', () => {
    expect(DEFAULT_AUTHOR).toEqual({ name: 'ever', email: 'ever@localhost' });
  });
});

// ═══════════════════════════ push policy branching (mocked git) ═══════════════════════════

describe('push concurrency policy', () => {
  it("'auto-rebase' (default) replays onto the advance + retries: reject-then-ok lands", async () => {
    const push = vi
      .spyOn(git, 'push')
      .mockResolvedValueOnce({ ok: false, error: 'non-fast-forward' } as never)
      .mockResolvedValueOnce({ ok: true } as never);
    const fetch = vi.spyOn(git, 'fetch').mockResolvedValue(undefined as never);
    vi.spyOn(git, 'resolveRef').mockResolvedValue('remote-head' as never);
    const merge = vi.spyOn(git, 'merge').mockResolvedValue({ oid: 'm' } as never);

    const plane = new IsomorphicDataPlane({ auth, dir: '/w' });
    await expect(plane.push('main')).resolves.toBeUndefined();
    expect(push).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalledTimes(1);
    const mergeArg = merge.mock.calls[0]![0] as { ours?: string; theirs?: string; abortOnConflict?: boolean };
    expect(mergeArg.ours).toBe('main');
    expect(mergeArg.theirs).toBe('remote-head');
    expect(mergeArg.abortOnConflict).toBe(true);
  });

  it("'auto-rebase' falls back to the conflict error (never force) on a REAL content conflict", async () => {
    const push = vi.spyOn(git, 'push').mockResolvedValue({ ok: false, error: 'non-fast-forward' } as never);
    vi.spyOn(git, 'fetch').mockResolvedValue(undefined as never);
    vi.spyOn(git, 'resolveRef').mockResolvedValue('remote-head' as never);
    vi.spyOn(git, 'merge').mockRejectedValue(
      Object.assign(new Error('CONFLICT'), { code: 'MergeNotSupportedError' }) as never,
    );
    const plane = new IsomorphicDataPlane({ auth, dir: '/w' });
    await expect(plane.push('main')).rejects.toThrow();
    expect(push.mock.calls.every((c) => (c[0] as { force?: boolean }).force !== true)).toBe(true);
  });

  it("'fail-safe' refuses immediately without fetch/merge", async () => {
    const push = vi.spyOn(git, 'push').mockResolvedValue({ ok: false, error: 'nff' } as never);
    const fetch = vi.spyOn(git, 'fetch');
    const merge = vi.spyOn(git, 'merge');
    const plane = new IsomorphicDataPlane({ auth, dir: '/w', concurrencyPolicy: 'fail-safe' });
    await expect(plane.push('main')).rejects.toThrow();
    expect(push).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
    expect(merge).not.toHaveBeenCalled();
  });

  it('a forced push skips concurrency handling entirely and forwards force:true', async () => {
    const push = vi.spyOn(git, 'push').mockResolvedValue({ ok: true } as never);
    const fetch = vi.spyOn(git, 'fetch');
    const plane = new IsomorphicDataPlane({ auth, dir: '/w' });
    await expect(plane.push('main', { force: true })).resolves.toBeUndefined();
    expect((push.mock.calls[0]![0] as { force?: boolean }).force).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("remoteRefMode: 'refs/heads' (default) vs 'ref' vs 'none'", async () => {
    const push = vi.spyOn(git, 'push').mockResolvedValue({ ok: true } as never);
    await new IsomorphicDataPlane({ auth, dir: '/w' }).push('main');
    expect((push.mock.calls[0]![0] as { remoteRef?: string }).remoteRef).toBe('refs/heads/main');

    push.mockClear();
    await new IsomorphicDataPlane({ auth, dir: '/w', remoteRefMode: 'ref' }).push('main');
    expect((push.mock.calls[0]![0] as { remoteRef?: string }).remoteRef).toBe('main');

    push.mockClear();
    await new IsomorphicDataPlane({ auth, dir: '/w', remoteRefMode: 'none' }).push('main');
    expect(push.mock.calls[0]![0] as { remoteRef?: string }).not.toHaveProperty('remoteRef');
  });

  it("rethrowNonRejectPush propagates a non-PushRejected throw (git-generic strategy)", async () => {
    vi.spyOn(git, 'push').mockRejectedValue(new Error('boom: transport'));
    const plane = new IsomorphicDataPlane({
      auth,
      dir: '/w',
      rethrowNonRejectPush: true,
      concurrencyPolicy: 'fail-safe',
    });
    await expect(plane.push('main')).rejects.toThrow(/boom: transport/);
  });
});

// ═══════════════════════════ onAuth strategy ═══════════════════════════

describe('onAuth anonymous fallback', () => {
  it('default: a throwing https() propagates through onAuth', async () => {
    let captured: (() => unknown) | undefined;
    vi.spyOn(git, 'clone').mockImplementation(async (a: unknown) => {
      captured = (a as { onAuth: () => unknown }).onAuth;
      return undefined as never;
    });
    const throwing: GitAuth = {
      token: () => { throw new Error('unset'); },
      webhookSecret: () => { throw new Error('unset'); },
      https: () => { throw new Error('unset'); },
    };
    const plane = new IsomorphicDataPlane({ auth: throwing, dir: '/w' });
    await plane.clone('https://x.test/r.git');
    expect(() => captured?.()).toThrow('unset');
  });

  it('anonymousAuthFallback: a throwing https() yields undefined', async () => {
    let captured: (() => unknown) | undefined;
    vi.spyOn(git, 'clone').mockImplementation(async (a: unknown) => {
      captured = (a as { onAuth: () => unknown }).onAuth;
      return undefined as never;
    });
    const throwing: GitAuth = {
      token: () => { throw new Error('unset'); },
      webhookSecret: () => { throw new Error('unset'); },
      https: () => { throw new Error('unset'); },
    };
    const plane = new IsomorphicDataPlane({ auth: throwing, dir: '/w', anonymousAuthFallback: true });
    await plane.clone('https://x.test/r.git');
    expect(captured?.()).toBeUndefined();
  });
});

// ═══════════════════════════ normalizeRepoPath ═══════════════════════════

describe('normalizeRepoPath (traversal guard)', () => {
  it('normalizes, and rejects .. escapes / empty / root', () => {
    expect(normalizeRepoPath('/docs/./post.md')).toBe('docs/post.md');
    expect(normalizeRepoPath('data\\2026\\a.yaml')).toBe('data/2026/a.yaml');
    expect(() => normalizeRepoPath('../secret')).toThrow(/escape/);
    expect(() => normalizeRepoPath('')).toThrow(TypeError);
    expect(() => normalizeRepoPath('/')).toThrow(/repo root/);
  });
});
