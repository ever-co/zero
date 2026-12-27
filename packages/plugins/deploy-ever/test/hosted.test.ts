/**
 * The deploy family against a scripted fake Ever One (no network): `0 deploy` POSTs
 * `{ project, environment, ref? }`, waits for the deployment to settle and returns its URL + id;
 * a failed / canceled build is a typed error; promote and rollback are re-points; inspect, logs,
 * domains and the deployments provider map Ever One's shapes to the framework's; alias is reported
 * as unsupported; a missing link or login is a typed error from the call that needed it.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { memoryCredentialStore, EverOneNotLoggedInError } from "@ever-zero/ever-one";

import plugin, {
  EverOneDeployFailedError,
  NotLinkedToEverOneError,
  UnsupportedOnEverOneError,
  createEverOneHosted,
  lazyEverOneBundle,
} from "../src/index.js";
import type { OpsImmutableRender } from "../src/index.js";

const HOST = "https://one-app.ever.co";

interface Seen {
  method: string;
  url: URL;
  auth: string | undefined;
  body: unknown;
}

const dep = (over: Record<string, unknown> = {}) => ({
  id: "dpl_01",
  projectId: "01JP",
  project: "acme",
  env: "preview",
  target: "ever",
  gitRef: "feature/x",
  ref: "branch:feature/x",
  commit: null,
  renderId: null,
  status: "building",
  provisioning: { status: "pending", reason: "publish-not-run" },
  source: "console",
  createdAt: "2026-10-22T10:00:00Z",
  ...over,
});

/** A fake Ever One: the deployment goes building → `final` after `polls` GETs. */
function fakeOne(opts: { final?: Record<string, unknown>; polls?: number; provider?: string } = {}) {
  const seen: Seen[] = [];
  let gets = 0;
  const final = opts.final ?? {
    status: "ready",
    renderId: "rnd_01",
    url: "https://acme-feature-x.sites.example",
    provisioning: { status: "provisioned", url: "https://acme-feature-x.sites.example" },
    readyAt: "2026-10-22T10:03:00Z",
  };
  const fetchImpl = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    seen.push({ method: init?.method ?? "GET", url, auth: headers["authorization"], body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const p = url.pathname;
    if (p === "/v1/deployments" && init?.method === "POST") return ok(dep(), 201);
    if (p === "/v1/deployments" && (init?.method ?? "GET") === "GET") return ok({ items: [dep({ ...final })], nextCursor: null });
    if (p === "/v1/deployments/current") {
      return ok([
        { env: "production", current: dep({ id: "dpl_old", env: "production", ...final }), latest: dep({ id: "dpl_new", env: "production", ...final }), rolledBack: true },
        { env: "preview", ref: "branch:feature/x", current: null, latest: null, rolledBack: false },
      ]);
    }
    if (p === "/v1/deployments/rollback") return ok(dep({ env: "production", ...final }));
    if (/^\/v1\/deployments\/[^/]+\/promote$/.test(p)) return ok(dep({ env: "production", ...final }));
    if (/^\/v1\/deployments\/[^/]+$/.test(p)) {
      gets += 1;
      return ok(gets >= (opts.polls ?? 2) ? dep({ ...final }) : dep());
    }
    if (p === "/v1/projects/acme") return ok({ id: "01JP", slug: "acme", name: "Acme", provider: opts.provider ?? "github" });
    if (p === "/v1/logs") {
      return ok({
        items: [
          { id: "l2", requestId: "", route: "", tier: "", cacheHit: false, provenance: {}, timestamp: "2026-10-22T10:00:02Z", level: "warn", source: "build", deploymentId: "dpl_01", message: "step 2" },
          { id: "l1", requestId: "r1", route: "/jobs", tier: "cached", cacheHit: true, provenance: { model: "m", version: "v", seed: "7" }, timestamp: "2026-10-22T10:00:01Z", level: "info", source: "system", message: "step 1" },
        ],
        nextCursor: null,
      });
    }
    if (p === "/v1/domains" && (init?.method ?? "GET") === "GET") {
      return ok([{ id: "d1", name: "careers.example.com", status: "verified", challenge: { method: "dns-txt", record_name: "_ever-challenge.careers.example.com", record_value: "ever-verify=x" }, verified_at: "2026-10-22T09:00:00Z", created_at: "2026-10-20T09:00:00Z", attached: [{ project_id: "01JP", committed: true }] }]);
    }
    if (p.startsWith("/v1/domains")) return ok({ mirrored: [] });
    return new Response("not found", { status: 404 });
  };
  return { fetchImpl, seen };
}

const render = (env: OpsImmutableRender["env"] = "preview"): OpsImmutableRender => ({
  id: "render-1",
  env,
  commit: "HEAD",
  output: "ever.output/",
  pinnedBy: { intent: "deploy", dataVersion: "0", seed: 0 },
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "deploy-ever-"));
  writeFileSync(join(dir, "ever.yml"), "link:\n  project: acme\n  target: ever\n", "utf8");
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function hosted(f: ReturnType<typeof fakeOne>, over: Record<string, unknown> = {}) {
  return createEverOneHosted({
    cwd: dir,
    env: { EVER_ONE_TOKEN: "one_ci_k" },
    fetchImpl: f.fetchImpl,
    sleep: async () => {},
    currentBranch: async () => undefined,
    ...over,
  });
}

describe("0 deploy against Ever One", () => {
  it("POSTs {project, environment, ref}, waits for ready, and returns the URL + id", async () => {
    const f = fakeOne();
    const h = await hosted(f);
    const out = await h.ops.deploy(render(), { ref: "feature/x" });
    expect(out).toMatchObject({
      url: "https://acme-feature-x.sites.example",
      deploymentId: "dpl_01",
      status: "ready",
      environment: "preview",
      ref: "feature/x",
      refSource: "flag",
    });
    const post = f.seen.find((s) => s.method === "POST" && s.url.pathname === "/v1/deployments")!;
    expect(post.body).toEqual({ project: "acme", environment: "preview", ref: "feature/x" });
    expect(post.auth).toBe("Bearer one_ci_k");
  });

  it("--prod deploys production with no CI/git ref, and the environment is always sent", async () => {
    const f = fakeOne();
    const h = await hosted(f, { env: { EVER_ONE_TOKEN: "k", GITHUB_REF_NAME: "main" }, currentBranch: async () => "main" });
    await h.ops.deploy(render("preview"), { prod: true });
    expect(f.seen.find((s) => s.method === "POST")!.body).toEqual({ project: "acme", environment: "production" });
  });

  it("a preview with no --ref uses the CI branch", async () => {
    const f = fakeOne();
    const h = await hosted(f, { env: { EVER_ONE_TOKEN: "k", GITHUB_EVENT_NAME: "push", GITHUB_REF_NAME: "feature/x" } });
    const out = await h.ops.deploy(render("preview"), {});
    expect(out.refSource).toBe("ci-branch");
    expect(f.seen.find((s) => s.method === "POST")!.body).toEqual({ project: "acme", environment: "preview", ref: "feature/x" });
  });

  it("--ref pr:<n> asks the project's Git host for the spelling", async () => {
    const f = fakeOne({ provider: "gitlab" });
    const h = await hosted(f);
    await h.ops.deploy(render(), { ref: "pr:7" });
    expect(f.seen.find((s) => s.method === "POST")!.body).toEqual({ project: "acme", environment: "preview", ref: "refs/merge-requests/7/head" });
  });

  it("a build that ends in error is a typed failure naming the deployment", async () => {
    const f = fakeOne({ final: { status: "error", provisioning: { status: "pending", reason: "publish-failed" } } });
    const h = await hosted(f);
    const err = await h.ops.deploy(render(), { ref: "feature/x" }).catch((e) => e);
    expect(err).toBeInstanceOf(EverOneDeployFailedError);
    expect(err.message).toContain("dpl_01");
    expect(err.message).toContain("publish-failed");
  });

  it("an invalid ref is refused before any request", async () => {
    const f = fakeOne();
    const h = await hosted(f);
    await expect(h.ops.deploy(render(), { ref: "-x" })).rejects.toThrow(/invalid ref/);
    expect(f.seen.filter((s) => s.method === "POST")).toHaveLength(0);
  });

  it("the rich DeployTarget deploys ctx.env at ctx.ref", async () => {
    const f = fakeOne();
    const h = await hosted(f);
    const result = await h.target.deploy({ env: "preview", ref: "feature/x" } as never);
    expect(result).toMatchObject({ url: "https://acme-feature-x.sites.example", target: "ever", provisioning: { status: "provisioned" } });
  });
});

describe("re-points, inspect, logs, domains, alias", () => {
  it("promote and rollback are re-points (no build request)", async () => {
    const f = fakeOne({ polls: 1 });
    const h = await hosted(f);
    await h.ops.promote("dpl_01");
    await h.ops.rollback();
    await h.ops.rollback("dpl_00");
    expect(f.seen.map((s) => `${s.method} ${s.url.pathname}`)).toEqual([
      "POST /v1/deployments/dpl_01/promote",
      "POST /v1/deployments/rollback",
      "GET /v1/deployments/dpl_00",
      "POST /v1/deployments/rollback",
    ]);
    expect(f.seen[1]!.body).toEqual({ project: "acme", environment: "production" });
    // an explicit id re-points ITS OWN environment + per-ref preview — never production at a preview build
    expect(f.seen[3]!.body).toEqual({ project: "acme", environment: "preview", ref: "branch:feature/x", to: "dpl_00" });
  });

  it("a transient poll failure is retried until the deployment settles", async () => {
    const f = fakeOne({ polls: 3 });
    let failures = 0;
    const flaky = async (input: string, init?: RequestInit): Promise<Response> => {
      if (/\/v1\/deployments\/dpl_01$/.test(new URL(input).pathname) && failures < 1) {
        failures += 1;
        return new Response("upstream", { status: 503 });
      }
      return f.fetchImpl(input, init);
    };
    const h = await hosted(f, { fetchImpl: flaky });
    const out = await h.ops.deploy(render(), { ref: "feature/x" });
    expect(out.status).toBe("ready");
    expect(failures).toBe(1);
  });

  it("only network/abort failures and 5xx/429 are retried; anything else stops the wait", async () => {
    const f = fakeOne({ polls: 3 });
    let netFailures = 0;
    const failures: Error[] = [
      new TypeError("fetch failed"),
      new TypeError("terminated"), // a reset while reading the body
      Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }),
    ];
    const network = async (input: string, init?: RequestInit): Promise<Response> => {
      if (/\/v1\/deployments\/dpl_01$/.test(new URL(input).pathname) && netFailures < failures.length) {
        throw failures[netFailures++]!;
      }
      if (/\/v1\/deployments\/dpl_01$/.test(new URL(input).pathname) && netFailures === failures.length) {
        netFailures += 1;
        return new Response("slow down", { status: 429 });
      }
      return f.fetchImpl(input, init);
    };
    expect((await (await hosted(f, { fetchImpl: network })).ops.deploy(render(), { ref: "feature/x" })).status).toBe("ready");
    expect(netFailures).toBe(failures.length + 1);

    const bug = async (input: string, init?: RequestInit): Promise<Response> => {
      if (/\/v1\/deployments\/dpl_01$/.test(new URL(input).pathname)) throw new Error("boom");
      return f.fetchImpl(input, init);
    };
    await expect((await hosted(f, { fetchImpl: bug })).ops.deploy(render(), { ref: "feature/x" })).rejects.toThrow("boom");

    const gone = async (input: string, init?: RequestInit): Promise<Response> => {
      if (/\/v1\/deployments\/dpl_01$/.test(new URL(input).pathname)) return new Response("not found", { status: 404 });
      return f.fetchImpl(input, init);
    };
    const err = await (await hosted(f, { fetchImpl: gone })).ops.deploy(render(), { ref: "feature/x" }).catch((e) => e);
    expect(err).not.toBeInstanceOf(EverOneDeployFailedError);
    expect(err.status).toBe(404);
  });

  it("a wait that times out on failing polls names the last poll error", async () => {
    const f = fakeOne();
    const down = async (input: string, init?: RequestInit): Promise<Response> => {
      if (/\/v1\/deployments\/dpl_01$/.test(new URL(input).pathname)) throw new TypeError("fetch failed");
      return f.fetchImpl(input, init);
    };
    const h = await hosted(f, { fetchImpl: down, waitTimeoutMs: 20, sleep: () => new Promise((r) => setTimeout(r, 30)) });
    const err = await h.ops.deploy(render(), { ref: "feature/x" }).catch((e) => e);
    expect(err).toBeInstanceOf(EverOneDeployFailedError);
    expect(err.reason).toBe("timeout");
    expect(err.message).toContain("last poll failed: fetch failed");
  });

  it("a ready deployment without a URL is reported as such (not as an error build)", async () => {
    const f = fakeOne({ final: { status: "ready", renderId: "rnd_01", url: null, provisioning: { status: "pending", reason: "publish-not-run" } } });
    const h = await hosted(f);
    const err = await h.ops.deploy(render(), { ref: "feature/x" }).catch((e) => e);
    expect(err).toBeInstanceOf(EverOneDeployFailedError);
    expect(err.reason).toBe("no-url");
  });

  it("repointStatus reports production's pointer (rolled back: from latest to current)", async () => {
    const h = await hosted(fakeOne());
    expect(await h.ops.repointStatus()).toEqual({ pending: false, to: "dpl_old", from: "dpl_new" });
  });

  it("inspect maps the deployment and, with --logs, the build log in order — never an invented tier mix", async () => {
    const h = await hosted(fakeOne({ polls: 1 }));
    const report = await h.ops.inspect("dpl_01", { logs: true });
    expect(report.render.id).toBe("rnd_01");
    expect(report.tierMix).toEqual({});
    expect(report.resolvedProviders).toMatchObject({ deploy: "@ever-zero/deploy-ever", target: "ever" });
    expect(report.buildLog).toBe("step 1\nstep 2");
  });

  it("the logs provider maps records to LogEntry (system → runtime, bad tier → static)", async () => {
    const h = await hosted(fakeOne());
    const entries = await h.logs.query({ level: "info" });
    expect(entries[1]).toMatchObject({ requestId: "r1", tier: "cached", cacheHit: true, source: "runtime", provenance: { seed: 7 } });
    expect(entries[0]).toMatchObject({ tier: "static", source: "build", deploymentId: "dpl_01", level: "warn" });
  });

  it("domains map to the framework's Domain; attach defaults to the linked project", async () => {
    const f = fakeOne();
    const h = await hosted(f);
    const [d] = await h.domains.list();
    expect(d).toMatchObject({
      name: "careers.example.com",
      status: "verified",
      challenge: { method: "dns-txt", recordName: "_ever-challenge.careers.example.com" },
      attachedProjectIds: ["01JP"],
    });
    await h.domains.attach("careers.example.com", []).catch(() => undefined);
    const attach = f.seen.find((s) => s.url.pathname.endsWith("/attach"))!;
    expect(attach.body).toEqual({ projects: ["acme"] });
  });

  it("alias is reported as unsupported on Ever One", async () => {
    const h = await hosted(fakeOne());
    await expect(h.ops.alias("dpl_01", "x.example.com")).rejects.toBeInstanceOf(UnsupportedOnEverOneError);
  });

  it("the deployments provider lists the hosted history and the current pointer", async () => {
    const h = await hosted(fakeOne());
    const [row] = await h.deployments.list({});
    expect(row).toMatchObject({ id: "dpl_01", status: "ready", url: "https://acme-feature-x.sites.example", render: { id: "rnd_01" } });
    const cur = await h.deployments.current("production");
    expect(cur).toMatchObject({ env: "production", rolledBack: true, current: { id: "dpl_old" } });
  });
});

