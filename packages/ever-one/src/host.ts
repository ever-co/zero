/**
 * @ever-zero/ever-one — host config: WHICH Ever One the framework talks to (Ever One parity R108, spec
 * 009 §5).
 *
 * A host is written the way an operator types it (`one-app.ever.co`, `one.acme.dev:8443`,
 * `http://127.0.0.1:8080`) and normalised to an ORIGIN (`https://one-app.ever.co`). The scheme rule is
 * the platform's: HTTPS always, except a loopback host (`localhost`, `127.0.0.1`, `[::1]`), which may
 * be plain HTTP — a dev Ever One. (`*.localhost` names are NOT trusted as loopback: Node resolves
 * them through the system resolver, which is not hard-wired to loopback on every platform.) An explicit `http://` for any other
 * host is REFUSED ({@link InsecureHostError}) so an API key never travels in clear text.
 *
 * Resolution order (first set wins): an explicit value (a `--host` flag) → the `EVER_ONE_HOST`
 * environment variable → the stored default host (the last `0 login`) → `one-app.ever.co`.
 */

/** The hosted Ever One every `0` talks to unless told otherwise. */
export const DEFAULT_EVER_ONE_HOST = "one-app.ever.co";

/** The environment variable that overrides the host (e.g. a staging Ever One in CI). */
export const EVER_ONE_HOST_ENV = "EVER_ONE_HOST";

/** Raised for an `http://` host that is not loopback — an API key must never travel in clear text. */
export class InsecureHostError extends Error {
  readonly code = "insecure-host" as const;
  constructor(readonly host: string) {
    super(`refusing plain http for ${host}: Ever One hosts must use https (only loopback may use http)`);
    this.name = "InsecureHostError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Raised for a host string that is not a usable host (empty, a path, credentials in the URL, …). */
export class InvalidHostError extends Error {
  readonly code = "invalid-host" as const;
  constructor(readonly host: string) {
    super(`not an Ever One host: ${JSON.stringify(host)} (expected e.g. one-app.ever.co or https://one.example.com)`);
    this.name = "InvalidHostError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Is `hostname` a loopback name (the only hosts allowed plain http)? */
export function isLoopbackHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "::1" || /^127(?:\.\d{1,3}){3}$/.test(h);
}

/**
 * Normalise a host as typed into its ORIGIN (`scheme://host[:port]`, no path, no trailing slash).
 * A bare host gets `https://`, or `http://` when it is loopback. Throws {@link InvalidHostError} for
 * a malformed value and {@link InsecureHostError} for an explicit non-loopback `http://`.
 */
export function hostOrigin(host: string): string {
  const raw = host.trim();
  if (raw.length === 0) throw new InvalidHostError(host);
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
  let url: URL;
  try {
    url = new URL(hasScheme ? raw : `https://${raw}`);
  } catch {
    throw new InvalidHostError(host);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new InvalidHostError(host);
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    throw new InvalidHostError(host);
  }
  if (url.pathname !== "/" && url.pathname !== "") throw new InvalidHostError(host);
  const loopback = isLoopbackHostname(url.hostname);
  if (!hasScheme && loopback) url.protocol = "http:";
  if (url.protocol === "http:" && !loopback) throw new InsecureHostError(host);
  return url.origin;
}

/** Inputs to {@link resolveHost}, highest precedence first. */
export interface ResolveHostInput {
  /** An explicit host (a `--host` flag). */
  readonly explicit?: string | undefined;
  /** The environment to read `EVER_ONE_HOST` from (default `process.env`). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** The stored default host (the origin of the last `0 login`). */
  readonly storedDefault?: string | undefined;
}

/** Resolve the Ever One origin to talk to (explicit → env → stored default → one-app.ever.co). */
export function resolveHost(input: ResolveHostInput = {}): string {
  const env = input.env ?? process.env;
  const fromEnv = env[EVER_ONE_HOST_ENV]?.trim();
  const chosen = [input.explicit?.trim(), fromEnv, input.storedDefault?.trim()].find(
    (v): v is string => v !== undefined && v.length > 0,
  );
  return hostOrigin(chosen ?? DEFAULT_EVER_ONE_HOST);
}

/**
 * The credential-store reference NAME `0 login` reports for a host (`@ever-login-<host>`) — the
 * by-name handle (Principle 9), never the token. Kept byte-compatible with the earlier
 * `device-login` naming: the scheme is dropped and every run of other characters becomes `-`.
 */
export function tokenRefFor(host: string): string {
  const bare = host.replace(/^https?:\/\//, "");
  return `@ever-login-${bare.replace(/[^A-Za-z0-9.]+/g, "-").replace(/^-+|-+$/g, "")}`;
}
