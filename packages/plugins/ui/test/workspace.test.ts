import { mkdtempSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createProject, DuplicateProjectError } from '../src/workspace/create-project.js';
import { readRegistry } from '../src/workspace/read-registry.js';
import {
  resolveWorkspace,
  WorkspaceResolutionError,
} from '../src/workspace/resolve-workspace.js';
import { renderProjectList } from '../src/render/render-dashboard.js';

const fixtures = join(fileURLToPath(new URL('../fixtures', import.meta.url)));

describe('workspace resolution + registry read', () => {
  it('resolves + reads the fixture workspace', () => {
    const ws = resolveWorkspace(join(fixtures, 'ever-workspace'));
    const model = readRegistry(ws);
    expect(model.config.team).toBe('acme');
    expect(model.team.members.length).toBeGreaterThanOrEqual(1);
    expect(model.projects.map((p) => p.name).sort()).toEqual(['acme-careers', 'docs-site']);
    expect(model.state.files['guidance.md']).toContain('guidance');
  });

  it('throws a distinct error for a non-workspace path (FR-002)', () => {
    expect(() => resolveWorkspace(join(fixtures, 'not-a-workspace'))).toThrow(WorkspaceResolutionError);
    try {
      resolveWorkspace(join(fixtures, 'not-a-workspace'));
    } catch (e) {
      expect(e).toBeInstanceOf(WorkspaceResolutionError);
      if (e instanceof WorkspaceResolutionError) expect(e.reason).toBe('missing-ever-yml');
    }
  });

  it('renders the project list from YAML with no iframe node', () => {
    const ws = resolveWorkspace(join(fixtures, 'ever-workspace'));
    const view = renderProjectList(readRegistry(ws));
    const kinds = JSON.stringify(view.nodes);
    expect(kinds).not.toContain('iframe');
    expect(view.tier).toBe('cached');
  });
});

describe('createProject (registry-not-vault)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ever-ws-'));
    cpSync(join(fixtures, 'ever-workspace'), dir, { recursive: true });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('writes one registry entry and refuses duplicates', () => {
    const ws = resolveWorkspace(dir);
    const { entry } = createProject(ws, {
      name: 'marketing-site',
      dataRepo: { owner: 'acme', repo: 'marketing' },
    });
    expect(entry.dataRepo.host).toBe('github');
    expect(readRegistry(ws).projects.map((p) => p.name)).toContain('marketing-site');

    expect(() => createProject(ws, { name: 'marketing-site', dataRepo: { owner: 'acme', repo: 'marketing' } })).toThrow(
      DuplicateProjectError,
    );
  });
});
