/**
 * The GitHub Actions Secrets REST transport (051-secrets-providers, FR-016;
 * contracts/secrets-backends.ts §provider-secrets-github — the ONE file family where naming
 * GitHub is permitted, the git-github named-integration precedent).
 *
 * REST shape:
 *   - set:    GET  {base}/actions/secrets/public-key → { key_id, key }; seal the value with that
 *             public key; PUT {base}/actions/secrets/{name} { encrypted_value, key_id }.
 *   - list:   GET    {base}/actions/secrets → names + metadata (NO values — GitHub never returns one).
 *   - delete: DELETE {base}/actions/secrets/{name}.
 *
 * Scope → base path (FR-009, invariant I5):
 *   - repo        → /repos/{owner}/{repo}                 (`SecretScope.project` = "owner/repo")
 *   - org         → /orgs/{org}                           (`project` = the org; + `visibility`)
 *   - environment → /repos/{owner}/{repo}/environments/{env}  (`SecretScope.environment`)
 *
 * The HTTP leg rides an INJECTABLE `fetch` port — tests drive a fake transport; NO live token is
 * ever used in tests. The real token is threaded by the caller (resolved BY NAME, FR-011).
 */

import type { SecretsMeta, SecretsScope } from '@ever-zero/plugin';

/** The GitHub-specific scope: `kind` picks the API family; `visibility` applies to org secrets. */
export interface GitHubSecretsScope extends SecretsScope {
  /**
   * The GitHub scope kind. Defaults: `environment` when `scope.environment` is set, else `repo`.
   * `repo`/`environment` read `project` as `owner/repo`; `org` reads `project` as the org login.
   */
  readonly kind?: 'repo' | 'org' | 'environment';
  /** For org scope: which repos may read the secret. */
  readonly visibility?: 'all' | 'private' | 'selected';
}

/** The injectable fetch port (the global `fetch` by default; a fake in tests). */
export type FetchLike = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<unknown> }>;

/** The GitHub REST error (status + first line of the body — actionable, never swallowed). */
export class GitHubSecretsApiError extends Error {
  readonly reason = 'github-api-error' as const;
  constructor(
    readonly status: number,
    readonly url: string,
    detail?: string,
  ) {
    super(`GitHub secrets API ${status} for ${url}${detail ? ` — ${detail}` : ''}`);
    this.name = 'GitHubSecretsApiError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Resolve the scope kind (environment wins when an environment is addressed; repo is the default). */
export function scopeKindOf(scope?: GitHubSecretsScope): 'repo' | 'org' | 'environment' {
  if (scope?.kind !== undefined) return scope.kind;
  return scope?.environment !== undefined ? 'environment' : 'repo';
}

/**
 * The base API path for a scope. `repository` is the provider-level default (`owner/repo`) a
 * per-call `scope.project` overrides; org scope reads `project` (or the default) as the org login.
 */
export function basePathFor(repository: string, scope?: GitHubSecretsScope): string {
  const project = scope?.project ?? repository;
  const kind = scopeKindOf(scope);
  if (kind === 'org') return `/orgs/${project}`;
  const [owner, repo] = project.split('/');
  if (!owner || !repo) {
    throw new GitHubSecretsApiError(
      0,
      project,
      `a ${kind}-scoped GitHub secret needs an "owner/repo" project (got "${project}")`,
    );
  }
  const repoBase = `/repos/${owner}/${repo}`;
  return kind === 'environment'
    ? `${repoBase}/environments/${encodeURIComponent(String(scope?.environment))}`
    : repoBase;
}

/** Options for {@link createGitHubSecretsRest}. */
export interface GitHubSecretsRestOptions {
  /** The bearer token (resolved BY NAME — `GITHUB_TOKEN` — by the caller, FR-011). */
  readonly token: string;
  /** The provider-level default `owner/repo` (or org login for org-kind calls). */
  readonly repository: string;
  /** The API origin (override for GHES/tests). */
  readonly apiUrl?: string;
  /** The injectable transport (default: the global `fetch`). */
  readonly fetch?: FetchLike;
}

/** The raw REST surface the provider composes: public-key GET, sealed PUT, list, delete. */
export interface GitHubSecretsRest {
  publicKey(scope?: GitHubSecretsScope): Promise<{ keyId: string; key: string }>;
  putSecret(
    name: string,
    encryptedValueB64: string,
    keyId: string,
    scope?: GitHubSecretsScope,
  ): Promise<void>;
  listSecrets(scope?: GitHubSecretsScope): Promise<readonly SecretsMeta[]>;
  deleteSecret(name: string, scope?: GitHubSecretsScope): Promise<void>;
}

/** Build the REST surface over the injectable fetch port. */
export function createGitHubSecretsRest(opts: GitHubSecretsRestOptions): GitHubSecretsRest {
  const api = (opts.apiUrl ?? 'https://api.github.com').replace(/\/$/, '');
  const transport: FetchLike =
    opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${opts.token}`,
    'x-github-api-version': '2022-11-28',
  };

  async function request(method: string, path: string, body?: unknown): Promise<unknown> {
    const url = `${api}${path}`;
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
      throw new GitHubSecretsApiError(res.status, url, detail);
    }
    if (res.status === 204) return undefined;
    try {
      return await res.json();
    } catch {
      return undefined; // 201/204-shaped success with no JSON body
    }
  }

  return {
    async publicKey(scope) {
      const raw = (await request('GET', `${basePathFor(opts.repository, scope)}/actions/secrets/public-key`)) as {
        key_id?: unknown;
        key?: unknown;
      };
      return { keyId: String(raw?.key_id ?? ''), key: String(raw?.key ?? '') };
    },
    async putSecret(name, encryptedValueB64, keyId, scope) {
      const body: Record<string, unknown> = { encrypted_value: encryptedValueB64, key_id: keyId };
      if (scopeKindOf(scope) === 'org') body['visibility'] = scope?.visibility ?? 'all';
      await request('PUT', `${basePathFor(opts.repository, scope)}/actions/secrets/${encodeURIComponent(name)}`, body);
    },
    async listSecrets(scope) {
      const raw = (await request('GET', `${basePathFor(opts.repository, scope)}/actions/secrets`)) as {
        secrets?: ReadonlyArray<{ name?: unknown; updated_at?: unknown }>;
      };
      return (raw?.secrets ?? []).map((s) => ({
        name: String(s.name ?? ''),
        ...(s.updated_at !== undefined ? { updatedAt: String(s.updated_at) } : {}),
        ...(scope !== undefined ? { scope } : {}),
      }));
    },
    async deleteSecret(name, scope) {
      await request('DELETE', `${basePathFor(opts.repository, scope)}/actions/secrets/${encodeURIComponent(name)}`);
    },
  };
}
