/**
 * @ever-zero/ever-one — the typed `/v1` client (Ever One parity R108; used by `0 login`/`whoami`/`link`/
 * `pull`, by @ever-zero/deploy-ever for the deploy family and by @ever-zero/provider-secrets-ever-one).
 *
 * Vendor-free: one injectable `fetch` (the global one by default) and a per-call timeout, so a
 * loopback fake Ever One drives the SAME code path the live host does. Every call sends
 * `Authorization: Bearer <key>` and `accept: application/json`; a non-2xx answer becomes a typed
 * {@link EverOneApiError} (or {@link EverOneSignedOutError} for 401 / 403 `sign in required`).
 *
 * The key is NEVER part of an error message, a URL or a log line (Principle 9).
 */

import { EverOneApiError, EverOneSignedOutError } from "./errors.js";
import type {
  CreateDeploymentInput,
  CurrentDeployment,
  Deployment,
  DeploymentPage,
  Domain,
  DomainMirrorResult,
  LogPage,
  LogsQuery,
  Project,
  ProjectSettings,
  RollbackInput,
  SecretList,
  WhoAmI,
} from "./types.js";

/** The fetch shape the client needs (the global `fetch` satisfies it). */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Options for {@link createEverOneClient}. */
export interface EverOneClientOptions {
  /** The host ORIGIN (`https://one-app.ever.co`) — see `hostOrigin`. */
  readonly baseUrl: string;
  /** The API key. Absent ⇒ calls go out unauthenticated (only useful against a loopback fake). */
  readonly token?: string;
  /** Injected fetch (tests pass a loopback-bound one); default the global `fetch`. */
  readonly fetchImpl?: FetchLike;
  /** Abort a call after this many ms (default 30 s) so a hung host never wedges a verb. */
  readonly timeoutMs?: number;
}

/** The query values a call may carry (an `undefined` value is skipped). */
type Query = Readonly<Record<string, string | number | boolean | undefined>>;

/** The typed `/v1` surface. */
export interface EverOneClient {
  /** The origin this client calls. */
  readonly baseUrl: string;
  /** `GET /v1/ever-auth/whoami[?project=]` — 401 ⇒ {@link EverOneSignedOutError}. */
  whoami(project?: string): Promise<WhoAmI>;
  /** `GET /v1/projects` — every project in the key's workspace. */
  listProjects(): Promise<readonly Project[]>;
  /** `GET /v1/projects/{slug}`. */
  getProject(slug: string): Promise<Project>;
  /**
   * `GET /api/projects/settings?project=&env=[&resolve=1]` — the by-name env (values with `resolve`).
   * An unknown project (or one in another workspace) is a 404 {@link EverOneApiError}, never "empty";
   * `null` only for a 204 (no settings).
   */
  projectSettings(slug: string, opts?: { env?: string; resolve?: boolean }): Promise<ProjectSettings | null>;
  /** `POST /v1/deployments` — start a deployment (built by Ever One from Git at `ref`). */
  createDeployment(input: CreateDeploymentInput): Promise<Deployment>;
  /** `GET /v1/deployments/{id}`. */
  getDeployment(id: string): Promise<Deployment>;
  /** `GET /v1/deployments?project=&env=&limit=&cursor=` (newest first). */
  listDeployments(q?: { project?: string; env?: string; limit?: number; cursor?: string }): Promise<DeploymentPage>;
  /** `GET /v1/deployments/current?project=` — what serves each environment / per-ref preview. */
  currentDeployments(project: string): Promise<readonly CurrentDeployment[]>;
  /** `POST /v1/deployments/{id}/promote` — re-point PRODUCTION at that deployment's render (no rebuild). */
  promoteDeployment(id: string): Promise<Deployment>;
  /** `POST /v1/deployments/rollback` — re-point an environment (or per-ref preview) at an earlier render. */
  rollbackDeployment(input: RollbackInput): Promise<Deployment>;
  /** `POST /v1/deployments/{id}/cancel`. */
  cancelDeployment(id: string): Promise<Deployment>;
  /** `GET /v1/secrets?project=&environment=` — names + metadata, never values. */
  listSecrets(q?: { project?: string; environment?: string }): Promise<SecretList>;
  /** `PUT /v1/secrets` — set one value in the selected backend. */
  putSecret(input: { project?: string; environment: string; name: string; value: string }): Promise<void>;
  /**
   * `DELETE /v1/secrets?project=&environment=&name=` — resolves `false` when there was no such
   * secret; any other 404 (an unknown project) is thrown.
   */
  deleteSecret(input: { project?: string; environment: string; name: string }): Promise<boolean>;
  /** `GET /v1/logs` — one page, newest first. */
  queryLogs(q?: LogsQuery): Promise<LogPage>;
  /** `GET /v1/domains`. */
  listDomains(): Promise<readonly Domain[]>;
  /** `POST /v1/domains` — add (pending until verified). */
  addDomain(name: string, method?: "dns-txt" | "dns-cname"): Promise<Domain>;
  /** `GET /v1/domains/{name}`. */
  getDomain(name: string): Promise<Domain>;
  /** `POST /v1/domains/{name}/verify`. */
  verifyDomain(name: string): Promise<Domain>;
  /** `POST /v1/domains/{name}/attach {projects}`. */
  attachDomain(name: string, projects: readonly string[]): Promise<DomainMirrorResult>;
  /** `POST /v1/domains/{name}/detach {projects}`. */
  detachDomain(name: string, projects: readonly string[]): Promise<DomainMirrorResult>;
  /** `DELETE /v1/domains/{name}`. */
  removeDomain(name: string): Promise<void>;
}

