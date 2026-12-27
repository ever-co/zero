/**
 * Universal data-plane over isomorphic-git (FR-002, FR-008, FR-009, AC-1, AC-3, AC-7) — every
 * isomorphic-git call is mocked, and the filesystem is an in-test fake (no real git, no real fs).
 *
 * We assert the data-plane's OWN logic on top of isomorphic-git:
 *   - clone/pull/push thread the by-reference HTTPS auth through onAuth;
 *   - readTree prefixes entries and stamps the dataVersion from the resolved commit oid;
 *   - commit writes facts, stages each file (add) / deletes (remove), and stamps the new sha;
 *   - dataVersion changes when the resolved oid changes (AC-7);
 *   - a rejected push surfaces as an actionable PushConflict (D9), not a silent failure.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Hoisted mock handles so the factory can reference them.
const git = vi.hoisted(() => ({
  clone: vi.fn(),
  pull: vi.fn(),
  resolveRef: vi.fn(),
  readTree: vi.fn(),
  readBlob: vi.fn(),
  branch: vi.fn(),
  add: vi.fn(),
  remove: vi.fn(),
  commit: vi.fn(),
  push: vi.fn(),
  // Auto-rebase path (research.md D9): fetch the advance + merge it; individual tests stub these.
  fetch: vi.fn(),
  merge: vi.fn(),
  // The typed error namespace the data-plane references in its push catch (PushRejectedError).
  Errors: { PushRejectedError: class PushRejectedError extends Error {} },
}));

vi.mock('isomorphic-git', () => git);
vi.mock('isomorphic-git/http/node', () => ({ default: { http: 'node-http' } }));

import { DataPlane, assertFactsOnly, isCodePath, normalizeRepoPath } from '../src/data-plane.js';
import type { GitAuth } from '../src/contract.js';
import { FactsOnlyViolation, PushConflict } from '../src/errors.js';

const auth: GitAuth = {
  token: () => 'tok',
  webhookSecret: () => 'wh',
  https: () => ({ username: 'x-access-token', password: 'tok' }),
};

/** A minimal in-memory promise-fs fake: only the methods DataPlane.commit touches. */
function fakeFs() {
  const writes: Record<string, Uint8Array> = {};
  const removed: string[] = [];
  const mkdirs: string[] = [];
  return {
    handle: {
      promises: {
        writeFile: vi.fn(async (p: string, bytes: Uint8Array) => {
          writes[p] = bytes;
        }),
        rm: vi.fn(async (p: string) => {
          removed.push(p);
        }),
        mkdir: vi.fn(async (p: string) => {
          mkdirs.push(p);
        }),
      },
    } as unknown as typeof import('node:fs'),
    writes,
    removed,
    mkdirs,
  };
}

beforeEach(() => {
  // `git.Errors` is a namespace object, not a mock fn — only reset the function members.
  for (const fn of Object.values(git)) {
    if (typeof (fn as { mockReset?: unknown }).mockReset === 'function') {
      (fn as ReturnType<typeof vi.fn>).mockReset();
    }
  }
});

function makePlane(fs = fakeFs()) {
  const plane = new DataPlane({ auth, dir: '/work/repo', fs: fs.handle, defaultBranch: 'main' });
  return { plane, fs };
}

describe('DataPlane.clone (FR-002, AC-1)', () => {
  it('clones the default branch single-branch with onAuth threading the https credential', async () => {
    const { plane } = makePlane();
    await plane.clone('https://github.com/o/r.git');
    expect(git.clone).toHaveBeenCalledTimes(1);
    const arg = git.clone.mock.calls[0]![0];
    expect(arg).toMatchObject({ url: 'https://github.com/o/r.git', ref: 'main', singleBranch: true });
    expect(arg.onAuth()).toEqual({ username: 'x-access-token', password: 'tok' });
  });

  it('checks out the requested ref when given', async () => {
    const { plane } = makePlane();
    await plane.clone('https://github.com/o/r.git', 'release');
    expect(git.clone.mock.calls[0]![0]).toMatchObject({ ref: 'release' });
  });
});

describe('DataPlane.pull (AC-3)', () => {
  it('fast-forwards the ref with the resolved auth', async () => {
    const { plane } = makePlane();
    await plane.pull('main');
    expect(git.pull).toHaveBeenCalledTimes(1);
    expect(git.pull.mock.calls[0]![0]).toMatchObject({ ref: 'main', singleBranch: true });
  });
});

