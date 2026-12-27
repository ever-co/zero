/**
 * The injectable `AuthorizationPort` seam (spec 048 FR-028/FR-031, NFR-006, invariants I8/I9;
 * T012). Real node:http boots over the fixture workspace (two projects: acme-careers, docs-site):
 *   - DEFAULT (no port): allow-all — every page + project visible once the session token passes
 *     (today's behaviour, unchanged);
 *   - a SCOPED port narrows the page list (`…/pages`, `…/surfaces`, the nav) AND project views on
 *     BOTH surfaces (HTML 403 + JSON 403 envelope; the project LIST body is filtered);
 *   - a port returning `null`, THROWING, or REJECTING denies with 403 (fail closed — the shipped
 *     treat-as-deny default of the FR-031 clarification);
 *   - the port runs strictly AFTER the session gate (401 still wins) and only ever NARROWS;
 *   - an ASYNC port works (the wiring awaits), and the scope is request-local — the public
 *     `dash.view()` and later requests are not leaked into.
 */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { request as httpRequest } from 'node:http';

import { afterEach, describe, expect, it } from 'vitest';

import { serve } from '../src/server/serve.js';
import type { ServedDashboard, ServeOptions } from '../src/server/serve.js';
import type { ResolvedWorkspace } from '../src/workspace/resolve-workspace.js';
import type { AuthorizationPort } from '../src/server/authorize.js';
import { UI_API_PREFIX } from '../src/server/api.js';
import type { ApiEnvelope } from '../src/validate/parse-rendered-view.js';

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

/**
 * A raw node:http GET with `connection: close` (NO keep-alive): each test boots a fresh server that
 * often re-walks onto a just-released port, and a pooled undici/fetch socket to that origin then
 * ECONNRESETs on reuse (a harness artifact — same rationale as serve-http.e2e.test.ts's raw WS).
 */
