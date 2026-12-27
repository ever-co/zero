/**
 * VERIFY-LIKE-A-USER e2e for spec 048 (FR-021/FR-024, plus FR-002/FR-033 nav composition).
 *
 * Boots serve() with the DEFAULT node:http binding over the real fixtures/ever-workspace fixture
 * (creds-free, loopback only) and drives it exactly the way a user/agent would — real HTTP GETs:
 *
 *   1. GET /_ever/api/v1/pages       → the built-in pages are listed (FR-024);
 *   2. GET /_ever/api/v1/view?route=/settings → an ApiEnvelope whose `data` deep-equals the
 *      SAME internal `view('/settings')` the HTML path renders (FR-021 — one source, two surfaces);
 *   3. GET /                          → the served HTML's <main> is the nav chrome region (FR-033)
 *      followed by the BYTE-IDENTICAL page body (FR-002 — composition prepends, never mutates);
 *   4. an invalid token → 401 on BOTH the HTML and the JSON surface (FR-023).
 */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { request as httpRequest } from 'node:http';

import { afterEach, describe, expect, it } from 'vitest';

import { serve } from '../src/server/serve.js';
import type { ServedDashboard } from '../src/server/serve.js';
import type { ResolvedWorkspace } from '../src/workspace/resolve-workspace.js';
import { UI_API_PREFIX } from '../src/server/api.js';
import type { ApiEnvelope } from '../src/validate/parse-rendered-view.js';
import { projectDashboardHtml } from '../src/render/project-html.js';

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
 * A raw node:http GET with `connection: close` (no keep-alive): each test boots a fresh server that
 * may reuse a port a stopped one just released, and a pooled fetch socket to that origin would
 * ECONNRESET on reuse (same harness rationale as json-api.test.ts / serve-http.e2e.test.ts).
 */
function httpGet(url: string): Promise<{ status: number; contentType: string | null; text: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method: 'GET', headers: { connection: 'close' } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (text += chunk));
      res.on('end', () =>
        resolve({
          status: res.statusCode ?? 0,
          contentType: (res.headers['content-type'] as string | undefined) ?? null,
          text,
        }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

/** Extract the inner markup of the document's <main> element (the rendered IR region). */
function mainOf(html: string): string {
  const open = html.indexOf('<main>');
  const close = html.lastIndexOf('</main>');
  expect(open).toBeGreaterThanOrEqual(0);
  expect(close).toBeGreaterThan(open);
  return html.slice(open + '<main>'.length, close);
}

describe('048 user-verification flow — serve() over the fixture workspace, driven as a user', () => {
  let dash: ServedDashboard | undefined;
  afterEach(async () => {
    await dash?.stop();
    dash = undefined;
  });

  it('lists built-ins, mirrors view(/settings) on the JSON surface, prepends the nav to a byte-identical body, and 401s bad tokens on both surfaces', async () => {
    dash = await serve({ workspace: fixtureWorkspace() });
    const token = new URL(dash.url).searchParams.get('t')!;
    const origin = `http://127.0.0.1:${dash.port}`;
    const api = `${origin}${UI_API_PREFIX}`;

    // 1. GET /_ever/api/v1/pages → the built-in pages, in registry order (FR-024).
    const pagesRes = await httpGet(`${api}pages?t=${token}`);
    expect(pagesRes.status).toBe(200);
    expect(pagesRes.contentType).toBe('application/json; charset=utf-8');
    const pagesEnvelope = JSON.parse(pagesRes.text) as ApiEnvelope<{
      pages: Array<Record<string, unknown>>;
    }>;
    expect(pagesEnvelope.apiVersion).toBe('v1');
    expect(pagesEnvelope.data.pages.map((p) => p['id'])).toEqual(['projects', 'settings', 'project']);

    // 2. GET /_ever/api/v1/view?route=/settings → an ApiEnvelope whose data deep-equals the SAME
    //    internal view('/settings') (FR-021; JSON-wire-normalised so enums/tiers compare flat).
    const viewRes = await httpGet(`${api}view?route=${encodeURIComponent('/settings')}&t=${token}`);
    expect(viewRes.status).toBe(200);
    expect(viewRes.contentType).toBe('application/json; charset=utf-8');
    const viewEnvelope = JSON.parse(viewRes.text) as ApiEnvelope<unknown>;
    expect(viewEnvelope.apiVersion).toBe('v1');
    expect(viewEnvelope.data).toEqual(JSON.parse(JSON.stringify(dash.view('/settings'))));

    // 3. GET / → the served HTML's <main> is the nav chrome REGION followed by the BYTE-IDENTICAL
    //    page body (FR-033 prepends; FR-002's body byte-equivalence holds for nodes.slice(1)).
    const homeView = dash.view('/');
    expect(homeView.nodes[0]).toMatchObject({ kind: 'nav' }); // chrome slot at index 0
    const served = await httpGet(`${origin}/?t=${token}`);
    expect(served.status).toBe(200);
    const servedMain = mainOf(served.text);
    const navMarkup = mainOf(projectDashboardHtml({ ...homeView, nodes: [homeView.nodes[0]!] }));
    const bodyMarkup = mainOf(projectDashboardHtml({ ...homeView, nodes: homeView.nodes.slice(1) }));
    expect(navMarkup.length).toBeGreaterThan(0);
    expect(bodyMarkup.length).toBeGreaterThan(0);
    expect(servedMain).toBe(navMarkup + bodyMarkup); // nav region + byte-identical body, nothing else

    // 4. An INVALID token → 401 on BOTH surfaces (FR-023): HTML …
    expect((await httpGet(`${origin}/?t=not-the-token`)).status).toBe(401);
    // … and JSON.
    expect((await httpGet(`${api}pages?t=not-the-token`)).status).toBe(401);
    expect((await httpGet(`${api}view?route=${encodeURIComponent('/settings')}&t=not-the-token`)).status).toBe(401);
  });
});
