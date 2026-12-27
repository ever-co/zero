/**
 * GitHubProvider + the plugin entry (FR-001..FR-008, AC-1, AC-2, AC-4, AC-5, AC-6, AC-11).
 *
 * The provider composes the data-plane (isomorphic-git, mocked) and the control-plane (Octokit,
 * mocked at the module level so no client is really constructed and no network is touched). We
 * exercise the provider's OWN behavior: capability advertisement, control-plane gating, the
 * real-crypto verifyWebhook path, resolveRef, and the "never wired ⇒ throws, no fallback" guard.
 */
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mock isomorphic-git so the data-plane construction & resolveRef are inert.
const git = vi.hoisted(() => ({
  clone: vi.fn(),
  pull: vi.fn(),
  resolveRef: vi.fn().mockResolvedValue('f'.repeat(40)),
  readTree: vi.fn(),
  readBlob: vi.fn(),
  branch: vi.fn(),
  add: vi.fn(),
  remove: vi.fn(),
  commit: vi.fn(),
  push: vi.fn(),
}));
vi.mock('isomorphic-git', () => git);
vi.mock('isomorphic-git/http/node', () => ({ default: {} }));

// Mock Octokit so makeOctokit(token) constructs a controllable fake (no real client/network).
// Hoisted so the vi.mock factory (itself hoisted to the top) can safely reference these.
const oct = vi.hoisted(() => {
  const pulls = { create: vi.fn() };
  const repos = {
    createWebhook: vi.fn(),
    createRelease: vi.fn(),
    createForAuthenticatedUser: vi.fn(),
  };
  const checks = { create: vi.fn() };
  const OctokitMock = vi.fn(function (this: { rest: unknown }) {
    this.rest = { pulls, repos, checks };
  });
  return { pulls, repos, checks, OctokitMock };
});
const { pulls, repos, checks, OctokitMock } = oct;
vi.mock('@octokit/rest', () => ({ Octokit: oct.OctokitMock }));

import { createGitHubProvider } from '../src/provider.js';
import { configureGitHub, buildGitHubProvider } from '../src/index.js';
import type { SecretResolver } from '../src/auth.js';
import { UnsupportedCapability } from '../src/errors.js';
import { GITHUB_CAPABILITIES } from '../src/capability.js';

const WH_SECRET = 'webhook-signing-secret';

function secrets(map: Record<string, string | undefined> = { GITHUB_TOKEN: 'tok', GITHUB_WEBHOOK_SECRET: WH_SECRET }): SecretResolver {
  return { get: (n) => map[n] };
}

function makeProvider(config: Partial<{ repo: string; tokenEnv: string; webhookSecretEnv: string; defaultBranch: string }> = {}) {
  return createGitHubProvider({
    config: { repo: 'ever-co/acme-facts', ...config },
    secrets: secrets(),
    dir: '/work/repo',
  });
}

