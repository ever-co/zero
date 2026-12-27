/**
 * @ever-zero/deploy-ever — how Ever One reaches a `0 ui` it runs (Ever One parity R73/R101).
 *
 * Ever One renders a project's framework UI by calling its JSON API SERVER-SIDE:
 * `GET /_ever/api/v1/{pages,view}?t=<EVER_UI_TOKEN>` with two headers naming the request's viewer
 * scope — `x-ever-project: <project slug>` and `x-ever-viewer: <Ever One account id>`. The framework
 * token never reaches a browser.
 *
 * {@link everOneUiHosting} turns that into the dashboard's hosted mode: the FIXED token Ever One will
 * present (the session gate) and an `AuthorizationPort` that maps the two headers to a `ViewerScope`
 * for EXACTLY ONE project — never all projects. The port can only NARROW what the token gate already
 * allowed (`@ever-zero/plugin-ui` composes it with any other port), and it DENIES (`null`) a request whose
 * headers are missing, blank, repeated or malformed. The headers are trusted only together with the
 * token: they are read after the token check, and a client cannot reach the port without it.
 */

/** The header Ever One names the request's project in (a project SLUG). */
export const EVER_ONE_PROJECT_HEADER = "x-ever-project";
/** The header Ever One names the request's viewer in (an Ever One account ULID). */
export const EVER_ONE_VIEWER_HEADER = "x-ever-viewer";
/** The env var Ever One sets to the token it presents on every UI API call (≥ 32 chars). */
export const EVER_UI_TOKEN_ENV = "EVER_UI_TOKEN";
/** Optional: the one project this UI serves — when set, a request for another project is denied. */
export const EVER_PROJECT_ENV = "EVER_PROJECT";

/** The pages an Ever One viewer may reach: the (scoped) project list and the per-project views. */
export const EVER_ONE_UI_PAGE_IDS: readonly string[] = ["projects", "project", "single-project"];

/** Ever One's project-slug rule (R70) and its account-id form (a ULID). */
const SLUG_RE = /^[A-Za-z0-9._-]{1,120}$/;
const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/i;

/** Structural mirror of `@ever-zero/plugin-ui`'s `ViewerScope` (a plugin never imports another's internals). */
export interface HostedViewerScope {
  readonly projectIds?: readonly string[];
  readonly allowAllProjects?: boolean;
  readonly pageIds?: readonly string[];
  readonly allowAllPages?: boolean;
  readonly viewer?: string;
}

/** Structural mirror of `@ever-zero/plugin-ui`'s `AuthorizationPort`. */
export interface HostedAuthorizationPort {
  authorize(req: {
    readonly url: string;
    readonly method?: string;
    readonly headers: Readonly<Record<string, string | undefined>>;
  }): HostedViewerScope | null | Promise<HostedViewerScope | null>;
}

/** The dashboard's hosted mode (structural mirror of `@ever-zero/plugin-ui`'s `HostedUiOptions`). */
export interface EverOneUiHosting {
  readonly token: string;
  readonly authorizationPort: HostedAuthorizationPort;
  readonly port?: number;
}

/** Raised when Ever One's UI token is present but too weak to gate the dashboard. */
export class WeakUiTokenError extends Error {
  readonly code = "weak-ui-token" as const;
  constructor(length: number) {
    super(
      `${EVER_UI_TOKEN_ENV} must be at least 32 URL-safe characters ([A-Za-z0-9_-]; got ${length}) — refusing to serve the UI behind it`,
    );
    this.name = "WeakUiTokenError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** One header value, or `undefined` when absent, blank, or repeated (Node joins repeats with ", "). */
function single(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim();
  return v.length === 0 || v.includes(",") ? undefined : v;
}

/**
 * The Ever One narrowing port: `x-ever-project` + `x-ever-viewer` → a scope of exactly that project and
 * its project pages ({@link EVER_ONE_UI_PAGE_IDS}). DENIES (`null`) when a header is missing, blank,
 * repeated or malformed, or — with `project` set — names another project.
 */
export function everOneAuthorizationPort(opts: { readonly project?: string } = {}): HostedAuthorizationPort {
  return {
    authorize(req) {
      const project = single(req.headers[EVER_ONE_PROJECT_HEADER]);
      const viewer = single(req.headers[EVER_ONE_VIEWER_HEADER]);
      if (project === undefined || !SLUG_RE.test(project)) return null;
      if (viewer === undefined || !ULID_RE.test(viewer)) return null;
      if (opts.project !== undefined && opts.project !== project) return null;
      // Project pages only — the workspace-wide pages (deployments, domains, logs, …) are never in scope.
      return { projectIds: [project], pageIds: EVER_ONE_UI_PAGE_IDS, viewer };
    },
  };
}

/**
 * The hosted mode for a `0 ui` Ever One runs, read from its environment: `EVER_UI_TOKEN` (required —
 * absent ⇒ `undefined`, the local dashboard), `EVER_PROJECT` (optional pin), `PORT` (optional).
 * Throws {@link WeakUiTokenError} for a token shorter than 32 characters.
 */
export function everOneUiHosting(env: Readonly<Record<string, string | undefined>> = process.env): EverOneUiHosting | undefined {
  const token = env[EVER_UI_TOKEN_ENV]?.trim();
  if (token === undefined || token.length === 0) return undefined;
  if (token.length < 32 || !/^[A-Za-z0-9_-]+$/.test(token)) throw new WeakUiTokenError(token.length);
  const project = env[EVER_PROJECT_ENV]?.trim();
  const portNum = Number(env["PORT"]);
  return {
    token,
    authorizationPort: everOneAuthorizationPort(project !== undefined && project.length > 0 ? { project } : {}),
    ...(Number.isInteger(portNum) && portNum > 0 && portNum < 65536 ? { port: portNum } : {}),
  };
}
