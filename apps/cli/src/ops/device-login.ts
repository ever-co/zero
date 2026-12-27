/**
 * ops/device-login — the LIVE leg of `0 login` (FR-002, FR-026): the OAuth 2.0 Device Authorization
 * Grant (RFC 8628) against the auth host (`one-app.ever.co` or a configured Git host).
 *
 * `0 login` is a ONE-SHOT verb: it NEVER opens an interactive prompt (FR-002). The device flow fits
 * that contract exactly — it emits a verification URL + user code for the operator to complete in a
 * browser, then POLLS the token endpoint until the operator approves, exchanging the device code for a
 * REAL access token. The token is then referenced by NAME from the OS credential store (Principle 9),
 * never written into ever.yml.
 *
 * NO vendor SDK and NO credential to START: two `fetch`es (device-code request + token poll), the RFC
 * 8628 convention every OAuth host (and a loopback auth server — CLI fake F6) implements. The fetch +
 * clock are injectable so a loopback auth server stands in for the real host with the SAME exchange.
 */

/** The device-code grant the auth host returns from the device-authorization endpoint (RFC 8628 §3.2). */
export interface DeviceCodeGrant {
  /** The device verification code (sent to the token endpoint while polling). */
  readonly device_code: string;
  /** The end-user code shown to the operator to enter at the verification URL. */
  readonly user_code: string;
  /** The URL the operator opens to approve (RFC 8628 `verification_uri`). */
  readonly verification_uri: string;
  /** Optional combined URL with the code embedded (RFC 8628 `verification_uri_complete`). */
  readonly verification_uri_complete?: string;
  /** Seconds until the device code expires. */
  readonly expires_in: number;
  /** The minimum seconds to wait between token polls (RFC 8628 §3.5). */
  readonly interval: number;
}

/** The settled login result: the REAL access token + how it should be referenced (by name). */
export interface DeviceLoginResult {
  /** The host authenticated against. */
  readonly host: string;
  /** The REAL access token the host issued (stored by NAME in the credential store, never in ever.yml). */
  readonly accessToken: string;
  /** The token type (typically `Bearer`). */
  readonly tokenType: string;
  /** The credential-store reference NAME `0 login` records (Principle 9) — never the literal token. */
  readonly tokenRef: string;
  /** The verification URL the operator completed (surfaced for provenance). */
  readonly verificationUri: string;
  /**
   * The scopes the host APPROVED (RFC 6749 `scope`), which may be fewer than requested — the
   * approver can untick scopes. Absent/empty when the host did not say.
   */
  readonly scopes?: readonly string[];
  /** Seconds until the issued token expires (RFC 6749 `expires_in`), when the host said. */
  readonly expiresIn?: number;
}

/**
 * The scopes `0 login` asks Ever One for by default (Ever One spec 009 §5.4): read + deploy the
 * workspace's projects, and `github:token` so a hosted `0 ui` can act on GitHub as the person.
 * `project:secrets` (reading secret VALUES, admin/owner only) is opt-in: `0 login --scope project:secrets`.
 */
export const DEFAULT_LOGIN_SCOPES: readonly string[] = ["project:read", "project:deploy", "github:token"];

/** Options for {@link runDeviceLogin}. */
export interface DeviceLoginOptions {
  /** The auth host, e.g. `one-app.ever.co` or a loopback `127.0.0.1:<port>`. */
  readonly host: string;
  /** The OAuth client id (public; the device flow needs no client secret). Defaults to `ever-cli`. */
  readonly clientId?: string;
  /** The scopes to request (space-joined on the wire). Defaults to {@link DEFAULT_LOGIN_SCOPES}. */
  readonly scopes?: readonly string[];
  /** Force http (loopback fakes); defaults to https for a real host. */
  readonly insecure?: boolean;
  /** Injected fetch (tests pass a loopback-bound fetch); defaults to the global `fetch`. */
  readonly fetchImpl?: typeof fetch;
  /** Injected sleep (tests pass a no-wait sleep); defaults to a real timer. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Max seconds to poll before giving up (defaults to the grant's `expires_in`). */
  readonly maxPollMs?: number;
  /** Abort ONE device-code / token request after this many ms (default 30 s) — a hung host never wedges `0 login`. */
  readonly requestTimeoutMs?: number;
  /**
   * Called once with the device grant so the caller (the verb) can EMIT the verification URL + code
   * for the operator (a one-shot verb never prompts — it prints the URL/code to complete, FR-002).
   */
  readonly onPrompt?: (grant: DeviceCodeGrant) => void;
}

