/**
 * test/live/vercel-api.ts — a tiny REAL Vercel REST API client used by the live deploy tests
 * (L18–L20). The `vercel` CLI is NOT installed in this environment, so the deploy is performed by
 * POST-ing inline files to `https://api.vercel.com/v13/deployments` with a `Bearer VERCEL_TOKEN`
 * (the documented credential header). Everything here is plain `fetch` against the public REST API;
 * no SDK, no CLI, no extra dependency.
 *
 * This module is intentionally minimal and only covers the endpoints the live tests exercise:
 *   - GET    /v2/user                          — the real-token auth probe (L18 proof of a valid token)
 *   - POST   /v13/deployments                  — create a REAL deployment from inline files
 *   - GET    /v13/deployments/:id              — poll a deployment to READY (L18) / inspect (L20)
 *   - GET    /v6/deployments                   — list deployments (L19/L20)
 *   - GET    /v3/deployments/:id/events        — fetch real build events/logs (L20)
 *   - PATCH  /v9/projects/:id                  — toggle SSO deployment protection so the *.vercel.app
 *                                                 URL is publicly fetchable (this team protects all
 *                                                 generated URLs by default → 401 without this)
 *   - DELETE /v9/projects/:id                  — clean up the throwaway project after the test
 *
 * The team scope is auto-discovered from GET /v2/user → defaultTeamId (falling back to the sole team),
 * and every request carries `?teamId=` when a team owns the token, mirroring how the CLI scopes calls.
 */

export interface VercelClient {
  readonly token: string;
  teamId: string | undefined;
  user: { username?: string; uid?: string } | null;
}

const API = "https://api.vercel.com";