describe('DataPlane.dataVersion (FR-008, AC-1/AC-7)', () => {
  it('resolves the ref to its commit oid and stamps { ref, hash }', async () => {
    const { plane } = makePlane();
    git.resolveRef.mockResolvedValue('a'.repeat(40));
    const v = await plane.dataVersion('refs/heads/main');
    expect(git.resolveRef).toHaveBeenCalledWith(expect.objectContaining({ ref: 'refs/heads/main' }));
    expect(v).toEqual({ ref: 'refs/heads/main', hash: 'a'.repeat(40) });
  });

  it('a new commit oid yields a DIFFERENT hash (cache invalidation, AC-7)', async () => {
    const { plane } = makePlane();
    git.resolveRef.mockResolvedValueOnce('a'.repeat(40));
    const before = await plane.dataVersion('main');
    git.resolveRef.mockResolvedValueOnce('b'.repeat(40));
    const after = await plane.dataVersion('main');
    expect(after.hash).not.toBe(before.hash);
  });
});

describe('DataPlane.readTree', () => {
  it('maps iso entries to { path,type,oid,mode }, prefixes path, and stamps dataVersion', async () => {
    const { plane } = makePlane();
    git.resolveRef.mockResolvedValue('c'.repeat(40));
    git.readTree.mockResolvedValue({
      tree: [
        { mode: '100644', path: 'a.md', oid: 'o1', type: 'blob' },
        { mode: '040000', path: 'sub', oid: 'o2', type: 'tree' },
      ],
    });

    const result = await plane.readTree('main', 'jobs');

    expect(git.readTree).toHaveBeenCalledWith(expect.objectContaining({ oid: 'c'.repeat(40), filepath: 'jobs' }));
    expect(result.ref).toBe('main');
    expect(result.dataVersion).toEqual({ ref: 'main', hash: 'c'.repeat(40) });
    expect(result.entries).toEqual([
      { path: 'jobs/a.md', type: 'blob', oid: 'o1', mode: '100644' },
      { path: 'jobs/sub', type: 'tree', oid: 'o2', mode: '040000' },
    ]);
  });

  it('reads the root tree (no path prefix) when path is omitted', async () => {
    const { plane } = makePlane();
    git.resolveRef.mockResolvedValue('c'.repeat(40));
    git.readTree.mockResolvedValue({ tree: [{ mode: '100644', path: 'README.md', oid: 'o', type: 'blob' }] });
    const result = await plane.readTree('main');
    expect(result.entries[0]!.path).toBe('README.md');
  });
});

describe('DataPlane.readBlob', () => {
  it('returns the blob bytes at ref/path', async () => {
    const { plane } = makePlane();
    git.resolveRef.mockResolvedValue('c'.repeat(40));
    const bytes = new TextEncoder().encode('hello');
    git.readBlob.mockResolvedValue({ blob: bytes });
    const blob = await plane.readBlob('main', 'a.md');
    expect(blob).toEqual({ path: 'a.md', bytes });
  });
});

describe('DataPlane.commit (FR-009, FR-022, AC-3)', () => {
  it('writes each fact file, stages it (add), and creates ONE commit stamping the new sha', async () => {
    const { plane, fs } = makePlane();
    git.commit.mockResolvedValue('newsha'.padEnd(40, '0'));

    const result = await plane.commit({
      files: [{ path: 'jobs/a.md', bytes: new TextEncoder().encode('fact') }],
      message: 'add fact',
      author: { name: 'ever', email: 'ever@localhost' },
    });

    // wrote into the working dir under the repo dir
    expect(fs.handle.promises.mkdir).toHaveBeenCalled();
    expect(Object.keys(fs.writes)[0]).toContain('jobs/a.md');
    // staged via git.add
    expect(git.add).toHaveBeenCalledWith(expect.objectContaining({ filepath: 'jobs/a.md' }));
    // one commit on the default branch
    expect(git.commit).toHaveBeenCalledTimes(1);
    expect(git.commit.mock.calls[0]![0]).toMatchObject({
      message: 'add fact',
      author: { name: 'ever', email: 'ever@localhost' },
      ref: 'refs/heads/main',
    });
    expect(result.sha).toBe('newsha'.padEnd(40, '0'));
    expect(result.dataVersion).toEqual({ ref: 'refs/heads/main', hash: 'newsha'.padEnd(40, '0') });
  });

  it('handles a deletion via fs.rm + git.remove (never git.add)', async () => {
    const { plane, fs } = makePlane();
    git.commit.mockResolvedValue('s'.repeat(40));
    await plane.commit({
      files: [{ path: 'jobs/old.md', delete: true }],
      message: 'drop',
      author: { name: 'a', email: 'a@b' },
    });
    expect(fs.handle.promises.rm).toHaveBeenCalled();
    expect(git.remove).toHaveBeenCalledWith(expect.objectContaining({ filepath: 'jobs/old.md' }));
    expect(git.add).not.toHaveBeenCalled();
  });

  it('commits onto an explicit branch when provided', async () => {
    const { plane } = makePlane();
    git.commit.mockResolvedValue('s'.repeat(40));
    await plane.commit({
      files: [],
      message: 'm',
      author: { name: 'a', email: 'a@b' },
      branch: 'proposal/x',
    });
    expect(git.commit.mock.calls[0]![0]).toMatchObject({ ref: 'refs/heads/proposal/x' });
  });
});

