/**
 * @ever-zero/provider-secrets-github — write-only semantics vs a FAKE transport (051, T012;
 * FR-003/FR-011/FR-016, NFR-001, invariants I3/I5/I6/I7). NO live token, NO network:
 * the fetch port and the sealer are deterministic fakes.
 */

import { describe, it, expect } from 'vitest';

import { SecretsProviderRef } from '@ever-zero/plugin';

import githubSecretsPlugin, {
  createGitHubSecretsProvider,
  GitHubSecretsNotProvisionedError,
  GitHubSecretsApiError,
  GITHUB_SECRETS_BACKEND,
  basePathFor,
  scopeKindOf,
  type FetchLike,
} from '../src/index.js';

/** A recording fake GitHub REST transport (public-key GET, sealed PUT, list, DELETE). */
function fakeGitHub() {
  const calls: Array<{ method: string; url: string; body?: unknown }> = [];
  const stored = new Map<string, { encrypted_value: string; key_id: string }>();
  const fetch: FetchLike = async (url, init) => {
    const method = init?.method ?? 'GET';
    const body = init?.body === undefined ? undefined : JSON.parse(init.body);
    calls.push({ method, url, ...(body !== undefined ? { body } : {}) });
    const respond = (status: number, json: unknown) => ({
      ok: status < 400,
      status,
      json: async () => json,
      text: async () => JSON.stringify(json),
    });
    if (url.endsWith('/actions/secrets/public-key')) {
      return respond(200, { key_id: 'KID-1', key: 'UHVCTElDLUtFWQ==' });
    }
    if (method === 'PUT') {
      stored.set(url.split('/').pop()!, body as { encrypted_value: string; key_id: string });
      return respond(201, {});
    }
    if (method === 'DELETE') {
      stored.delete(url.split('/').pop()!);
      return respond(204, undefined);
    }
    if (url.endsWith('/actions/secrets')) {
      return respond(200, {
        secrets: [...stored.keys()].map((name) => ({ name, updated_at: '2026-07-02T00:00:00Z' })),
      });
    }
    return respond(404, { message: 'not found' });
  };
  return { fetch, calls, stored };
}

/** A deterministic fake sealer — never touches libsodium (dev-dep stays uninstalled in CI). */
const fakeSeal = async (value: string, publicKeyB64: string): Promise<string> =>
  `sealed(${value})with(${publicKeyB64})`;

function provider(overrides: Parameters<typeof createGitHubSecretsProvider>[0] = {}) {
  const gh = fakeGitHub();
  const p = createGitHubSecretsProvider({
    env: { GITHUB_TOKEN: 'ghs_fake' },
    repository: 'acme/site',
    fetch: gh.fetch,
    seal: fakeSeal,
    ...overrides,
  });
  return { p, gh };
}

describe('write-only semantics (FR-003, I3)', () => {
  it('the provider structurally OMITS get — the write-only expression', () => {
    const { p } = provider();
    expect((p as { get?: unknown }).get).toBeUndefined();
    expect(GITHUB_SECRETS_BACKEND.capabilities.canGet).toBe(false);
  });

  it('set seals via the public key then PUTs the sealed blob — the plaintext never crosses the wire', async () => {
    const { p, gh } = provider();
    await p.set('DEPLOY_KEY', 'plain-value');

    const put = gh.calls.find((c) => c.method === 'PUT')!;
    expect(gh.calls[0]!.url).toContain('/repos/acme/site/actions/secrets/public-key');
    expect(put.url).toContain('/repos/acme/site/actions/secrets/DEPLOY_KEY');
    expect(put.body).toEqual({
      encrypted_value: 'sealed(plain-value)with(UHVCTElDLUtFWQ==)',
      key_id: 'KID-1',
    });
    // The raw plaintext never appears in any request body.
    expect(JSON.stringify(gh.calls)).not.toContain('"plain-value"');
  });

  it('list returns names + metadata only; has derives from list; delete removes (I7)', async () => {
    const { p } = provider();
    await p.set('A', '1');
    await p.set('B', '2');
    const metas = await p.list();
    expect(metas.map((m) => m.name).sort()).toEqual(['A', 'B']);
    expect(metas[0]!.updatedAt).toBe('2026-07-02T00:00:00Z');
    expect(JSON.stringify(metas)).not.toContain('"1"');
    await expect(p.has('A')).resolves.toBe(true);
    await p.delete('A');
    await expect(p.has('A')).resolves.toBe(false);
  });
});

describe('scope mapping (FR-009, I5)', () => {
  it('repo default; environment kind inferred from scope.environment; org kind explicit', () => {
    expect(scopeKindOf()).toBe('repo');
    expect(scopeKindOf({ environment: 'production' })).toBe('environment');
    expect(scopeKindOf({ kind: 'org', project: 'acme' })).toBe('org');
    expect(basePathFor('acme/site')).toBe('/repos/acme/site');
    expect(basePathFor('acme/site', { environment: 'production' })).toBe(
      '/repos/acme/site/environments/production',
    );
    expect(basePathFor('ignored/x', { kind: 'org', project: 'acme' })).toBe('/orgs/acme');
  });

  it('an org-scoped set carries visibility (default all)', async () => {
    const { p, gh } = provider();
    await p.set('ORG_KEY', 'v', { kind: 'org', project: 'acme', visibility: 'private' });
    const put = gh.calls.find((c) => c.method === 'PUT')!;
    expect(put.url).toContain('/orgs/acme/actions/secrets/ORG_KEY');
    expect((put.body as { visibility?: string }).visibility).toBe('private');
  });
});

describe('bootstrap by name (FR-011, I6)', () => {
  it('creds-absent ⇒ the TYPED not-provisioned error naming GITHUB_TOKEN — construction never throws', async () => {
    const gh = fakeGitHub();
    const p = createGitHubSecretsProvider({ env: {}, fetch: gh.fetch, seal: fakeSeal }); // no throw
    await expect(p.list()).rejects.toBeInstanceOf(GitHubSecretsNotProvisionedError);
    await expect(p.set('X', 'v')).rejects.toMatchObject({ reason: 'not-provisioned' });
    await expect(p.list()).rejects.toThrow(/GITHUB_TOKEN/);
    expect(gh.calls).toHaveLength(0); // the transport is never consulted creds-free
  });

  it('an API failure surfaces the typed status error, never a silent no-op', async () => {
    const failFetch: FetchLike = async (url) => ({
      ok: false,
      status: 403,
      json: async () => ({ message: 'forbidden' }),
      text: async () => '{"message":"forbidden"}',
    });
    const p = createGitHubSecretsProvider({
      env: { GITHUB_TOKEN: 't' },
      repository: 'acme/site',
      fetch: failFetch,
      seal: fakeSeal,
    });
    await expect(p.list()).rejects.toBeInstanceOf(GitHubSecretsApiError);
    await expect(p.list()).rejects.toMatchObject({ status: 403 });
  });
});

describe('the plugin object (I1)', () => {
  it('provides exactly the one ever.secrets ref', () => {
    expect(githubSecretsPlugin.name).toBe('@ever-zero/provider-secrets-github');
    expect(githubSecretsPlugin.provides).toHaveLength(1);
    expect(githubSecretsPlugin.provides![0]!.ref.id).toBe(SecretsProviderRef.id);
  });
});