function authHeaders(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}`, "content-type": "application/json" };
}

/** Append the discovered team scope (if any) to a path's query string. */
function scoped(client: VercelClient, path: string): string {
  if (!client.teamId) return `${API}${path}`;
  const sep = path.includes("?") ? "&" : "?";
  return `${API}${path}${sep}teamId=${encodeURIComponent(client.teamId)}`;
}

async function asJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  try {
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    return { _raw: text };
  }
}

/**
 * The REAL auth probe: GET /v2/user with the Bearer token. Returns the authenticated user + the team
 * scope to use for subsequent calls. This is the live proof that VERCEL_TOKEN is a genuine, valid
 * credential — it talks to the real API and 200s only for a real token.
 *
 * Scope selection is DELIBERATE, not naive: the user's `defaultTeamId` may point at a SAML-enforced
 * team a non-SSO API token CANNOT deploy to (Vercel returns 403 `saml` for those). So we pick a
 * DEPLOYABLE team from GET /v2/teams — preferring an explicit `VERCEL_TEAM_ID` override, then the
 * first team that does NOT enforce SAML SSO. If none is found we leave `teamId` undefined so the
 * token's own default deploy scope (e.g. a personal/owner team) is used.
 */
export async function probeUser(token: string): Promise<VercelClient> {
  const res = await fetch(`${API}/v2/user`, { headers: authHeaders(token) });
  if (!res.ok) {
    throw new Error(`[vercel] GET /v2/user failed: HTTP ${res.status} ${await res.text()}`);
  }
  const body = await asJson(res);
  const user = (body.user as { username?: string; uid?: string }) ?? {};
  const client: VercelClient = { token, teamId: undefined, user };

  // An explicit override always wins (lets an operator pin the deploy scope).
  const override = process.env.VERCEL_TEAM_ID;
  if (override && override.trim()) {
    client.teamId = override.trim();
    return client;
  }

  // Otherwise choose a team the token can actually deploy to: skip SAML-enforced teams (a 403 trap).
  const teamsRes = await fetch(`${API}/v2/teams`, { headers: authHeaders(token) });
  if (teamsRes.ok) {
    const tb = await asJson(teamsRes);
    const teams =
      (tb.teams as Array<{ id: string; saml?: { enforced?: boolean } }>) ?? [];
    const deployable = teams.find((t) => !t.saml?.enforced);
    if (deployable) client.teamId = deployable.id;
  }
  return client;
}

/** A single inline file to deploy. `data` is the literal file body (utf8 string). */
export interface InlineFile {
  readonly file: string;
  readonly data: string;
}

/** The exact request body shape POSTed to /v13/deployments (asserted by the loopback fake too). */
export interface CreateDeploymentRequest {
  readonly name: string;
  readonly files: ReadonlyArray<InlineFile>;
  readonly target?: "production" | "staging";
  readonly projectSettings: {
    readonly framework: null;
    readonly buildCommand: null;
    readonly installCommand: null;
    readonly outputDirectory: null;
  };
}

export interface CreatedDeployment {
  readonly id: string;
  readonly url: string;
  readonly readyState: string;
  readonly projectId?: string;
  readonly raw: Record<string, unknown>;
}

/** Build a no-build, static inline-files deploy request (the platform serves the files verbatim). */
export function buildStaticDeployRequest(
  name: string,
  files: ReadonlyArray<InlineFile>,
): CreateDeploymentRequest {
  return {
    name,
    files,
    // No framework + null build/install/output ⇒ Vercel serves the inline files directly (no build
    // step), which is exactly what we want for a creds-free, deterministic static deploy.
    projectSettings: {
      framework: null,
      buildCommand: null,
      installCommand: null,
      outputDirectory: null,
    },
  };
}

/** POST /v13/deployments — perform the REAL deployment from inline files. */
export async function createDeployment(
  clientOrToken: VercelClient | string,
  req: CreateDeploymentRequest,
  baseUrl: string = API,
): Promise<CreatedDeployment> {
  const token = typeof clientOrToken === "string" ? clientOrToken : clientOrToken.token;
  const teamId = typeof clientOrToken === "string" ? undefined : clientOrToken.teamId;
  const qs = `?skipAutoDetectionConfirmation=1${teamId ? `&teamId=${encodeURIComponent(teamId)}` : ""}`;
  const url = `${baseUrl}/v13/deployments${qs}`;
  const res = await fetch(url, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify(req),
  });
  const body = await asJson(res);
  if (!res.ok) {
    throw new Error(
      `[vercel] POST /v13/deployments failed: HTTP ${res.status} ${JSON.stringify(body.error ?? body)}`,
    );
  }
  return {
    id: String(body.id ?? ""),
    url: String(body.url ?? ""),
    readyState: String(body.readyState ?? body.status ?? "INITIALIZING"),
    projectId: typeof body.projectId === "string" ? body.projectId : undefined,
    raw: body,
  };
}

/** GET /v13/deployments/:id — inspect a single deployment (poll target + L20 inspect). */
export async function getDeployment(
  client: VercelClient,
  id: string,
): Promise<Record<string, unknown>> {
  const res = await fetch(scoped(client, `/v13/deployments/${id}`), {
    headers: authHeaders(client.token),
  });
  if (!res.ok) {
    throw new Error(`[vercel] GET /v13/deployments/${id} failed: HTTP ${res.status}`);
  }
  return asJson(res);
}

/** Poll a deployment until READY/ERROR/CANCELED or the deadline; returns the final state + url. */
export async function pollUntilReady(
  client: VercelClient,
  id: string,
  opts: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<{ state: string; url: string }> {
  const deadline = Date.now() + (opts.timeoutMs ?? 120_000);
  const interval = opts.intervalMs ?? 3_000;
  let state = "INITIALIZING";
  let url = "";
  while (Date.now() < deadline) {
    const d = await getDeployment(client, id);
    state = String(d.readyState ?? d.status ?? state);
    url = String(d.url ?? url);
    if (state === "READY" || state === "ERROR" || state === "CANCELED") break;
    await new Promise((r) => setTimeout(r, interval));
  }
  return { state, url };
}

/** GET /v6/deployments — list deployments (L19/L20: the created deploy appears in the list). */
export async function listDeployments(
  client: VercelClient,
  opts: { projectId?: string; limit?: number } = {},
): Promise<Array<Record<string, unknown>>> {
  const params = new URLSearchParams();
  params.set("limit", String(opts.limit ?? 20));
  if (opts.projectId) params.set("projectId", opts.projectId);
  const res = await fetch(scoped(client, `/v6/deployments?${params.toString()}`), {
    headers: authHeaders(client.token),
  });
  if (!res.ok) throw new Error(`[vercel] GET /v6/deployments failed: HTTP ${res.status}`);
  const body = await asJson(res);
  return (body.deployments as Array<Record<string, unknown>>) ?? [];
}

/** GET /v3/deployments/:id/events — real build events / logs (L20: logs are retrievable). */
export async function getDeploymentEvents(
  client: VercelClient,
  id: string,
): Promise<Array<Record<string, unknown>>> {
  const res = await fetch(scoped(client, `/v3/deployments/${id}/events?limit=20`), {
    headers: authHeaders(client.token),
  });
  if (!res.ok) throw new Error(`[vercel] GET /v3/deployments/${id}/events failed: HTTP ${res.status}`);
  const body = await asJson(res);
  // The events endpoint returns an array (or {events:[...]} on some shapes); normalise to an array.
  if (Array.isArray(body)) return body as Array<Record<string, unknown>>;
  return (body.events as Array<Record<string, unknown>>) ?? [];
}

/**
 * PATCH /v9/projects/:idOrName — toggle the project's SSO deployment protection. This team protects
 * EVERY generated `*.vercel.app` URL by default (`ssoProtection.deploymentType: all_except_custom_domains`),
 * which returns 401 to an anonymous fetch. Setting `ssoProtection: null` makes the throwaway
 * deployment publicly fetchable so the live test can assert a real, anonymous HTTP 200 + body.
 */
export async function setSsoProtection(
  client: VercelClient,
  projectIdOrName: string,
  value: null | { deploymentType: string },
): Promise<void> {
  const res = await fetch(scoped(client, `/v9/projects/${encodeURIComponent(projectIdOrName)}`), {
    method: "PATCH",
    headers: authHeaders(client.token),
    body: JSON.stringify({ ssoProtection: value }),
  });
  if (!res.ok) {
    throw new Error(
      `[vercel] PATCH /v9/projects/${projectIdOrName} failed: HTTP ${res.status} ${await res.text()}`,
    );
  }
}

/** DELETE /v9/projects/:idOrName — best-effort cleanup of the throwaway project after a test. */
export async function deleteProject(client: VercelClient, projectIdOrName: string): Promise<void> {
  await fetch(scoped(client, `/v9/projects/${encodeURIComponent(projectIdOrName)}`), {
    method: "DELETE",
    headers: authHeaders(client.token),
  }).catch(() => undefined);
}

/**
 * DELETE /v13/deployments/:id — best-effort cleanup of the throwaway DEPLOYMENT after a test.
 *
 * Deleting the project tears the deployment down server-side, but the deployment record can linger in
 * the eventually-consistent `/v6/deployments` listing index (and the edge URL can keep serving the
 * cached body) for a while afterward. Explicitly deleting the deployment by id leaves ZERO trace — the
 * direct GET 404s immediately and the listing settles to empty — which is the side-effect guarantee the
 * live suite must honour (no orphaned deployment from a real, throwaway run). Best-effort: a failure to
 * delete (e.g. the project delete already reaped it → 404) is swallowed so cleanup never throws.
 */
export async function deleteDeployment(client: VercelClient, id: string): Promise<void> {
  if (!id) return;
  await fetch(scoped(client, `/v13/deployments/${encodeURIComponent(id)}`), {
    method: "DELETE",
    headers: authHeaders(client.token),
  }).catch(() => undefined);
}

/**
 * Anonymously GET a `*.vercel.app` URL, polling until it serves HTTP 200 (or the deadline). Disabling
 * SSO deployment protection does not propagate to the edge instantaneously, so a single fetch right
 * after the PATCH can still see a cached 401. This bounded poll waits for the public 200 to settle.
 * Returns the final `{ status, body }` so the caller can assert on both.
 */
export async function fetchPublicUntil200(
  url: string,
  opts: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<{ status: number; body: string }> {
  const deadline = Date.now() + (opts.timeoutMs ?? 60_000);
  const interval = opts.intervalMs ?? 2_500;
  const full = url.startsWith("http") ? url : `https://${url}`;
  let status = 0;
  let body = "";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(full, { redirect: "follow" });
      status = res.status;
      body = await res.text();
      if (status === 200) break;
    } catch {
      // transient network/DNS while the alias settles — keep polling until the deadline
    }
    await new Promise((r) => setTimeout(r, interval));
  }
  return { status, body };
}