describe('DataPlane.branch', () => {
  it('branches from a resolved oid when `from` is given and checks out', async () => {
    const { plane } = makePlane();
    git.resolveRef.mockResolvedValue('base'.padEnd(40, '0'));
    await plane.branch('feat/x', 'main');
    expect(git.branch).toHaveBeenCalledWith(
      expect.objectContaining({ ref: 'feat/x', object: 'base'.padEnd(40, '0'), checkout: true }),
    );
  });

  it('branches from HEAD when `from` is omitted', async () => {
    const { plane } = makePlane();
    await plane.branch('feat/y');
    expect(git.resolveRef).not.toHaveBeenCalled();
    expect(git.branch).toHaveBeenCalledWith(expect.objectContaining({ ref: 'feat/y', checkout: true }));
  });
});

describe('DataPlane.push (D9 — PushConflict, Edge Case)', () => {
  it('pushes the default branch with onAuth on success', async () => {
    const { plane } = makePlane();
    git.push.mockResolvedValue({ ok: true });
    await expect(plane.push()).resolves.toBeUndefined();
    expect(git.push.mock.calls[0]![0]).toMatchObject({ ref: 'main', remoteRef: 'refs/heads/main' });
  });

  it("'fail-safe' surfaces a non-fast-forward rejection as PushConflict (report.ok === false)", async () => {
    // Pinned to the legacy 'fail-safe' policy: a rejected report refuses immediately (no rebase).
    const plane = new DataPlane({
      auth,
      dir: '/work/repo',
      fs: fakeFs().handle,
      defaultBranch: 'main',
      concurrencyPolicy: 'fail-safe',
    });
    git.push.mockResolvedValue({ ok: false, error: 'non-fast-forward' });
    await expect(plane.push('main')).rejects.toBeInstanceOf(PushConflict);
    expect(git.fetch).not.toHaveBeenCalled();
    expect(git.merge).not.toHaveBeenCalled();
  });

  it("'fail-safe' wraps a thrown transport error as PushConflict too", async () => {
    const plane = new DataPlane({
      auth,
      dir: '/work/repo',
      fs: fakeFs().handle,
      defaultBranch: 'main',
      concurrencyPolicy: 'fail-safe',
    });
    git.push.mockRejectedValue(new Error('network down'));
    const err = await plane.push('main').catch((e) => e);
    expect(err).toBeInstanceOf(PushConflict);
    expect((err as PushConflict).branch).toBe('main');
  });

  it("'auto-rebase' (default) replays onto the advance + retries: reject-then-ok lands", async () => {
    const { plane } = makePlane();
    git.push
      .mockResolvedValueOnce({ ok: false, error: 'non-fast-forward' })
      .mockResolvedValueOnce({ ok: true });
    git.resolveRef.mockResolvedValue('remote-head-oid');
    git.merge.mockResolvedValue({ oid: 'merged' });
    await expect(plane.push('main')).resolves.toBeUndefined();
    expect(git.push).toHaveBeenCalledTimes(2); // rejected once, retried once → landed
    expect(git.fetch).toHaveBeenCalledTimes(1);
    expect(git.merge).toHaveBeenCalledTimes(1);
    const mergeArg = git.merge.mock.calls[0]![0] as {
      ours?: string;
      theirs?: string;
      abortOnConflict?: boolean;
    };
    expect(mergeArg.theirs).toBe('remote-head-oid');
    expect(mergeArg.ours).toBe('main');
    expect(mergeArg.abortOnConflict).toBe(true);
  });

  it("'auto-rebase' falls back to PushConflict (never force) on a REAL content conflict", async () => {
    const { plane } = makePlane();
    git.push.mockResolvedValue({ ok: false, error: 'non-fast-forward' });
    git.resolveRef.mockResolvedValue('remote-head-oid');
    git.merge.mockRejectedValueOnce(
      Object.assign(new Error('CONFLICT'), { code: 'MergeNotSupportedError' }),
    );
    await expect(plane.push('main')).rejects.toBeInstanceOf(PushConflict);
    // a real conflict stops immediately; no force push is ever issued.
    expect(git.push.mock.calls.every((c) => (c[0] as { force?: boolean }).force !== true)).toBe(true);
    expect(git.merge).toHaveBeenCalledTimes(1);
  });

  it("'auto-rebase' bounds retries: a remote rejecting every attempt surfaces PushConflict", async () => {
    const plane = new DataPlane({
      auth,
      dir: '/work/repo',
      fs: fakeFs().handle,
      defaultBranch: 'main',
      maxRebaseRetries: 3,
    });
    git.push.mockResolvedValue({ ok: false, error: 'non-fast-forward' });
    git.resolveRef.mockResolvedValue('remote-head-oid');
    git.merge.mockResolvedValue({ oid: 'merged' });
    await expect(plane.push('main')).rejects.toBeInstanceOf(PushConflict);
    expect(git.push).toHaveBeenCalledTimes(3); // exactly the bound; never loops forever
    expect(git.merge).toHaveBeenCalledTimes(2);
  });

  it('forwards a force flag when opts.force is set (additive escape hatch)', async () => {
    const { plane } = makePlane();
    git.push.mockResolvedValue({ ok: true });
    await plane.push('main', { force: true });
    expect(git.push.mock.calls[0]![0]).toMatchObject({ force: true });
    // a forced push skips concurrency handling entirely.
    expect(git.fetch).not.toHaveBeenCalled();
    expect(git.merge).not.toHaveBeenCalled();
  });

  it('omits the force flag by default (current behavior)', async () => {
    const { plane } = makePlane();
    git.push.mockResolvedValue({ ok: true });
    await plane.push('main');
    expect(git.push.mock.calls[0]![0]).not.toHaveProperty('force');
  });
});

