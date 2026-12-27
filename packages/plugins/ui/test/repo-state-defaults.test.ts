/**
 * The SHIPPABLE default repo-state ports (019-ui-plugin, FR-021/FR-024, T041).
 *
 * `repo-state.ts` defines the injectable ports; `repo-state-defaults.ts` ships the dependency-free
 * DEFAULTS the plan names (`octokitRepoAccessPort` fetch-based, `gitStatusPortFromCli` over the git CLI).
 * These prove the concrete bindings map exactly as documented AND that they drive the higher-level
 * `projectDataRepoAccess` / `registryRepoState` correctly — so the badge + registry-state work out of
 * the box (no isomorphic-git / Octokit dep, no live network — a stubbed fetch + parsed porcelain).
 */
import { describe, expect, it } from 'vitest';

import {
  octokitRepoAccessPort,
  gitStatusPortFromCli,
  parsePorcelainV1,
  accessFromStatus,
} from '../src/workspace/repo-state-defaults.js';
import { projectDataRepoAccess, registryRepoState } from '../src/workspace/repo-state.js';
import type { ResolvedWorkspace } from '../src/workspace/resolve-workspace.js';
import type { RepoPointer } from '../src/workspace/model.js';

const pointer: RepoPointer = { host: 'github', owner: 'acme', repo: 'acme-careers' };

/** A stub `fetch` that returns a fixed status and records the URL + headers it was called with. */
function stubFetch(status: number): {
  fetchImpl: typeof fetch;
  calls: Array<{ url: string; headers: Record<string, string> }>;
} {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
    });
    return new Response(null, { status });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe('accessFromStatus — the documented HTTP→access mapping (repo-state.ts:29 contract)', () => {
  it('maps 200→ok, 401/403→unauthorized, 404 & anything-else→missing', () => {
    expect(accessFromStatus(200)).toBe('ok');
    expect(accessFromStatus(401)).toBe('unauthorized');
    expect(accessFromStatus(403)).toBe('unauthorized');
    expect(accessFromStatus(404)).toBe('missing');
    expect(accessFromStatus(500)).toBe('missing'); // best-effort: an odd status reads as missing
  });
});

describe('octokitRepoAccessPort — the fetch-based default RepoAccessPort (FR-024)', () => {
  it('a 200 resolves to ok and probes the exact GET /repos/{owner}/{repo} URL', async () => {
    const { fetchImpl, calls } = stubFetch(200);
    const port = octokitRepoAccessPort({ fetchImpl });
    expect(await port.probe(pointer)).toBe('ok');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.github.com/repos/acme/acme-careers');
  });

  it('a 401 and a 403 both resolve to unauthorized (token present but not permitted)', async () => {
    for (const status of [401, 403]) {
      const { fetchImpl } = stubFetch(status);
      expect(await octokitRepoAccessPort({ fetchImpl }).probe(pointer)).toBe('unauthorized');
    }
  });

  it('a 404 resolves to missing (the repo is not reachable with this identity)', async () => {
    const { fetchImpl } = stubFetch(404);
    expect(await octokitRepoAccessPort({ fetchImpl }).probe(pointer)).toBe('missing');
  });

  it('a token is sent as a Bearer authorization header; absent → an anonymous probe (no auth header)', async () => {
    const withToken = stubFetch(200);
    await octokitRepoAccessPort({ fetchImpl: withToken.fetchImpl, token: 'ghp_secret' }).probe(pointer);
    expect(withToken.calls[0]!.headers.authorization).toBe('Bearer ghp_secret');

    const anon = stubFetch(200);
    await octokitRepoAccessPort({ fetchImpl: anon.fetchImpl, token: '' }).probe(pointer);
    expect(anon.calls[0]!.headers.authorization).toBeUndefined();
  });

  it('a non-github host is out of scope for this default → ok (a host wires its own port), no fetch', async () => {
    const { fetchImpl, calls } = stubFetch(500);
    const gitlab: RepoPointer = { host: 'gitlab', owner: 'acme', repo: 'x' };
    expect(await octokitRepoAccessPort({ fetchImpl }).probe(gitlab)).toBe('ok');
    expect(calls).toHaveLength(0); // never probed the GitHub REST API for a non-GitHub host
  });

  it('a transport error resolves to missing (never rejects — the view is never blocked)', async () => {
    const throwing = (async () => {
      throw new Error('ECONNREFUSED');
    }) as typeof fetch;
    expect(await octokitRepoAccessPort({ fetchImpl: throwing }).probe(pointer)).toBe('missing');
  });

  it('drives projectDataRepoAccess end-to-end — the default port yields the ProjectDataRepo badge (FR-021)', async () => {
    const { fetchImpl } = stubFetch(403);
    const port = octokitRepoAccessPort({ fetchImpl });
    const result = await projectDataRepoAccess(pointer, port);
    expect(result).toEqual({ pointer, access: 'unauthorized' });
  });
});

