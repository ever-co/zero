/**
 * F6 — `0 pull` / `0 shadow` / `0 login` LIVE legs proven against LOOPBACK HTTP fakes.
 *
 * Each verb's live leg reaches a hosted endpoint over `fetch`. These tests stand up tiny `node:http`
 * loopback servers (test/fakes-http.ts) so the SAME production fetch path runs against a real (local)
 * origin with NO credential — exactly the creds-free prove-out the e2e plan (F6) calls for.
 */

import { describe, it, expect, afterEach } from "vitest";
import type { IncomingMessage, ServerResponse } from "node:http";
import { startLoopback, sendJson, readBody, type LoopbackServer } from "./fakes-http.js";
import {
  httpHostedSettings,
  HostedSettingsFetchError,
  normalizeHostedSettings,
} from "../src/ops/hosted-settings-http.js";
import { learnFromTraffic } from "../src/ops/shadow-learner.js";
import { runDeviceLogin, exchangeDeviceCode, DeviceAuthError } from "../src/ops/device-login.js";

const servers: LoopbackServer[] = [];
afterEach(async () => {
  while (servers.length) await servers.pop()!.close();
});
async function loopback(
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>,
): Promise<LoopbackServer> {
  const s = await startLoopback(handler);
  servers.push(s);
  return s;
}

