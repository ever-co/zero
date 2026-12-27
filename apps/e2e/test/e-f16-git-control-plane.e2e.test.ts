/**
 * E-F16 · GIT CONTROL-PLANE — one integrated host flow per provider, REAL SDK → REAL wire →
 * REAL webhook verify/act/reject (008 FR-003/007/010, AC-4/6).
 *
 * The package-level wire suites (`git-github/test/control-plane.wire.test.ts`,
 * `git-gitlab/test/control-plane.wire.test.ts`) drive each provider's REAL host SDK (Octokit /
 * Gitbeaker) against a loopback REST server and assert what lands on the socket for a SINGLE op at a
 * time. NOTHING in `@ever-zero/e2e` drives the control-plane as one integrated host flow, and — the gap
 * this closes — nothing anywhere closes the WEBHOOK LOOP: the wire tests prove `manageWebhook` puts
 * the *signing secret* (not the API token) on the wire, but never feed a delivery back through the
 * provider's `verifyWebhook(headers, body)` to prove that the secret it registered is the secret it
 * verifies against. This test exercises the whole arc, per provider:
 *
 *   1. OPEN a change-request — GitHub `openPullRequest` → POST `/repos/:o/:r/pulls`, result
 *      `kind: 'pull-request'`; GitLab `openPullRequest` → POST `/projects/:id/merge_requests`,
 *      result `kind: 'merge-request'` — the SAME contract method, host-native kinds (FR-007/AC-4).
 *   2. REGISTER a webhook carrying the SIGNING SECRET (not the access token) on the wire (FR-010);
 *      assert the Authorization/PRIVATE-TOKEN header still carries the *access token*.
 *   3. REPORT a status check on the change's head sha (FR-003 'checks').
 *   4. VERIFY → ACT / REJECT (the new leg, FR-010/AC-6/NFR-008): take the EXACT secret the hook was
 *      registered with and, with `node:crypto`, forge a delivery the provider must ACCEPT
 *      (GitHub: a correct `X-Hub-Signature-256` HMAC over the body; GitLab: the matching
 *      `X-Gitlab-Token`), then prove the same provider REJECTS (a) a tampered body / wrong token and
 *      (b) a delivery signed with a DIFFERENT secret. Because step 2's wire body and step 4's secret
 *      come from the one resolved `GitAuth`, this is a genuine register→verify round trip, not a mock.
 *
 * CREDS-FREE + OFFLINE: the loopback `node:http` server returns canned JSON; the token/secret are
 * throwaway values present only so we can assert them on the wire (the server never validates them).
 * An OPTIONAL live GitHub leg is gated on a real `GITHUB_TOKEN` and SKIPS by default (none in
 * the local credentials folder — only the App-auth `github-app.env` exists), so the suite stays green offline.
 *
 * Import note: like E-F8/E-F10 import vendor-light SOURCE by relative path, we import each provider's
 * public surface from `../../../packages/plugins/git-<host>/src/provider.js`; the providers' own
 * `@octokit/rest` / `@gitbeaker/rest` dependency edges resolve from their packages' node_modules. The
 * providers expose a documented base-URL seam (`octokit.baseUrl` for GitHub, `host` for GitLab) we
 * point at the loopback, so the REAL SDK is exercised end to end with zero mocks.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHmac as hmac } from "node:crypto";
import { type AddressInfo } from "node:net";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// --- The REAL providers the framework ships (vendor-light git-* SOURCE; see import note) ----------
import { GitHubProvider } from "../../../packages/plugins/git-github/src/provider.js";
import { GitLabProvider } from "../../../packages/plugins/git-gitlab/src/provider.js";
import type { GitAuth } from "../../../packages/plugins/git-github/src/contract.js";
import type { SecretResolver } from "../../../packages/plugins/git-github/src/auth.js";

import { hasCred } from "./live-creds.js";

/* ------------------------------------------------------------------ loopback REST recorder ----- */

interface RecordedRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: string;
}

/** Canned JSON keyed by `METHOD url-substring` → the payload the SDK parses back. */
type CannedTable = Record<string, unknown>;

/**
 * A recording loopback REST server (covers BOTH GitHub's and GitLab's REST shapes — it only matches
 * `METHOD` + a URL substring and returns canned JSON, so one server serves both providers' calls).
 */
