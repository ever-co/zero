/**
 * @ever-zero/provider-secrets-doppler — full CRUD vs a FAKE `/v3` transport (051, T013;
 * FR-004/FR-011/FR-017, invariants I4/I5/I6/I7). NO live token, NO network.
 */

import { describe, it, expect } from 'vitest';

import { SecretsProviderRef } from '@ever-zero/plugin';

import dopplerSecretsPlugin, {
  createDopplerSecretsProvider,
  DopplerSecretsNotProvisionedError,
  DopplerSecretsApiError,
  dopplerScopeOf,
  type FetchLike,
} from '../src/index.js';

/** A stateful fake Doppler `/v3`: secrets bucketed per `project/config`, POST upserts, null deletes. */
function fakeDoppler() {
  const buckets = new Map<string, Map<string, string>>();
  const calls: Array<{ method: string; url: string; body?: unknown }> = [];
  const bucketOf = (project: string, config: string) => {
    const key = `${project}/${config}`;
    if (!buckets.has(key)) buckets.set(key, new Map());
    return buckets.get(key)!;
  };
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
    const u = new URL(url);
    if (u.pathname !== '/v3/configs/config/secrets') return respond(404, { messages: ['nope'] });
    if (method === 'GET') {
      const bucket = bucketOf(u.searchParams.get('project') ?? '', u.searchParams.get('config') ?? '');
      const secrets: Record<string, { raw: string }> = {};
      for (const [name, raw] of bucket) secrets[name] = { raw };
      return respond(200, { secrets });
    }
    if (method === 'POST') {
      const { project, config, secrets } = body as {
        project: string;
        config: string;
        secrets: Record<string, string | null>;
      };
      const bucket = bucketOf(project, config);
      for (const [name, value] of Object.entries(secrets)) {
        if (value === null) bucket.delete(name);
        else bucket.set(name, value);
      }
      return respond(200, { success: true });
    }
    return respond(405, { messages: ['method'] });
  };
  return { fetch, calls, buckets };
}

function provider(overrides: Parameters<typeof createDopplerSecretsProvider>[0] = {}) {
  const dp = fakeDoppler();
  const p = createDopplerSecretsProvider({
    env: { DOPPLER_TOKEN: 'dp.st.fake' },
    project: 'acme',
    config: 'development',
    fetch: dp.fetch,
    ...overrides,
  });
  return { p, dp };
}

describe('full CRUD (FR-004/FR-017, I4)', () => {
  it('set → list → get → delete roundtrip over the /v3 shape', async () => {
    const { p } = provider();
    await p.set('DATABASE_URL', 'postgres://prod');
    await p.set('API_KEY', 'k-1');

    const metas = await p.list();
    expect(metas.map((m) => m.name)).toEqual(['API_KEY', 'DATABASE_URL']);
    // list is value-free (I7) — the values never appear in the metas.
    expect(JSON.stringify(metas)).not.toContain('postgres://prod');

    await expect(p.get('DATABASE_URL')).resolves.toBe('postgres://prod');
    await expect(p.has('API_KEY')).resolves.toBe(true);

    await p.delete('API_KEY');
    await expect(p.has('API_KEY')).resolves.toBe(false);
    await expect(p.get('API_KEY')).resolves.toBeUndefined();
  });

  it('delete POSTs the documented null-value shape', async () => {
    const { p, dp } = provider();
    await p.set('X', '1');
    await p.delete('X');
    const del = dp.calls.filter((c) => c.method === 'POST').pop()!;
    expect(del.body).toEqual({ project: 'acme', config: 'development', secrets: { X: null } });
  });
});

describe('scope mapping (FR-009, I5)', () => {
  it('SecretScope.project → Doppler project; SecretScope.environment → Doppler config', async () => {
    const { p } = provider();
    await p.set('TOKEN', 'prod-v', { project: 'other', environment: 'production' });
    // The default scope bucket is untouched…
    await expect(p.get('TOKEN')).resolves.toBeUndefined();
    // …and the scoped bucket resolves; the scoped meta echoes its scope.
    await expect(p.get('TOKEN', { project: 'other', environment: 'production' })).resolves.toBe('prod-v');
    const metas = await p.list({ project: 'other', environment: 'production' });
    expect(metas).toEqual([{ name: 'TOKEN', scope: { project: 'other', environment: 'production' } }]);
  });

  it('dopplerScopeOf: the per-call scope wins over the provider defaults', () => {
    expect(dopplerScopeOf({ project: 'a', config: 'dev' })).toEqual({ project: 'a', config: 'dev' });
    expect(dopplerScopeOf({ project: 'a', config: 'dev' }, { project: 'b', environment: 'prd' })).toEqual({
      project: 'b',
      config: 'prd',
    });
  });
});

describe('bootstrap by name (FR-011, I6)', () => {
  it('creds-absent ⇒ the TYPED not-provisioned error naming DOPPLER_TOKEN — construction never throws', async () => {
    const dp = fakeDoppler();
    const p = createDopplerSecretsProvider({ env: {}, fetch: dp.fetch }); // no throw
    await expect(p.list()).rejects.toBeInstanceOf(DopplerSecretsNotProvisionedError);
    await expect(p.get('X')).rejects.toMatchObject({ reason: 'not-provisioned' });
    await expect(p.set('X', 'v')).rejects.toThrow(/DOPPLER_TOKEN/);
    expect(dp.calls).toHaveLength(0); // the transport is never consulted creds-free
  });

  it('an API failure surfaces the typed status error', async () => {
    const failFetch: FetchLike = async () => ({
      ok: false,
      status: 401,
      json: async () => ({ messages: ['bad token'] }),
      text: async () => '{"messages":["bad token"]}',
    });
    const p = createDopplerSecretsProvider({ env: { DOPPLER_TOKEN: 't' }, fetch: failFetch });
    await expect(p.list()).rejects.toBeInstanceOf(DopplerSecretsApiError);
    await expect(p.list()).rejects.toMatchObject({ status: 401 });
  });
});

describe('the plugin object (I1)', () => {
  it('provides exactly the one ever.secrets ref', () => {
    expect(dopplerSecretsPlugin.name).toBe('@ever-zero/provider-secrets-doppler');
    expect(dopplerSecretsPlugin.provides).toHaveLength(1);
    expect(dopplerSecretsPlugin.provides![0]!.ref.id).toBe(SecretsProviderRef.id);
  });
});
