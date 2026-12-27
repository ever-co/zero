/**
 * The JSON API over the REAL node:http binding (spec 048 FR-017..FR-026, invariants I1..I5/I10;
 * T010). Boots serve() over the fixture workspace (creds-free — no PTY, no network beyond
 * loopback) and drives `GET /_ever/api/v1/{pages,view,surfaces}` with a real fetch:
 *   - every endpoint 401s without the session token EXACTLY like the HTML surface (FR-023);
 *   - every response is an `application/json; charset=utf-8` ApiEnvelope stamped `apiVersion: 'v1'`
 *     + the live `kitVersion` (FR-022);
 *   - `…/view?route=r` data deep-equals the SAME `view(r)` the HTML path embeds (FR-021 — asserted
 *     against BOTH `dash.view(r)` and the HTML page's `__ever_view` script payload);
 *   - `…/view?route=<unknown>` → a typed 404 envelope, never the project-list fall-through (FR-026);
 *   - an unknown `/_ever/api/*` path / version → a typed 404 envelope;
 *   - `…/pages` lists built-in AND contributed pages, in registry order, with plugin attribution
 *     (FR-024); `…/surfaces` carries page ids + node kinds + contributors (FR-020);
 *   - NO `Access-Control-*` header by default; the `cors.origins` exact-match opt-in echoes only an
 *     allow-listed Origin (FR-030, I10).
 */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { request as httpRequest } from 'node:http';

import { afterEach, describe, expect, it } from 'vitest';

import { serve } from '../src/server/serve.js';
import type { ServedDashboard } from '../src/server/serve.js';
import type { ResolvedWorkspace } from '../src/workspace/resolve-workspace.js';
import type { UiSurfaceContribution } from '../src/render/page-registry.js';
import { CATALOG } from '../src/render/kit/catalog.js';
import { RenderTier } from '../src/render/render-dashboard.js';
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

/** A contributed page (another plugin's) so attribution + ordering are observable (FR-024). */
const deploymentsContribution: UiSurfaceContribution = {
  plugin: '@ever-zero/deploy-node',
  pages: [
    {
      id: 'deployments',
      route: '/deployments',
      title: 'Deployments',
      nav: { group: 'Operations', label: 'Deployments', order: 1 },
      tier: 'cached',
      project: (ctx) => ({
        route: ctx.route,
        title: 'Deployments',
        tier: RenderTier.Cached,
        nodes: [
          { kind: 'heading', level: 1, text: 'Deployments' },
          {
            kind: 'table',
            columns: [{ key: 'id', label: 'Id' }],
            rows: [],
            emptyText: 'No deployments yet.',
          },
        ],
      }),
    },
  ],
};

/**
 * A raw node:http GET with `connection: close` (NO keep-alive). Each test boots a fresh server
 * that often re-walks onto the port a stopped one just released — a pooled undici/fetch socket to
 * that origin is then dead and ECONNRESETs on reuse (a harness artifact, not a server bug; same
 * rationale as serve-http.e2e.test.ts's raw-socket WS client). It also lets the CORS leg send an
 * arbitrary `Origin` header (fetch guards it).
 */
function httpGet(
  url: string,
  extraHeaders: Record<string, string> = {},
): Promise<{ status: number; contentType: string | null; cors: string | null; text: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      url,
      { method: 'GET', headers: { connection: 'close', ...extraHeaders } },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (text += chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            contentType: (res.headers['content-type'] as string | undefined) ?? null,
            cors: (res.headers['access-control-allow-origin'] as string | undefined) ?? null,
            text,
          }),
        );
      },
    );
    req.on('error', reject);
    req.end();
  });
}

/** GET returning status, headers, and parsed-JSON body (or raw text for non-JSON). */
async function getJson(url: string): Promise<{
  status: number;
  contentType: string | null;
  cors: string | null;
  body: unknown;
  text: string;
}> {
  const res = await httpGet(url);
  let body: unknown = res.text;
  if (res.contentType?.includes('application/json')) body = JSON.parse(res.text);
  return { ...res, body };
}

