/**
 * ops/ever-one-session — how the `0` verbs reach Ever One (Ever One parity R108).
 *
 * One seam for every hosted verb (`login`, `logout`, `whoami`, `link`, `pull`): the credential
 * store, the environment and the `fetch` the {@link createEverOneClient} uses. The shipped defaults
 * are the real ones (the owner-only file store under `EVER_CONFIG_DIR | ~/.ever`, `process.env`, the
 * global `fetch`); a test injects a memory store + a scripted fetch, so no test ever touches the
 * network or the operator's real login.
 *
 * A data repo is bound to Ever One when its `link.target` (or `deploy:` token) names the Ever One
 * target — `ever`, the alias `ever-one`, or the package name `@ever-zero/deploy-ever` (the same tokens
 * Ever One writes into `ever.yml`).
 */

import {
  createEverOneClient,
  fileCredentialStore,
  configDir,
  resolveSession,
  type EverOneClient,
  type EverOneSession,
  type CredentialStore,
  type FetchLike,
} from "@ever-zero/ever-one";

/** The injectable environment of the hosted verbs (all optional; the defaults are the real ones). */
export interface EverOneDeps {
  /** Where logins are kept (default: the file store under `EVER_CONFIG_DIR | ~/.ever`). */
  readonly store?: CredentialStore;
  /** The environment `EVER_ONE_HOST` / `EVER_ONE_TOKEN` are read from (default `process.env`). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** The fetch the `/v1` client uses (default the global `fetch`). */
  readonly fetchImpl?: FetchLike;
}

/** The deploy-target tokens that mean "this data repo is hosted on Ever One". */
export const EVER_ONE_TARGET_TOKENS: readonly string[] = ["ever", "ever-one", "deploy-ever", "@ever-zero/deploy-ever"];

/** Whether a `link.target` / deploy token names the Ever One target. */
export function isEverOneTarget(target: string | undefined): boolean {
  return target !== undefined && EVER_ONE_TARGET_TOKENS.includes(target.trim().toLowerCase());
}

/** The credential store the deps name (default the real file store for the deps' environment). */
export function storeFor(deps: EverOneDeps): CredentialStore {
  return deps.store ?? fileCredentialStore({ dir: configDir(deps.env ?? process.env) });
}

/** Resolve the session a hosted verb should use for `host` (or the default host), or `null`. */
export async function hostedSession(deps: EverOneDeps, host?: string): Promise<EverOneSession | null> {
  return resolveSession({ ...(host !== undefined ? { host } : {}), env: deps.env ?? process.env, store: storeFor(deps) });
}

/** A `/v1` client for a session. */
export function hostedClient(session: Pick<EverOneSession, "host" | "token">, deps: EverOneDeps): EverOneClient {
  return createEverOneClient({
    baseUrl: session.host,
    token: session.token,
    ...(deps.fetchImpl !== undefined ? { fetchImpl: deps.fetchImpl } : {}),
  });
}

/**
 * The typed error code for a credential-store failure: a corrupt or unreadable file
 * (`CredentialsFileError`, never overwritten) vs. a store that cannot be WRITTEN (a read-only
 * directory or file, a disk error). Matched by name, so another copy of `@ever-zero/ever-one` still maps.
 */
export function credentialsErrorCode(err: unknown): "credentials-file-unreadable" | "credentials-not-writable" {
  return err instanceof Error && err.name === "CredentialsFileError" ? "credentials-file-unreadable" : "credentials-not-writable";
}

/**
 * An Ever One 404 (an unknown deployment id, …). Keyed on the error's `ever-one…` code, not on
 * `instanceof` (the bundled `deploy-ever` may load its own copy of `@ever-zero/ever-one`) — so another
 * provider's error that merely carries `status: 404` is never mistaken for it. With `deploymentId`, the
 * failed route must name that deployment (a 404 on the PROJECT — e.g. `/v1/deployments/current` or
 * `/v1/deployments/rollback` — is not "that deployment is unknown").
 */
export function isEverOneNotFound(err: unknown, deploymentId?: string): boolean {
  if (err === null || typeof err !== "object") return false;
  const { code, status, route } = err as { code?: unknown; status?: unknown; route?: unknown };
  if (!(typeof code === "string" && code.startsWith("ever-one") && status === 404)) return false;
  if (deploymentId === undefined) return true;
  return typeof route === "string" && route.includes(`/v1/deployments/${encodeURIComponent(deploymentId)}`);
}
