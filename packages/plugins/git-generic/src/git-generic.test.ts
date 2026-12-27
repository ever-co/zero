/**
 * @ever-zero/git-generic — behavioral test suite.
 *
 * Exercises the REAL exported surface of the universal Git floor:
 *   - the facts-only commit gate (Principle 1, FR-022)
 *   - deterministic `dataVersion` derivation (FR-008, NFR-007, AC-7)
 *   - the capability gate + empty-capability control-plane refusal (FR-005, AC-5)
 *   - auth-by-reference resolution with no unauthenticated fallback (FR-020, AC-11)
 *   - the universal data-plane (commit → read-back → dataVersion change) driven through
 *     a REAL isomorphic-git repo in a tmp dir (AC-3, AC-7) — no network, no host API.
 *
 * IO discipline: the only real IO is into an OS tmp dir we create and remove per test.
 * There is NO network, NO real git remote (clone/pull/push are http-bound and are covered
 * with vi.fn() fakes / stubbed transports), NO real model.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import * as nodeFs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as git from 'isomorphic-git';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createGenericProvider,
  GenericProvider,
  GENERIC_PROVIDER_ID,
  IsomorphicDataPlane,
  ReferenceGitAuth,
  EMPTY_CAPABILITIES,
  hasCapability,
  requireCapability,
  makeDataVersion,
  assertFactPath,
  isCodePath,
  normalizeRepoPath,
  isRealMergeConflict,
  DEFAULT_AUTHOR,
  DEFAULT_CONCURRENCY_POLICY,
  DEFAULT_REBASE_RETRIES,
  UnsupportedCapability,
  MissingSecret,
  FactsOnlyViolation,
  PushRejected,
} from './index.js';
import type { GitAuth } from './contract.js';

// ────────────────────────── shared fakes ──────────────────────────

/** A no-op resolved auth handle. Its https()/token() throw so an "anonymous" floor is exercised. */
const anonymousAuth: GitAuth = {
  token: () => {
    throw new MissingSecret('<unset>');
  },
  webhookSecret: () => {
    throw new MissingSecret('<unset>');
  },
  https: () => {
    throw new MissingSecret('<unset>');
  },
};

/** An http client that MUST never be called — the local data-plane ops do no network IO. */
const failingHttp = {
  request: vi.fn(async () => {
    throw new Error('network IO is forbidden in this test');
  }),
} as unknown as Parameters<typeof createGenericProvider>[0]['http'];

// ═══════════════════════════════════════════════════════════════════
// facts-only gate (Principle 1, FR-022) — the core write-path invariant
// ═══════════════════════════════════════════════════════════════════

describe('facts-only gate (FR-022, Principle 1)', () => {
  it('treats prose / records / config / state / assets as facts', () => {
    for (const p of [
      'docs/guide.md',
      'data/records.yaml',
      'data/records.yml',
      'config/site.json',
      'ever.yml',
      '.ever/state/journal.ndjson',
      'assets/logo.png',
      'schemas/post.schema.json',
      'README', // no extension → fact
      '.gitignore', // dotfile → config/fact
    ]) {
      expect(isCodePath(p)).toBe(false);
      expect(() => assertFactPath(p)).not.toThrow();
    }
  });

  it('rejects application code and generated build artifacts', () => {
    for (const p of [
      'src/index.ts',
      'a.tsx',
      'b.mts',
      'c.cts',
      'x.js',
      'y.jsx',
      'z.mjs',
      'q.cjs',
      'script.py',
      'main.go',
      'lib.rs',
      'App.java',
      'run.sh',
      'build.ps1',
      'bundle.wasm',
      'app.js.map',
    ]) {
      expect(isCodePath(p)).toBe(true);
      expect(() => assertFactPath(p)).toThrow(FactsOnlyViolation);
    }
  });

  it('matches the extension case-insensitively (a .TS file is still code)', () => {
    expect(isCodePath('Foo.TS')).toBe(true);
    expect(isCodePath('Bar.Js')).toBe(true);
    expect(() => assertFactPath('deep/nested/Baz.PY')).toThrow(FactsOnlyViolation);
  });

  it('FactsOnlyViolation carries the offending path and a clear message', () => {
    try {
      assertFactPath('src/evil.ts');
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(FactsOnlyViolation);
      expect((e as FactsOnlyViolation).path).toBe('src/evil.ts');
      expect((e as FactsOnlyViolation).name).toBe('FactsOnlyViolation');
      expect((e as Error).message).toContain('facts');
    }
  });
});