/** Raised when the device flow fails (expired/denied/host error) — surfaced by `0 login`. */
export class DeviceAuthError extends Error {
  readonly code = "device-auth-failed" as const;
  constructor(
    readonly reason: string,
    message = `device login failed: ${reason}`,
  ) {
    super(message);
    this.name = "DeviceAuthError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

const DEFAULT_CLIENT_ID = "ever-cli";
const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The host's base URL (http for loopback fakes / when `insecure`, https otherwise). */
function baseUrlFor(host: string, insecure: boolean | undefined): string {
  if (/^https?:\/\//.test(host)) return host.replace(/\/$/, "");
  const scheme = insecure || host.startsWith("127.0.0.1") || host.startsWith("localhost") ? "http" : "https";
  return `${scheme}://${host}`;
}

/**
 * Run the FULL device-authorization flow against the host and return the landed token (RFC 8628):
 *
 *   1. POST `/oauth/device/code` → a {@link DeviceCodeGrant} (device_code + user_code + verification_uri);
 *   2. EMIT the verification URL + code (via `onPrompt`) for the operator to approve — never a prompt;
 *   3. POLL `/oauth/token` (grant_type=device_code) at the grant's `interval`, honoring `authorization_pending`
 *      / `slow_down`, until the host returns an access token (approved) or a terminal error (denied/expired).
 *
 * Returns the REAL access token + the by-NAME credential reference `0 login` records (Principle 9).
 */
export async function runDeviceLogin(opts: DeviceLoginOptions): Promise<DeviceLoginResult> {
  const baseFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.requestTimeoutMs ?? 30_000;
  // Every request gets its own timeout signal (the device flow itself is bounded by `expires_in`).
  const doFetch = ((input: string, init?: RequestInit) =>
    baseFetch(input, { ...init, signal: AbortSignal.timeout(timeoutMs) })) as typeof fetch;
  const sleep = opts.sleep ?? defaultSleep;
  const clientId = opts.clientId ?? DEFAULT_CLIENT_ID;
  const base = baseUrlFor(opts.host, opts.insecure);

  // (1) Request the device code.
  const grant = await requestDeviceCode(doFetch, base, clientId, opts.scopes ?? DEFAULT_LOGIN_SCOPES);
  opts.onPrompt?.(grant);

  // (2)+(3) Poll the token endpoint until the operator approves or the flow terminates.
  const token = await pollForToken(doFetch, sleep, base, clientId, grant, opts.maxPollMs);

  return {
    host: opts.host,
    accessToken: token.access_token,
    tokenType: token.token_type ?? "Bearer",
    // The credential-store reference NAME (Principle 9): ever.yml / config references THIS, never the token.
    tokenRef: `@ever-login-${sanitizeHost(opts.host)}`,
    verificationUri: grant.verification_uri,
    scopes: token.scope !== undefined ? token.scope.split(/\s+/).filter((s) => s.length > 0) : [],
    ...(token.expires_in !== undefined ? { expiresIn: token.expires_in } : {}),
  };
}

/** POST the device-authorization endpoint and return the parsed grant. */
async function requestDeviceCode(
  doFetch: typeof fetch,
  base: string,
  clientId: string,
  scopes: readonly string[],
): Promise<DeviceCodeGrant> {
  const res = await doFetch(`${base}/oauth/device/code`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ client_id: clientId, scope: scopes.join(" ") }).toString(),
  });
  if (!res.ok) throw new DeviceAuthError("device-code-request-failed", `device-code request failed: HTTP ${res.status}`);
  const json = (await res.json()) as Partial<DeviceCodeGrant>;
  if (typeof json.device_code !== "string" || typeof json.verification_uri !== "string") {
    throw new DeviceAuthError("bad-device-grant", "device-code response missing device_code/verification_uri");
  }
  return {
    device_code: json.device_code,
    user_code: json.user_code ?? "",
    verification_uri: json.verification_uri,
    ...(json.verification_uri_complete !== undefined ? { verification_uri_complete: json.verification_uri_complete } : {}),
    expires_in: typeof json.expires_in === "number" ? json.expires_in : 300,
    interval: typeof json.interval === "number" ? json.interval : 1,
  };
}