describe('DataPlane clone options (depth / singleBranch)', () => {
  it('passes a shallow depth and respects singleBranch when configured', async () => {
    const plane = new DataPlane({
      auth,
      dir: '/work/repo',
      fs: fakeFs().handle,
      defaultBranch: 'main',
      cloneDepth: 1,
      singleBranch: false,
    });
    await plane.clone('https://github.com/o/r.git');
    expect(git.clone.mock.calls[0]![0]).toMatchObject({ depth: 1, singleBranch: false });
  });

  it('defaults to a full single-branch clone (no depth key) when unset', async () => {
    const { plane } = makePlane();
    await plane.clone('https://github.com/o/r.git');
    const arg = git.clone.mock.calls[0]![0];
    expect(arg).toMatchObject({ singleBranch: true });
    expect(arg).not.toHaveProperty('depth');
  });
});

describe('normalizeRepoPath (commit-path traversal guard)', () => {
  it('normalizes backslashes and strips leading slashes + . segments', () => {
    expect(normalizeRepoPath('/jobs/./a.md')).toBe('jobs/a.md');
    expect(normalizeRepoPath('jobs\\2026\\a.md')).toBe('jobs/2026/a.md');
  });

  it('rejects a path that escapes the repo root with ..', () => {
    expect(() => normalizeRepoPath('../etc/passwd')).toThrow(/escape/);
    expect(() => normalizeRepoPath('jobs/../../secret')).toThrow(/escape/);
  });

  it('rejects an empty path or one that resolves to the root', () => {
    expect(() => normalizeRepoPath('')).toThrow(TypeError);
    expect(() => normalizeRepoPath('/')).toThrow(/repo root/);
  });

  it('commit refuses a traversing file path before writing anything', async () => {
    const { plane, fs } = makePlane();
    await expect(
      plane.commit({
        files: [{ path: '../escape.md', bytes: new Uint8Array() }],
        message: 'sneaky',
        author: { name: 'a', email: 'a@b' },
      }),
    ).rejects.toThrow(/escape/);
    expect(Object.keys(fs.writes)).toHaveLength(0);
    expect(git.add).not.toHaveBeenCalled();
  });
});

