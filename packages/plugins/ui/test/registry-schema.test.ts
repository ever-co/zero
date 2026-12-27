import { describe, expect, it } from 'vitest';

import {
  parseProjectEntry,
  parseTeamConfig,
  parseWorkspaceConfig,
} from '../src/workspace/registry-schema.js';

describe('registry-schema', () => {
  it('parses a valid ever.yml', () => {
    const r = parseWorkspaceConfig({ team: 'acme', defaults: { renderer: 'solid', visibility: 'private' } });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.team).toBe('acme');
  });

  it('rejects a secret-looking key in ever.yml (NFR-005)', () => {
    const r = parseWorkspaceConfig({ team: 'acme', GITHUB_TOKEN: 'ghp_x' });
    expect(r.ok).toBe(false);
  });

  it('requires at least one team member', () => {
    expect(parseTeamConfig({ members: [] }).ok).toBe(false);
    expect(parseTeamConfig({ members: [{ handle: 'jane', role: 'owner' }] }).ok).toBe(true);
  });

  it('accepts the read-only `viewer` role and rejects an unknown role (RATIFIED role set)', () => {
    // Role vocabulary: owner | admin | member | viewer.
    expect(parseTeamConfig({ members: [{ handle: 'kim', role: 'viewer' }] }).ok).toBe(true);
    expect(parseTeamConfig({ members: [{ handle: 'kim', role: 'member' }] }).ok).toBe(true);
    expect(parseTeamConfig({ members: [{ handle: 'kim', role: 'superuser' }] }).ok).toBe(false);
  });

  it('enforces registry-not-vault: rejects a content field on a project entry (FR-007)', () => {
    const r = parseProjectEntry({
      name: 'acme-careers',
      dataRepo: { owner: 'acme', repo: 'acme-careers' },
      setup: {},
      content: 'this is project content and must be refused',
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.some((i) => i.path.includes('content'))).toBe(true);
  });

  it('defaults dataRepo.host to github', () => {
    const r = parseProjectEntry({
      name: 'docs-site',
      dataRepo: { owner: 'acme', repo: 'docs' },
      setup: {},
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.dataRepo.host).toBe('github');
  });
});
