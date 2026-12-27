/**
 * GitHub control-plane over Octokit (FR-003, FR-007, AC-4) — fully mocked, no network.
 *
 * `GitHubControlPlane` takes an injected Octokit, so we hand it a fake whose `rest.*` methods are
 * `vi.fn()` returning canned `{ data }`. We assert the right endpoint is called with the right
 * args and that the contract-shaped ref is returned — including `kind: 'pull-request'` (AC-4) and
 * `MissingSecret` when a webhook secret is unresolved (Edge Case).
 */
import { describe, expect, it, vi } from 'vitest';

import type { Octokit } from '@octokit/rest';

import { GitHubControlPlane, makeOctokit, parseRepoSlug } from '../src/control-plane.js';
import { MissingSecret } from '../src/errors.js';

function fakeOctokit(overrides: Record<string, unknown> = {}) {
  const pulls = { create: vi.fn().mockResolvedValue({ data: { number: 42, html_url: 'https://github.com/o/r/pull/42' } }) };
  const repos = {
    createWebhook: vi.fn().mockResolvedValue({ data: { id: 7 } }),
    createRelease: vi.fn().mockResolvedValue({ data: { id: 99, html_url: 'https://github.com/o/r/releases/99' } }),
    createForAuthenticatedUser: vi.fn().mockResolvedValue({ data: { html_url: 'https://github.com/o/new-repo' } }),
  };
  const checks = { create: vi.fn().mockResolvedValue({ data: {} }) };
  const rest = { pulls, repos, checks, ...overrides };
  return { rest } as unknown as Octokit;
}

describe('parseRepoSlug', () => {
  it('splits owner/repo', () => {
    expect(parseRepoSlug('ever-co/acme-facts')).toEqual({ owner: 'ever-co', repo: 'acme-facts' });
  });

  it('strips a trailing .git', () => {
    expect(parseRepoSlug('ever-co/acme-facts.git')).toEqual({ owner: 'ever-co', repo: 'acme-facts' });
  });

  it('trims surrounding whitespace', () => {
    expect(parseRepoSlug('  o/r  ')).toEqual({ owner: 'o', repo: 'r' });
  });

  it.each(['', 'no-slash', 'too/many/parts', '/r', 'o/'])('throws on malformed slug %j', (bad) => {
    expect(() => parseRepoSlug(bad)).toThrow(/invalid GitHub repo slug/);
  });

  it('throws a TypeError (not a bare Error) on a malformed slug', () => {
    expect(() => parseRepoSlug('')).toThrow(TypeError);
    expect(() => parseRepoSlug('no-slash')).toThrow(TypeError);
  });

  it('exposes the parsed coordinates via the control-plane getter', () => {
    const cp = new GitHubControlPlane({ repo: 'ever-co/acme-facts', octokit: fakeOctokit(), secret: () => undefined });
    expect(cp.coordinates).toEqual({ owner: 'ever-co', repo: 'acme-facts' });
  });
});

describe('control-plane input validation (well-formed API calls)', () => {
  it('openPullRequest rejects blank from/to/title before calling the API', async () => {
    const octokit = fakeOctokit();
    const cp = new GitHubControlPlane({ repo: 'o/r', octokit, secret: () => undefined });
    await expect(cp.openPullRequest({ from: '', to: 'main', title: 'T' })).rejects.toThrow(TypeError);
    await expect(cp.openPullRequest({ from: 'a', to: '  ', title: 'T' })).rejects.toThrow(/'to'/);
    await expect(cp.openPullRequest({ from: 'a', to: 'b', title: '' })).rejects.toThrow(/'title'/);
    expect(octokit.rest.pulls.create).not.toHaveBeenCalled();
  });

  it('manageWebhook rejects an empty events array before calling the API', async () => {
    const octokit = fakeOctokit();
    const cp = new GitHubControlPlane({ repo: 'o/r', octokit, secret: () => 'whsec' });
    await expect(
      cp.manageWebhook({ url: 'https://h/cb', events: [], secretEnv: 'WH' }),
    ).rejects.toThrow(/non-empty array/);
    expect(octokit.rest.repos.createWebhook).not.toHaveBeenCalled();
  });

  it('reportCheck / manageRelease / createRepo reject blank required fields', async () => {
    const octokit = fakeOctokit();
    const cp = new GitHubControlPlane({ repo: 'o/r', octokit, secret: () => undefined });
    await expect(cp.reportCheck({ ref: '', name: 'n', status: 'queued' })).rejects.toThrow(/'ref'/);
    await expect(cp.manageRelease({ tag: '' })).rejects.toThrow(/'tag'/);
    await expect(cp.createRepo({ name: '' })).rejects.toThrow(/'name'/);
  });
});

