/**
 * @ever-zero/git-gitlab — coverage closure.
 *
 * Drives previously-uncovered REAL code paths to genuine observable behavior (isomorphic-git +
 * gitbeaker + node:fs module-mocked, mirroring git-gitlab.test.ts so there is no network/no client):
 *   - provider.ts: the readBlob / branch / commit data-plane delegations forwarding to the plane.
 *   - data-plane.ts: the auto-rebase path where the rebase step throws a NON-merge-conflict error →
 *     mapped to the conflict Error (328-329), and the `#rawPush` re-throw of a NON-PushRejected
 *     error (356-357).
 *   - auth.ts: the `envSecrets.get` reader (reads a REAL value off process.env, and undefined when
 *     unset) — 42-45.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  igit: {
    clone: vi.fn(async () => undefined),
    pull: vi.fn(async () => undefined),
    resolveRef: vi.fn(async () => 'commitsha'),
    readCommit: vi.fn(async () => ({ commit: { tree: 'treeoid-abc' } })),
    readTree: vi.fn(async () => ({ tree: [] as unknown[] })),
    readBlob: vi.fn(async () => ({ blob: new TextEncoder().encode('# fact\n') })),
    branch: vi.fn(async () => undefined),
    checkout: vi.fn(async () => undefined),
    add: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    commit: vi.fn(async () => 'newcommitsha'),
    push: vi.fn(async () => ({ ok: true })),
    fetch: vi.fn(async () => undefined),
    merge: vi.fn(async () => ({ oid: 'mergedsha' })),
    Errors: { PushRejectedError: class PushRejectedError extends Error {} },
  },
}));

vi.mock('isomorphic-git/http/node', () => ({ default: {} }));
vi.mock('isomorphic-git', () => ({ default: h.igit }));
vi.mock('node:fs', () => {
  const promises = {
    rm: vi.fn(async () => undefined),
    mkdir: vi.fn(async () => undefined),
    writeFile: vi.fn(async () => undefined),
  };
  return { default: { promises }, promises };
});
vi.mock('@gitbeaker/rest', () => {
  function Gitlab(this: Record<string, unknown>) {
    this.MergeRequests = { create: vi.fn(async () => ({ iid: 1, id: 1, web_url: 'u' })) };
    this.ProjectHooks = { add: vi.fn(async () => ({ id: 1 })) };
    this.Commits = { editStatus: vi.fn(async () => ({})) };
  }
  return { Gitlab };
});

import type { GitAuth } from '../src/index.js';
import { envSecrets } from '../src/auth.js';
import { GitLabProvider, IsomorphicDataPlane } from '../src/index.js';

function fakeAuth(): GitAuth {
  return {
    token: () => 'tok-123',
    webhookSecret: () => 's3cr3t',
    https: () => ({ username: 'oauth2', password: 'tok-123' }),
  };
}

function makeProvider(over: Record<string, unknown> = {}) {
  return new GitLabProvider({
    auth: fakeAuth(),
    url: 'https://gitlab.com/acme/data.git',
    dir: '/tmp/ever/acme-data',
    projectId: 'acme/data',
    ...over,
  });
}

beforeEach(() => {
  for (const v of Object.values(h.igit)) if (typeof (v as { mockClear?: () => void }).mockClear === 'function') (v as { mockClear: () => void }).mockClear();
  h.igit.push.mockResolvedValue({ ok: true });
  h.igit.readBlob.mockResolvedValue({ blob: new TextEncoder().encode('# fact\n') });
});
afterEach(() => vi.restoreAllMocks());

// ── provider.ts: readBlob / branch / commit delegation ────────────────────────

describe('GitLabProvider — data-plane methods delegate to the underlying plane', () => {
  it('forwards clone / pull / readTree / readBlob / branch / commit to the isomorphic-git plane', async () => {
    const p = makeProvider();

    await p.clone('https://gitlab.com/acme/data.git', 'main');
    expect(h.igit.clone).toHaveBeenCalledTimes(1);

    await p.pull('main');
    expect(h.igit.pull).toHaveBeenCalledTimes(1);

    const tree = await p.readTree('main');
    expect(tree.ref).toBe('main');
    expect(h.igit.readTree).toHaveBeenCalled();

    const blob = await p.readBlob('main', 'docs/a.md');
    expect(new TextDecoder().decode(blob.bytes)).toBe('# fact\n');
    expect(h.igit.readBlob).toHaveBeenCalled();

    await p.branch('proposal/x');
    expect(h.igit.branch).toHaveBeenCalledTimes(1);

    const committed = await p.commit({
      files: [{ path: 'docs/a.md', bytes: new TextEncoder().encode('# fact\n') }],
      message: 'add fact',
      author: { name: 'ever', email: 'ever@localhost' },
    });
    expect(committed.sha).toBe('newcommitsha');
    expect(h.igit.commit).toHaveBeenCalled();
  });
});

// ── data-plane.ts: pull + commit branch-create recovery + delete-file path ─────

describe('IsomorphicDataPlane — pull, branch-create-on-checkout-miss, and a delete-file commit', () => {
  function plane(over: Record<string, unknown> = {}) {
    return new IsomorphicDataPlane({
      auth: fakeAuth(),
      url: 'https://gitlab.com/acme/data.git',
      dir: '/tmp/ever/acme-data',
      defaultBranch: 'main',
      ...over,
    });
  }

  it('pull forwards to git.pull with the resolved branch', async () => {
    await plane().pull('release');
    expect(h.igit.pull).toHaveBeenCalledTimes(1);
    expect((h.igit.pull.mock.calls[0]![0] as { ref?: string }).ref).toBe('release');
  });

  it('the onAuth callback handed to isomorphic-git resolves the by-reference https() credential', async () => {
    await plane().clone();
    // The data-plane passes its #onAuth callback to git.clone; isomorphic-git would invoke it at the
    // transport's auth challenge. Capture + invoke it to assert it sources the resolved credential.
    const onAuth = (h.igit.clone.mock.calls[0]![0] as { onAuth: () => unknown }).onAuth;
    expect(onAuth()).toEqual({ username: 'oauth2', password: 'tok-123' });
  });

  it('commit creates the branch from HEAD when checkout misses (the .catch recovery arm)', async () => {
    // git.checkout rejects (branch not present locally) → the data-plane falls back to git.branch.
    h.igit.checkout.mockRejectedValueOnce(new Error('NotFoundError: ref does not exist'));
    const committed = await plane().commit({
      files: [{ path: 'docs/new.md', bytes: new TextEncoder().encode('# new\n') }],
      message: 'first fact on a new branch',
      author: { name: 'ever', email: 'ever@localhost' },
      branch: 'proposal/fresh',
    });
    expect(committed.sha).toBe('newcommitsha');
    expect(h.igit.branch).toHaveBeenCalled(); // the recovery created the branch
  });

  it('commit handles a delete-file entry (the `delete in file` arm → git.remove)', async () => {
    const committed = await plane().commit({
      files: [{ path: 'docs/gone.md', delete: true }],
      message: 'remove a stale fact',
      author: { name: 'ever', email: 'ever@localhost' },
    });
    expect(committed.sha).toBe('newcommitsha');
    expect(h.igit.remove).toHaveBeenCalledWith(
      expect.objectContaining({ filepath: 'docs/gone.md' }),
    );
  });
});

// ── data-plane.ts: rebase non-conflict error + rawPush non-rejection re-throw ──

describe('IsomorphicDataPlane.push — error arms (auto-rebase + raw push)', () => {
  it('auto-rebase: a NON-merge-conflict rebase failure surfaces the conflict Error (never forced)', async () => {
    // First push rejected (non-ff); auto-rebase calls fetch which throws a transient error → the loop
    // maps it to the conflict Error (no force-push) rather than swallowing it as a real conflict.
    h.igit.push.mockResolvedValue({ ok: false, error: 'non-fast-forward' });
    h.igit.fetch.mockRejectedValue(new Error('transient blip during fetch'));
    const plane = new IsomorphicDataPlane({
      auth: fakeAuth(),
      url: 'https://gitlab.com/acme/data.git',
      dir: '/tmp/ever/acme-data',
      defaultBranch: 'main',
      concurrencyPolicy: 'auto-rebase',
      maxRebaseRetries: 3,
    });
    await expect(plane.push('main')).rejects.toThrow(/rejected/i);
    for (const call of h.igit.push.mock.calls) {
      expect((call[0] as { force?: boolean }).force).toBeUndefined();
    }
  });

  it('re-throws a NON-PushRejectedError thrown by git.push (not swallowed as a rejection)', async () => {
    // git.push throws an arbitrary (non-PushRejected) error → #rawPush re-throws it verbatim.
    h.igit.push.mockRejectedValue(new Error('boom: transport exploded'));
    const plane = new IsomorphicDataPlane({
      auth: fakeAuth(),
      url: 'https://gitlab.com/acme/data.git',
      dir: '/tmp/ever/acme-data',
      defaultBranch: 'main',
      concurrencyPolicy: 'fail-safe',
    });
    await expect(plane.push('main')).rejects.toThrow(/boom: transport exploded/);
  });
});

// ── auth.ts: envSecrets reads process.env ─────────────────────────────────────

describe('envSecrets — reads a value off process.env (and undefined when unset)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('returns the real env value for a set name and undefined for an unset one', () => {
    vi.stubEnv('EVER_GITLAB_PROBE', 'glpat-xyz');
    expect(envSecrets.get('EVER_GITLAB_PROBE')).toBe('glpat-xyz');
    expect(envSecrets.get('EVER_GITLAB_DEFINITELY_UNSET_42')).toBeUndefined();
  });
});