describe("F6 · 0 pull — httpHostedSettings against a loopback hosted-settings server", () => {
  it("GETs the project-settings endpoint with the bearer token and returns the normalized settings", async () => {
    let seenAuth: string | undefined;
    let seenQuery = "";
    const server = await loopback((req, res) => {
      seenAuth = req.headers["authorization"];
      seenQuery = new URL(req.url ?? "", "http://x").search;
      sendJson(res, 200, {
        link: { project: "proj-1", target: "production" },
        env: { API_KEY: "@api-key" },
        environments: { production: { env: { DATABASE_URL: "@db-url" } } },
        // an over-broad payload field the normalizer MUST strip:
        secretLeak: "literal-should-never-land",
      });
    });

    const source = httpHostedSettings({ baseUrl: server.url, token: "login-token-xyz", project: "proj-1" });
    const settings = await source.fetch("production");

    expect(settings).not.toBeNull();
    expect(settings!.link).toEqual({ project: "proj-1", target: "production" });
    expect(settings!.env).toEqual({ API_KEY: "@api-key" });
    expect(settings!.environments?.production?.env).toEqual({ DATABASE_URL: "@db-url" });
    // Principle 9 / over-broad payload: no unexpected keys smuggled in.
    expect(Object.keys(settings as object)).toEqual(expect.arrayContaining(["link", "env", "environments"]));
    expect((settings as Record<string, unknown>)["secretLeak"]).toBeUndefined();
    // The real fetch path carried the bearer token + scoped the query to the project + env.
    expect(seenAuth).toBe("Bearer login-token-xyz");
    expect(seenQuery).toContain("project=proj-1");
    expect(seenQuery).toContain("env=production");
  });

  it("treats 404 as 'no settings' (null) and a 500 as a typed fetch failure", async () => {
    const notFound = await loopback((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    await expect(httpHostedSettings({ baseUrl: notFound.url }).fetch()).resolves.toBeNull();

    const boom = await loopback((_req, res) => {
      res.writeHead(500);
      res.end("upstream exploded");
    });
    await expect(httpHostedSettings({ baseUrl: boom.url }).fetch()).rejects.toBeInstanceOf(
      HostedSettingsFetchError,
    );
  });

  it("normalizeHostedSettings keeps only by-name reference fields", () => {
    const out = normalizeHostedSettings({ link: { project: "p" }, env: { A: "@a", N: 7 }, junk: true });
    expect(out).toEqual({ link: { project: "p" }, env: { A: "@a" } });
  });
});

describe("F6 · 0 shadow — learnFromTraffic against a loopback origin", () => {
  it("learns byte-faithful copies and cuts over READ routes only (mutations excluded, FR-024)", async () => {
    const origin = await loopback((req, res) => {
      const path = new URL(req.url ?? "", "http://x").pathname;
      const bodies: Record<string, string> = {
        "/products": "<h1>Products</h1>",
        "/about": "<h1>About</h1>",
        "/checkout": "<form>pay</form>",
      };
      const body = bodies[path];
      if (body === undefined) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": "text/html" });
      res.end(body);
    });

    const result = await learnFromTraffic({ origin: origin.url, routes: ["/products", "/about", "/checkout"] });

    expect(result.learned.map((l) => l.route)).toEqual(["/products", "/about", "/checkout"]);
    // Byte-faithful copies of the real origin responses.
    expect(result.learned.find((l) => l.route === "/products")!.body).toBe("<h1>Products</h1>");
    expect(result.learned.every((l) => l.status === 200 && l.contentType.includes("text/html"))).toBe(true);
    // Cut over reads only; the mutation route is recorded but NEVER auto-promoted.
    expect(result.cutover).toEqual(["/products", "/about"]);
    expect(result.excludedMutations).toEqual(["/checkout"]);
  });

  it("skips a route that fails to fetch (it stays on the origin) without aborting the pass", async () => {
    const origin = await loopback((req, res) => {
      if ((req.url ?? "").startsWith("/ok")) {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("ok");
      } else {
        res.destroy(); // simulate an origin hiccup on /bad
      }
    });
    const result = await learnFromTraffic({
      origin: origin.url,
      routes: ["/ok", "/bad"],
      timeoutMs: 2000,
    });
    expect(result.learned.map((l) => l.route)).toEqual(["/ok"]);
    expect(result.cutover).toEqual(["/ok"]);
  });
});

describe("F6 · 0 login — runDeviceLogin against a loopback OAuth device-flow server (RFC 8628)", () => {
  async function authServer(): Promise<LoopbackServer> {
    let polls = 0;
    return loopback(async (req, res) => {
      const path = new URL(req.url ?? "", "http://x").pathname;
      if (path === "/oauth/device/code") {
        sendJson(res, 200, {
          device_code: "dev-code-123",
          user_code: "WXYZ-1234",
          verification_uri: "http://127.0.0.1/verify",
          expires_in: 300,
          interval: 0,
        });
        return;
      }
      if (path === "/oauth/token") {
        const body = await readBody(req);
        expect(body).toContain("device_code=dev-code-123");
        polls += 1;
        if (polls < 2) {
          sendJson(res, 400, { error: "authorization_pending" }); // not approved yet
        } else {
          sendJson(res, 200, { access_token: "real-access-token", token_type: "Bearer" }); // approved
        }
        return;
      }
      res.writeHead(404);
      res.end();
    });
  }

  it("runs the full device flow: prompt → poll-until-approved → real token + by-name credential ref", async () => {
    const server = await authServer();
    let prompted: { user_code: string; verification_uri: string } | null = null;

    const result = await runDeviceLogin({
      host: server.url,
      insecure: true,
      sleep: async () => {}, // no real wait between polls
      onPrompt: (g) => {
        prompted = { user_code: g.user_code, verification_uri: g.verification_uri };
      },
    });

    // The one-shot verb EMITTED the verification URL + user code (never an interactive prompt).
    expect(prompted).toEqual({ user_code: "WXYZ-1234", verification_uri: "http://127.0.0.1/verify" });
    // The REAL token landed, and is referenced by NAME (Principle 9) — never the literal token in ever.yml.
    expect(result.accessToken).toBe("real-access-token");
    expect(result.tokenType).toBe("Bearer");
    expect(result.tokenRef).toMatch(/^@ever-login-/);
    expect(result.verificationUri).toBe("http://127.0.0.1/verify");
  });

  it("exchangeDeviceCode one-shots an approved code, and a denied grant throws DeviceAuthError", async () => {
    const ok = await loopback((_req, res) => sendJson(res, 200, { access_token: "tok", token_type: "Bearer" }));
    await expect(exchangeDeviceCode(ok.url, "dc")).resolves.toMatchObject({ access_token: "tok" });

    const denied = await loopback((_req, res) => sendJson(res, 400, { error: "access_denied" }));
    await expect(exchangeDeviceCode(denied.url, "dc")).rejects.toBeInstanceOf(DeviceAuthError);
  });
});
