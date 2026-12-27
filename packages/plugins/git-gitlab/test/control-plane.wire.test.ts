/**
 * GitLab control-plane WIRE test (F4) — drives the REAL `@gitbeaker/rest` SDK against a LOOPBACK
 * GitLab-REST v4 server (`node:http` on `127.0.0.1`), with NO mock of Gitbeaker anywhere.
 *
 * The package's main suite (`git-gitlab.test.ts`) MOCKS `@gitbeaker/rest`, so it proves the
 * control-plane threads its arguments into the (fake) resource methods, but never proves the REAL
 * SDK's wire behavior: the request line, the auth header, or the on-the-wire JSON body. This test
 * closes that gap by pointing the provider's `host` at a loopback server (the provider already
 * accepts a `host`) and asserting what Gitbeaker ACTUALLY puts on the socket:
 *
 *   - `openPullRequest`  → `POST /api/v4/projects/:id/merge_requests`, `PRIVATE-TOKEN: <token>`,
 *                          body `{ source_branch, target_branch, title, description }` (decamelized),
 *                          and the result maps to `kind: 'merge-request'`.
 *   - `manageWebhook`    → `POST /api/v4/projects/:id/hooks`, body carries the WEBHOOK SECRET in
 *                          `token` (NOT the API access token — the regression this guards).
 *   - `reportCheck`      → `POST /api/v4/projects/:id/statuses/:sha` with the mapped commit state.
 *
 * Creds-free + offline: the loopback returns canned JSON; the `PRIVATE-TOKEN` carries a throwaway
 * value purely so we can assert it arrived on the wire (the server never validates it).
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { GitLabProvider } from '../src/provider.js';
import type { GitAuth } from '../src/contract.js';

// ── A recording loopback GitLab-REST v4 server ───────────────────────────────────────────────────

interface RecordedRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: string;
}

/** Canned JSON keyed by `METHOD path-suffix` → the response payload the SDK parses. */
type CannedTable = Record<string, unknown>;

function startGitLabServer(canned: CannedTable): {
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

      // Match the most specific canned key whose suffix the request URL ends with.
      const key = Object.keys(canned)
        .filter((k) => {
          const [m, suffix] = k.split(' ');
          return m === req.method && (req.url ?? '').includes(suffix!);
        })
        .sort((a, b) => b.length - a.length)[0];

      res.statusCode = 201;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(key ? canned[key] : {}));
    });
  });
  return { server, requests };
}

// ── A fully-resolvable fake credential (throwaway values; the loopback never validates them) ──────

function fakeAuth(over: Partial<GitAuth> = {}): GitAuth {
  return {
    token: () => 'glpat-WIRE-TOKEN',
    webhookSecret: () => 'wh-WIRE-SECRET',
    https: () => ({ username: 'oauth2', password: 'glpat-WIRE-TOKEN' }),
    ...over,
  };
}