describe('facts-only commit guard (FR-022, Principle 1 — data repo = facts, never code)', () => {
  it('isCodePath flags source/build code and passes facts (content/config/schema/state)', () => {
    // code → true
    for (const p of [
      'jobs/handler.ts',
      'jobs/handler.tsx',
      'a/b/main.js',
      'a/b/main.jsx',
      'm.mjs',
      'm.cjs',
      'm.mts',
      'm.cts',
      'script.py',
      'lib.rs',
      'main.go',
      'App.java',
      'M.kt',
      'r.rb',
      'i.php',
      'x.c',
      'x.cc',
      'x.cpp',
      'x.h',
      'x.hpp',
      'P.cs',
      'V.swift',
      'run.sh',
      'run.bash',
      'run.ps1',
      'build/out.wasm',
      'build/out.js.map',
    ]) {
      expect(isCodePath(p)).toBe(true);
    }
    // facts → false (prose, records, declarative config, schemas, assets, dotfiles)
    for (const p of [
      'jobs/a.md',
      'data/records.yaml',
      'data/records.yml',
      'data/records.json',
      'schema.graphql',
      'guidance.txt',
      'assets/logo.png',
      '.gitignore',
      'no-extension',
    ]) {
      expect(isCodePath(p)).toBe(false);
    }
  });

  it('assertFactsOnly throws FactsOnlyViolation on the first code path (naming it)', () => {
    expect(() =>
      assertFactsOnly([
        { path: 'jobs/a.md', bytes: new Uint8Array() },
        { path: 'jobs/evil.ts', bytes: new Uint8Array() },
      ]),
    ).toThrow(FactsOnlyViolation);
    try {
      assertFactsOnly([{ path: 'jobs/evil.ts', bytes: new Uint8Array() }]);
      expect.unreachable('expected FactsOnlyViolation');
    } catch (e) {
      expect(e).toBeInstanceOf(FactsOnlyViolation);
      expect((e as FactsOnlyViolation).path).toBe('jobs/evil.ts');
      expect((e as FactsOnlyViolation).message).toMatch(/FACTS only/);
    }
  });

  it('assertFactsOnly accepts an all-facts (or empty) input', () => {
    expect(() =>
      assertFactsOnly([
        { path: 'jobs/a.md', bytes: new Uint8Array() },
        { path: 'config/site.yaml', bytes: new Uint8Array() },
        { path: 'old/record.json', delete: true },
      ]),
    ).not.toThrow();
    expect(() => assertFactsOnly([])).not.toThrow();
  });

  it('commit REJECTS a .ts code path and stages NOTHING (facts-only, defense in depth)', async () => {
    const { plane, fs } = makePlane();
    await expect(
      plane.commit({
        files: [{ path: 'src/handler.ts', bytes: new TextEncoder().encode('export const x = 1') }],
        message: 'sneak code into the data repo',
        author: { name: 'a', email: 'a@b' },
      }),
    ).rejects.toBeInstanceOf(FactsOnlyViolation);
    // Total refusal: nothing written, nothing staged, no commit.
    expect(Object.keys(fs.writes)).toHaveLength(0);
    expect(git.add).not.toHaveBeenCalled();
    expect(git.commit).not.toHaveBeenCalled();
  });

  it('commit REJECTS a .js code path even when mixed AFTER valid facts (whole input refused)', async () => {
    const { plane, fs } = makePlane();
    await expect(
      plane.commit({
        files: [
          { path: 'jobs/a.md', bytes: new TextEncoder().encode('fact') },
          { path: 'jobs/sneaky.js', bytes: new TextEncoder().encode('alert(1)') },
        ],
        message: 'one good, one bad',
        author: { name: 'a', email: 'a@b' },
      }),
    ).rejects.toThrow(/FACTS only/);
    // The preceding fact must NOT have been written/staged either — refusal is atomic.
    expect(Object.keys(fs.writes)).toHaveLength(0);
    expect(git.add).not.toHaveBeenCalled();
    expect(git.commit).not.toHaveBeenCalled();
  });

  it('commit ALLOWS a fact (.md) path through the guard and commits it', async () => {
    const { plane, fs } = makePlane();
    git.commit.mockResolvedValue('f'.repeat(40));
    const result = await plane.commit({
      files: [{ path: 'jobs/a.md', bytes: new TextEncoder().encode('fact') }],
      message: 'add fact',
      author: { name: 'ever', email: 'ever@localhost' },
    });
    expect(Object.keys(fs.writes)[0]).toContain('jobs/a.md');
    expect(git.add).toHaveBeenCalledWith(expect.objectContaining({ filepath: 'jobs/a.md' }));
    expect(git.commit).toHaveBeenCalledTimes(1);
    expect(result.sha).toBe('f'.repeat(40));
  });
});
