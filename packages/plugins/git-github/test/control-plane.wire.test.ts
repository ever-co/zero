/**
 * GitHub control-plane WIRE test (F4) — drives the REAL Octokit (`@octokit/rest`) SDK against a
 * LOOPBACK GitHub-REST server (`node:http` on `127.0.0.1`), with NO mock of Octokit anywhere.
 *
 * The package's main control-plane suite (`control-plane.test.ts`) injects a FAKE Octokit whose
 * `rest.*` methods are `vi.fn()`, so it proves the control-plane calls the right endpoint methods
 * with the right args, but never proves the REAL SDK's wire behavior: the request line, the
 * Authorization header, or the on-the-wire JSON body. This test closes that gap through the
 * documented Octokit `baseUrl` seam (`GitHubProviderOptions.octokit.baseUrl` → `makeOctokit`):
 * point `baseUrl` at a loopback server and assert what Octokit ACTUALLY puts on the socket:
 *
 *   - `openPullRequest` → `POST /repos/:o/:r/pulls`, `Authorization: token <t>`, body
 *                         `{ head, base, title, body }`; result maps to `kind: 'pull-request'`.
 *   - `manageWebhook`   → `POST /repos/:o/:r/hooks`, hook `config.secret` carries the WEBHOOK SECRET
 *                         (not the API token).
 *   - `reportCheck`     → `POST /repos/:o/:r/check-runs` with `head_sha` + status/conclusion.
 *   - `manageRelease`   → `POST /repos/:o/:r/releases` with `tag_name`.
 *   - `createRepo`      → `POST /user/repos` with `name`.
 *
 * Creds-free + offline: the loopback returns canned JSON; the token is a throwaway value present
 * only so we can assert the Authorization header arrived on the wire (the server never validates it).
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { GitHubProvider } from '../src/provider.js';
import type { GitAuth } from '../src/contract.js';
import type { SecretResolver } from '../src/auth.js';

// ── A recording loopback GitHub-REST server ──────────────────────────────────────────────────────

interface RecordedRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: string;
}

/** Canned JSON keyed by `METHOD path-suffix` → the response payload the SDK parses. */
type CannedTable = Record<string, unknown>;

function startGitHubServer(canned: CannedTable): {
  server: Server;
  requests: RecordedRequest[];
} {
  const requests: RecordedRequest[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') headers[k.toLowerCase()] = v;
        else if (Array.isArray(v)) headers[k.toLowerCase()] = v.join(', ');
      }
      requests.push({ method: req.method ?? 'GET', url: req.url ?? '/', headers, body });

      const url = req.url ?? '/';
      const key = Object.keys(canned)
        .filter((k) => {
          const [m, suffix] = k.split(' ');
          return m === req.method && url.includes(suffix!);
        })
        .sort((a, b) => b.length - a.length)[0];

      res.statusCode = 201;
      res.setHeader('content-type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(key ? canned[key] : {}));
    });
  });
  return { server, requests };
}

// ── A fully-resolvable fake credential + secrets resolver (throwaway values) ──────────────────────

function fakeAuth(over: Partial<GitAuth> = {}): GitAuth {
  return {
    // No dots ⇒ Octokit's auth-token plugin uses the `token <t>` prefix (not `bearer`).
    token: () => 'ghpWIRETOKEN',
    webhookSecret: () => 'wh-WIRE-SECRET',
    https: () => ({ username: 'x-access-token', password: 'ghpWIRETOKEN' }),
    ...over,
  };
}

function makeSecrets(table: Record<string, string>): SecretResolver {
  return { get: (name: string) => table[name] };
}