describe("0 logs pages through a burst (never drops records past one page)", () => {
  const rec = (i: number, id = `l${i}`) => ({
    id,
    requestId: "",
    route: "",
    tier: "",
    cacheHit: false,
    provenance: {},
    timestamp: `2026-10-22T10:00:${String(i).padStart(2, "0")}Z`,
    level: "info",
    source: "request",
  });

  it("a first poll with no `since` reads ONE page (the newest), never the whole history", async () => {
    const queries: URLSearchParams[] = [];
    const fetchImpl = async (input: string): Promise<Response> => {
      const url = new URL(input);
      queries.push(url.searchParams);
      const body = url.searchParams.get("cursor") === null ? { items: [rec(4), rec(3)], nextCursor: "older" } : { items: [rec(2), rec(1)], nextCursor: null };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    };
    const h = await createEverOneHosted({ cwd: dir, env: { EVER_ONE_TOKEN: "k" }, fetchImpl, sleep: async () => {} });
    const ids: string[] = [];
    for await (const t of h.ops.logs({})) ids.push(t.timestamp.slice(-3, -1));
    expect(ids).toEqual(["03", "04"]);
    expect(queries).toHaveLength(1);
  });

  it("an EMPTY first poll does not cap later polls at one page (a burst after it is not dropped)", async () => {
    let polls = 0;
    const fetchImpl = async (input: string): Promise<Response> => {
      const q = new URL(input).searchParams;
      let body: unknown;
      if (q.get("cursor") === null) polls += 1;
      if (polls === 1) body = { items: [], nextCursor: null };
      else if (q.get("cursor") === null) body = { items: [rec(4), rec(3)], nextCursor: "c2" };
      else body = { items: [rec(2), rec(1)], nextCursor: null };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    };
    // a guard so a regression fails instead of polling forever
    let sleeps = 0;
    const sleep = async () => {
      if (++sleeps > 5) throw new Error("no burst after 5 polls");
    };
    const h = await createEverOneHosted({ cwd: dir, env: { EVER_ONE_TOKEN: "k" }, fetchImpl, sleep });
    const got: string[] = [];
    for await (const r of h.logs.tail({})) {
      got.push(r.timestamp.slice(-3, -1));
      if (got.length === 4) break;
    }
    expect(got).toEqual(["01", "02", "03", "04"]);
  });

  it("a record whose timestamp cannot be parsed is emitted once and never moves `since`", async () => {
    const queries: URLSearchParams[] = [];
    const bad = { ...rec(9, "bad"), timestamp: "not-a-time" };
    const fetchImpl = async (input: string): Promise<Response> => {
      const q = new URL(input).searchParams;
      queries.push(q);
      return new Response(JSON.stringify({ items: [bad, rec(1)], nextCursor: null }), { status: 200, headers: { "content-type": "application/json" } });
    };
    // follow for exactly three polls: the injected sleep ends the stream after the third
    let sleeps = 0;
    const sleep = async () => {
      if (++sleeps >= 3) throw new Error("stop following");
    };
    const h = await createEverOneHosted({ cwd: dir, env: { EVER_ONE_TOKEN: "k" }, fetchImpl, sleep });
    const ids: string[] = [];
    await expect(
      (async () => {
        for await (const r of h.ops.logs({ follow: true })) ids.push(r.timestamp);
      })(),
    ).rejects.toThrow("stop following");
    expect(queries).toHaveLength(3);
    expect(ids.filter((t) => t === "not-a-time")).toHaveLength(1);
    expect(queries.slice(1).every((q) => q.get("since") === "2026-10-22T10:00:01Z")).toBe(true);
  });

  it("a tail with `until` sends it and stops following once it has passed", async () => {
    const queries: URLSearchParams[] = [];
    const fetchImpl = async (input: string): Promise<Response> => {
      queries.push(new URL(input).searchParams);
      return new Response(JSON.stringify({ items: [rec(2), rec(1)], nextCursor: null }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const h = await createEverOneHosted({ cwd: dir, env: { EVER_ONE_TOKEN: "k" }, fetchImpl, sleep: async () => {} });
    const seen: string[] = [];
    for await (const e of h.logs.tail({ since: "2026-10-22T10:00:00Z", until: "2026-10-22T10:01:00Z" })) seen.push(e.timestamp);
    expect(seen).toHaveLength(2);
    expect(queries).toHaveLength(1);
    expect(queries[0]!.get("until")).toBe("2026-10-22T10:01:00Z");
  });

  it("keeps paging past an already-emitted record: an unseen one AT `since` on a later page is not dropped", async () => {
    const fetchImpl = async (input: string): Promise<Response> => {
      const q = new URL(input).searchParams;
      const body =
        q.get("since") === null
          ? { items: [rec(4)], nextCursor: "older" }
          : q.get("cursor") === null
            ? { items: [rec(5), rec(4)], nextCursor: "c2" }
            : { items: [rec(4, "l4b")], nextCursor: null };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    };
    let sleeps = 0;
    const sleep = async () => {
      if (++sleeps > 5) throw new Error("the unseen record never arrived");
    };
    const h = await createEverOneHosted({ cwd: dir, env: { EVER_ONE_TOKEN: "k" }, fetchImpl, sleep });
    const got: string[] = [];
    for await (const r of h.logs.tail({})) {
      got.push(`${r.timestamp.slice(-3, -1)}`);
      if (got.length === 3) break;
    }
    expect(got).toEqual(["04", "04", "05"]);
  });

  it("with a `since`, follows nextCursor and emits every record oldest-first, once", async () => {
    const pages: Record<string, unknown> = {
      first: { items: [rec(4), rec(3)], nextCursor: "c2" },
      c2: { items: [rec(2), rec(1)], nextCursor: null },
    };
    const fetchImpl = async (input: string): Promise<Response> => {
      const url = new URL(input);
      if (url.pathname !== "/v1/logs") return new Response("not found", { status: 404 });
      const body = pages[url.searchParams.get("cursor") ?? "first"];
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    };
    const h = await createEverOneHosted({ cwd: dir, env: { EVER_ONE_TOKEN: "k" }, fetchImpl, sleep: async () => {} });
    const ids: string[] = [];
    for await (const e of h.logs.tail({ since: "2026-10-22T10:00:00Z", until: "2026-10-22T10:01:00Z" })) ids.push(e.timestamp.slice(-3, -1));
    expect(ids).toEqual(["01", "02", "03", "04"]);
  });
});

describe("resolution", () => {
  it("not linked → NotLinkedToEverOneError; not logged in → EverOneNotLoggedInError", async () => {
    writeFileSync(join(dir, "ever.yml"), "plugins: []\n", "utf8");
    await expect(createEverOneHosted({ cwd: dir, env: { EVER_ONE_TOKEN: "k" } })).rejects.toBeInstanceOf(NotLinkedToEverOneError);
    writeFileSync(join(dir, "ever.yml"), "link:\n  project: acme\n", "utf8");
    await expect(createEverOneHosted({ cwd: dir, env: {}, store: memoryCredentialStore() })).rejects.toBeInstanceOf(EverOneNotLoggedInError);
  });

  it("the stored login for the host is used when there is no EVER_ONE_TOKEN", async () => {
    const f = fakeOne();
    const store = memoryCredentialStore({ [HOST]: { token: "one_store_k", tokenType: "Bearer", scopes: [], savedAt: "x" } });
    const h = await createEverOneHosted({ cwd: dir, env: {}, store, fetchImpl: f.fetchImpl, sleep: async () => {} });
    await h.ops.promote("dpl_01");
    expect(f.seen[0]!.auth).toBe("Bearer one_store_k");
  });

  it("the lazy bundle defers every lookup to first use and reports a missing login from that call", async () => {
    const bundle = lazyEverOneBundle({ cwd: dir, env: {}, store: memoryCredentialStore() });
    await expect(bundle.ops.promote("dpl_01")).rejects.toBeInstanceOf(EverOneNotLoggedInError);
  });

  it("the plugin binds the rich target and the CLI ops token", () => {
    const ids = (plugin as { provides?: Array<{ ref: { id: string } }> }).provides!.map((p) => p.ref.id);
    expect(ids).toContain("@ever-zero/cli:deploy-target-ops");
    expect(ids.length).toBe(2);
  });
});
