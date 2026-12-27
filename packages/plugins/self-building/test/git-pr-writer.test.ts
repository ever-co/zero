/**
 * B3 — the LIVE-GIT pull-request ManifestWriter (was the TODO(M2) seam) proven end-to-end against
 * a REAL local bare git origin (the same smart transport a hosted origin serves — no credential):
 *
 *   reviewed-pr: clone → write `.ever/routes/manifest.json` → commit on a NEW proposal branch →
 *     PUSH (the branch genuinely arrives in the origin) → the injected control-plane seam gets the
 *     branch+base+title; the in-process sink is NOT advanced (the PR is the review gate).
 *   autonomous: the BASE branch fast-forwards in the origin and the sink advances.
 *
 * Only the PR-opening call is faked (it is the @ever-zero/git-* control-plane seam by design, CON-001);
 * every git operation — clone, branch, commit, push — is the real `git` CLI.
 */

import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createGitPullRequestManifestWriter } from '../src/seams.js';
import type { ManifestSink } from '../src/seams.js';
import type { RouteManifest, RouteManifestEntry } from '../src/contracts.js';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

/**
 * Each leg spawns the REAL `git` CLI many times (clone/branch/commit/push against a bare origin), which
 * on a normally-loaded Windows dev box runs 4.5–7.7s — well over vitest's 5000ms default. Give the
 * real-`git` legs a generous ceiling so the CREDS-FREE always-run suite stays GREEN deterministically
 * (the feature logic is correct; this is CI hygiene, not a logic change). Passed as the 3rd arg to each
 * `it(...)` below.
 */
const GIT_LEG_TIMEOUT_MS = 30_000;

const dirs: string[] = [];
afterEach(async () => {
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});

/** A REAL bare origin seeded with a main branch carrying an initial manifest. */
async function makeOrigin(): Promise<string> {
  const bare = await mkdtemp(join(tmpdir(), 'ever-origin-'));
  dirs.push(bare);
  git(bare, 'init', '--quiet', '--bare', '--initial-branch=main');
  const seed = await mkdtemp(join(tmpdir(), 'ever-seed-'));
  dirs.push(seed);
  git(seed, 'clone', '--quiet', bare, '.');
  git(seed, 'config', 'user.email', 'seed@ever-zero.test');
  git(seed, 'config', 'user.name', 'Seed');
  await mkdir(join(seed, '.ever', 'routes'), { recursive: true });
  await writeFile(
    join(seed, '.ever', 'routes', 'manifest.json'),
    `${JSON.stringify({ version: '2026-06-01T00:00:00.000Z', routes: [] }, null, 2)}\n`,
    'utf8',
  );
  git(seed, 'add', '-A');
  git(seed, 'commit', '--quiet', '-m', 'seed: initial manifest');
  git(seed, 'push', '--quiet', 'origin', 'main');
  return bare;
}

const entry: RouteManifestEntry = {
  url: '/remote-react-jobs',
  intent: 'browse remote React jobs',
  groundingQuery: 'jobs tagged react AND remote',
  layout: { kind: 'list' } as RouteManifestEntry['layout'],
  origin: 'synthesis',
  status: 'active',
  indexing: 'noindex',
};
const nextManifest: RouteManifest = {
  version: '2026-06-12T00:00:00.000Z',
  routes: [entry],
} as RouteManifest;

/** A recording in-memory sink (the store half the writer advances only in autonomous mode). */
function recordingSink(): ManifestSink & { written: RouteManifest[] } {
  const written: RouteManifest[] = [];
  return {
    written,
    readManifest: async () => written.at(-1),
    writeManifest: async (m) => {
      written.push(m);
    },
  };
}

describe('B3 · createGitPullRequestManifestWriter (real git origin, injected PR seam)', () => {
  it('reviewed-pr: pushes a REAL proposal branch to the origin and opens the PR; sink NOT advanced', async () => {
    const origin = await makeOrigin();
    const sink = recordingSink();
    const opened: Array<{ branch: string; base: string; title: string }> = [];

    const writer = createGitPullRequestManifestWriter({
      repoUrl: origin,
      openPullRequest: async (input) => {
        opened.push({ branch: input.branch, base: input.base, title: input.title });
        return { url: `https://git.ever.test/pr/1`, id: 1 };
      },
    });

    const result = await writer.write(nextManifest, entry, 'reviewed-pr', sink);

    expect(result.landed).toBe('pull-request');
    expect(result.pullRequest).toBe('https://git.ever.test/pr/1');
    // The control-plane seam received the pushed branch + base.
    expect(opened).toHaveLength(1);
    expect(opened[0]!.base).toBe('main');
    expect(opened[0]!.branch).toMatch(/^ever\/proposal-/);
    expect(opened[0]!.title).toContain('/remote-react-jobs');
    // The branch GENUINELY arrived in the bare origin, carrying the manifest commit…
    const branches = git(origin, 'branch', '--list', 'ever/proposal-*');
    expect(branches).toContain(opened[0]!.branch);
    const blob = git(origin, 'show', `${opened[0]!.branch}:.ever/routes/manifest.json`);
    expect(JSON.parse(blob).routes.map((r: RouteManifestEntry) => r.url)).toContain(
      '/remote-react-jobs',
    );
    // …while MAIN still carries the OLD manifest (the PR is the review gate)…
    const mainBlob = git(origin, 'show', 'main:.ever/routes/manifest.json');
    expect(JSON.parse(mainBlob).routes).toHaveLength(0);
    // …and the in-process sink was NOT advanced.
    expect(sink.written).toHaveLength(0);
  }, GIT_LEG_TIMEOUT_MS);

  it('autonomous: fast-forwards MAIN in the origin and advances the sink', async () => {
    const origin = await makeOrigin();
    const sink = recordingSink();
    const writer = createGitPullRequestManifestWriter({
      repoUrl: origin,
      openPullRequest: async () => {
        throw new Error('autonomous mode must never open a PR');
      },
    });

    const result = await writer.write(nextManifest, entry, 'autonomous', sink);

    expect(result.landed).toBe('branch');
    // The origin's MAIN now carries the new manifest (the repo history is the audit trail).
    const blob = git(origin, 'show', 'main:.ever/routes/manifest.json');
    expect(JSON.parse(blob).routes.map((r: RouteManifestEntry) => r.url)).toContain(
      '/remote-react-jobs',
    );
    // The in-process sink advanced too.
    expect(sink.written).toHaveLength(1);
  }, GIT_LEG_TIMEOUT_MS);
});