// ═══════════════════════════════════════════════════════════════════
// dataVersion derivation (FR-008, NFR-007) — determinism & invalidation
// ═══════════════════════════════════════════════════════════════════

describe('makeDataVersion (FR-008, NFR-007)', () => {
  const TREE_A = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
  const TREE_B = 'aa39a3ee5e6b4b0d3255bfef95601890afd80709';

  it('is deterministic: same tree OID → same hash across repeated calls and refs/paths', () => {
    const a1 = makeDataVersion('refs/heads/main', TREE_A);
    const a2 = makeDataVersion('refs/heads/main', TREE_A);
    expect(a1.hash).toBe(a2.hash);
    // hash depends ONLY on the tree OID, not the ref string (path/mtime independence).
    const a3 = makeDataVersion('some-other-sha', TREE_A);
    expect(a3.hash).toBe(a1.hash);
  });

  it('changes when the tree content (OID) changes → cache invalidates (AC-7)', () => {
    const a = makeDataVersion('refs/heads/main', TREE_A);
    const b = makeDataVersion('refs/heads/main', TREE_B);
    expect(b.hash).not.toBe(a.hash);
  });

  it('preserves the ref it was stamped at and emits a 64-char hex sha256 digest', () => {
    const dv = makeDataVersion('refs/heads/feature', TREE_A);
    expect(dv.ref).toBe('refs/heads/feature');
    expect(dv.hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

// ═══════════════════════════════════════════════════════════════════
// capability gate + empty-capability control-plane refusal (FR-005, AC-5)
// ═══════════════════════════════════════════════════════════════════

describe('capability gate (FR-005)', () => {
  it('EMPTY_CAPABILITIES advertises nothing', () => {
    expect(EMPTY_CAPABILITIES.size).toBe(0);
    expect(hasCapability(EMPTY_CAPABILITIES, 'pr')).toBe(false);
  });

  it('hasCapability reflects membership for a populated set', () => {
    const set = new Set<string>(['pr', 'webhooks']);
    expect(hasCapability(set, 'pr')).toBe(true);
    expect(hasCapability(set, 'releases')).toBe(false);
  });

  it('requireCapability is a no-op when the flag is present', () => {
    expect(() => requireCapability(new Set(['pr']), 'pr', 'github')).not.toThrow();
  });

  it('requireCapability throws UnsupportedCapability naming the cap + host when absent', () => {
    try {
      requireCapability(EMPTY_CAPABILITIES, 'pr', 'generic');
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(UnsupportedCapability);
      expect((e as UnsupportedCapability).capability).toBe('pr');
      expect((e as UnsupportedCapability).host).toBe('generic');
      expect((e as Error).message).toContain('generic');
    }
  });
});

// ═══════════════════════════════════════════════════════════════════
// auth by reference (FR-020, AC-11) — never an inline / unauthenticated fallback
// ═══════════════════════════════════════════════════════════════════

describe('ReferenceGitAuth (FR-020)', () => {
  it('resolves the token by NAME through the injected secret resolver', () => {
    const resolve = vi.fn((name: string) => (name === 'GIT_TOKEN' ? 'sekret' : undefined));
    const auth = new ReferenceGitAuth({ tokenEnv: 'GIT_TOKEN' }, resolve);
    expect(auth.token()).toBe('sekret');
    expect(resolve).toHaveBeenCalledWith('GIT_TOKEN');
  });

  it('is lazy: constructing the handle never touches the resolver', () => {
    const resolve = vi.fn(() => 'v');
    // eslint-disable-next-line no-new
    new ReferenceGitAuth({ tokenEnv: 'GIT_TOKEN' }, resolve);
    expect(resolve).not.toHaveBeenCalled();
  });

  it('throws MissingSecret (no fallback) when no tokenEnv name is configured', () => {
    const auth = new ReferenceGitAuth({}, () => 'ignored');
    expect(() => auth.token()).toThrow(MissingSecret);
  });

  it('throws MissingSecret when the referenced name resolves undefined or empty', () => {
    const undef = new ReferenceGitAuth({ tokenEnv: 'GIT_TOKEN' }, () => undefined);
    const empty = new ReferenceGitAuth({ tokenEnv: 'GIT_TOKEN' }, () => '');
    expect(() => undef.token()).toThrow(MissingSecret);
    expect(() => empty.token()).toThrow(MissingSecret);
  });

  it('https() uses the token as password and defaults the username to the token', () => {
    const auth = new ReferenceGitAuth({ tokenEnv: 'GIT_TOKEN' }, () => 'tok');
    expect(auth.https()).toEqual({ username: 'tok', password: 'tok' });
  });

  it('https() honors a non-secret httpsUsername when configured', () => {
    const auth = new ReferenceGitAuth(
      { tokenEnv: 'GIT_TOKEN', httpsUsername: 'oauth2' },
      () => 'tok',
    );
    expect(auth.https()).toEqual({ username: 'oauth2', password: 'tok' });
  });

  it('webhookSecret() resolves by name and throws MissingSecret when unset', () => {
    const ok = new ReferenceGitAuth({ webhookSecretEnv: 'WH' }, () => 's');
    expect(ok.webhookSecret()).toBe('s');
    const bad = new ReferenceGitAuth({}, () => 's');
    expect(() => bad.webhookSecret()).toThrow(MissingSecret);
  });
});

// ═══════════════════════════════════════════════════════════════════
// GenericProvider control-plane — capabilities = ∅ → every op refuses (AC-5)
// ═══════════════════════════════════════════════════════════════════

describe('GenericProvider control-plane refusal (AC-5, FR-005, FR-006)', () => {
  const provider = createGenericProvider(
    { dir: '/unused', fs: nodeFs, http: failingHttp },
    {},
    () => undefined,
  );

  it('has the stable id "generic" and an EMPTY capability set (FR-006)', () => {
    expect(provider.id).toBe(GENERIC_PROVIDER_ID);
    expect(GENERIC_PROVIDER_ID).toBe('generic');
    expect(provider.capabilities.size).toBe(0);
  });

  // The capability gate throws SYNCHRONOUSLY at the top of each control-plane method (the guard
  // runs before the unreachable `return Promise.reject(...)`), so the refusal surfaces as a thrown
  // error at the call site — a total refusal before any work, never a partial perform (FR-005).
  it('openPullRequest refuses with UnsupportedCapability("pr")', () => {
    expect(() => provider.openPullRequest({ from: 'a', to: 'b', title: 't' })).toThrow(
      UnsupportedCapability,
    );
    try {
      provider.openPullRequest({ from: 'a', to: 'b', title: 't' });
    } catch (e) {
      expect((e as UnsupportedCapability).capability).toBe('pr');
    }
  });

  it('manageWebhook refuses with UnsupportedCapability("webhooks")', () => {
    expect(() => provider.manageWebhook({ url: 'u', events: [], secretEnv: 'S' })).toThrow(
      UnsupportedCapability,
    );
  });

  it('reportCheck refuses with UnsupportedCapability("checks")', () => {
    expect(() => provider.reportCheck({ ref: 'r', name: 'n', status: 'queued' })).toThrow(
      UnsupportedCapability,
    );
  });

  it('manageRelease refuses with UnsupportedCapability("releases")', () => {
    expect(() => provider.manageRelease({ tag: 'v1' })).toThrow(UnsupportedCapability);
  });

  it('createRepo refuses with UnsupportedCapability("repo:create")', () => {
    expect(() => provider.createRepo({ name: 'r' })).toThrow(UnsupportedCapability);
  });

  it('verifyWebhook returns false for every payload (safe default, FR-010) — never throws', () => {
    expect(provider.verifyWebhook({ 'x-sig': 'whatever' }, new Uint8Array([1, 2, 3]))).toBe(
      false,
    );
    expect(provider.verifyWebhook({}, new Uint8Array())).toBe(false);
  });

  it('the named control-plane caps are ALL absent from the floor', () => {
    for (const cap of ['pr', 'webhooks', 'checks', 'releases', 'repo:create']) {
      expect(hasCapability(provider.capabilities, cap)).toBe(false);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════
// createGenericProvider wiring + defaultUnconfiguredBackend behavior
// ═══════════════════════════════════════════════════════════════════

describe('createGenericProvider wiring (FR-020)', () => {
  it('builds a GenericProvider that wraps a ReferenceGitAuth from the (ref, resolver)', () => {
    const provider = createGenericProvider(
      { dir: '/unused', fs: nodeFs, http: failingHttp },
      { tokenEnv: 'GIT_TOKEN' },
      (n) => (n === 'GIT_TOKEN' ? 'value' : undefined),
    );
    expect(provider).toBeInstanceOf(GenericProvider);
    expect(provider.id).toBe('generic');
  });
});

// ═══════════════════════════════════════════════════════════════════
// universal data-plane over REAL isomorphic-git in a tmp dir (AC-3, AC-7)
// commit (facts only) → read-back → dataVersion change. No network.
// ═══════════════════════════════════════════════════════════════════

describe('IsomorphicDataPlane against a real local repo (AC-3, AC-7)', () => {
  let dir: string;
  let plane: IsomorphicDataPlane;

  const author = { name: 'ever', email: 'ever@localhost' };

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'git-generic-test-'));
    await git.init({ fs: nodeFs, dir, defaultBranch: 'main' });
    plane = new IsomorphicDataPlane({
      dir,
      fs: nodeFs,
      http: failingHttp,
      auth: anonymousAuth,
    });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('commits facts, returns a sha + dataVersion, and a read-back reflects them (AC-3)', async () => {
    const result = await plane.commit({
      files: [{ path: 'docs/post.md', bytes: new TextEncoder().encode('# hello\n') }],
      message: 'add post',
      author,
    });

    expect(result.sha).toMatch(/^[0-9a-f]{40}$/);
    expect(result.dataVersion.hash).toMatch(/^[0-9a-f]{64}$/);

    // read-back: the tree now contains the committed fact
    const tree = await plane.readTree('main');
    const paths = tree.entries.map((e) => e.path);
    expect(paths).toContain('docs');

    const blob = await plane.readBlob('main', 'docs/post.md');
    expect(new TextDecoder().decode(blob.bytes)).toBe('# hello\n');
  });

  it('dataVersion is stable for an unchanged tree and CHANGES on a fact-changing commit (AC-7)', async () => {
    await plane.commit({
      files: [{ path: 'data/a.yaml', bytes: new TextEncoder().encode('x: 1\n') }],
      message: 'first',
      author,
    });
    const v1 = await plane.dataVersion('main');
    const v1again = await plane.dataVersion('main'); // re-read, no change
    expect(v1again.hash).toBe(v1.hash);

    await plane.commit({
      files: [{ path: 'data/b.yaml', bytes: new TextEncoder().encode('y: 2\n') }],
      message: 'second',
      author,
    });
    const v2 = await plane.dataVersion('main');
    expect(v2.hash).not.toBe(v1.hash); // a push of new facts invalidates the cache key
  });

  it('refuses a commit whose files include code BEFORE staging anything (FR-022)', async () => {
    await expect(
      plane.commit({
        files: [
          { path: 'docs/ok.md', bytes: new Uint8Array() },
          { path: 'src/sneaky.ts', bytes: new Uint8Array() },
        ],
        message: 'should be refused',
        author,
      }),
    ).rejects.toBeInstanceOf(FactsOnlyViolation);

    // nothing staged: the otherwise-valid fact file was NOT written/committed.
    await plane.commit({
      files: [{ path: 'seed.md', bytes: new TextEncoder().encode('seed\n') }],
      message: 'seed',
      author,
    });
    const tree = await plane.readTree('main');
    expect(tree.entries.map((e) => e.path)).not.toContain('docs');
  });

  it('supports a delete in a commit and scoped subtree reads', async () => {
    await plane.commit({
      files: [
        { path: 'keep.md', bytes: new TextEncoder().encode('keep\n') },
        { path: 'sub/drop.md', bytes: new TextEncoder().encode('drop\n') },
      ],
      message: 'two files',
      author,
    });

    // scoped read of the subtree
    const sub = await plane.readTree('main', 'sub');
    expect(sub.entries.map((e) => e.path)).toContain('sub/drop.md');

    await plane.commit({
      files: [{ path: 'sub/drop.md', delete: true }],
      message: 'drop it',
      author,
    });
    const root = await plane.readTree('main');
    expect(root.entries.map((e) => e.path)).toContain('keep.md');
    await expect(plane.readBlob('main', 'sub/drop.md')).rejects.toBeTruthy();
  });

  it('creates a branch and commits onto it (branch data-plane op)', async () => {
    await plane.commit({
      files: [{ path: 'base.md', bytes: new TextEncoder().encode('base\n') }],
      message: 'base',
      author,
    });
    await plane.branch('feature');
    const current = await git.currentBranch({ fs: nodeFs, dir, fullname: false });
    expect(current).toBe('feature');
  });

  it('commit({ branch }) targets an existing branch explicitly (checkout path)', async () => {
    // seed main, then make `feature` exist so an explicit-branch commit can check it out.
    await plane.commit({
      files: [{ path: 'base.md', bytes: new TextEncoder().encode('base\n') }],
      message: 'base',
      author,
    });
    await plane.branch('feature');

    const res = await plane.commit({
      files: [{ path: 'on-feature.md', bytes: new TextEncoder().encode('feat\n') }],
      message: 'on feature',
      author,
      branch: 'feature',
    });
    expect(res.dataVersion.ref).toBe('feature');

    const tree = await plane.readTree('feature');
    expect(tree.entries.map((e) => e.path)).toContain('on-feature.md');
  });
});

// ═══════════════════════════════════════════════════════════════════
// network-bound ops (clone/pull/push) — covered with a STUBBED http transport,
// asserting the data-plane drives the transport (no real remote).
// ═══════════════════════════════════════════════════════════════════

describe('network-bound data-plane ops use the injected http transport (no real remote)', () => {
  it('clone invokes git.clone via the injected (mocked) backend and records the remote url', async () => {
    const clone = vi.spyOn(git, 'clone').mockResolvedValue(undefined as never);
    const plane = new IsomorphicDataPlane({
      dir: '/tmp/whatever',
      fs: nodeFs,
      http: failingHttp,
      auth: anonymousAuth,
    });

    await plane.clone('https://example.test/repo.git', 'main');

    expect(clone).toHaveBeenCalledTimes(1);
    const arg = clone.mock.calls[0]?.[0] as { url: string; ref?: string; http: unknown };
    expect(arg.url).toBe('https://example.test/repo.git');
    expect(arg.ref).toBe('main');
    expect(arg.http).toBe(failingHttp);
    clone.mockRestore();
  });

  it('push surfaces a rejected ref report as an actionable PushRejected (D9), never silent', async () => {
    // isomorphic-git RESOLVES with a report on a non-fast-forward; the floor must not treat that as
    // success — it surfaces PushRejected. (Previously the report was ignored.) Pinned to 'fail-safe'
    // so this stays a precise test of "a rejected report surfaces"; the auto-rebase default's rebase
    // path is covered by its own dedicated tests below + concurrency.iso-git.test.ts.
    const push = vi.spyOn(git, 'push').mockResolvedValue({
      ok: false,
      error: 'non-fast-forward',
      refs: {},
    } as never);
    const currentBranch = vi.spyOn(git, 'currentBranch').mockResolvedValue('main' as never);
    const plane = new IsomorphicDataPlane({
      dir: '/tmp/whatever',
      fs: nodeFs,
      http: failingHttp,
      auth: anonymousAuth,
      concurrencyPolicy: 'fail-safe',
    });

    await expect(plane.push('main')).rejects.toBeInstanceOf(PushRejected);
    const err = await plane.push('main').catch((e) => e);
    expect((err as PushRejected).branch).toBe('main');

    push.mockRestore();
    currentBranch.mockRestore();
  });

  it('push forwards force:true when requested and resolves on an ok report', async () => {
    const push = vi.spyOn(git, 'push').mockResolvedValue({ ok: true, error: null, refs: {} } as never);
    const plane = new IsomorphicDataPlane({
      dir: '/tmp/whatever',
      fs: nodeFs,
      http: failingHttp,
      auth: anonymousAuth,
    });

    await expect(plane.push('main', { force: true })).resolves.toBeUndefined();
    expect((push.mock.calls[0]?.[0] as { force?: boolean }).force).toBe(true);

    // default (no opts) omits the force key
    await plane.push('main');
    expect((push.mock.calls[1]?.[0] as { force?: boolean }).force).toBeUndefined();

    push.mockRestore();
  });
});

// ═══════════════════════════════════════════════════════════════════
// concurrency policy (research.md D9, governance) — the auto-rebase default,
// bounded retries, and the conflict fallback. These pin the BRANCHING with stubbed transports so
// they run on a binary-less machine; concurrency.iso-git.test.ts proves the same end-to-end on a
// REAL bare remote.
// ═══════════════════════════════════════════════════════════════════

describe('isRealMergeConflict classifier (D9 conflict fallback bright line)', () => {
  it('is true ONLY for isomorphic-git merge-conflict codes (real same-fact conflict)', () => {
    expect(isRealMergeConflict({ code: 'MergeNotSupportedError' })).toBe(true);
    expect(isRealMergeConflict({ code: 'MergeConflictError' })).toBe(true);
  });

  it('is false for any other failure (network/auth/programming) — never swallowed as a conflict', () => {
    expect(isRealMergeConflict({ code: 'HttpError' })).toBe(false);
    expect(isRealMergeConflict(new Error('network down'))).toBe(false);
    expect(isRealMergeConflict('MergeConflictError')).toBe(false); // a bare string is not the error
    expect(isRealMergeConflict(null)).toBe(false);
    expect(isRealMergeConflict(undefined)).toBe(false);
  });
});

describe('the ratified defaults are exported', () => {
  it("DEFAULT_CONCURRENCY_POLICY is 'auto-rebase' and the retry bound is positive", () => {
    expect(DEFAULT_CONCURRENCY_POLICY).toBe('auto-rebase');
    expect(DEFAULT_REBASE_RETRIES).toBeGreaterThanOrEqual(1);
  });
});

describe("concurrencyPolicy:'fail-safe' (the legacy default, kept selectable)", () => {
  it('refuses a non-fast-forward IMMEDIATELY without fetching/merging (no rebase attempt)', async () => {
    const push = vi
      .spyOn(git, 'push')
      .mockResolvedValue({ ok: false, error: 'non-fast-forward', refs: {} } as never);
    const fetch = vi.spyOn(git, 'fetch');
    const merge = vi.spyOn(git, 'merge');
    const plane = new IsomorphicDataPlane({
      dir: '/tmp/whatever',
      fs: nodeFs,
      http: failingHttp,
      auth: anonymousAuth,
      concurrencyPolicy: 'fail-safe',
    });

    await expect(plane.push('main')).rejects.toBeInstanceOf(PushRejected);

    // fail-safe never rebases: exactly one push attempt, and fetch/merge are untouched.
    expect(push).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
    expect(merge).not.toHaveBeenCalled();

    push.mockRestore();
    fetch.mockRestore();
    merge.mockRestore();
  });
});

describe("concurrencyPolicy:'auto-rebase' (the ratified default) branching", () => {
  it('replays onto the advanced head and retries: a push that rejects-then-succeeds lands', async () => {
    // First push rejects (non-fast-forward); after the rebase, the retry push succeeds.
    const push = vi
      .spyOn(git, 'push')
      .mockResolvedValueOnce({ ok: false, error: 'non-fast-forward', refs: {} } as never)
      .mockResolvedValueOnce({ ok: true, error: null, refs: {} } as never);
    const fetch = vi.spyOn(git, 'fetch').mockResolvedValue(undefined as never);
    const resolveRef = vi.spyOn(git, 'resolveRef').mockResolvedValue('deadbeef' as never);
    const merge = vi.spyOn(git, 'merge').mockResolvedValue({ oid: 'cafe' } as never);

    const plane = new IsomorphicDataPlane({
      dir: '/tmp/whatever',
      fs: nodeFs,
      http: failingHttp,
      auth: anonymousAuth,
    }); // default: auto-rebase

    await expect(plane.push('main')).resolves.toBeUndefined();
    expect(push).toHaveBeenCalledTimes(2); // rejected once, retried once → landed
    expect(fetch).toHaveBeenCalledTimes(1); // one rebase between the two pushes
    expect(merge).toHaveBeenCalledTimes(1);
    // the merge integrated the fetched remote head (theirs) into our branch (ours), abort-on-conflict.
    const mergeArg = merge.mock.calls[0]?.[0] as { ours?: string; theirs?: string; abortOnConflict?: boolean };
    expect(mergeArg.theirs).toBe('deadbeef');
    expect(mergeArg.ours).toBe('main');
    expect(mergeArg.abortOnConflict).toBe(true);

    push.mockRestore();
    fetch.mockRestore();
    resolveRef.mockRestore();
    merge.mockRestore();
  });

  it('falls back to PushRejected (never force) when the replay hits a REAL content conflict', async () => {
    const push = vi
      .spyOn(git, 'push')
      .mockResolvedValue({ ok: false, error: 'non-fast-forward', refs: {} } as never);
    const fetch = vi.spyOn(git, 'fetch').mockResolvedValue(undefined as never);
    const resolveRef = vi.spyOn(git, 'resolveRef').mockResolvedValue('deadbeef' as never);
    // isomorphic-git throws a coded merge-conflict error on an unresolvable 3-way merge.
    const merge = vi.spyOn(git, 'merge').mockRejectedValue(
      Object.assign(new Error('CONFLICT'), { code: 'MergeNotSupportedError' }) as never,
    );

    const plane = new IsomorphicDataPlane({
      dir: '/tmp/whatever',
      fs: nodeFs,
      http: failingHttp,
      auth: anonymousAuth,
    });

    await expect(plane.push('main')).rejects.toBeInstanceOf(PushRejected);
    // a real conflict stops the loop immediately — no force push is ever issued.
    expect(push.mock.calls.every((c) => (c[0] as { force?: boolean }).force !== true)).toBe(true);
    expect(merge).toHaveBeenCalledTimes(1); // one replay attempt, then fail safe

    push.mockRestore();
    fetch.mockRestore();
    resolveRef.mockRestore();
    merge.mockRestore();
  });

  it('bounds retries: a remote that rejects on EVERY attempt surfaces PushRejected, never loops forever', async () => {
    const push = vi
      .spyOn(git, 'push')
      .mockResolvedValue({ ok: false, error: 'non-fast-forward', refs: {} } as never);
    const fetch = vi.spyOn(git, 'fetch').mockResolvedValue(undefined as never);
    const resolveRef = vi.spyOn(git, 'resolveRef').mockResolvedValue('deadbeef' as never);
    const merge = vi.spyOn(git, 'merge').mockResolvedValue({ oid: 'cafe' } as never);

    const plane = new IsomorphicDataPlane({
      dir: '/tmp/whatever',
      fs: nodeFs,
      http: failingHttp,
      auth: anonymousAuth,
      maxRebaseRetries: 3,
    });

    await expect(plane.push('main')).rejects.toBeInstanceOf(PushRejected);
    // exactly maxRebaseRetries push attempts; the rebase ran between each pair (one fewer than pushes).
    expect(push).toHaveBeenCalledTimes(3);
    expect(merge).toHaveBeenCalledTimes(2);
    expect(push.mock.calls.every((c) => (c[0] as { force?: boolean }).force !== true)).toBe(true);

    push.mockRestore();
    fetch.mockRestore();
    resolveRef.mockRestore();
    merge.mockRestore();
  });

  it('a forced push skips concurrency handling entirely (no fetch/merge)', async () => {
    const push = vi.spyOn(git, 'push').mockResolvedValue({ ok: true, error: null, refs: {} } as never);
    const fetch = vi.spyOn(git, 'fetch');
    const merge = vi.spyOn(git, 'merge');
    const plane = new IsomorphicDataPlane({
      dir: '/tmp/whatever',
      fs: nodeFs,
      http: failingHttp,
      auth: anonymousAuth,
    });

    await expect(plane.push('main', { force: true })).resolves.toBeUndefined();
    expect((push.mock.calls[0]?.[0] as { force?: boolean }).force).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    expect(merge).not.toHaveBeenCalled();

    push.mockRestore();
    fetch.mockRestore();
    merge.mockRestore();
  });
});

// ═══════════════════════════════════════════════════════════════════
// path traversal guard + configurable author (hardening, additive)
// ═══════════════════════════════════════════════════════════════════

describe('normalizeRepoPath (commit-path traversal guard)', () => {
  it('normalizes backslashes, strips leading slashes, and collapses . segments', () => {
    expect(normalizeRepoPath('/docs/./post.md')).toBe('docs/post.md');
    expect(normalizeRepoPath('data\\2026\\a.yaml')).toBe('data/2026/a.yaml');
  });

  it('rejects any path that escapes the working dir with ..', () => {
    expect(() => normalizeRepoPath('../secret')).toThrow(/escape/);
    expect(() => normalizeRepoPath('docs/../../etc/passwd')).toThrow(/escape/);
  });

  it('rejects an empty path or one resolving to the repo root', () => {
    expect(() => normalizeRepoPath('')).toThrow(TypeError);
    expect(() => normalizeRepoPath('/')).toThrow(/repo root/);
  });
});

describe('IsomorphicDataPlane commit traversal refusal + configurable author', () => {
  let dir: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'git-generic-trav-'));
    await git.init({ fs: nodeFs, dir, defaultBranch: 'main' });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses a traversing commit path BEFORE staging anything (defense in depth)', async () => {
    const plane = new IsomorphicDataPlane({ dir, fs: nodeFs, http: failingHttp, auth: anonymousAuth });
    await expect(
      plane.commit({
        files: [{ path: '../escape.md', bytes: new TextEncoder().encode('x') }],
        message: 'sneaky',
        author: { name: 'a', email: 'a@b.c' },
      }),
    ).rejects.toThrow(/escape/);

    // nothing committed: a follow-up seed commit is the first real entry.
    await plane.commit({
      files: [{ path: 'seed.md', bytes: new TextEncoder().encode('seed\n') }],
      message: 'seed',
      author: { name: 'a', email: 'a@b.c' },
    });
    const tree = await plane.readTree('main');
    expect(tree.entries.map((e) => e.path)).toEqual(['seed.md']);
  });

  it('DEFAULT_AUTHOR is exported and is the ever identity used by the merge step', () => {
    expect(DEFAULT_AUTHOR).toEqual({ name: 'ever', email: 'ever@localhost' });
    // construct with a custom author override — no throw, distinct from the default
    const plane = new IsomorphicDataPlane({
      dir,
      fs: nodeFs,
      http: failingHttp,
      auth: anonymousAuth,
      author: { name: 'bot', email: 'bot@site' },
    });
    expect(plane).toBeInstanceOf(IsomorphicDataPlane);
  });
});