describe('makeOctokit extra options (GitHub Enterprise / custom transport)', () => {
  it('forwards extra options but the resolved token always wins for auth', () => {
    // makeOctokit constructs a real Octokit; assert it does not throw and returns a client with the
    // REST surface (we cannot read the private auth back, but baseUrl is accepted by the ctor).
    const client = makeOctokit('tok', { baseUrl: 'https://ghe.example/api/v3', userAgent: 'ever-test' });
    expect(client).toBeTruthy();
    expect(client.rest).toBeTruthy();
  });
});

describe('GitHubControlPlane.openPullRequest (FR-007, AC-4)', () => {
  it('calls pulls.create with head/base/title and returns kind: pull-request', async () => {
    const octokit = fakeOctokit();
    const cp = new GitHubControlPlane({ repo: 'o/r', octokit, secret: () => undefined });

    const ref = await cp.openPullRequest({ from: 'feat/x', to: 'main', title: 'T', body: 'B' });

    expect(octokit.rest.pulls.create).toHaveBeenCalledWith({
      owner: 'o',
      repo: 'r',
      head: 'feat/x',
      base: 'main',
      title: 'T',
      body: 'B',
    });
    // AC-4: the SAME contract method yields kind 'pull-request' on GitHub (GitLab → 'merge-request').
    expect(ref).toEqual({ id: '42', url: 'https://github.com/o/r/pull/42', kind: 'pull-request' });
  });

  it('omits body when not provided', async () => {
    const octokit = fakeOctokit();
    const cp = new GitHubControlPlane({ repo: 'o/r', octokit, secret: () => undefined });
    await cp.openPullRequest({ from: 'a', to: 'b', title: 'T' });
    const arg = (octokit.rest.pulls.create as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(arg).not.toHaveProperty('body');
  });
});

describe('GitHubControlPlane.manageWebhook (FR-020, Edge Case)', () => {
  it('resolves the signing secret by reference and creates the hook', async () => {
    const octokit = fakeOctokit();
    const secret = vi.fn((name: string) => (name === 'WH' ? 'whsec' : undefined));
    const cp = new GitHubControlPlane({ repo: 'o/r', octokit, secret });

    const ref = await cp.manageWebhook({ url: 'https://h/cb', events: ['push'], secretEnv: 'WH' });

    expect(secret).toHaveBeenCalledWith('WH');
    expect(octokit.rest.repos.createWebhook).toHaveBeenCalledWith({
      owner: 'o',
      repo: 'r',
      events: ['push'],
      config: { url: 'https://h/cb', content_type: 'json', secret: 'whsec', insecure_ssl: '0' },
    });
    expect(ref).toEqual({ id: '7' });
  });

  it('throws MissingSecret WITHOUT calling the API when the secret is unresolved', async () => {
    const octokit = fakeOctokit();
    const cp = new GitHubControlPlane({ repo: 'o/r', octokit, secret: () => undefined });

    await expect(
      cp.manageWebhook({ url: 'https://h/cb', events: ['push'], secretEnv: 'WH' }),
    ).rejects.toBeInstanceOf(MissingSecret);
    expect(octokit.rest.repos.createWebhook).not.toHaveBeenCalled();
  });
});

describe('GitHubControlPlane.reportCheck (checks)', () => {
  it('maps ref→head_sha and forwards status/conclusion', async () => {
    const octokit = fakeOctokit();
    const cp = new GitHubControlPlane({ repo: 'o/r', octokit, secret: () => undefined });
    await cp.reportCheck({ ref: 'sha123', name: 'eval', status: 'completed', conclusion: 'success' });
    expect(octokit.rest.checks.create).toHaveBeenCalledWith({
      owner: 'o',
      repo: 'r',
      name: 'eval',
      head_sha: 'sha123',
      status: 'completed',
      conclusion: 'success',
    });
  });
});

describe('GitHubControlPlane.manageRelease (releases)', () => {
  it('maps tag→tag_name, notes→body and returns id+url', async () => {
    const octokit = fakeOctokit();
    const cp = new GitHubControlPlane({ repo: 'o/r', octokit, secret: () => undefined });
    const ref = await cp.manageRelease({ tag: 'v1.0.0', name: 'One', notes: 'notes' });
    expect(octokit.rest.repos.createRelease).toHaveBeenCalledWith({
      owner: 'o',
      repo: 'r',
      tag_name: 'v1.0.0',
      name: 'One',
      body: 'notes',
    });
    expect(ref).toEqual({ id: '99', url: 'https://github.com/o/r/releases/99' });
  });
});

describe('GitHubControlPlane.createRepo (repo:create)', () => {
  it('creates under the authenticated user and returns the url', async () => {
    const octokit = fakeOctokit();
    const cp = new GitHubControlPlane({ repo: 'o/r', octokit, secret: () => undefined });
    const ref = await cp.createRepo({ name: 'new-repo', private: true });
    expect(octokit.rest.repos.createForAuthenticatedUser).toHaveBeenCalledWith({
      name: 'new-repo',
      private: true,
    });
    expect(ref).toEqual({ url: 'https://github.com/o/new-repo' });
  });
});