/** The problem `detail` Ever One gives an anonymous caller on a key-guarded route. */
const SIGN_IN_REQUIRED = /sign in required/i;

/** Read a failed response into a typed error (problem+json, else the first line of the text). */
async function toError(res: Response, route: string): Promise<EverOneApiError> {
  let text = "";
  try {
    text = await res.text();
  } catch {
    /* an unreadable body — the status alone is the report */
  }
  let kind = `http-${res.status}`;
  let detail = text.split("\n")[0]?.slice(0, 300) ?? "";
  let reason: string | undefined;
  try {
    const problem = JSON.parse(text) as Record<string, unknown>;
    if (typeof problem["type"] === "string") kind = problem["type"].replace(/^urn:ever-one:/, "");
    else if (typeof problem["error"] === "string") kind = problem["error"]; // RFC 6749 (oauth) bodies
    const d = problem["detail"] ?? problem["error_description"] ?? problem["title"];
    if (typeof d === "string") detail = d;
    if (typeof problem["reason"] === "string") reason = problem["reason"];
  } catch {
    /* plain text (an extractor rejection) — keep the first line */
  }
  const signedOut = res.status === 401 || (res.status === 403 && SIGN_IN_REQUIRED.test(detail));
  return signedOut
    ? new EverOneSignedOutError(res.status, kind, detail, reason, route)
    : new EverOneApiError(res.status, kind, detail, reason, route);
}