function startRecordingServer(canned: CannedTable): { server: Server; requests: RecordedRequest[] } {
  const requests: RecordedRequest[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === "string") headers[k.toLowerCase()] = v;
        else if (Array.isArray(v)) headers[k.toLowerCase()] = v.join(", ");
      }
      requests.push({ method: req.method ?? "GET", url: req.url ?? "/", headers, body });

      const url = req.url ?? "/";
      const key = Object.keys(canned)
        .filter((k) => {
          const [m, suffix] = k.split(" ");
          return m === req.method && url.includes(suffix!);
        })
        .sort((a, b) => b.length - a.length)[0];

      res.statusCode = 201;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(JSON.stringify(key ? canned[key] : {}));
    });
  });
  return { server, requests };
}

/** A fully-resolvable fake credential (throwaway values; the loopback never validates them). */
function fakeAuth(over: Partial<GitAuth> = {}): GitAuth {
  return {
    // No dots ⇒ Octokit's auth-token plugin uses the `token <t>` scheme (not `bearer`).
    token: () => "ghpINTEGTOKEN",
    webhookSecret: () => "wh-INTEG-SECRET",
    https: () => ({ username: "x-access-token", password: "ghpINTEGTOKEN" }),
    ...over,
  };
}

function makeSecrets(table: Record<string, string>): SecretResolver {
  return { get: (name: string) => table[name] };
}

/* ============================================================ GitHub — whole control-plane arc == */

