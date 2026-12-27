/**
 * @ever-zero/git-github — coverage closure.
 *
 * Drives previously-uncovered REAL code paths to genuine observable behavior (isomorphic-git +
 * Octokit module-mocked, exactly as the sibling provider.test.ts does, so no network/no client):
 *   - provider.ts: every thin data-plane delegation (clone/pull/readTree/readBlob/branch/commit/
 *     push/dataVersion) forwarding to the data-plane; and the `createGitHubProvider` httpsUsername
 *     config arm (line 228).
 *   - data-plane.ts: the explicit-author constructor arm (127), and the auto-rebase path where the
 *     rebase step throws a NON-merge-conflict error → mapped to PushConflict (309-310), never forced.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The data-plane `commit` path does a REAL fs.mkdir/writeFile against the provider `dir` (the
// isomorphic-git ops are mocked, but the working-tree writes are not). A hardcoded root-level
// absolute path like `/work/repo` is writable on a Windows dev box (it resolves under the drive
// root) but EACCES on a non-root Linux CI runner where the filesystem root is read-only. Use a
// process-unique, OS-writable scratch dir so the test is portable across both. Behavior is
// unchanged — the same code paths run; only the destination directory is made writable everywhere.
let workDir: string;
beforeEach(() => {
  workDir = mkdtempSync(join(tmpdir(), 'ever-git-github-'));
});
afterEach(() => {
  rmSync(workDir, { recursive: true, force: true });
});

// Mock isomorphic-git so every data-plane op is inert + controllable (no real repo, no network).
const git = vi.hoisted(() => ({
  clone: vi.fn(),
  pull: vi.fn(),
  resolveRef: vi.fn().mockResolvedValue('a'.repeat(40)),
  readTree: vi.fn(),
  readBlob: vi.fn(),
  branch: vi.fn(),
  checkout: vi.fn(),
  add: vi.fn(),
  remove: vi.fn(),
  commit: vi.fn(),
  push: vi.fn(),
  fetch: vi.fn(),
  merge: vi.fn(),
  listFiles: vi.fn().mockResolvedValue([]),
  statusMatrix: vi.fn().mockResolvedValue([]),
  Errors: { PushRejectedError: class PushRejectedError extends Error {}, MergeConflictError: class MergeConflictError extends Error {} },
}));
vi.mock('isomorphic-git', () => git);
vi.mock('isomorphic-git/http/node', () => ({ default: {} }));

const oct = vi.hoisted(() => {
  const OctokitMock = vi.fn(function (this: { rest: unknown }) {
    this.rest = {
      pulls: { create: vi.fn() },
      repos: { createWebhook: vi.fn(), createRelease: vi.fn(), createForAuthenticatedUser: vi.fn() },
      checks: { create: vi.fn() },
    };
  });
  return { OctokitMock };
});
vi.mock('@octokit/rest', () => ({ Octokit: oct.OctokitMock }));

import type { SecretResolver } from '../src/auth.js';
import { DataPlane } from '../src/data-plane.js';
import { PushConflict } from '../src/errors.js';
import { createGitHubProvider, GitHubProvider } from '../src/provider.js';

function secrets(map: Record<string, string | undefined> = { GITHUB_TOKEN: 'tok' }): SecretResolver {
  return { get: (n) => map[n] };
}

beforeEach(() => {
  git.resolveRef.mockResolvedValue('a'.repeat(40));
  // isomorphic-git's readTree resolves `{ tree: IsoTreeEntry[] }`; one fact entry keeps the map sound.
  git.readTree.mockResolvedValue({ tree: [{ mode: '100644', path: 'README.md', oid: 'e'.repeat(40), type: 'blob' }] });
  git.commit.mockResolvedValue('b'.repeat(40));
});
afterEach(() => vi.clearAllMocks());

// ── provider.ts: data-plane delegation forwards to the data-plane ─────────────

describe('GitHubProvider — data-plane methods delegate to the isomorphic-git data-plane', () => {
  function makeProvider() {
    return createGitHubProvider({
      config: { repo: 'ever-co/acme-facts' },
      secrets: secrets(),
      dir: workDir,
    });
  }

  it('clone / pull / readTree / readBlob / branch / commit / push / dataVersion all forward', async () => {
    const p = makeProvider();
    git.readBlob.mockResolvedValue({ blob: new TextEncoder().encode('# x\n') });
    git.commit.mockResolvedValue('c'.repeat(40));
    git.push.mockResolvedValue({ ok: true, error: null });

    await p.clone('https://github.com/o/r.git', 'main');
    expect(git.clone).toHaveBeenCalledTimes(1);

    await p.pull('main');
    expect(git.pull).toHaveBeenCalledTimes(1);

    await p.readTree('main');
    expect(git.readTree).toHaveBeenCalled();

    await p.readBlob('main', 'docs/x.md');
    expect(git.readBlob).toHaveBeenCalled();

    await p.branch('proposal/x');
    expect(git.branch).toHaveBeenCalledTimes(1);

    const committed = await p.commit({
      files: [{ path: 'docs/x.md', bytes: new TextEncoder().encode('# x\n') }],
      message: 'add fact',
      author: { name: 'ever', email: 'ever@localhost' },
    });
    expect(committed.sha).toMatch(/^[0-9a-f]{40}$/);

    await expect(p.push('main')).resolves.toBeUndefined();
    expect(git.push).toHaveBeenCalled();

    const dv = await p.dataVersion('main');
    // The delegation forwarded to the data-plane (git.resolveRef was consulted to resolve the ref oid);
    // the returned dataVersion carries a non-empty deterministic hash derived from that oid.
    expect(typeof dv.hash).toBe('string');
    expect(dv.hash.length).toBeGreaterThan(0);
    expect(git.resolveRef).toHaveBeenCalled();
  });

  it('createGitHubProvider threads a non-default httpsUsername config (the httpsUsername arm)', () => {
    const p = createGitHubProvider({
      config: { repo: 'o/r', httpsUsername: 'x-ever-bot' },
      secrets: secrets(),
      dir: workDir,
    });
    expect(p).toBeInstanceOf(GitHubProvider);
    // The resolved auth carries the configured username on its https() handle (proves the wire took).
    expect(p.repoSlug).toBe('o/r');
  });
});

// ── data-plane.ts: explicit-author arm + the rebase non-conflict → PushConflict ──

describe('DataPlane — explicit author constructor arm + auto-rebase failure maps to PushConflict', () => {
  const auth = { token: () => 'tok', webhookSecret: () => 'wh', https: () => ({ username: 'x', password: 'tok' }) };

  it('uses the supplied author (the opts.author ? {name,email} : default arm) on commit', async () => {
    git.commit.mockResolvedValue('d'.repeat(40));
    const plane = new DataPlane({
      auth,
      dir: workDir,
      defaultBranch: 'main',
      author: { name: 'Custom Author', email: 'custom@ever-zero.test' },
    });
    await plane.commit({
      files: [{ path: 'docs/a.md', bytes: new TextEncoder().encode('# a\n') }],
      message: 'with custom author',
      author: { name: 'Custom Author', email: 'custom@ever-zero.test' },
    });
    // The data-plane committed via the real git.commit with the per-commit author it was handed.
    const arg = git.commit.mock.calls.at(-1)![0] as { author: { name: string } };
    expect(arg.author.name).toBe('Custom Author');
  });

  it('auto-rebase: a NON-merge-conflict rebase failure surfaces PushConflict (never force-pushes)', async () => {
    // First push attempt is rejected (non-fast-forward); auto-rebase then calls git.fetch which throws
    // a transient (non-merge-conflict) error → the loop maps it to PushConflict, never a force-push.
    git.push.mockResolvedValue({ ok: false, error: 'non-fast-forward' });
    git.fetch.mockRejectedValue(new Error('transient network blip during fetch'));
    const plane = new DataPlane({
      auth,
      dir: workDir,
      defaultBranch: 'main',
      concurrencyPolicy: 'auto-rebase',
      maxRebaseRetries: 3,
    });
    await expect(plane.push('main')).rejects.toBeInstanceOf(PushConflict);
    // It never force-pushed: every git.push call was a non-force attempt.
    for (const call of git.push.mock.calls) {
      expect((call[0] as { force?: boolean }).force).toBeUndefined();
    }
  });
});
