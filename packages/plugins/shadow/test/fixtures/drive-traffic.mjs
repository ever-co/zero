/**
 * @ever-zero/shadow · test/fixtures/drive-traffic.mjs — T008.
 *
 * Replays a small, DETERMINISTIC read-only traffic mix (GETs only) against a base URL (the proxy in
 * the e2e, the origin directly in a control), so the corpus accumulates the way real traffic would
 * (quickstart §2). It also issues ONE authenticated request carrying a fake cookie + a bearer
 * secret + a PII field (email/ssn) so the privacy-gate test can prove those NEVER reach the corpus
 * (FR-015). It NEVER issues the `POST /cart` mutation — driving traffic must not replay a mutation
 * (FR-013); `/cart` enters the catalog only via classification, never via this driver.
 *
 * Importable: `driveTraffic(base, opts?)` returns the list of `{ method, path, status }` it drove,
 * so a test can assert the mix. Also runnable standalone (`node drive-traffic.mjs --base <url>`).
 */

/** The fixed GET mix. `/search` appears so it accrues a (low) parity series; `/products` & details
 *  appear repeatedly so they warm past the cold-route threshold and can clear the bar. */
export const GET_MIX = [
  "/products",
  "/products",
  "/product/1",
  "/product/2",
  "/product/3",
  "/product/1",
  "/search?q=chair",
  "/search?q=desk",
  "/products",
];

/**
 * The single AUTHENTICATED request used to prove the privacy gate. It carries a session cookie, a
 * bearer token, and a PII body field (email + ssn). The gate MUST strip all of these before the
 * pair is persisted; the corpus dump must contain none of these literals.
 */
export const AUTH_REQUEST = {
  method: "GET",
  path: "/products",
  headers: {
    cookie: "session=SECRET_SESSION_abc123; theme=dark",
    authorization: "Bearer sk-live-TOPSECRET",
    "x-user-email": "priya@example.com",
    "x-user-ssn": "123-45-6789",
  },
};

/** The literal secret/PII tokens the corpus must never contain (asserted by the privacy test). */
export const FORBIDDEN_LITERALS = [
  "SECRET_SESSION_abc123",
  "sk-live-TOPSECRET",
  "priya@example.com",
  "123-45-6789",
];

/**
 * Drive the GET mix (and, unless disabled, the one authenticated request) against `base`. Resolves
 * to the drove log. Uses global `fetch` (Node >= 24). Best-effort per request: a failed fetch is
 * recorded with status 0 rather than throwing, so a flaky leg never aborts the whole drive.
 */
export async function driveTraffic(base, opts = {}) {
  const includeAuth = opts.includeAuth !== false;
  const drove = [];

  for (const path of GET_MIX) {
    try {
      const res = await fetch(new URL(path, base));
      // Drain the body so sockets free and the observer (off the hot path) has the full response.
      await res.text();
      drove.push({ method: "GET", path, status: res.status });
    } catch {
      drove.push({ method: "GET", path, status: 0 });
    }
  }

  if (includeAuth) {
    try {
      const res = await fetch(new URL(AUTH_REQUEST.path, base), {
        method: AUTH_REQUEST.method,
        headers: AUTH_REQUEST.headers,
      });
      await res.text();
      drove.push({ method: AUTH_REQUEST.method, path: AUTH_REQUEST.path, status: res.status, authenticated: true });
    } catch {
      drove.push({ method: AUTH_REQUEST.method, path: AUTH_REQUEST.path, status: 0, authenticated: true });
    }
  }

  return drove;
}

// Standalone mode (`node drive-traffic.mjs --base http://localhost:3000`).
if (process.argv[1]?.endsWith("drive-traffic.mjs")) {
  const i = process.argv.indexOf("--base");
  const base = i !== -1 ? process.argv[i + 1] : "http://localhost:3000";
  driveTraffic(base).then((drove) => {
    // eslint-disable-next-line no-console
    console.log(`drove ${drove.length} requests against ${base}`);
  });
}