describe('parsePorcelainV1 — NUL-separated `git status --porcelain=v1 -z` parsing', () => {
  it('an empty output is a clean tree (no changes)', () => {
    expect(parsePorcelainV1('')).toEqual([]);
  });

  it('modified/added entries are parsed with their paths and are NOT conflicted', () => {
    const out = ' M ever.yml\0A  projects/new.yml\0';
    expect(parsePorcelainV1(out)).toEqual([
      { path: 'ever.yml', conflicted: false },
      { path: 'projects/new.yml', conflicted: false },
    ]);
  });

  it('an unmerged (UU/AA/DD/AU/UA/DU/UD) entry is flagged conflicted', () => {
    const out = 'UU ever.yml\0AA team.yml\0';
    const changes = parsePorcelainV1(out);
    expect(changes.every((c) => c.conflicted)).toBe(true);
    expect(changes.map((c) => c.path)).toEqual(['ever.yml', 'team.yml']);
  });

  it('a rename consumes its origin-path field (the destination is the single changed entry)', () => {
    // `R  new\0old\0` — the origin `old` must NOT be mis-read as its own change entry.
    const out = 'R  projects/new.yml\0projects/old.yml\0M  ever.yml\0';
    const changes = parsePorcelainV1(out);
    expect(changes.map((c) => c.path)).toEqual(['projects/new.yml', 'ever.yml']);
  });
});

describe('gitStatusPortFromCli — the git-CLI default GitStatusPort (FR-024), degrade-safe', () => {
  it('a non-repo / missing-git directory degrades to no changes (clean), never rejects', async () => {
    // Point at a bogus git binary so execFile errors — the port must resolve to [] (clean), not throw.
    const port = gitStatusPortFromCli({ gitPath: 'definitely-not-a-real-git-binary-xyz' });
    await expect(port.changes(process.cwd())).resolves.toEqual([]);
  });

  it('drives registryRepoState — a stub port reporting a conflict yields the `conflicted` state', async () => {
    const ws: ResolvedWorkspace = {
      root: '/ws',
      configPath: '/ws/ever.yml',
      projectsDir: '/ws/projects',
      stateDir: '/ws/.ever',
    };
    // Reuse the REAL parser to build the port's answer from a porcelain stream carrying a conflict.
    const conflictPort = {
      changes: async () => parsePorcelainV1('UU ever.yml\0'),
    };
    expect(await registryRepoState(ws, conflictPort)).toBe('conflicted');
    // A plain modification to a registry file is `dirty` (not conflicted).
    const dirtyPort = { changes: async () => parsePorcelainV1(' M ever.yml\0') };
    expect(await registryRepoState(ws, dirtyPort)).toBe('dirty');
    // A change OUTSIDE the registry (e.g. a scratch file) leaves it clean.
    const cleanPort = { changes: async () => parsePorcelainV1(' M scratch.txt\0') };
    expect(await registryRepoState(ws, cleanPort)).toBe('clean');
  });
});