describe('git-gitlab control-plane WIRE (real @gitbeaker/rest over a loopback v4 server)', () => {
  let server: Server;
  let requests: RecordedRequest[];
  let host: string;

  const canned: CannedTable = {
    'POST /merge_requests': {
      iid: 42,
      id: 9001,
      web_url: 'http://127.0.0.1/acme/data/-/merge_requests/42',
    },
    'POST /hooks': { id: 77 },
    'POST /statuses/': { id: 5, status: 'success' },
  };

  beforeAll(async () => {
    const started = startGitLabServer(canned);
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

  function makeProvider(over: Partial<GitAuth> = {}): GitLabProvider {
    return new GitLabProvider({
      auth: fakeAuth(over),
      url: `${host}/acme/data.git`,
      dir: '/tmp/ever/acme-data',
      host, // ← the provider threads this straight into the Gitbeaker client's base URL
      projectId: 'acme/data',
    });
  }

  it('openPullRequest → POST /api/v4/projects/:id/merge_requests + PRIVATE-TOKEN + body; maps kind', async () => {
    const provider = makeProvider();

    const ref = await provider.openPullRequest({
      from: 'ever/proposal',
      to: 'main',
      title: 'Self-improvement proposal',
      body: 'rationale here',
    });

    // Result mapping (FR-007): the SAME op, native kind 'merge-request'; id prefers the MR iid.
    expect(ref.kind).toBe('merge-request');
    expect(ref.id).toBe('42');
    expect(ref.url).toContain('/merge_requests/42');

    // Exactly one request hit the wire — and it was the MR-create POST.
    expect(requests).toHaveLength(1);
    const r = requests[0]!;
    // The request LINE: POST against the projectId-scoped merge_requests collection under /api/v4.
    expect(r.method).toBe('POST');
    expect(r.url).toBe('/api/v4/projects/acme%2Fdata/merge_requests');

    // The AUTH header is the GitLab PRIVATE-TOKEN carrying the lazily-resolved access token (FR-020).
    expect(r.headers['private-token']).toBe('glpat-WIRE-TOKEN');
    // Token auth, never OAuth Bearer, for a PAT/project access token.
    expect(r.headers.authorization).toBeUndefined();

    // The on-the-wire BODY is JSON with GitLab's snake_case fields (Gitbeaker decamelizes).
    expect(r.headers['content-type']).toContain('application/json');
    const payload = JSON.parse(r.body) as Record<string, unknown>;
    expect(payload).toMatchObject({
      source_branch: 'ever/proposal',
      target_branch: 'main',
      title: 'Self-improvement proposal',
      description: 'rationale here',
    });
  });

  it('manageWebhook → POST /hooks whose wire body carries the WEBHOOK SECRET, not the API token', async () => {
    // Distinct values so a swap is unmistakable on the wire.
    const provider = makeProvider({
      token: () => 'glpat-ACCESS',
      webhookSecret: () => 'wh-SIGNING-secret',
    });

    const out = await provider.manageWebhook({
      url: 'https://site.example/hooks/gitlab',
      events: ['push', 'merge_request'],
      secretEnv: 'GITLAB_WEBHOOK_SECRET',
    });
    expect(out).toEqual({ id: '77' });

    expect(requests).toHaveLength(1);
    const r = requests[0]!;
    expect(r.method).toBe('POST');
    expect(r.url).toBe('/api/v4/projects/acme%2Fdata/hooks');

    // The PRIVATE-TOKEN header carries the API ACCESS token (auth), as always.
    expect(r.headers['private-token']).toBe('glpat-ACCESS');

    // ...but the hook's stored `token` in the BODY is the WEBHOOK SIGNING secret — the value GitLab
    // echoes in x-gitlab-token. Registering with the access token (the bug) would make every inbound
    // delivery unverifiable. Assert the wire body carries the SECRET and NOT the access token.
    const payload = JSON.parse(r.body) as Record<string, unknown>;
    expect(payload.url).toBe('https://site.example/hooks/gitlab');
    expect(payload.token).toBe('wh-SIGNING-secret');
    expect(payload.token).not.toBe('glpat-ACCESS');
    // The mapped event flags rode along in snake_case (push + merge_request → MR events).
    expect(payload.push_events).toBe(true);
    expect(payload.merge_requests_events).toBe(true);
  });

  it('reportCheck → POST /api/v4/projects/:id/statuses/:sha with the mapped commit state', async () => {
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
    // The commit-status surface posts to /statuses/:sha (the 'checks' capability).
    expect(r.url.startsWith('/api/v4/projects/acme%2Fdata/statuses/deadbeefcafe')).toBe(true);
    expect(r.headers['private-token']).toBe('glpat-WIRE-TOKEN');

    // The framework status/conclusion mapped onto the GitLab commit-status state on the wire.
    const payload = JSON.parse(r.body) as Record<string, unknown>;
    expect(payload.state).toBe('success');
    expect(payload.name).toBe('ever/build');
  });
});
