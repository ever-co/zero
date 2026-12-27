/**
 * Ever One parity R73/R101 — the dashboard's HOSTED mode: a platform runs `0 ui` and calls its JSON
 * API server-side with ITS fixed token + per-request identity headers.
 *   - `createSessionAccess({ token })` gates on the platform's token (constant-time; a weak one is refused);
 *   - `composeAuthorizationPorts` can only NARROW (intersection), and any null/throw/reject denies;
 *   - `runUiCommand({ hosted })` over REAL node:http: no token ⇒ 401; token without the identity
 *     headers ⇒ 403 (a blank scope is denied); token + headers ⇒ exactly that project, other projects
 *     403; the token is never printed and no browser is opened.
 */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, request as httpRequest } from 'node:http';

import { afterEach, describe, expect, it } from 'vitest';

import { createSessionAccess, MIN_FIXED_TOKEN_LENGTH } from '../src/server/access.js';
import {
  ALLOW_ALL_SCOPE,
  HOSTED_PAGE_IDS,
  composeAuthorizationPorts,
  hostedAuthorizationPort,
  intersectScopes,
} from '../src/server/authorize.js';
import type { AuthorizationPort } from '../src/server/authorize.js';
import { runUiCommand } from '../src/command/ui-command.js';
import type { UiCommandResult } from '../src/command/ui-command.js';
import { UI_API_PREFIX } from '../src/server/api.js';

const FIXTURE_WORKSPACE = join(fileURLToPath(new URL('../fixtures', import.meta.url)), 'ever-workspace');
const TOKEN = 'p'.repeat(48);

