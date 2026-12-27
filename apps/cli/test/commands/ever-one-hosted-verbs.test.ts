/**
 * Ever One parity R108 — the hosted verbs against a scripted fake Ever One (no network, no real
 * credential store): `0 login` runs the device grant, asks whoami, and KEEPS the key per host (only
 * the by-name ref is reported); `0 logout` forgets it; `0 whoami` reports the key's workspace/role/
 * scopes and tells "signed out" from "not logged in"; `0 link` checks the project against the
 * workspace and binds it by slug with `target: ever`; `0 pull` reads the settings from Ever One when
 * the repo is linked to it.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { memoryCredentialStore, type CredentialStore, type StoredLogin } from "@ever-zero/ever-one";
import type { ResolvedRuntime } from "@ever-zero/kernel";
import { makeTmpDir, rmTmpDir, makeEverRepo, makeFakeAgent } from "../fakes.js";
import { LocalGitProvider } from "../../src/git-bridge.js";
import { TeachingJournalStore } from "../../src/journal.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import type { EverOneDeps } from "../../src/ops/ever-one-session.js";
import { readEverYml } from "../../src/ever-yml.js";

const HOST = "https://one-app.ever.co";

const WHOAMI = {
  user: { id: "01JUSER", handle: "ada", displayName: "Ada" },
  workspace: { id: "01JWS", slug: "acme", name: "Acme", personal: false },
  role: "owner",
  permissions: ["projects:read", "deployments:create"],
  project: null,
  credential: { kind: "api_key", id: "01JKEY", scopes: ["projects:read"], expires_at: "2027-01-20T10:00:00Z" },
  github: { connected: true, login: "ada" },
};

const PROJECTS = [
  { id: "01JPROJA", slug: "acme-careers", name: "Careers" },
  { id: "01JPROJB", slug: "acme-blog", name: "Blog" },
];

interface Seen {
  method: string;
  url: URL;
  auth: string | undefined;
  body: string | undefined;
}

/** A scripted fake Ever One: device grant + whoami + projects + settings. */
function fakeEverOne(over: { projects?: unknown[]; whoamiStatus?: number; settings?: unknown } = {}) {
  const seen: Seen[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    const headers = (init?.headers ?? {}) as Record<string, string>;
    seen.push({ method: init?.method ?? "GET", url, auth: headers["authorization"], body: init?.body as string | undefined });
    const ok = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    switch (url.pathname) {
      case "/oauth/device/code":
        return ok({
          device_code: "dc_1",
          user_code: "BCDF-GHJK",
          verification_uri: `${HOST}/device`,
          verification_uri_complete: `${HOST}/device?code=BCDF-GHJK`,
          expires_in: 900,
          interval: 0,
        });
      case "/oauth/token":
        return ok({ access_token: "one_Ab12_secretpart", token_type: "Bearer", scope: "github:token project:deploy project:read", expires_in: 7776000 });
      case "/v1/ever-auth/whoami":
        if (over.whoamiStatus !== undefined) {
          return new Response(JSON.stringify({ type: "urn:ever-one:unauthenticated", status: over.whoamiStatus, detail: "sign in" }), {
            status: over.whoamiStatus,
            headers: { "content-type": "application/problem+json" },
          });
        }
        return ok(WHOAMI);
      case "/v1/projects":
        return ok({ projects: over.projects ?? PROJECTS, registry: null });
      case "/api/projects/settings":
        return ok(over.settings ?? { link: { project: "acme-careers", target: "ever" }, env: { API_KEY: "secret:API_KEY" } });
      default:
        return new Response("not found", { status: 404 });
    }
  }) as unknown as typeof fetch;
  return { fetchImpl, seen };
}

const stored = (token: string): StoredLogin => ({
  token,
  tokenType: "Bearer",
  scopes: ["project:read"],
  savedAt: "2026-10-22T10:00:00.000Z",
});

function makeCtx(dir: string, over: Partial<CommandContext> = {}): CommandContext {
  return {
    cwd: dir,
    isEverRepo: true,
    repo: {
      cwd: dir,
      isEverRepo: true,
      dirState: "ever-repo",
      detectedApp: null,
      everYmlPath: path.join(dir, "ever.yml"),
      everDir: path.join(dir, ".ever"),
    },
    agent: makeFakeAgent("unused"),
    agentOffline: false,
    resolved: { registry: { resolve: () => { throw new Error("PROVIDER_UNRESOLVED"); }, boundIds: [], tryResolve: () => null }, degraded: [] } as unknown as ResolvedRuntime,
    journal: new TeachingJournalStore(dir),
    git: new LocalGitProvider(dir),
    config: {},
    profile: null,
    log: vi.fn(),
    ...over,
  } as CommandContext;
}

