/**
 * The Doppler REST `/v3` transport (051-secrets-providers, FR-017;
 * contracts/secrets-backends.ts §provider-secrets-doppler — the ONE file family where naming
 * Doppler is permitted, the named-integration precedent).
 *
 * REST shape:
 *   - get/list: GET  /v3/configs/config/secrets?project=&config=   (values ARE readable);
 *   - set:      POST /v3/configs/config/secrets { project, config, secrets: { NAME: value } };
 *   - delete:   the same POST with the secret's value set to `null`.
 *
 * Scope maps cleanly (invariant I5): `SecretScope.project` → Doppler `project`;
 * `SecretScope.environment` → Doppler `config`. The HTTP leg rides an INJECTABLE `fetch` port —
 * tests drive a fake transport; NO live token is ever used in tests (the token is threaded by the
 * caller, resolved BY NAME per FR-011).
 */

import type { SecretsMeta, SecretsScope } from '@ever-zero/plugin';

/** The injectable fetch port (the global `fetch` by default; a fake in tests). */
export type FetchLike = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<unknown> }>;

/** The Doppler REST error (status + first line of the body — actionable, never swallowed). */
export class DopplerSecretsApiError extends Error {
  readonly reason = 'doppler-api-error' as const;
  constructor(
    readonly status: number,
    readonly url: string,
    detail?: string,
  ) {
    super(`Doppler secrets API ${status} for ${url}${detail ? ` — ${detail}` : ''}`);
    this.name = 'DopplerSecretsApiError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Options for {@link createDopplerSecretsRest}. */
export interface DopplerSecretsRestOptions {
  /** The service token (resolved BY NAME — `DOPPLER_TOKEN` — by the caller, FR-011). */
  readonly token: string;
  /** The default Doppler project a scope-less call addresses. */
  readonly project?: string;
  /** The default Doppler config (environment) a scope-less call addresses. */
  readonly config?: string;
  /** The API origin (override for tests). */
  readonly apiUrl?: string;
  /** The injectable transport (default: the global `fetch`). */
  readonly fetch?: FetchLike;
}

/** The raw `/v3` surface the provider composes. */
export interface DopplerSecretsRest {
  /** GET the secrets map for a scope — `{ NAME: { raw } }`-shaped payload. */
  fetchSecrets(scope?: SecretsScope): Promise<Record<string, { raw: string | null }>>;
  /** POST an upsert (`value: null` deletes — the documented delete shape). */
  postSecrets(secrets: Record<string, string | null>, scope?: SecretsScope): Promise<void>;
}

/** Resolve the effective Doppler project+config for a call (scope wins over the defaults). */
export function dopplerScopeOf(
  opts: Pick<DopplerSecretsRestOptions, 'project' | 'config'>,
  scope?: SecretsScope,
): { project: string; config: string } {
  return {
    project: scope?.project ?? opts.project ?? '',
    config: (scope?.environment as string | undefined) ?? opts.config ?? '',
  };
}

/** Build the `/v3` surface over the injectable fetch port. */
export function createDopplerSecretsRest(opts: DopplerSecretsRestOptions): DopplerSecretsRest {
  const api = (opts.apiUrl ?? 'https://api.doppler.com').replace(/\/$/, '');
  const transport: FetchLike = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
  const headers: Record<string, string> = {
    accept: 'application/json',
    authorization: `Bearer ${opts.token}`,
  };

  async function request(method: string, url: string, body?: unknown): Promise<unknown> {
    const res = await transport(url, {
      method,
      headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) {
      let detail: string | undefined;
      try {
        detail = String(await res.text()).split('\n')[0];
      } catch {
        /* body unreadable — the status alone is the report */
      }
      throw new DopplerSecretsApiError(res.status, url, detail);
    }
    try {
      return await res.json();
    } catch {
      return undefined;
    }
  }

  return {
    async fetchSecrets(scope) {
      const { project, config } = dopplerScopeOf(opts, scope);
      const qs = new URLSearchParams({ project, config }).toString();
      const raw = (await request('GET', `${api}/v3/configs/config/secrets?${qs}`)) as {
        secrets?: Record<string, { raw?: unknown } | undefined>;
      };
      const out: Record<string, { raw: string | null }> = {};
      for (const [name, entry] of Object.entries(raw?.secrets ?? {})) {
        const value = entry?.raw;
        out[name] = { raw: typeof value === 'string' ? value : null };
      }
      return out;
    },
    async postSecrets(secrets, scope) {
      const { project, config } = dopplerScopeOf(opts, scope);
      await request('POST', `${api}/v3/configs/config/secrets`, { project, config, secrets });
    },
  };
}

/** Fold a fetched secrets map into value-free `SecretsMeta[]` (invariant I7 — names only). */
export function metasFromSecretsMap(
  map: Record<string, { raw: string | null }>,
  scope?: SecretsScope,
): readonly SecretsMeta[] {
  return Object.keys(map)
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ name, ...(scope !== undefined ? { scope } : {}) }));
}
