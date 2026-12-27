/**
 * @ever-zero/ever-one — the typed failure vocabulary of an Ever One call.
 *
 * Ever One answers errors as RFC 9457 `application/problem+json`
 * (`{ type: "urn:ever-one:<kind>", title, status, detail, reason? }`); a body it rejects before its
 * handler runs (bad JSON, an unknown field) comes back as plain text. Both become a
 * {@link EverOneApiError} carrying the status, the problem kind and the detail.
 *
 * SIGNED OUT is its own class: an unknown, expired or revoked key resolves to "anonymous", so most
 * `/v1` routes answer **403 `sign in required`** rather than 401 — {@link EverOneSignedOutError}
 * covers both, so callers can say "run `0 login`" instead of "forbidden".
 */

/** A non-2xx answer from Ever One. */
export class EverOneApiError extends Error {
  readonly code: string = "ever-one-api-error";
  constructor(
    /** The HTTP status. */
    readonly status: number,
    /** The problem kind (`not-found`, `forbidden`, `invalid`, …), or `http-<status>` for a non-problem body. */
    readonly kind: string,
    /** The problem detail (or the first line of a plain-text body). */
    readonly detail: string,
    /** The machine `reason`, when the problem carried one (ever-auth uses it). */
    readonly reason?: string,
    /** The method + path that failed (no query string — it may carry a project slug, never a secret). */
    readonly route?: string,
  ) {
    super(`Ever One ${route ? `${route} ` : ""}answered ${status} ${kind}${detail ? `: ${detail}` : ""}`);
    this.name = "EverOneApiError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** The key is missing, unknown, expired or revoked — the caller should sign in again. */
export class EverOneSignedOutError extends EverOneApiError {
  override readonly code = "ever-one-signed-out";
  constructor(status: number, kind: string, detail: string, reason?: string, route?: string) {
    super(status, kind, detail, reason, route);
    this.name = "EverOneSignedOutError";
    this.message = `not signed in to Ever One (${status}${detail ? ` ${detail}` : ""}) — run \`0 login\``;
  }
}

/** No key could be resolved for the host (no `EVER_ONE_TOKEN`, no stored login). */
export class EverOneNotLoggedInError extends Error {
  readonly code = "ever-one-not-logged-in" as const;
  constructor(readonly host: string) {
    super(`not logged in to Ever One at ${host} — run \`0 login\` (or set EVER_ONE_TOKEN)`);
    this.name = "EverOneNotLoggedInError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** True for a 404 answer (an unknown project, deployment, domain, …). */
export function isNotFound(err: unknown): err is EverOneApiError {
  return err instanceof EverOneApiError && err.status === 404;
}

/** True when the failure means "sign in again". */
export function isSignedOut(err: unknown): err is EverOneSignedOutError {
  return err instanceof EverOneSignedOutError;
}