beforeEach(() => {
  // (Re)install canned responses; afterEach's clearAllMocks wipes return values too.
  pulls.create.mockResolvedValue({ data: { number: 5, html_url: 'https://gh/o/r/pull/5' } });
  repos.createWebhook.mockResolvedValue({ data: { id: 11 } });
  repos.createRelease.mockResolvedValue({ data: { id: 12, html_url: 'https://gh/o/r/rel/12' } });
  repos.createForAuthenticatedUser.mockResolvedValue({ data: { html_url: 'https://gh/o/new' } });
  checks.create.mockResolvedValue({ data: {} });
  git.resolveRef.mockResolvedValue('f'.repeat(40));
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('GitHubProvider identity & capabilities (FR-004, FR-006, AC-4)', () => {
  it('id is github and advertises the full control-plane set', () => {
    const p = makeProvider();
    expect(p.id).toBe('github');
    expect(p.capabilities).toBe(GITHUB_CAPABILITIES);
    expect(p.capabilities.has('pr')).toBe(true);
  });

  it('exposes the configured repo slug (facts only)', () => {
    expect(makeProvider({ repo: 'o/r' }).repoSlug).toBe('o/r');
  });

  it('constructs Octokit with the resolved-by-reference token (FR-020)', () => {
    makeProvider();
    expect(OctokitMock).toHaveBeenCalledWith({ auth: 'tok' });
  });
});

describe('GitHubProvider control-plane routes through Octokit (FR-003, AC-4)', () => {
  it('openPullRequest returns the contract ref with kind pull-request', async () => {
    const p = makeProvider();
    const ref = await p.openPullRequest({ from: 'b', to: 'main', title: 'T' });
    expect(pulls.create).toHaveBeenCalledTimes(1);
    expect(ref).toEqual({ id: '5', url: 'https://gh/o/r/pull/5', kind: 'pull-request' });
  });

  it('manageRelease + createRepo + reportCheck delegate to the right endpoints', async () => {
    const p = makeProvider();
    await p.reportCheck({ ref: 'sha', name: 'eval', status: 'completed', conclusion: 'success' });
    await p.manageRelease({ tag: 'v1' });
    await p.createRepo({ name: 'new' });
    expect(checks.create).toHaveBeenCalled();
    expect(repos.createRelease).toHaveBeenCalled();
    expect(repos.createForAuthenticatedUser).toHaveBeenCalled();
  });
});

describe('GitHubProvider.verifyWebhook (FR-010, AC-6) — real crypto path', () => {
  it('returns true for a correctly signed body using the by-reference webhook secret', () => {
    const p = makeProvider();
    const body = new TextEncoder().encode('{"x":1}');
    const sig = `sha256=${createHmac('sha256', WH_SECRET).update(body).digest('hex')}`;
    expect(p.verifyWebhook({ 'x-hub-signature-256': sig }, body)).toBe(true);
  });

  it('rejects a tampered body', () => {
    const p = makeProvider();
    const signed = new TextEncoder().encode('{"x":1}');
    const sig = `sha256=${createHmac('sha256', WH_SECRET).update(signed).digest('hex')}`;
    expect(p.verifyWebhook({ 'x-hub-signature-256': sig }, new TextEncoder().encode('{"x":2}'))).toBe(false);
  });
});

describe('GitHubProvider.resolveRef + data-plane delegation (AC-1)', () => {
  it('resolveRef returns the commit sha (the dataVersion hash)', async () => {
    const p = makeProvider();
    git.resolveRef.mockResolvedValue('f'.repeat(40));
    expect(await p.resolveRef('ever-co/acme-facts', 'main')).toBe('f'.repeat(40));
  });

  it('dataVersion delegates to the data-plane / isomorphic-git resolveRef', async () => {
    const p = makeProvider();
    git.resolveRef.mockResolvedValue('e'.repeat(40));
    const v = await p.dataVersion('main');
    expect(v).toEqual({ ref: 'main', hash: 'e'.repeat(40) });
  });
});

describe('GitHubProvider construction validation + new options', () => {
  it('rejects a malformed repo slug at construction (fail fast at boot, §75.3)', () => {
    expect(() => makeProvider({ repo: 'no-slash' })).toThrow(/invalid GitHub repo slug/);
  });

  it('forwards extra Octokit options (e.g. baseUrl for GitHub Enterprise)', () => {
    createGitHubProvider({
      config: { repo: 'o/r', octokit: { baseUrl: 'https://ghe.example/api/v3' } },
      secrets: secrets(),
      dir: '/work/repo',
    });
    // The token always wins for auth; baseUrl is forwarded alongside it.
    expect(OctokitMock).toHaveBeenCalledWith({ baseUrl: 'https://ghe.example/api/v3', auth: 'tok' });
  });

  it('push forwards a force flag to isomorphic-git when requested (additive escape hatch)', async () => {
    const p = makeProvider();
    git.push.mockResolvedValue({ ok: true });
    await p.push('main', { force: true });
    expect(git.push.mock.calls[0]![0]).toMatchObject({ force: true });
  });

  it('push defaults to a non-force push (current behavior, no force key)', async () => {
    const p = makeProvider();
    git.push.mockResolvedValue({ ok: true });
    await p.push('main');
    expect(git.push.mock.calls[0]![0]).not.toHaveProperty('force');
  });
});

describe('createGitHubProvider auth-by-reference (FR-020, AC-11)', () => {
  it('a missing GITHUB_TOKEN makes construction throw MissingSecret (no fallback)', () => {
    // The provider resolves the token eagerly at construction (it builds Octokit with it), so an
    // unresolvable credential fails fast with MissingSecret — never a silent unauthenticated path.
    expect(() =>
      createGitHubProvider({
        config: { repo: 'o/r' },
        secrets: { get: () => undefined }, // nothing resolves
        dir: '/work/repo',
      }),
    ).toThrow(/missing secret 'GITHUB_TOKEN'/);
  });
});

describe('plugin entry: configureGitHub / buildGitHubProvider (FR-018, §75.3)', () => {
  it('throws an actionable error when never wired — there is NO unauthenticated fallback', () => {
    // Reach a fresh module state by resetting the module registry, then re-import.
    vi.resetModules();
    return import('../src/index.js').then((mod) => {
      expect(() => mod.buildGitHubProvider()).toThrow(/not configured/);
    });
  });

  it('builds a provider once wired with config + a secrets resolver', () => {
    configureGitHub({ config: { repo: 'ever-co/acme-facts' }, secrets: secrets() });
    const provider = buildGitHubProvider();
    expect(provider.id).toBe('github');
    expect(provider.repoSlug).toBe('ever-co/acme-facts');
  });
});

describe('UnsupportedCapability is exported and is the refusal shape (FR-005)', () => {
  it('is the type control-plane methods throw on an unsupported host', () => {
    const err = new UnsupportedCapability('pr', 'generic');
    expect(err.name).toBe('UnsupportedCapability');
  });
});
