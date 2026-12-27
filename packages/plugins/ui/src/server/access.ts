/**
 * Local access control for the dashboard + PTY socket (NFR-008).
 *
 * The dashboard is a LOCAL, authenticated tool. By DEFAULT we (a) bind to loopback only (never
 * `0.0.0.0`) so it is not exposed on the network, and (b) mint a per-session capability token the
 * browser must present (query param / header) on both the HTTP surface and the WebSocket upgrade —
 * so a stray local process cannot drive the agent console.
 *
 * NFR-008: the access contract is CONFIGURABLE across three
 * {@link DashboardAccessMode}s, with `loopback-token` (the above) the secure DEFAULT. `loopback-only`
 * drops the token (any local process can reach it); `lan-token` widens the bind to `0.0.0.0` (still
 * token-gated) so another device on the LAN can reach the dashboard — both are deliberate opt-ins.
 * The token is session-scoped and NEVER written to any workspace file.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';

/** The loopback host the server binds to — never the wildcard address. */
export const LOOPBACK_HOST = '127.0.0.1';

/** Default entropy (in bytes) of a minted session token — 24 bytes ≈ 192 bits. */
export const DEFAULT_SESSION_TOKEN_BYTES = 24;

/** Minimum token entropy accepted; below this a token is too weak to gate the agent console. */
const MIN_SESSION_TOKEN_BYTES = 16;

/** How the dashboard server is exposed + gated (NFR-008). `loopback-token` is the secure default. */
export type DashboardAccessMode =
  | 'loopback-token' // bind 127.0.0.1 + a session token (the secure default)
  | 'loopback-only' // bind 127.0.0.1, NO token — any local process can reach it (deliberate opt-out)
  | 'lan-token'; // bind 0.0.0.0 (LAN-reachable) + a session token (opt-in for another device)

/** The wildcard bind address used ONLY by the explicit `lan-token` opt-in. */
export const LAN_HOST = '0.0.0.0';

/** Options for {@link createSessionAccess}. A bare `number` is still accepted as `tokenBytes` (legacy). */
export interface CreateSessionAccessOptions {
  /** Exposure mode (default `loopback-token`). */
  readonly mode?: DashboardAccessMode;
  /** Token entropy in bytes (default {@link DEFAULT_SESSION_TOKEN_BYTES}); ignored for `loopback-only`. */
  readonly tokenBytes?: number;
  /**
   * A FIXED token instead of a minted one (additive, Ever One parity R73/R101): a hosting platform
   * that calls the JSON API server-side (e.g. Ever One's `EVER_UI_TOKEN`) supplies the token it will
   * present. It must be at least {@link MIN_FIXED_TOKEN_LENGTH} characters (never weaker than a minted
   * token); it is compared in constant time like a minted one. Ignored for `loopback-only` — and a
   * platform must not pair a fixed token with that mode (the token gate is the point).
   */
  readonly token?: string;
}

/** The shortest FIXED token accepted (32 chars ≈ the 24-byte minted default, base64url/hex). */
export const MIN_FIXED_TOKEN_LENGTH = 32;

/** A fixed token must be URL-safe as-is (it rides `?t=` unencoded): base64url / hex characters only. */
const FIXED_TOKEN_RE = /^[A-Za-z0-9_-]+$/;

/** A session capability for one served dashboard instance. */
export interface SessionAccess {
  /** The exposure mode this session was minted for. */
  readonly mode: DashboardAccessMode;
  /** The bind host the server listens on (loopback for `loopback-*`, `0.0.0.0` for `lan-token`). */
  readonly host: string;
  /** The per-session token the browser must present, or `null` when token gating is OFF (`loopback-only`). */
  readonly token: string | null;
  /** Constant-time check of a presented token. ALWAYS true when {@link token} is null (gating disabled). */
  verify(presented: string | undefined | null): boolean;
}

/**
 * Mint a fresh session access capability for the given {@link DashboardAccessMode} (default
 * `loopback-token`).
 *
 * @param opts - a {@link CreateSessionAccessOptions} object, or (LEGACY) a bare `number` read as
 *   `tokenBytes`. A zero-argument call is byte-identical to before: loopback bind + a 24-byte token.
 * @throws RangeError if `tokenBytes` is below {@link MIN_SESSION_TOKEN_BYTES} (too weak to be safe).
 */
export function createSessionAccess(
  opts: number | CreateSessionAccessOptions = {},
): SessionAccess {
  // Back-compat: a bare number is the legacy positional `tokenBytes`.
  const { mode = 'loopback-token', tokenBytes = DEFAULT_SESSION_TOKEN_BYTES } =
    typeof opts === 'number' ? { tokenBytes: opts } : opts;
  const fixed = typeof opts === 'number' ? undefined : opts.token;
  const host = mode === 'lan-token' ? LAN_HOST : LOOPBACK_HOST;

  // A platform's fixed token exists to GATE — pairing it with the ungated mode is refused (R73: a
  // loopback-only framework UI is never used by a platform).
  if (fixed !== undefined && mode === 'loopback-only') {
    throw new RangeError('createSessionAccess: a fixed token cannot be combined with the ungated `loopback-only` mode.');
  }
  // `loopback-only` is the deliberate opt-OUT of token gating: no token is minted and `verify`
  // accepts anything. The loopback bind still keeps the surface off the network.
  if (mode === 'loopback-only') {
    return { mode, host, token: null, verify: () => true };
  }

  if (fixed !== undefined && (fixed.length < MIN_FIXED_TOKEN_LENGTH || !FIXED_TOKEN_RE.test(fixed))) {
    throw new RangeError(
      `createSessionAccess: a fixed token must be at least ${MIN_FIXED_TOKEN_LENGTH} URL-safe characters ` +
        `([A-Za-z0-9_-]; got ${fixed.length} characters).`,
    );
  }
  if (fixed === undefined && (!Number.isInteger(tokenBytes) || tokenBytes < MIN_SESSION_TOKEN_BYTES)) {
    throw new RangeError(
      `createSessionAccess: tokenBytes must be an integer >= ${MIN_SESSION_TOKEN_BYTES} (got ${tokenBytes}).`,
    );
  }
  const token = fixed ?? randomBytes(tokenBytes).toString('base64url');
  const expected = Buffer.from(token);
  return {
    mode,
    host,
    token,
    verify(presented) {
      if (typeof presented !== 'string' || presented.length === 0) return false;
      const got = Buffer.from(presented);
      // Length check before timingSafeEqual (which throws on a length mismatch) — and a constant-time
      // compare otherwise, so token verification leaks no timing signal about the secret.
      if (got.length !== expected.length) return false;
      return timingSafeEqual(got, expected);
    },
  };
}

/**
 * Compose the local URL a browser opens, embedding the session token.
 *
 * The URL is ALWAYS built on the LOOPBACK host (never `access.host`, which may be the `0.0.0.0`
 * wildcard for `lan-token` and is not browsable) so the local user's link can never be pointed
 * off-box. `path` resolves relative to the loopback origin; the `?t=` token is appended only when
 * token gating is on (absent for `loopback-only`).
 */
export function localUrl(port: number, access: SessionAccess, path = '/'): string {
  // Resolve `path` against the loopback origin so a value like "settings" or "/projects/x" both work
  // and an absolute-URL string can never escape the loopback origin.
  const url = new URL(path, `http://${LOOPBACK_HOST}:${port}`);
  if (access.token !== null) url.searchParams.set('t', access.token);
  return url.toString();
}
