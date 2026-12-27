import { describe, expect, it } from 'vitest';

import {
  registryRepoState,
  projectDataRepoAccess,
} from '../src/workspace/repo-state.js';
import type { GitStatusPort, RepoAccessPort } from '../src/workspace/repo-state.js';
import type { ResolvedWorkspace } from '../src/workspace/resolve-workspace.js';
import type { RepoPointer } from '../src/workspace/model.js';

const ws: ResolvedWorkspace = {
  root: '/ws',
  configPath: '/ws/ever.yml',
  projectsDir: '/ws/projects',
  stateDir: '/ws/.ever',
};

const pointer: RepoPointer = { host: 'github', owner: 'acme', repo: 'acme-careers' };

/** A stub git-status port — no real git, no real fs. */
const gitWith = (changes: Array<{ path: string; conflicted: boolean }>): GitStatusPort => ({
  async changes() {
    return changes;
  },
});

describe('registryRepoState (Edge Case: a dirty/conflicted registry must not look clean)', () => {
  it('reports "clean" when there are no changes', async () => {
    expect(await registryRepoState(ws, gitWith([]))).toBe('clean');
  });

  it('reports "clean" when the only changes are OUTSIDE registry files', async () => {
    // A change to a non-registry path (e.g. a stray README) does not dirty the registry.
    expect(await registryRepoState(ws, gitWith([{ path: 'README.md', conflicted: false }]))).toBe('clean');
  });

  it('reports "dirty" for an uncommitted edit to a registry file', async () => {
    expect(
      await registryRepoState(ws, gitWith([{ path: 'projects/acme-careers.yml', conflicted: false }])),
    ).toBe('dirty');
    expect(await registryRepoState(ws, gitWith([{ path: 'ever.yml', conflicted: false }]))).toBe('dirty');
    // Windows-style separators are normalised.
    expect(await registryRepoState(ws, gitWith([{ path: '.ever\\guidance.md', conflicted: false }]))).toBe('dirty');
  });

  it('reports "conflicted" (precedence over dirty) for a merge-conflicted file', async () => {
    expect(
      await registryRepoState(
        ws,
        gitWith([
          { path: 'team.yml', conflicted: true },
          { path: 'ever.yml', conflicted: false },
        ]),
      ),
    ).toBe('conflicted');
  });
});

describe('projectDataRepoAccess (Edge Case: access problem ≠ generic load failure)', () => {
  const accessReturning = (state: 'ok' | 'unauthorized' | 'missing'): RepoAccessPort => ({
    async probe() {
      return state;
    },
  });

  it('passes through ok / unauthorized / missing from the probe', async () => {
    expect((await projectDataRepoAccess(pointer, accessReturning('ok'))).access).toBe('ok');
    expect((await projectDataRepoAccess(pointer, accessReturning('unauthorized'))).access).toBe('unauthorized');
    expect((await projectDataRepoAccess(pointer, accessReturning('missing'))).access).toBe('missing');
  });

  it('returns the pointer alongside the computed access state', async () => {
    const result = await projectDataRepoAccess(pointer, accessReturning('ok'));
    expect(result.pointer).toEqual(pointer);
  });

  it('treats a transport throw as "missing" rather than propagating it as a load failure', async () => {
    const throwing: RepoAccessPort = {
      async probe() {
        throw new Error('ECONNRESET');
      },
    };
    const result = await projectDataRepoAccess(pointer, throwing);
    expect(result.access).toBe('missing'); // never throws out of this function
  });
});