describe("E-F16 · git control-plane — GitHub whole flow (real Octokit over a loopback REST server)", () => {
  let server: Server;
  let requests: RecordedRequest[];
  let host: string;

  // Distinct token vs. webhook secret so a swap on the wire is unmistakable.
  const ACCESS_TOKEN = "ghpACCESS_INTEG";
  const SIGNING_SECRET = "wh-SIGNING-integ-secret";

  const canned: CannedTable = {
    "POST /pulls": { number: 314, html_url: "http://127.0.0.1/o/r/pull/314", head: { sha: "f00dcafe" } },
    "POST /hooks": { id: 808 },
    "POST /check-runs": { id: 909 },
  };

  beforeAll(async () => {
    const started = startRecordingServer(canned);
    server = started.server;
    requests = started.requests;
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    requests.length = 0;
  });

  function makeProvider(): GitHubProvider {
    return new GitHubProvider({
      repo: "o/r",
      auth: fakeAuth({ token: () => ACCESS_TOKEN, webhookSecret: () => SIGNING_SECRET }),
      secrets: makeSecrets({ GITHUB_WEBHOOK_SECRET: SIGNING_SECRET }),
      dir: "/tmp/ever/o-r",
      octokit: { baseUrl: host }, // the documented seam → REAL Octokit hits the loopback
    });
  }

  it("opens a PR → registers a hook carrying the SIGNING SECRET → reports a check → verifies/rejects a delivery", async () => {
    const provider = makeProvider();

    // 1. OPEN a pull request — real Octokit POSTs /repos/o/r/pulls; maps to kind 'pull-request'.
    const pr = await provider.openPullRequest({
      from: "ever/proposal",
      to: "main",
      title: "An integrated proposal",
      body: "why this change",
    });
    expect(pr).toEqual({ id: "314", url: "http://127.0.0.1/o/r/pull/314", kind: "pull-request" });
    const prReq = requests.at(-1)!;
    expect(prReq.method).toBe("POST");
    expect(prReq.url).toBe("/repos/o/r/pulls");
    expect(prReq.headers.authorization).toBe(`token ${ACCESS_TOKEN}`);
    expect(JSON.parse(prReq.body)).toMatchObject({ head: "ever/proposal", base: "main", title: "An integrated proposal" });

    // 2. REGISTER a webhook — the wire body's config.secret is the SIGNING SECRET, never the token.
    const hook = await provider.manageWebhook({
      url: "https://site.example/hooks/github",
      events: ["push", "pull_request"],
      secretEnv: "GITHUB_WEBHOOK_SECRET",
    });
    expect(hook).toEqual({ id: "808" });
    const hookReq = requests.at(-1)!;
    expect(hookReq.url).toBe("/repos/o/r/hooks");
    expect(hookReq.headers.authorization).toBe(`token ${ACCESS_TOKEN}`); // auth header = ACCESS token
    const hookBody = JSON.parse(hookReq.body) as { config?: Record<string, unknown> };
    expect(hookBody.config?.secret).toBe(SIGNING_SECRET); // body secret = SIGNING secret
    expect(hookBody.config?.secret).not.toBe(ACCESS_TOKEN); // and NOT the access token (the regression)

    // 3. REPORT a status check on the PR's head sha (the 'checks' capability).
    await provider.reportCheck({ ref: "f00dcafe", name: "ever/build", status: "completed", conclusion: "success" });
    const checkReq = requests.at(-1)!;
    expect(checkReq.url).toBe("/repos/o/r/check-runs");
    expect(JSON.parse(checkReq.body)).toMatchObject({ name: "ever/build", head_sha: "f00dcafe", conclusion: "success" });

    // 4. VERIFY → ACT / REJECT (the new leg). Forge a delivery signed with the SAME secret the hook
    //    was registered with (step 2): the provider MUST accept it, and MUST reject tampered / wrong-secret.
    const payload = new TextEncoder().encode(JSON.stringify({ action: "opened", number: 314 }));
    const sign = (secret: string, body: Uint8Array): string =>
      "sha256=" + hmac("sha256", secret).update(Buffer.from(body)).digest("hex");

    // ACCEPT: correct signature with the registered signing secret.
    expect(provider.verifyWebhook({ "x-hub-signature-256": sign(SIGNING_SECRET, payload) }, payload)).toBe(true);
    // ACCEPT regardless of header casing (HTTP headers are case-insensitive).
    expect(provider.verifyWebhook({ "X-Hub-Signature-256": sign(SIGNING_SECRET, payload) }, payload)).toBe(true);

    // REJECT: body tampered after signing (signature no longer matches the bytes).
    const tampered = new TextEncoder().encode(JSON.stringify({ action: "opened", number: 666 }));
    expect(provider.verifyWebhook({ "x-hub-signature-256": sign(SIGNING_SECRET, payload) }, tampered)).toBe(false);
    // REJECT: signed with a DIFFERENT secret than the one registered.
    expect(provider.verifyWebhook({ "x-hub-signature-256": sign("a-totally-different-secret", payload) }, payload)).toBe(false);
    // REJECT: no signature header at all, and a malformed (non-hex / wrong-length) one — never throws.
    expect(provider.verifyWebhook({}, payload)).toBe(false);
    expect(provider.verifyWebhook({ "x-hub-signature-256": "sha256=not-hex" }, payload)).toBe(false);
  });

  // OPTIONAL live leg — runs only when a real GITHUB_TOKEN exists; otherwise SKIPS (default offline).
  // Proves the resolved token reaches GitHub's API over the public wire (a read-only whoami).
  it.skipIf(!hasCred("GITHUB_TOKEN"))(
    "live: the resolved token authenticates against the real GitHub API (read-only)",
    async () => {
      const token = process.env.GITHUB_TOKEN!;
      const res = await fetch("https://api.github.com/user", {
        headers: { authorization: `token ${token}`, "user-agent": "ever-e2e", accept: "application/vnd.github+json" },
      });
      // A valid token → 200 with a login; we assert only the auth succeeded (no write, no repo touched).
      expect(res.status).toBe(200);
      const me = (await res.json()) as { login?: string };
      expect(typeof me.login).toBe("string");
    },
  );
});

/* ============================================================ GitLab — whole control-plane arc == */

/** A GitLab-shaped fake credential (PRIVATE-TOKEN scheme; throwaway values). */
function fakeGitLabAuth(over: Partial<GitAuth> = {}): GitAuth {
  return {
    token: () => "glpat-INTEG-TOKEN",
    webhookSecret: () => "gl-wh-INTEG-SECRET",
    https: () => ({ username: "oauth2", password: "glpat-INTEG-TOKEN" }),
    ...over,
  };
}

