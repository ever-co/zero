/**
 * ops/hosted-settings-http — the LIVE leg of `0 pull`: a `fetch`-based {@link HostedSettingsSource}
 * that reads the hosted project's settings from the hosted project API (FR-008, §70.5).
 *
 * `0 pull`'s LOCAL merge leg (`DeployOps.pull` → {@link mergeHostedSettings}) already EXECUTES against
 * any wired {@link HostedSettingsSource}; until now the only wired source was an in-memory `fakeHosted()`
 * in tests. This module supplies the REAL source: it GETs the project-settings endpoint with the login
 * token (resolved by NAME from the OS credential store / env — Principle 9, never inlined in ever.yml),
 * and returns the {@link HostedProjectSettings} shape the merge reconciles into the doc.
 *
 * NO vendor SDK: a single `fetch` to a REST endpoint (the AI-Gateway / hosted-platform convention used
 * across the repo). The endpoint is configurable so a loopback hosted-settings server (CLI fake F6) can
 * stand in for the real `one-app.ever.co` project API with no credential — the SAME code path the live
 * fetch uses, pointed at `http://127.0.0.1:<port>`.
 */

import type { Environment } from "./contracts.js";
import type { HostedProjectSettings, HostedSettingsSource } from "./deploy-ops.js";

/** Where + how the hosted project-settings fetch authenticates. */
export interface HostedSettingsHttpOptions {
  /** The hosted project API base, e.g. `https://one-app.ever.co` or a loopback `http://127.0.0.1:<port>`. */
  readonly baseUrl: string;
  /**
   * The login bearer token (resolved by NAME from the OS credential store / env by the caller). When
   * absent, the request is sent unauthenticated — the loopback fake accepts it; the live API would 401,
   * which surfaces as a clear pull failure rather than a silent empty merge.
   */
  readonly token?: string;
  /** The bound project id (from ever.yml `link.project`); appended so the API scopes to one project. */
  readonly project?: string;
  /** Injected fetch (tests pass a loopback-bound fetch); defaults to the global `fetch`. */
  readonly fetchImpl?: typeof fetch;
  /** Abort the request after this many ms (defaults to 15s) so a hung API never wedges the verb. */
  readonly timeoutMs?: number;
}

/** Raised when the hosted project API returns a non-2xx — surfaced by `0 pull` as `pull-failed`. */
export class HostedSettingsFetchError extends Error {
  readonly code = "hosted-settings-fetch-failed" as const;
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`hosted project settings fetch failed: HTTP ${status}`);
    this.name = "HostedSettingsFetchError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Build the REAL `HostedSettingsSource` for `0 pull`. The returned source `fetch(env)`es the hosted
 * project-settings endpoint and returns the parsed {@link HostedProjectSettings}; `mergeHostedSettings`
 * (the LOCAL leg) then reconciles it into ever.yml as a reviewable, by-NAME data diff (Principle 9).
 *
 * The endpoint shape is `GET <baseUrl>/api/projects/settings?project=<id>&env=<env>` with a
 * `Authorization: Bearer <token>` header — the convention the loopback fake (F6) and the live API share.
 */
export function httpHostedSettings(opts: HostedSettingsHttpOptions): HostedSettingsSource {
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  return {
    async fetch(env?: Environment): Promise<HostedProjectSettings | null> {
      const url = new URL("/api/projects/settings", opts.baseUrl);
      if (opts.project !== undefined) url.searchParams.set("project", opts.project);
      if (env !== undefined) url.searchParams.set("env", env);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await doFetch(url.toString(), {
          method: "GET",
          headers: {
            accept: "application/json",
            ...(opts.token !== undefined ? { authorization: `Bearer ${opts.token}` } : {}),
          },
          signal: controller.signal,
        });
        if (res.status === 204 || res.status === 404) return null; // no settings for this scope.
        if (!res.ok) {
          throw new HostedSettingsFetchError(res.status, await safeText(res));
        }
        const json = (await res.json()) as unknown;
        return normalizeHostedSettings(json);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** Best-effort read of a response body for an error message (never throws). */
async function safeText(res: { text(): Promise<string> }): Promise<string> {
  try {
    return (await res.text()).slice(0, 500);
  } catch {
    return "";
  }
}

/**
 * Narrow the API JSON to the {@link HostedProjectSettings} shape, keeping ONLY the by-name reference
 * fields (`link`, `env`, `environments.<env>.env`). The merge leg re-checks for literal secret values
 * (Principle 9); this normalizer just shapes the object so an over-broad API payload can't smuggle
 * unexpected keys into the doc.
 */
export function normalizeHostedSettings(json: unknown): HostedProjectSettings | null {
  if (typeof json !== "object" || json === null) return null;
  const o = json as Record<string, unknown>;
  const out: { link?: { project?: string; target?: string }; env?: Record<string, string>; environments?: Record<string, { env?: Record<string, string> }> } = {};

  if (typeof o["link"] === "object" && o["link"] !== null) {
    const l = o["link"] as Record<string, unknown>;
    const link: { project?: string; target?: string } = {};
    if (typeof l["project"] === "string") link.project = l["project"];
    if (typeof l["target"] === "string") link.target = l["target"];
    out.link = link;
  }
  if (typeof o["env"] === "object" && o["env"] !== null) {
    out.env = stringMap(o["env"] as Record<string, unknown>);
  }
  if (typeof o["environments"] === "object" && o["environments"] !== null) {
    const envs: Record<string, { env?: Record<string, string> }> = {};
    for (const [scope, val] of Object.entries(o["environments"] as Record<string, unknown>)) {
      if (typeof val === "object" && val !== null && typeof (val as Record<string, unknown>)["env"] === "object") {
        envs[scope] = { env: stringMap((val as Record<string, unknown>)["env"] as Record<string, unknown>) };
      }
    }
    out.environments = envs;
  }
  return out;
}

/** Keep only the string-valued entries of an object (the by-name references). */
function stringMap(obj: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}