function get(url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method: 'GET', headers: { connection: 'close' } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('ServeOptions.authorizationPort (048 FR-028/FR-031, fail closed)', () => {
  let dash: ServedDashboard | undefined;
  afterEach(async () => {
    await dash?.stop();
    dash = undefined;
  });

  async function boot(extra: Partial<ServeOptions> = {}) {
    dash = await serve({ workspace: fixtureWorkspace(), ...extra });
    const token = new URL(dash.url).searchParams.get('t')!;
    const origin = `http://127.0.0.1:${dash.port}`;
    return { origin, token, api: `${origin}${UI_API_PREFIX}` };
  }

  it('DEFAULT (no port): allow-all — both projects + all pages visible (I8, today unchanged)', async () => {
    const { origin, api, token } = await boot();
    const list = await get(`${origin}/?t=${token}`);
    expect(list.status).toBe(200);
    expect(list.body).toContain('acme-careers');
    expect(list.body).toContain('docs-site');
    expect((await get(`${origin}/projects/docs-site?t=${token}`)).status).toBe(200);
    const pages = await get(`${api}pages?t=${token}`);
    expect(pages.status).toBe(200);
    expect(pages.body).toContain('"settings"');
  });

  it('a SCOPED port narrows pages + projects on BOTH surfaces (FR-028, I9)', async () => {
    const port: AuthorizationPort = {
      authorize: () => ({
        projectIds: ['acme-careers'],
        pageIds: ['projects', 'project'],
        viewer: 'tenant-a',
      }),
    };
    const { origin, api, token } = await boot({ authorizationPort: port });

    // HTML: the allowed project view renders; the out-of-scope one is 403; the scoped-out page too.
    expect((await get(`${origin}/projects/acme-careers?t=${token}`)).status).toBe(200);
    expect((await get(`${origin}/projects/docs-site?t=${token}`)).status).toBe(403);
    expect((await get(`${origin}/settings?t=${token}`)).status).toBe(403);

    // HTML: the project LIST body is filtered to the scope (and so is the nav chrome).
    const list = await get(`${origin}/?t=${token}`);
    expect(list.status).toBe(200);
    expect(list.body).toContain('acme-careers');
    expect(list.body).not.toContain('docs-site');
    expect(list.body).not.toContain('href="/settings"');

    // JSON: …/pages + …/surfaces list only the scoped pages; …/view 403s outside the scope.
    const pages = JSON.parse((await get(`${api}pages?t=${token}`)).body) as ApiEnvelope<{
      pages: Array<{ id: string }>;
    }>;
    expect(pages.data.pages.map((p) => p.id)).toEqual(['projects', 'project']);
    const surfaces = JSON.parse((await get(`${api}surfaces?t=${token}`)).body) as ApiEnvelope<{
      pageIds: string[];
    }>;
    expect(surfaces.data.pageIds).toEqual(['projects', 'project']);

    const deniedView = await get(`${api}view?route=${encodeURIComponent('/projects/docs-site')}&t=${token}`);
    expect(deniedView.status).toBe(403);
    expect((JSON.parse(deniedView.body) as ApiEnvelope<{ error: { code: string } }>).data.error.code).toBe('forbidden');
    const deniedPage = await get(`${api}view?route=${encodeURIComponent('/settings')}&t=${token}`);
    expect(deniedPage.status).toBe(403);

    // JSON: the allowed view still renders, with its list body filtered to the scope.
    const allowed = await get(`${api}view?route=${encodeURIComponent('/')}&t=${token}`);
    expect(allowed.status).toBe(200);
    expect(allowed.body).toContain('acme-careers');
    expect(allowed.body).not.toContain('docs-site');
  });

  it('the scope is REQUEST-LOCAL: dash.view() and later requests stay allow-all internally', async () => {
    const port: AuthorizationPort = { authorize: () => ({ projectIds: [], pageIds: ['projects'] }) };
    const { origin, token } = await boot({ authorizationPort: port });
    const scoped = await get(`${origin}/?t=${token}`);
    expect(scoped.body).not.toContain('acme-careers'); // deny-all project axis filters the list
    // The public IR accessor is not behind the port (it is the embedder's own trusted call) and
    // must not inherit a previous request's scope.
    const direct = dash!.view('/');
    expect(JSON.stringify(direct.nodes)).toContain('acme-careers');
  });

  it('null / throwing / rejecting ports DENY with 403, on both surfaces (FR-031, NFR-006, I9)', async () => {
    const cases: AuthorizationPort[] = [
      { authorize: () => null },
      { authorize: () => { throw new Error('identity backend down'); } },
      { authorize: () => Promise.reject(new Error('identity backend down')) },
      { authorize: async () => null },
    ];
    for (const port of cases) {
      const { origin, api, token } = await boot({ authorizationPort: port });
      const html = await get(`${origin}/?t=${token}`);
      expect(html.status).toBe(403);
      expect(html.body).toContain('403');
      const json = await get(`${api}pages?t=${token}`);
      expect(json.status).toBe(403);
      expect((JSON.parse(json.body) as ApiEnvelope<{ error: { code: string } }>).data.error.code).toBe('forbidden');
      await dash!.stop();
      dash = undefined;
    }
  });

  it('an ASYNC allow port works, and the session gate still runs FIRST (401 beats the port)', async () => {
    let portCalls = 0;
    const port: AuthorizationPort = {
      authorize: async () => {
        portCalls += 1;
        return { allowAllProjects: true, allowAllPages: true };
      },
    };
    const { origin, token } = await boot({ authorizationPort: port });
    expect((await get(`${origin}/?t=${token}`)).status).toBe(200);
    expect(portCalls).toBe(1);
    // No token → 401 from the session gate; the port never even runs (narrow-only — it can never
    // widen past access.verify).
    expect((await get(`${origin}/`)).status).toBe(401);
    expect(portCalls).toBe(1);
  });
});