describe("E-F16 · git control-plane — GitLab whole flow (real @gitbeaker/rest over a loopback v4 server)", () => {
  let server: Server;
  let requests: RecordedRequest[];
  let host: string;

  const ACCESS_TOKEN = "glpat-ACCESS-INTEG";
  const SIGNING_SECRET = "gl-SIGNING-integ-secret";

  const canned: CannedTable = {
    "POST /merge_requests": { iid: 271, id: 9100, web_url: "http://127.0.0.1/acme/data/-/merge_requests/271" },
    "POST /hooks": { id: 717 },
    "POST /statuses/": { id: 5, status: "success" },
  };

  beforeAll(async () => {
    const started = startRecordingServer(canned);
    server = started.server;
    requests = started.requests;
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    requests.length = 0;
  });

  function makeProvider(): GitLabProvider {
    return new GitLabProvider({
      auth: fakeGitLabAuth({ token: () => ACCESS_TOKEN, webhookSecret: () => SIGNING_SECRET }),
      url: `${host}/acme/data.git`,
      dir: "/tmp/ever/acme-data",
      host, // the provider threads this into Gitbeaker's base URL
      projectId: "acme/data",
    });
  }

  it("opens an MR → registers a hook carrying the SIGNING SECRET → reports a check → verifies/rejects a delivery", async () => {
    const provider = makeProvider();

    // 1. OPEN — the SAME contract method as GitHub, host-native kind 'merge-request' (FR-007).
    const mr = await provider.openPullRequest({
      from: "ever/proposal",
      to: "main",
      title: "An integrated proposal",
      body: "rationale",
    });
    expect(mr.kind).toBe("merge-request");
    expect(mr.id).toBe("271");
    expect(mr.url).toContain("/merge_requests/271");
    const mrReq = requests.at(-1)!;
    expect(mrReq.method).toBe("POST");
    expect(mrReq.url).toBe("/api/v4/projects/acme%2Fdata/merge_requests");
    expect(mrReq.headers["private-token"]).toBe(ACCESS_TOKEN);
    expect(JSON.parse(mrReq.body)).toMatchObject({ source_branch: "ever/proposal", target_branch: "main" });

    // 2. REGISTER a webhook — the wire body's `token` is the SIGNING SECRET, not the access token.
    const hook = await provider.manageWebhook({
      url: "https://site.example/hooks/gitlab",
      events: ["push", "merge_request"],
      secretEnv: "GITLAB_WEBHOOK_SECRET",
    });
    expect(hook).toEqual({ id: "717" });
    const hookReq = requests.at(-1)!;
    expect(hookReq.url).toBe("/api/v4/projects/acme%2Fdata/hooks");
    expect(hookReq.headers["private-token"]).toBe(ACCESS_TOKEN); // auth header = ACCESS token
    const hookBody = JSON.parse(hookReq.body) as Record<string, unknown>;
    expect(hookBody.token).toBe(SIGNING_SECRET); // body token = SIGNING secret
    expect(hookBody.token).not.toBe(ACCESS_TOKEN); // and NOT the access token (the regression)

    // 3. REPORT a commit status (the 'checks' capability) on a head sha.
    await provider.reportCheck({ ref: "deadbeefcafe", name: "ever/build", status: "completed", conclusion: "success" });
    const checkReq = requests.at(-1)!;
    expect(checkReq.url.startsWith("/api/v4/projects/acme%2Fdata/statuses/deadbeefcafe")).toBe(true);
    expect(JSON.parse(checkReq.body)).toMatchObject({ state: "success", name: "ever/build" });

    // 4. VERIFY → ACT / REJECT (the new leg). GitLab signs by a SHARED TOKEN echoed in x-gitlab-token;
    //    the provider must ACCEPT the secret it registered and REJECT a wrong/absent token.
    const body = new TextEncoder().encode(JSON.stringify({ object_kind: "merge_request" }));
    // ACCEPT: the exact signing secret the hook carries, any header casing.
    expect(provider.verifyWebhook({ "x-gitlab-token": SIGNING_SECRET }, body)).toBe(true);
    expect(provider.verifyWebhook({ "X-Gitlab-Token": SIGNING_SECRET }, body)).toBe(true);
    // REJECT: a different token, and an absent token — total, never throws (NFR-008).
    expect(provider.verifyWebhook({ "x-gitlab-token": ACCESS_TOKEN }, body)).toBe(false);
    expect(provider.verifyWebhook({ "x-gitlab-token": "some-other-token" }, body)).toBe(false);
    expect(provider.verifyWebhook({}, body)).toBe(false);
  });
});