/** The token-endpoint success payload. */
interface TokenResponse {
  access_token: string;
  token_type?: string;
  /** The approved scopes, space-separated (RFC 6749 §5.1). */
  scope?: string;
  /** Seconds until the token expires. */
  expires_in?: number;
}

/** Poll the token endpoint until approved (access token) or a terminal error (denied/expired). */
async function pollForToken(
  doFetch: typeof fetch,
  sleep: (ms: number) => Promise<void>,
  base: string,
  clientId: string,
  grant: DeviceCodeGrant,
  maxPollMs?: number,
): Promise<TokenResponse> {
  let intervalMs = Math.max(grant.interval, 1) * 1000;
  const deadline = Date.now() + (maxPollMs ?? grant.expires_in * 1000);

  // eslint-disable-next-line no-constant-condition
  while (true) {
    if (Date.now() >= deadline) throw new DeviceAuthError("expired", "device code expired before approval");
    await sleep(intervalMs);

    const res = await doFetch(`${base}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        device_code: grant.device_code,
        client_id: clientId,
      }).toString(),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;

    if (res.ok && typeof json["access_token"] === "string") {
      return {
        access_token: json["access_token"],
        token_type: typeof json["token_type"] === "string" ? json["token_type"] : "Bearer",
        ...(typeof json["scope"] === "string" ? { scope: json["scope"] } : {}),
        ...(typeof json["expires_in"] === "number" ? { expires_in: json["expires_in"] } : {}),
      };
    }
    // RFC 8628 §3.5 polling errors: keep polling on pending; back off on slow_down; fail otherwise.
    const err = typeof json["error"] === "string" ? json["error"] : `http_${res.status}`;
    if (err === "authorization_pending") continue;
    if (err === "slow_down") {
      intervalMs += 5000; // RFC 8628: increase the poll interval by 5s.
      continue;
    }
    throw new DeviceAuthError(err, `device login rejected: ${err}`);
  }
}

/**
 * Exchange an ALREADY-APPROVED device code for a token in one shot (no polling). Exposed for callers /
 * tests that drive the verification themselves; {@link runDeviceLogin} is the full poll-until-approved flow.
 */
export async function exchangeDeviceCode(
  base: string,
  deviceCode: string,
  opts?: { clientId?: string; fetchImpl?: typeof fetch },
): Promise<TokenResponse> {
  const doFetch = opts?.fetchImpl ?? fetch;
  const res = await doFetch(`${base.replace(/\/$/, "")}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code: deviceCode,
      client_id: opts?.clientId ?? DEFAULT_CLIENT_ID,
    }).toString(),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof json["access_token"] !== "string") {
    const err = typeof json["error"] === "string" ? json["error"] : `http_${res.status}`;
    throw new DeviceAuthError(err, `device-code exchange failed: ${err}`);
  }
  return { access_token: json["access_token"], token_type: typeof json["token_type"] === "string" ? json["token_type"] : "Bearer" };
}

/** Slugify a host into a credential-store reference suffix (no scheme, no slashes/colons). */
function sanitizeHost(host: string): string {
  return host.replace(/^https?:\/\//, "").replace(/[^A-Za-z0-9.]+/g, "-").replace(/^-+|-+$/g, "");
}