function get(url: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method: 'GET', headers: { connection: 'close', ...headers } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

/** A platform port in the shape Ever One's is: one project from a header, else deny. */
const headerPort: AuthorizationPort = {
  authorize: (req) => {
    const p = req.headers['x-ever-project'];
    return typeof p === 'string' && /^[a-z0-9-]+$/.test(p) ? { projectIds: [p], allowAllPages: true, viewer: 'v1' } : null;
  },
};

describe('createSessionAccess({ token }) — the platform fixed token', () => {
  it('gates on exactly that token, in constant time', () => {
    const access = createSessionAccess({ mode: 'lan-token', token: TOKEN });
    expect(access.token).toBe(TOKEN);
    expect(access.host).toBe('0.0.0.0');
    expect(access.verify(TOKEN)).toBe(true);
    expect(access.verify('p'.repeat(47) + 'q')).toBe(false);
    expect(access.verify(undefined)).toBe(false);
  });

  it('refuses a token weaker than a minted one, a non-URL-safe one, and the ungated mode', () => {
    expect(() => createSessionAccess({ token: 'x'.repeat(MIN_FIXED_TOKEN_LENGTH - 1) })).toThrow(RangeError);
    expect(() => createSessionAccess({ token: 'x'.repeat(40) + '+/' })).toThrow(RangeError);
    expect(() => createSessionAccess({ mode: 'loopback-only', token: TOKEN })).toThrow(RangeError);
  });
});

describe('composeAuthorizationPorts — narrow-only', () => {
  const req = { url: '/x', headers: {} };

  it('intersects scopes; allow-all on an axis defers to the other port', () => {
    expect(intersectScopes(ALLOW_ALL_SCOPE, { projectIds: ['a'], allowAllPages: true })).toEqual({
      projectIds: ['a'],
      allowAllPages: true,
    });
    expect(intersectScopes({ projectIds: ['a', 'b'] }, { projectIds: ['b', 'c'], viewer: 'v' })).toEqual({
      projectIds: ['b'],
      viewer: 'v',
    });
  });

  it('every port must allow: one null denies; a throw or a rejection propagates (the caller denies)', async () => {
    const allowA: AuthorizationPort = { authorize: () => ({ projectIds: ['a'] }) };
    const deny: AuthorizationPort = { authorize: () => null };
    const boom: AuthorizationPort = {
      authorize: () => {
        throw new Error('boom');
      },
    };
    expect(await composeAuthorizationPorts(allowA, { authorize: async () => ({ projectIds: ['a', 'b'] }) }).authorize(req)).toEqual({
      projectIds: ['a'],
    });
    expect(await composeAuthorizationPorts(allowA, deny).authorize(req)).toBeNull();
    await expect(Promise.resolve().then(() => composeAuthorizationPorts(allowA, boom).authorize(req))).rejects.toThrow('boom');
    expect(composeAuthorizationPorts(undefined, allowA)).toBe(allowA);
  });
});

describe('hostedAuthorizationPort — exactly one project, project pages only (R73)', () => {
  const req = { url: '/x', headers: {} };
  it('denies all-projects, none, or several; narrows pages to the project pages', async () => {
    const wrap = (scope: unknown) => hostedAuthorizationPort({ authorize: () => scope as never });
    expect(await wrap({ allowAllProjects: true, allowAllPages: true }).authorize(req)).toBeNull();
    expect(await wrap({ allowAllPages: true }).authorize(req)).toBeNull();
    expect(await wrap({ projectIds: ['a', 'b'] }).authorize(req)).toBeNull();
    expect(await wrap({ projectIds: [] }).authorize(req)).toBeNull();
    expect(await wrap({ projectIds: ['a'], allowAllPages: true, viewer: 'v' }).authorize(req)).toEqual({
      projectIds: ['a'],
      pageIds: [...HOSTED_PAGE_IDS],
      viewer: 'v',
    });
  });
});

describe('runUiCommand({ hosted }) over real HTTP', () => {
  let result: UiCommandResult | undefined;
  afterEach(async () => {
    await result?.dashboard.stop();
    result = undefined;
  });

  it('401 without the token, 403 without the identity, exactly one project with both — and no token in the log', async () => {
    const lines: string[] = [];
    result = await runUiCommand(
      { path: FIXTURE_WORKSPACE },
      {
        auth: { getCurrentUser: async () => null, getGitHubToken: async () => { throw new Error('no'); } } as never,
        hosted: { token: TOKEN, authorizationPort: headerPort },
        log: (l) => lines.push(l),
      },
    );
    expect(result.browserOpened).toBe(false);
    expect(lines.join('\n')).not.toContain(TOKEN);

    const api = `http://127.0.0.1:${result.dashboard.port}${UI_API_PREFIX}`;
    expect((await get(`${api}pages`)).status).toBe(401);
    expect((await get(`${api}pages?t=${TOKEN}`)).status).toBe(403); // no identity ⇒ denied
    const ok = await get(`${api}view?route=${encodeURIComponent('/projects/acme-careers')}&t=${TOKEN}`, {
      'x-ever-project': 'acme-careers',
    });
    expect(ok.status).toBe(200);
    const other = await get(`${api}view?route=${encodeURIComponent('/projects/docs-site')}&t=${TOKEN}`, {
      'x-ever-project': 'acme-careers',
    });
    expect(other.status).toBe(403);
    // workspace-wide pages are out of a hosted viewer's scope
    const deployments = await get(`${api}view?route=${encodeURIComponent('/deployments')}&t=${TOKEN}`, {
      'x-ever-project': 'acme-careers',
    });
    expect(deployments.status).toBe(403);
    // API-only: no HTML page, no client asset (their links would carry the token to a browser)
    const origin = `http://127.0.0.1:${result.dashboard.port}`;
    expect((await get(`${origin}/?t=${TOKEN}`, { 'x-ever-project': 'acme-careers' })).status).toBe(404);
    expect((await get(`${origin}/_ever/client.js?t=${TOKEN}`, { 'x-ever-project': 'acme-careers' })).status).toBe(404);
    // no token in anything the server hands back
    expect(ok.body).not.toContain(TOKEN);
    expect(result.dashboard.url).not.toContain(TOKEN);
    expect(result.hosted).toBe(true);
    // no console sessions remotely
    await expect(result.dashboard.openProject('acme-careers')).rejects.toThrow(/disabled/);
  }, 60_000);

  it('binds EXACTLY the platform PORT: a busy port fails loud instead of moving', async () => {
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(0, '0.0.0.0', () => r()));
    const busy = (blocker.address() as { port: number }).port;
    try {
      await expect(
        runUiCommand(
          { project: 'github:acme/jobs' },
          {
            auth: { getCurrentUser: async () => null, getGitHubToken: async () => { throw new Error('no'); } } as never,
            hosted: { token: TOKEN, authorizationPort: headerPort, port: busy },
            log: () => {},
          },
        ),
      ).rejects.toMatchObject({ code: 'EADDRINUSE' });
    } finally {
      await new Promise<void>((r) => blocker.close(() => r()));
    }
  }, 60_000);

  it('single-project mode checks the project axis (a scope for another project is denied)', async () => {
    result = await runUiCommand(
      { project: 'github:acme/jobs' },
      {
        auth: { getCurrentUser: async () => null, getGitHubToken: async () => { throw new Error('no'); } } as never,
        hosted: { token: TOKEN, authorizationPort: headerPort },
        log: () => {},
      },
    );
    const api = `http://127.0.0.1:${result.dashboard.port}${UI_API_PREFIX}`;
    const mine = await get(`${api}view?route=${encodeURIComponent('/')}&t=${TOKEN}`, { 'x-ever-project': 'jobs' });
    expect(mine.status).toBe(200);
    const theirs = await get(`${api}view?route=${encodeURIComponent('/')}&t=${TOKEN}`, { 'x-ever-project': 'other' });
    expect(theirs.status).toBe(403);
  }, 60_000);
});