describe('git-github control-plane WIRE (real @octokit/rest over a loopback REST server)', () => {
  let server: Server;
  let requests: RecordedRequest[];
  let host: string;

  const canned: CannedTable = {
    'POST /pulls': { number: 42, html_url: 'http://127.0.0.1/o/r/pull/42' },
    'POST /hooks': { id: 7 },
    'POST /check-runs': { id: 555 },
    'POST /releases': { id: 99, html_url: 'http://127.0.0.1/o/r/releases/99' },
    'POST /user/repos': { html_url: 'http://127.0.0.1/o/new-repo' },
  };

  beforeAll(async () => {
    const started = startGitHubServer(canned);
    server = started.server;
    requests = started.requests;
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    host = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    requests.length = 0;
  });

  function makeProvider(over: { auth?: Partial<GitAuth>; secrets?: SecretResolver } = {}): GitHubProvider {
    return new GitHubProvider({
      repo: 'o/r',
      auth: fakeAuth(over.auth),
      secrets: over.secrets ?? makeSecrets({ GITHUB_WEBHOOK_SECRET: 'wh-WIRE-SECRET' }),
      dir: '/tmp/ever/o-r',
      // The documented Octokit seam: route every REST call at the loopback base URL.
      octokit: { baseUrl: host },
    });
  }

  it('openPullRequest → POST /repos/:o/:r/pulls + Authorization + body; maps kind pull-request', async () => {
    const provider = makeProvider();

    const ref = await provider.openPullRequest({
      from: 'feat/x',
      to: 'main',
      title: 'A proposal',
      body: 'why',
    });

    // Result mapping (FR-007/AC-4): the SAME op, native kind 'pull-request'; id is the PR number.
    expect(ref).toEqual({ id: '42', url: 'http://127.0.0.1/o/r/pull/42', kind: 'pull-request' });

    expect(requests).toHaveLength(1);
    const r = requests[0]!;
    expect(r.method).toBe('POST');
    expect(r.url).toBe('/repos/o/r/pulls');

    // The Authorization header carries the lazily-resolved token under the `token` scheme (FR-020).
    expect(r.headers.authorization).toBe('token ghpWIRETOKEN');

    // The on-the-wire BODY is JSON with GitHub's PR fields (head/base/title/body).
    expect(r.headers['content-type']).toContain('application/json');
    const payload = JSON.parse(r.body) as Record<string, unknown>;
    expect(payload).toMatchObject({
      head: 'feat/x',
      base: 'main',
      title: 'A proposal',
      body: 'why',
    });
  });

  it('manageWebhook → POST /hooks whose wire config carries the WEBHOOK SECRET, not the API token', async () => {
    // Distinct values so a swap is unmistakable on the wire.
    const provider = makeProvider({
      auth: { token: () => 'ghpACCESS', webhookSecret: () => 'wh-SIGNING-secret' },
      secrets: makeSecrets({ GITHUB_WEBHOOK_SECRET: 'wh-SIGNING-secret' }),
    });

    const out = await provider.manageWebhook({
      url: 'https://site.example/hooks/github',
      events: ['push', 'pull_request'],
      secretEnv: 'GITHUB_WEBHOOK_SECRET',
    });
    expect(out).toEqual({ id: '7' });

    expect(requests).toHaveLength(1);
    const r = requests[0]!;
    expect(r.method).toBe('POST');
    expect(r.url).toBe('/repos/o/r/hooks');

    // The Authorization header carries the API ACCESS token (auth).
    expect(r.headers.authorization).toBe('token ghpACCESS');

    // ...but the hook's stored signing secret in the BODY config is the WEBHOOK SECRET — the value
    // GitHub HMACs every delivery with. Registering with the access token would make verifyWebhook
    // unable to ever match. Assert the wire body carries the SECRET and NOT the access token.
    const payload = JSON.parse(r.body) as { events?: string[]; config?: Record<string, unknown> };
    expect(payload.events).toEqual(['push', 'pull_request']);
    expect(payload.config?.url).toBe('https://site.example/hooks/github');
    expect(payload.config?.secret).toBe('wh-SIGNING-secret');
    expect(payload.config?.secret).not.toBe('ghpACCESS');
    expect(payload.config?.content_type).toBe('json');
  });

  it('reportCheck → POST /repos/:o/:r/check-runs with head_sha + status/conclusion', async () => {
    const provider = makeProvider();

    await provider.reportCheck({
      ref: 'deadbeefcafe',
      name: 'ever/build',
      status: 'completed',
      conclusion: 'success',
    });

    expect(requests).toHaveLength(1);
    const r = requests[0]!;
    expect(r.method).toBe('POST');
    expect(r.url).toBe('/repos/o/r/check-runs');
    expect(r.headers.authorization).toBe('token ghpWIRETOKEN');

    const payload = JSON.parse(r.body) as Record<string, unknown>;
    expect(payload).toMatchObject({
      name: 'ever/build',
      head_sha: 'deadbeefcafe',
      status: 'completed',
      conclusion: 'success',
    });
  });

  it('manageRelease → POST /repos/:o/:r/releases with tag_name (+ name/body)', async () => {
    const provider = makeProvider();

    const ref = await provider.manageRelease({ tag: 'v1.2.3', name: 'One Two Three', notes: 'changelog' });
    expect(ref).toEqual({ id: '99', url: 'http://127.0.0.1/o/r/releases/99' });

    expect(requests).toHaveLength(1);
    const r = requests[0]!;
    expect(r.method).toBe('POST');
    expect(r.url).toBe('/repos/o/r/releases');
    expect(r.headers.authorization).toBe('token ghpWIRETOKEN');

    const payload = JSON.parse(r.body) as Record<string, unknown>;
    expect(payload).toMatchObject({ tag_name: 'v1.2.3', name: 'One Two Three', body: 'changelog' });
  });

  it('createRepo → POST /user/repos with name (+ private)', async () => {
    const provider = makeProvider();

    const ref = await provider.createRepo({ name: 'new-repo', private: true });
    expect(ref).toEqual({ url: 'http://127.0.0.1/o/new-repo' });

    expect(requests).toHaveLength(1);
    const r = requests[0]!;
    expect(r.method).toBe('POST');
    expect(r.url).toBe('/user/repos');
    expect(r.headers.authorization).toBe('token ghpWIRETOKEN');

    const payload = JSON.parse(r.body) as Record<string, unknown>;
    expect(payload).toMatchObject({ name: 'new-repo', private: true });
  });
});
