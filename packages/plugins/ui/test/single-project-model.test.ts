import { describe, expect, it } from 'vitest';
import { singleProjectFromDataRepo, type SingleProjectModel } from '../src/model/single-project.js';

describe('SingleProjectModel', () => {
  it('builds a model from a data-repo pointer with no workspace', () => {
    const m: SingleProjectModel = singleProjectFromDataRepo({
      name: 'jobs-site',
      dataRepo: { host: 'github', owner: 'acme', repo: 'jobs-site' },
      renderer: 'solid',
    });
    expect(m.name).toBe('jobs-site');
    expect(m.dataRepo.repo).toBe('jobs-site');
    expect(m.renderer).toBe('solid');
    expect(m.access).toBe('ok'); // optimistic default until probed
  });

  it('defaults renderer to solid and status to active when omitted', () => {
    const m = singleProjectFromDataRepo({
      name: 'plain',
      dataRepo: { host: 'github', owner: 'a', repo: 'plain' },
    });
    expect(m.renderer).toBe('solid');
    expect(m.status).toBe('active');
    expect(m.access).toBe('ok');
  });

  it('carries through optional config (deploy target, branch, visibility)', () => {
    const m = singleProjectFromDataRepo({
      name: 'cfg',
      dataRepo: { host: 'gitlab', owner: 'a', repo: 'cfg', ref: 'release' },
      renderer: 'react',
      deployTarget: 'node',
      defaultBranch: 'main',
      visibility: 'private',
    });
    expect(m.deployTarget).toBe('node');
    expect(m.defaultBranch).toBe('main');
    expect(m.visibility).toBe('private');
    expect(m.dataRepo.ref).toBe('release');
  });
});
