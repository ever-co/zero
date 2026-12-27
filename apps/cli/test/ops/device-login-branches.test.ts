/**
 * Coverage-guided unit suite for `ops/device-login` — the RFC 8628 device-authorization grant
 * `0 login` drives — exercising the ERROR / EDGE branches the loopback happy-path suite
 * (`f6-fakes.test.ts`) does not reach. These pin the as-built behavior of:
 *
 *   - `requestDeviceCode`: a non-2xx device-code response → `DeviceAuthError("device-code-request-failed")`;
 *     a 2xx response MISSING device_code/verification_uri → `DeviceAuthError("bad-device-grant")`; and the
 *     `verification_uri_complete` + `user_code`/`expires_in`/`interval` default-fill propagation;
 *   - `pollForToken`: the RFC 8628 §3.5 `slow_down` back-off (interval += 5s, keep polling), a TERMINAL
 *     polling error (e.g. `access_denied`) → throw, and the deadline-expiry guard (`maxPollMs` reached
 *     before approval) → `DeviceAuthError("expired")`;
 *   - `baseUrlFor` (via `runDeviceLogin`): a bare host defaults to https; `127.0.0.1`/`localhost` and the
 *     `insecure` flag force http; an already-scheme'd host is used verbatim;
 *   - `sanitizeHost` (via `tokenRef`): scheme/punctuation are slugified into the by-NAME credential ref.
 *
 * REAL behavior, creds-free: the production fetch + clock are injected (a canned `fetch` returning real
 * `Response` objects + a no-wait `sleep`), so the SAME exchange code runs with NO network and NO real
 * timer — only the branch under test changes.
 */

import { describe, expect, it } from "vitest";
import {
  runDeviceLogin,
  exchangeDeviceCode,
  DeviceAuthError,
  type DeviceCodeGrant,
} from "../../src/ops/device-login.js";

/** A JSON `Response` like the auth host returns (the injected fetch hands these back). */
function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * Build an injected `fetch` from a per-endpoint script. `deviceCode` answers `/oauth/device/code`;
 * `token` answers each `/oauth/token` poll in sequence (one entry consumed per poll). The returned
 * object also records the URLs hit so we can assert the scheme `baseUrlFor` chose.
 */
function scriptedFetch(opts: {
  deviceCode: () => Response;
  token: Array<() => Response>;
}): { fetchImpl: typeof fetch; urls: string[]; tokenPolls: () => number } {
  const urls: string[] = [];
  let tokenIdx = 0;
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    urls.push(url);
    if (url.endsWith("/oauth/device/code")) return opts.deviceCode();
    if (url.endsWith("/oauth/token")) {
      const next = opts.token[Math.min(tokenIdx, opts.token.length - 1)]!;
      tokenIdx += 1;
      return next();
    }
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
  return { fetchImpl, urls, tokenPolls: () => tokenIdx };
}

const GOOD_GRANT: DeviceCodeGrant = {
  device_code: "dev-code-xyz",
  user_code: "ABCD-1234",
  verification_uri: "https://auth.example/verify",
  verification_uri_complete: "https://auth.example/verify?code=ABCD-1234",
  expires_in: 300,
  interval: 0,
};

describe("requestDeviceCode — device-authorization endpoint failure branches", () => {
  it("throws device-code-request-failed when the host returns a non-2xx", async () => {
    const { fetchImpl } = scriptedFetch({
      deviceCode: () => json(503, { error: "service_unavailable" }),
      token: [],
    });
    await expect(
      runDeviceLogin({ host: "auth.example", insecure: false, fetchImpl, sleep: async () => {} }),
    ).rejects.toMatchObject({ reason: "device-code-request-failed" });
  });

  it("throws bad-device-grant when a 2xx response is missing device_code/verification_uri", async () => {
    const { fetchImpl } = scriptedFetch({
      // 200 but no device_code / verification_uri — a malformed grant.
      deviceCode: () => json(200, { user_code: "X", expires_in: 60 }),
      token: [],
    });
    const err = await runDeviceLogin({
      host: "auth.example",
      fetchImpl,
      sleep: async () => {},
    }).catch((e) => e);
    expect(err).toBeInstanceOf(DeviceAuthError);
    expect((err as DeviceAuthError).reason).toBe("bad-device-grant");
  });

  it("fills defaults (user_code/expires_in/interval) and carries verification_uri_complete through onPrompt", async () => {
    const { fetchImpl } = scriptedFetch({
      // A grant with ONLY the required fields → user_code "", expires_in 300, interval 1 defaults.
      deviceCode: () => json(200, { device_code: "dc", verification_uri: "https://auth.example/v", verification_uri_complete: "https://auth.example/v?dc" }),
      token: [() => json(200, { access_token: "tok", token_type: "Bearer" })],
    });
    let grant: DeviceCodeGrant | undefined;
    const result = await runDeviceLogin({
      host: "auth.example",
      fetchImpl,
      // interval defaulted to 1 → the poll waits, but sleep is a no-op here.
      sleep: async () => {},
      onPrompt: (g) => {
        grant = g;
      },
    });
    expect(grant?.user_code).toBe(""); // defaulted
    expect(grant?.expires_in).toBe(300); // defaulted
    expect(grant?.interval).toBe(1); // defaulted
    expect(grant?.verification_uri_complete).toBe("https://auth.example/v?dc"); // carried through
    expect(result.accessToken).toBe("tok");
  });
});