/** Instantiate a verb with stubbed flags + injected hosted deps, and run its one-shot path. */
async function runVerb(
  mod: string,
  flags: Record<string, unknown>,
  deps: { everOneDeps?: EverOneDeps; loginDeps?: unknown },
  ctx: CommandContext,
): Promise<VerbResult> {
  const Cmd = (await import(mod)).default as new (a: unknown[], b: unknown) => Record<string, unknown>;
  const inst = new Cmd([], {});
  inst.parse = async () => ({ args: {}, flags });
  if (deps.everOneDeps !== undefined) inst.everOneDeps = deps.everOneDeps;
  if (deps.loginDeps !== undefined) inst.loginDeps = deps.loginDeps;
  inst.promptSink = () => {};
  return (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

// Warm the command modules once: their first (cold) import transpiles oclif + the Ever One client,
// which can exceed the default 5 s per-test budget on a loaded Windows box.
beforeAll(async () => {
  await Promise.all([
    import("../../src/commands/login.js"),
    import("../../src/commands/logout.js"),
    import("../../src/commands/whoami.js"),
    import("../../src/commands/link.js"),
    import("../../src/commands/pull.js"),
  ]);
}, 120_000);

let dir: string;
let store: CredentialStore;
beforeEach(async () => {
  dir = await makeTmpDir();
  await makeEverRepo(dir);
  store = memoryCredentialStore();
});
afterEach(async () => {
  await rmTmpDir(dir);
});

describe("0 login — device grant → whoami → stored per host", () => {
  it("requests the default scopes + --scope, stores the APPROVED key, and reports only the by-name ref", async () => {
    const { fetchImpl, seen } = fakeEverOne();
    const res = await runVerb(
      "../../src/commands/login.js",
      { scope: ["project:secrets"] },
      { everOneDeps: { store, env: {}, fetchImpl }, loginDeps: { fetchImpl, sleep: async () => {} } },
      makeCtx(dir),
    );
    expect(res.ok).toBe(true);
    const out = res.output as Record<string, unknown>;
    expect(out).toMatchObject({
      phase: "login",
      host: HOST,
      userCode: "BCDF-GHJK",
      tokenRef: "@ever-login-one-app.ever.co",
      scopes: ["github:token", "project:deploy", "project:read"],
      workspace: { id: "01JWS", slug: "acme", name: "Acme" },
      stored: true,
      status: "authenticated",
    });
    expect(JSON.stringify(out)).not.toContain("one_Ab12_secretpart");
    // The device request asked for the defaults + the extra scope.
    const device = seen.find((s) => s.url.pathname === "/oauth/device/code")!;
    expect(new URLSearchParams(device.body).get("scope")).toBe("project:read project:deploy github:token project:secrets");
    // whoami was asked with the NEW key.
    expect(seen.find((s) => s.url.pathname === "/v1/ever-auth/whoami")!.auth).toBe("Bearer one_Ab12_secretpart");
    // The key is kept per host and the host becomes the default.
    expect((await store.get(HOST))?.token).toBe("one_Ab12_secretpart");
    expect(await store.defaultHost()).toBe(HOST);
  });

  it("an unreachable whoami never fails the login — the key is still kept", async () => {
    const { fetchImpl } = fakeEverOne({ whoamiStatus: 503 });
    const res = await runVerb(
      "../../src/commands/login.js",
      {},
      { everOneDeps: { store, env: {}, fetchImpl }, loginDeps: { fetchImpl, sleep: async () => {} } },
      makeCtx(dir),
    );
    expect(res.ok).toBe(true);
    expect((res.output as { workspace: unknown }).workspace).toBeNull();
    expect((await store.get(HOST))?.token).toBe("one_Ab12_secretpart");
  });

  it("refuses plain http for a non-loopback --host before any request", async () => {
    const { fetchImpl, seen } = fakeEverOne();
    const res = await runVerb(
      "../../src/commands/login.js",
      { host: "http://one.example.com" },
      { everOneDeps: { store, env: {}, fetchImpl }, loginDeps: { fetchImpl, sleep: async () => {} } },
      makeCtx(dir),
    );
    expect(res.ok).toBe(false);
    expect((res.output as { error: string }).error).toBe("invalid-host");
    expect(seen).toHaveLength(0);
  });

  it("EVER_ONE_HOST picks the host when --host is absent", async () => {
    const { fetchImpl, seen } = fakeEverOne();
    await runVerb(
      "../../src/commands/login.js",
      {},
      { everOneDeps: { store, env: { EVER_ONE_HOST: "one.example.com" }, fetchImpl }, loginDeps: { fetchImpl, sleep: async () => {} } },
      makeCtx(dir),
    );
    expect(seen[0]!.url.origin).toBe("https://one.example.com");
    expect((await store.get("https://one.example.com"))?.token).toBe("one_Ab12_secretpart");
  });

  it("in CI the SHIPPED flow reports pending with the EVER_ONE_TOKEN hint and makes no request", async () => {
    const fetchStub = vi.fn(async () => new Response("unexpected", { status: 500 }));
    vi.stubGlobal("fetch", fetchStub);
    try {
      const Cmd = (await import("../../src/commands/login.js")).default as unknown as new (a: unknown[], b: unknown) => Record<string, unknown>;
      const inst = new Cmd([], {});
      inst.parse = async () => ({ args: {}, flags: {} });
      inst.everOneDeps = { store, env: { CI: "true" } };
      const res = await (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, makeCtx(dir));
      expect(res.ok).toBe(true);
      expect(res.output).toMatchObject({ status: "pending", reason: "ci" });
      expect(String((res.output as { hint: string }).hint)).toContain("EVER_ONE_TOKEN");
      expect(fetchStub).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refuses BEFORE the device flow when the credential store cannot be written (no key minted then lost)", async () => {
    const { fetchImpl, seen } = fakeEverOne();
    const broken: CredentialStore = {
      ...memoryCredentialStore(),
      assertWritable: async () => {
        throw Object.assign(new Error("corrupt credentials file"), { name: "CredentialsFileError" });
      },
    };
    const res = await runVerb(
      "../../src/commands/login.js",
      {},
      { everOneDeps: { store: broken, env: {}, fetchImpl }, loginDeps: { fetchImpl, sleep: async () => {} } },
      makeCtx(dir),
    );
    expect(res.output).toMatchObject({ error: "credentials-file-unreadable" });
    expect(seen).toHaveLength(0);
  });

  it("a host that switches the flow off (loginDeps = null) still reports pending, with no request", async () => {
    const res = await runVerb("../../src/commands/login.js", {}, { everOneDeps: { store, env: {} }, loginDeps: null }, makeCtx(dir));
    expect(res.ok).toBe(true);
    expect(res.output).toMatchObject({ phase: "login", host: HOST, status: "pending", verificationUrl: null });
  });
});

describe("0 logout", () => {
  it("forgets the stored login for the host and says the key stays valid until revoked", async () => {
    await store.set(HOST, stored("one_k_s"));
    const res = await runVerb("../../src/commands/logout.js", {}, { everOneDeps: { store, env: {} } }, makeCtx(dir));
    expect(res.output).toMatchObject({ phase: "logout", host: HOST, removed: true });
    expect(await store.get(HOST)).toBeUndefined();
    const again = await runVerb("../../src/commands/logout.js", {}, { everOneDeps: { store, env: {} } }, makeCtx(dir));
    expect(again.output).toMatchObject({ removed: false });
  });
});

describe("0 logout — a store it cannot change", () => {
  it("is a typed failure, not a stack trace: unreadable vs not writable", async () => {
    const corrupt = Object.assign(new Error("corrupt"), { name: "CredentialsFileError" });
    for (const [thrown, code] of [
      [corrupt, "credentials-file-unreadable"],
      [Object.assign(new Error("EPERM: rename"), { code: "EPERM" }), "credentials-not-writable"],
    ] as const) {
      const broken: CredentialStore = {
        ...memoryCredentialStore(),
        delete: async () => {
          throw thrown;
        },
      };
      const res = await runVerb("../../src/commands/logout.js", {}, { everOneDeps: { store: broken, env: {} } }, makeCtx(dir));
      expect(res.ok).toBe(false);
      expect(res.output).toMatchObject({ error: code });
    }
  });
});

describe("0 whoami", () => {
  it("reports the workspace, role, scopes and expiry for the stored key", async () => {
    await store.set(HOST, stored("one_k_s"));
    const { fetchImpl, seen } = fakeEverOne();
    const res = await runVerb("../../src/commands/whoami.js", {}, { everOneDeps: { store, env: {}, fetchImpl } }, makeCtx(dir));
    expect(res.ok).toBe(true);
    expect(res.output).toMatchObject({
      phase: "whoami",
      host: HOST,
      source: "store",
      workspace: { slug: "acme" },
      role: "owner",
      scopes: ["projects:read"],
      expiresAt: "2027-01-20T10:00:00Z",
    });
    expect(seen[0]!.auth).toBe("Bearer one_k_s");
  });

  it("EVER_ONE_TOKEN wins over the stored login", async () => {
    await store.set(HOST, stored("one_k_s"));
    const { fetchImpl, seen } = fakeEverOne();
    const res = await runVerb(
      "../../src/commands/whoami.js",
      {},
      { everOneDeps: { store, env: { EVER_ONE_TOKEN: "one_ci_k" }, fetchImpl } },
      makeCtx(dir),
    );
    expect(res.output).toMatchObject({ source: "env", tokenRef: "EVER_ONE_TOKEN" });
    expect(seen[0]!.auth).toBe("Bearer one_ci_k");
  });

  it("a bad EVER_ONE_HOST is a typed invalid-host, not a crash", async () => {
    const res = await runVerb("../../src/commands/whoami.js", {}, { everOneDeps: { store, env: { EVER_ONE_HOST: "http://one.example.com" } } }, makeCtx(dir));
    expect(res.output).toMatchObject({ error: "invalid-host" });
  });

  it("tells not-logged-in from signed-out", async () => {
    const none = await runVerb("../../src/commands/whoami.js", {}, { everOneDeps: { store, env: {} } }, makeCtx(dir));
    expect(none.output).toMatchObject({ error: "not-logged-in" });
    await store.set(HOST, stored("one_expired"));
    const { fetchImpl } = fakeEverOne({ whoamiStatus: 401 });
    const out = await runVerb("../../src/commands/whoami.js", {}, { everOneDeps: { store, env: {}, fetchImpl } }, makeCtx(dir));
    expect(out.output).toMatchObject({ error: "signed-out" });
  });
});

describe("0 link — checked against the Ever One workspace", () => {
  it("binds a project by slug (or id) with target ever", async () => {
    await store.set(HOST, stored("one_k_s"));
    const { fetchImpl } = fakeEverOne();
    const res = await runVerb(
      "../../src/commands/link.js",
      { project: "01jprojb", "watch-data-repo": false },
      { everOneDeps: { store, env: {}, fetchImpl } },
      makeCtx(dir),
    );
    expect(res.ok).toBe(true);
    expect(res.output).toMatchObject({ link: { project: "acme-blog", target: "ever" }, hosted: { host: HOST } });
    expect((await readEverYml(dir)).link).toEqual({ project: "acme-blog", target: "ever" });
  });

  it("refuses a project the workspace does not have, listing the slugs", async () => {
    await store.set(HOST, stored("one_k_s"));
    const { fetchImpl } = fakeEverOne();
    const res = await runVerb(
      "../../src/commands/link.js",
      { project: "nope", "watch-data-repo": false },
      { everOneDeps: { store, env: {}, fetchImpl } },
      makeCtx(dir),
    );
    expect(res.ok).toBe(false);
    expect(res.output).toMatchObject({ error: "unknown-project", projects: ["acme-careers", "acme-blog"] });
    expect((await readEverYml(dir)).link).toBeUndefined();
  });

  it("with no --project, a one-project workspace binds it; a larger one lists the slugs", async () => {
    await store.set(HOST, stored("one_k_s"));
    const one = fakeEverOne({ projects: [PROJECTS[0]] });
    const res = await runVerb("../../src/commands/link.js", { "watch-data-repo": false }, { everOneDeps: { store, env: {}, fetchImpl: one.fetchImpl } }, makeCtx(dir));
    expect(res.output).toMatchObject({ link: { project: "acme-careers", target: "ever" } });

    const dir2 = await makeTmpDir();
    await makeEverRepo(dir2);
    try {
      const many = fakeEverOne();
      const res2 = await runVerb("../../src/commands/link.js", { "watch-data-repo": false }, { everOneDeps: { store, env: {}, fetchImpl: many.fetchImpl } }, makeCtx(dir2));
      expect(res2.output).toMatchObject({ pendingHostedResolution: true, hosted: { projects: ["acme-careers", "acme-blog"] } });
    } finally {
      await rmTmpDir(dir2);
    }
  });

  it("an explicit --host with no key for it is not-logged-in, never a silent local bind", async () => {
    const res = await runVerb(
      "../../src/commands/link.js",
      { project: "acme-careers", host: "one.example.com", "watch-data-repo": false },
      { everOneDeps: { store, env: {} } },
      makeCtx(dir),
    );
    expect(res.ok).toBe(false);
    expect(res.output).toMatchObject({ error: "not-logged-in", host: "https://one.example.com" });
    expect((await readEverYml(dir)).link).toBeUndefined();
  });

  it("without an Ever One key, or for another target, link stays the local write (no request)", async () => {
    const { fetchImpl, seen } = fakeEverOne();
    const res = await runVerb(
      "../../src/commands/link.js",
      { project: "prj_abc", target: "vercel", "watch-data-repo": false },
      { everOneDeps: { store, env: {}, fetchImpl } },
      makeCtx(dir),
    );
    expect(res.output).toMatchObject({ link: { project: "prj_abc", target: "vercel" } });
    const res2 = await runVerb(
      "../../src/commands/link.js",
      { project: "prj_xyz", "watch-data-repo": false },
      { everOneDeps: { store, env: {}, fetchImpl } },
      makeCtx(dir),
    );
    expect(res2.output).toMatchObject({ link: { project: "prj_xyz" } });
    expect(seen).toHaveLength(0);
  });
});

describe("0 pull — settings from Ever One for a repo linked to it", () => {
  it("merges the hosted by-name references into ever.yml", async () => {
    await fs.writeFile(path.join(dir, "ever.yml"), "link:\n  project: acme-careers\n  target: ever\n", "utf8");
    await store.set(HOST, stored("one_k_s"));
    const { fetchImpl, seen } = fakeEverOne();
    const res = await runVerb("../../src/commands/pull.js", { json: false, resolve: false }, { everOneDeps: { store, env: {}, fetchImpl } }, makeCtx(dir));
    expect(res.ok).toBe(true);
    expect(res.output).toMatchObject({ phase: "pull", hosted: true });
    const req = seen.find((s) => s.url.pathname === "/api/projects/settings")!;
    expect(req.url.searchParams.get("project")).toBe("acme-careers");
    expect(req.auth).toBe("Bearer one_k_s");
    expect((await readEverYml(dir)).env).toEqual({ API_KEY: "secret:API_KEY" });
  });

  it("an unknown project (404) is unknown-project, not an empty hosted pull", async () => {
    await fs.writeFile(path.join(dir, "ever.yml"), "link:\n  project: 01JPROJA\n  target: ever\n", "utf8");
    await store.set(HOST, stored("one_k_s"));
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ type: "urn:ever-one:not-found", status: 404, detail: "project" }), {
        status: 404,
        headers: { "content-type": "application/problem+json" },
      })) as unknown as typeof fetch;
    const res = await runVerb("../../src/commands/pull.js", { json: false, resolve: false }, { everOneDeps: { store, env: {}, fetchImpl } }, makeCtx(dir));
    expect(res.ok).toBe(false);
    expect(res.output).toMatchObject({ error: "unknown-project" });
  });

  it("a failure that is not about the host is pull-failed, not invalid-host", async () => {
    await fs.writeFile(path.join(dir, "ever.yml"), "link:\n  project: acme-careers\n  target: ever\n", "utf8");
    const broken: CredentialStore = {
      ...memoryCredentialStore(),
      get: async () => {
        throw new Error("EIO: the disk went away");
      },
    };
    const res = await runVerb("../../src/commands/pull.js", { json: false, resolve: false }, { everOneDeps: { store: broken, env: {} } }, makeCtx(dir));
    expect(res.ok).toBe(false);
    expect(res.output).toMatchObject({ error: "pull-failed" });
  });

  it("a repo linked elsewhere, or with no key, pulls locally (no request)", async () => {
    await fs.writeFile(path.join(dir, "ever.yml"), "link:\n  project: acme-careers\n  target: ever\n", "utf8");
    const { fetchImpl, seen } = fakeEverOne();
    const res = await runVerb("../../src/commands/pull.js", { json: false, resolve: false }, { everOneDeps: { store, env: {}, fetchImpl } }, makeCtx(dir));
    expect(res.output).toMatchObject({ phase: "pull", hosted: false });
    expect(seen).toHaveLength(0);
  });
});