/** Build the typed client. */
export function createEverOneClient(opts: EverOneClientOptions): EverOneClient {
  const baseUrl = opts.baseUrl.replace(/\/+$/, "");
  const doFetch: FetchLike = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const timeoutMs = opts.timeoutMs ?? 30_000;

  async function call(
    method: string,
    path: string,
    init: { query?: Query; json?: unknown; allow404?: boolean; allowEmpty?: boolean } = {},
  ): Promise<Response | null> {
    const url = new URL(path, `${baseUrl}/`);
    for (const [k, v] of Object.entries(init.query ?? {})) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
    const headers: Record<string, string> = { accept: "application/json" };
    if (opts.token !== undefined) headers["authorization"] = `Bearer ${opts.token}`;
    if (init.json !== undefined) headers["content-type"] = "application/json";
    const route = `${method} ${url.pathname}`;
    // One deadline for the whole exchange — headers AND body (a host that stalls mid-body still times out).
    const res = await doFetch(url.toString(), {
      method,
      headers,
      ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (init.allow404 && res.status === 404) return null;
    if (!res.ok) throw await toError(res, route);
    return res;
  }

  async function json<T>(method: string, path: string, init: { query?: Query; json?: unknown } = {}): Promise<T> {
    const res = (await call(method, path, init))!;
    return (await res.json()) as T;
  }

  const enc = encodeURIComponent;

  return {
    baseUrl,
    whoami: (project) => json<WhoAmI>("GET", "/v1/ever-auth/whoami", { query: { project } }),
    listProjects: async () => (await json<{ projects: Project[] }>("GET", "/v1/projects")).projects ?? [],
    getProject: (slug) => json<Project>("GET", `/v1/projects/${enc(slug)}`),
    async projectSettings(slug, o = {}) {
      const res = await call("GET", "/api/projects/settings", {
        query: { project: slug, env: o.env, resolve: o.resolve ? 1 : undefined },
      });
      if (res === null || res.status === 204) return null;
      return (await res.json()) as ProjectSettings;
    },
    createDeployment: (input) =>
      json<Deployment>("POST", "/v1/deployments", {
        json: {
          project: input.project,
          environment: input.environment,
          ...(input.ref !== undefined ? { ref: input.ref } : {}),
          ...(input.target !== undefined ? { target: input.target } : {}),
        },
      }),
    getDeployment: (id) => json<Deployment>("GET", `/v1/deployments/${enc(id)}`),
    listDeployments: (q = {}) =>
      json<DeploymentPage>("GET", "/v1/deployments", {
        query: { project: q.project, env: q.env, limit: q.limit, cursor: q.cursor },
      }),
    currentDeployments: (project) =>
      json<CurrentDeployment[]>("GET", "/v1/deployments/current", { query: { project } }),
    promoteDeployment: (id) => json<Deployment>("POST", `/v1/deployments/${enc(id)}/promote`),
    rollbackDeployment: (input) =>
      json<Deployment>("POST", "/v1/deployments/rollback", {
        json: {
          project: input.project,
          ...(input.environment !== undefined ? { environment: input.environment } : {}),
          ...(input.ref !== undefined ? { ref: input.ref } : {}),
          ...(input.to !== undefined ? { to: input.to } : {}),
        },
      }),
    cancelDeployment: (id) => json<Deployment>("POST", `/v1/deployments/${enc(id)}/cancel`),
    listSecrets: (q = {}) =>
      json<SecretList>("GET", "/v1/secrets", { query: { project: q.project, environment: q.environment } }),
    async putSecret(input) {
      await call("PUT", "/v1/secrets", {
        json: {
          ...(input.project !== undefined ? { project: input.project } : {}),
          environment: input.environment,
          name: input.name,
          value: input.value,
        },
      });
    },
    async deleteSecret(input) {
      try {
        await call("DELETE", "/v1/secrets", {
          query: { project: input.project, environment: input.environment, name: input.name },
        });
        return true;
      } catch (err) {
        // Ever One answers 404 `no such secret` for a missing name — and 404 `project` for an
        // unknown project, which is an error, not "nothing to delete".
        if (err instanceof EverOneApiError && err.status === 404 && /no such secret/i.test(err.detail)) return false;
        throw err;
      }
    },
    queryLogs: (q = {}) =>
      json<LogPage>("GET", "/v1/logs", {
        query: {
          project: q.project,
          deployment: q.deployment,
          level: q.level,
          source: q.source,
          since: q.since,
          until: q.until,
          limit: q.limit,
          cursor: q.cursor,
        },
      }),
    listDomains: () => json<Domain[]>("GET", "/v1/domains"),
    addDomain: (name, method) =>
      json<Domain>("POST", "/v1/domains", { json: { name, ...(method !== undefined ? { method } : {}) } }),
    getDomain: (name) => json<Domain>("GET", `/v1/domains/${enc(name)}`),
    verifyDomain: (name) => json<Domain>("POST", `/v1/domains/${enc(name)}/verify`),
    attachDomain: (name, projects) =>
      json<DomainMirrorResult>("POST", `/v1/domains/${enc(name)}/attach`, { json: { projects } }),
    detachDomain: (name, projects) =>
      json<DomainMirrorResult>("POST", `/v1/domains/${enc(name)}/detach`, { json: { projects } }),
    async removeDomain(name) {
      await call("DELETE", `/v1/domains/${enc(name)}`);
    },
  };
}