describe('the /_ever/api/v1 JSON surface (048 FR-017..FR-026, real node:http)', () => {
  let dash: ServedDashboard | undefined;
  afterEach(async () => {
    await dash?.stop();
    dash = undefined;
  });

  async function boot(extra: Partial<Parameters<typeof serve>[0]> = {}) {
    dash = await serve({
      workspace: fixtureWorkspace(),
      surfaceContributions: [deploymentsContribution],
      ...extra,
    });
    const token = new URL(dash.url).searchParams.get('t')!;
    const origin = `http://127.0.0.1:${dash.port}`;
    return { origin, token, api: `${origin}${UI_API_PREFIX}` };
  }

  it('sits behind the SAME session-token gate as HTML — 401 without/with a wrong token (FR-023)', async () => {
    const { api } = await boot();
    for (const path of ['pages', 'view?route=/settings', 'surfaces']) {
      const sep = path.includes('?') ? '&' : '?';
      expect((await getJson(`${api}${path}`)).status).toBe(401);
      expect((await getJson(`${api}${path}${sep}t=wrong-token`)).status).toBe(401);
    }
  });

  it('GET …/pages returns a version-stamped envelope listing built-ins THEN contributions, attributed (FR-022/FR-024)', async () => {
    const { api, token } = await boot();
    const res = await getJson(`${api}pages?t=${token}`);
    expect(res.status).toBe(200);
    expect(res.contentType).toBe('application/json; charset=utf-8');
    expect(res.cors).toBeNull(); // CORS OFF by default (FR-030, I10)
    const envelope = res.body as ApiEnvelope<{ pages: Array<Record<string, unknown>> }>;
    expect(envelope.apiVersion).toBe('v1');
    expect(envelope.kitVersion).toBe(CATALOG.version);
    const pages = envelope.data.pages;
    // Registry order: the three built-ins FIRST (FR-006), then the contribution (FR-004).
    expect(pages.map((p) => p['id'])).toEqual(['projects', 'settings', 'project', 'deployments']);
    expect(pages[0]!['plugin']).toBe('@ever-zero/plugin-ui');
    expect(pages[3]!['plugin']).toBe('@ever-zero/deploy-node');
    // The pattern route is serialisable metadata, not a live RegExp.
    expect(pages[2]!['route']).toEqual({ pattern: '^\\/projects\\/([^/]+)$' });
    expect(pages[1]!['route']).toBe('/settings');
    expect(pages[3]!['nav']).toEqual({ group: 'Operations', label: 'Deployments', order: 1 });
  });

  it('GET …/view?route=r serialises the SAME view(r) the HTML path embeds (FR-021, I2)', async () => {
    const { origin, api, token } = await boot();
    for (const route of ['/', '/settings', '/projects/acme-careers', '/deployments']) {
      const res = await getJson(`${api}view?route=${encodeURIComponent(route)}&t=${token}`);
      expect(res.status).toBe(200);
      const envelope = res.body as ApiEnvelope<unknown>;
      expect(envelope.apiVersion).toBe('v1');
      expect(envelope.kitVersion).toBe(CATALOG.version);
      // Deep-equal the SAME internal view(route) (JSON-wire-normalised so enum/tier compare flat).
      expect(envelope.data).toEqual(JSON.parse(JSON.stringify(dash!.view(route))));
      // …and the HTML surface's embedded __ever_view IR — the two surfaces never drift in DATA.
      const html = (await httpGet(`${origin}${route}?t=${token}`)).text;
      const m = /<script id="__ever_view" type="application\/json">(.*?)<\/script>/s.exec(html);
      expect(m).not.toBeNull();
      expect(envelope.data).toEqual(JSON.parse(m![1]!));
    }
  });

  it('GET …/view?route=<unknown> → a TYPED 404 envelope, never the project-list fall-through (FR-026, I4)', async () => {
    const { api, token } = await boot();
    const res = await getJson(`${api}view?route=${encodeURIComponent('/no-such-page')}&t=${token}`);
    expect(res.status).toBe(404);
    expect(res.contentType).toBe('application/json; charset=utf-8');
    const envelope = res.body as ApiEnvelope<{ error: Record<string, unknown> }>;
    expect(envelope.apiVersion).toBe('v1');
    expect(envelope.data.error['code']).toBe('unknown-route');
    expect(envelope.data.error['route']).toBe('/no-such-page');
    expect(res.text).not.toContain('acme-careers'); // no silent project-list body

    // A MISSING route parameter is a typed 400, not a crash.
    const missing = await getJson(`${api}view?t=${token}`);
    expect(missing.status).toBe(400);
    expect((missing.body as ApiEnvelope<{ error: { code: string } }>).data.error.code).toBe('missing-route');
  });

  it('an unknown /_ever/api/* path or version → a typed 404 envelope (never HTML)', async () => {
    const { origin, token } = await boot();
    for (const path of ['/_ever/api/v1/bogus', '/_ever/api/v2/pages', '/_ever/api/']) {
      const res = await getJson(`${origin}${path}?t=${token}`);
      expect(res.status).toBe(404);
      expect(res.contentType).toBe('application/json; charset=utf-8');
      const envelope = res.body as ApiEnvelope<{ error: { code: string } }>;
      expect(envelope.data.error.code).toBe('unknown-endpoint');
    }
  });

  it('GET …/surfaces lists api/kit versions, page ids, node kinds, contributors (FR-020)', async () => {
    const { api, token } = await boot();
    const res = await getJson(`${api}surfaces?t=${token}`);
    expect(res.status).toBe(200);
    const envelope = res.body as ApiEnvelope<{
      apiVersion: string;
      kitVersion: string;
      pageIds: string[];
      nodeKinds: string[];
      contributors: string[];
    }>;
    expect(envelope.data.apiVersion).toBe('v1');
    expect(envelope.data.kitVersion).toBe(CATALOG.version);
    expect(envelope.data.pageIds).toEqual(['projects', 'settings', 'project', 'deployments']);
    // Feature-detection: the five 048 surface kinds are advertised.
    for (const kind of ['nav', 'table', 'key-value', 'log-stream', 'metric']) {
      expect(envelope.data.nodeKinds).toContain(kind);
    }
    expect(envelope.data.contributors).toEqual(['@ever-zero/plugin-ui', '@ever-zero/deploy-node']);
  });

  it('CORS is OFF by default and an exact-match opt-in only (FR-030, I10)', async () => {
    // Default posture: no Access-Control-* header even when the request carries an Origin.
    const closed = await boot();
    const def = await httpGet(`${closed.api}pages?t=${closed.token}`, { origin: 'http://evil.example' });
    expect(def.status).toBe(200);
    expect(def.cors).toBeNull();
    await dash!.stop();
    dash = undefined;

    // Opt-in: only the allow-listed origin is echoed; others still get nothing.
    const open = await boot({ cors: { origins: ['https://app.example'] } });
    const allowed = await httpGet(`${open.api}pages?t=${open.token}`, { origin: 'https://app.example' });
    expect(allowed.cors).toBe('https://app.example');
    const denied = await httpGet(`${open.api}pages?t=${open.token}`, { origin: 'https://other.example' });
    expect(denied.cors).toBeNull();
  });
});
