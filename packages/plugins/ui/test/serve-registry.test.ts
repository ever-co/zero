/**
 * @ever-zero/plugin-ui — the FR-002 golden guard: after the registry swap (the `view(route)` if/else is
 * gone — FR-001), `/`, `/settings`, and `/projects/<name>` resolve THROUGH the `DashboardPageRegistry`
 * and the rendered page BODY is BYTE-EQUIVALENT to the direct projector output. The FR-033
 * registry-derived nav chrome is a SEPARATE additive region (index 0), asserted independently in
 * nav-compose.test.ts — the body snapshot here EXCLUDES it, exactly as the spec scopes FR-002.
 */

import { describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { serve } from '../src/server/serve.js';
import type { ServerBinding } from '../src/server/serve.js';
import {
  renderProjectList,
  renderProjectView,
  renderSettings,
} from '../src/render/render-dashboard.js';
import type { RenderedView } from '../src/render/render-dashboard.js';
import { renderSingleProjectView } from '../src/render/render-single-project.js';
import { projectDashboardHtml } from '../src/render/project-html.js';
import { readRegistry } from '../src/workspace/read-registry.js';
import { singleProjectFromDataRepo } from '../src/model/single-project.js';
import type { ResolvedWorkspace } from '../src/workspace/resolve-workspace.js';

const FIXTURE_WORKSPACE = join(
  fileURLToPath(new URL('../fixtures', import.meta.url)),
  'ever-workspace',
);
const fixtureWorkspace = (): ResolvedWorkspace => ({
  root: FIXTURE_WORKSPACE,
  configPath: `${FIXTURE_WORKSPACE}/ever.yml`,
  projectsDir: `${FIXTURE_WORKSPACE}/projects`,
  stateDir: `${FIXTURE_WORKSPACE}/.ever`,
});
const fakeBinding: ServerBinding = {
  listen: async () => {},
  close: async () => {},
  socketBase: (port) => `ws://127.0.0.1:${port}`,
};

/** Strip the FR-033 chrome region (index 0 when it is a nav) — FR-002 covers the BODY only. */
const bodyOf = (view: RenderedView): RenderedView => ({
  ...view,
  nodes: view.nodes[0]?.kind === 'nav' ? view.nodes.slice(1) : [...view.nodes],
});

describe('serve() resolves the built-in routes through the registry (FR-001/FR-002 golden body)', () => {
  it('the / and /settings BODIES are byte-equivalent to the direct projectors', async () => {
    const dash = await serve({
      workspace: fixtureWorkspace(),
      binding: fakeBinding,
      spawner: { spawn: vi.fn() },
    });
    const model = readRegistry(fixtureWorkspace());

    for (const [route, baseline] of [
      ['/', renderProjectList(model)],
      ['/settings', renderSettings(model)],
    ] as const) {
      const served = dash.view(route);
      const body = bodyOf(served);
      // Route/title/tier pass through the registry unchanged.
      expect(body.route).toBe(baseline.route);
      expect(body.title).toBe(baseline.title);
      expect(body.tier).toBe(baseline.tier);
      // The IR body is deep-equal…
      expect(body.nodes).toEqual(baseline.nodes);
      // …and the rendered page BODY is BYTE-equivalent (the golden guard).
      expect(projectDashboardHtml(body)).toBe(projectDashboardHtml(baseline));
    }
    await dash.stop();
  });

  it('the /projects/<name> BODY is byte-equivalent to renderProjectView with the same inputs', async () => {
    const dash = await serve({
      workspace: fixtureWorkspace(),
      binding: fakeBinding,
      spawner: { spawn: vi.fn() },
    });
    const model = readRegistry(fixtureWorkspace());

    const served = dash.view('/projects/acme-careers');
    const body = bodyOf(served);
    const socketUrl = `ws://127.0.0.1:${dash.port}/console/acme-careers`;
    const baseline = renderProjectView(model, 'acme-careers', { socketUrl });
    expect(body.nodes).toEqual(baseline.nodes);
    expect(projectDashboardHtml(body)).toBe(projectDashboardHtml(baseline));
    await dash.stop();
  });

  it('an unknown project name still renders the honest not-found body (unchanged behaviour)', async () => {
    const dash = await serve({
      workspace: fixtureWorkspace(),
      binding: fakeBinding,
      spawner: { spawn: vi.fn() },
    });
    const body = bodyOf(dash.view('/projects/no-such-project'));
    expect(JSON.stringify(body.nodes)).toContain('No such project in this workspace.');
    await dash.stop();
  });

  it('the single-project view is byte-identical (no registry-visible change, no nav)', async () => {
    const model = singleProjectFromDataRepo({
      name: 'solo',
      dataRepo: { host: 'github', owner: 'a', repo: 'b' },
    });
    const dash = await serve({ model, binding: fakeBinding, spawner: { spawn: vi.fn() } });
    const served = dash.view('/');
    const baseline = renderSingleProjectView(model, {
      socketUrl: `ws://127.0.0.1:${dash.port}/console/solo`,
    });
    expect(served.nodes).toEqual(baseline.nodes); // NOTHING prepended in single mode
    expect(projectDashboardHtml(served)).toBe(projectDashboardHtml(baseline));
    await dash.stop();
  });

  it('createProject still refreshes what the registry-backed / view renders (cache preserved)', async () => {
    const { mkdtempSync, rmSync, cpSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'ever-serve-reg-'));
    cpSync(FIXTURE_WORKSPACE, dir, { recursive: true });
    try {
      const ws: ResolvedWorkspace = {
        root: dir,
        configPath: `${dir}/ever.yml`,
        projectsDir: `${dir}/projects`,
        stateDir: `${dir}/.ever`,
      };
      const dash = await serve({ workspace: ws, binding: fakeBinding, spawner: { spawn: vi.fn() } });
      expect(JSON.stringify(dash.view('/').nodes)).not.toContain('fresh-project');
      await dash.createProject({ name: 'fresh-project', dataRepo: { owner: 'acme', repo: 'fresh' } });
      expect(JSON.stringify(dash.view('/').nodes)).toContain('fresh-project');
      await dash.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