describe("pollForToken — RFC 8628 §3.5 polling-error branches", () => {
  it("backs off on slow_down (keeps polling, then succeeds)", async () => {
    const sleeps: number[] = [];
    const { fetchImpl, tokenPolls } = scriptedFetch({
      deviceCode: () => json(200, GOOD_GRANT),
      token: [
        () => json(400, { error: "slow_down" }), // bump interval by 5s, keep polling
        () => json(400, { error: "authorization_pending" }), // still pending, keep polling
        () => json(200, { access_token: "approved-token", token_type: "Bearer" }),
      ],
    });
    const result = await runDeviceLogin({
      host: "auth.example",
      fetchImpl,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    expect(result.accessToken).toBe("approved-token");
    expect(tokenPolls()).toBe(3); // three polls: slow_down → pending → approved
    // The slow_down branch increased the poll interval by 5000ms for the SUBSEQUENT polls.
    expect(sleeps[1]).toBe(sleeps[0]! + 5000);
  });

  it("throws a terminal DeviceAuthError on a non-retryable polling error (access_denied)", async () => {
    const { fetchImpl } = scriptedFetch({
      deviceCode: () => json(200, GOOD_GRANT),
      token: [() => json(400, { error: "access_denied" })],
    });
    const err = await runDeviceLogin({ host: "auth.example", fetchImpl, sleep: async () => {} }).catch((e) => e);
    expect(err).toBeInstanceOf(DeviceAuthError);
    expect((err as DeviceAuthError).reason).toBe("access_denied");
  });

  it("derives a synthetic http_<status> error when the body carries no error field", async () => {
    const { fetchImpl } = scriptedFetch({
      deviceCode: () => json(200, GOOD_GRANT),
      // Non-ok, no access_token, no `error` field → err defaults to `http_<status>`, terminal.
      token: [() => new Response("nope", { status: 418 })],
    });
    const err = await runDeviceLogin({ host: "auth.example", fetchImpl, sleep: async () => {} }).catch((e) => e);
    expect(err).toBeInstanceOf(DeviceAuthError);
    expect((err as DeviceAuthError).reason).toBe("http_418");
  });

  it("throws expired when maxPollMs is reached before approval (deadline guard)", async () => {
    const { fetchImpl } = scriptedFetch({
      deviceCode: () => json(200, { ...GOOD_GRANT, interval: 1 }),
      // Always pending — but the deadline (maxPollMs: 0) is hit on the first loop iteration.
      token: [() => json(400, { error: "authorization_pending" })],
    });
    const err = await runDeviceLogin({
      host: "auth.example",
      fetchImpl,
      sleep: async () => {},
      maxPollMs: 0, // deadline already past → expired before the first poll
    }).catch((e) => e);
    expect(err).toBeInstanceOf(DeviceAuthError);
    expect((err as DeviceAuthError).reason).toBe("expired");
  });
});

describe("baseUrlFor + sanitizeHost — scheme selection + by-name credential ref", () => {
  it("uses https for a bare host and slugifies it into the tokenRef", async () => {
    const { fetchImpl, urls } = scriptedFetch({
      deviceCode: () => json(200, GOOD_GRANT),
      token: [() => json(200, { access_token: "t" })],
    });
    const result = await runDeviceLogin({ host: "one-app.ever.co", fetchImpl, sleep: async () => {} });
    // A bare host → https (no insecure, not loopback).
    expect(urls[0]).toBe("https://one-app.ever.co/oauth/device/code");
    // host slugified into the by-NAME credential reference (scheme/dots → the ref suffix).
    expect(result.tokenRef).toBe("@ever-login-one-app.ever.co");
    // token_type defaults to Bearer when the host omits it.
    expect(result.tokenType).toBe("Bearer");
  });

  it("forces http for a 127.0.0.1 loopback host even without the insecure flag", async () => {
    const { fetchImpl, urls } = scriptedFetch({
      deviceCode: () => json(200, GOOD_GRANT),
      token: [() => json(200, { access_token: "t", token_type: "MAC" })],
    });
    const result = await runDeviceLogin({ host: "127.0.0.1:8080", fetchImpl, sleep: async () => {} });
    expect(urls[0]).toBe("http://127.0.0.1:8080/oauth/device/code");
    // A non-default token_type is preserved.
    expect(result.tokenType).toBe("MAC");
    // The colon in the host is slugified to a dash in the ref.
    expect(result.tokenRef).toBe("@ever-login-127.0.0.1-8080");
  });

  it("uses an already-scheme'd host verbatim (trailing slash trimmed)", async () => {
    const { fetchImpl, urls } = scriptedFetch({
      deviceCode: () => json(200, GOOD_GRANT),
      token: [() => json(200, { access_token: "t" })],
    });
    const result = await runDeviceLogin({ host: "https://git.example.org/", fetchImpl, sleep: async () => {} });
    expect(urls[0]).toBe("https://git.example.org/oauth/device/code");
    // sanitizeHost strips the scheme + slugifies the path slash.
    expect(result.tokenRef).toBe("@ever-login-git.example.org");
  });
});

describe("exchangeDeviceCode — one-shot terminal branches", () => {
  it("throws a synthetic http_<status> error when a non-ok body has no error field", async () => {
    const fetchImpl = (async () => new Response("boom", { status: 500 })) as unknown as typeof fetch;
    const err = await exchangeDeviceCode("https://auth.example", "dc", { fetchImpl }).catch((e) => e);
    expect(err).toBeInstanceOf(DeviceAuthError);
    expect((err as DeviceAuthError).reason).toBe("http_500");
  });

  it("returns the token (defaulting token_type to Bearer) on a 2xx with an access_token", async () => {
    const fetchImpl = (async () => json(200, { access_token: "ok" })) as unknown as typeof fetch;
    const out = await exchangeDeviceCode("https://auth.example/", "dc", { fetchImpl, clientId: "custom" });
    expect(out).toEqual({ access_token: "ok", token_type: "Bearer" });
  });
});
