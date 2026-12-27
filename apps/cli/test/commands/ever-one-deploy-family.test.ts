/**
 * Ever One parity R150/R151 — the `0` deploy family on a repo linked to Ever One (`link.target:
 * ever`), through the bundled `@ever-zero/deploy-ever` (a scripted fake Ever One — no network):
 * `0 deploy --ref` builds that ref and reports the hosted URL + deployment id; `0 promote <dpl_…>` and
 * `0 rollback` re-point WITHOUT the local render guards (a hosted id is not a local render);
 * `0 deployments`, `0 logs` and `0 domains` read the hosted project; a repo NOT linked to Ever One is
 * untouched (no request).
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as path from "node:path";
import type { ResolvedRuntime } from "@ever-zero/kernel";
import { makeTmpDir, rmTmpDir, makeEverRepo, makeFakeAgent } from "../fakes.js";
import { LocalGitProvider } from "../../src/git-bridge.js";
import { TeachingJournalStore } from "../../src/journal.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import { isEverOneNotFound } from "../../src/ops/ever-one-session.js";

interface Seen {
  method: string;
  path: string;
  body: unknown;
}

function fakeEverOne() {
  const seen: Seen[] = [];
  const dep = (over: Record<string, unknown> = {}) => ({
    id: "dpl_01",
    projectId: "01JP",
    project: "acme",
    env: "preview",
    target: "ever",
    gitRef: "feature/x",
    status: "ready",
    renderId: "rnd_01",
    url: "https://acme-feature-x.sites.example",
    provisioning: { status: "provisioned", url: "https://acme-feature-x.sites.example" },
    source: "console",
    createdAt: "2026-10-22T10:00:00Z",
    readyAt: "2026-10-22T10:03:00Z",
    ...over,
  });
  const fetchImpl = (async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    seen.push({ method: init?.method ?? "GET", path: url.pathname + url.search, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.pathname === "/v1/deployments" && init?.method === "POST") return ok(dep({ status: "building", url: null, provisioning: { status: "pending", reason: "publish-not-run" } }), 201);
    if (url.pathname === "/v1/deployments") return ok({ items: [dep()], nextCursor: null });
    if (url.pathname.startsWith("/v1/deployments/")) return ok(dep({ env: "production" }));
    if (url.pathname === "/v1/logs") {
      return ok({ items: [{ id: "l1", requestId: "r1", route: "/jobs", tier: "cached", cacheHit: true, provenance: {}, timestamp: "2026-10-22T10:00:01Z", level: "warn", source: "request" }], nextCursor: null });
    }
    if (url.pathname === "/v1/domains") return ok([{ id: "d1", name: "careers.example.com", status: "pending", challenge: { method: "dns-txt", record_name: "_ever-challenge.careers.example.com", record_value: "v" }, attached: [] }]);
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
  return { fetchImpl, seen };
}

function makeCtx(dir: string, fetchImpl: typeof fetch, over: Partial<CommandContext> = {}): CommandContext {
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
    deployTargetType: "ever",
    everOne: { env: { EVER_ONE_TOKEN: "one_ci_k" }, fetchImpl: fetchImpl as never, sleep: async () => {}, currentBranch: async () => undefined },
    log: vi.fn(),
    ...over,
  } as CommandContext;
}

async function runVerb(mod: string, args: Record<string, unknown>, flags: Record<string, unknown>, ctx: CommandContext): Promise<VerbResult> {
  const Cmd = (await import(mod)).default as new (a: unknown[], b: unknown) => Record<string, unknown>;
  const inst = new Cmd([], {});
  inst.parse = async () => ({ args, flags });
  return (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

// Warm the command modules + the bundled Ever One target once (a cold first import can exceed the
// default per-test budget on a loaded Windows box).
beforeAll(async () => {
  await Promise.all([
    import("../../src/commands/deploy.js"),
    import("../../src/commands/promote.js"),
    import("../../src/commands/rollback.js"),
    import("../../src/commands/deployments.js"),
    import("../../src/commands/logs.js"),
    import("../../src/commands/domains.js"),
    import("@ever-zero/deploy-ever"),
  ]);
}, 120_000);

let dir: string;
beforeEach(async () => {
  dir = await makeTmpDir();
  await makeEverRepo(dir, "link:\n  project: acme\n  target: ever\n");
});
afterEach(async () => {
  await rmTmpDir(dir);
});

describe("0 deploy --ref on Ever One", () => {
  it("builds the ref on Ever One and reports the hosted URL, deployment id and ref", async () => {
    const { fetchImpl, seen } = fakeEverOne();
    const res = await runVerb(
      "../../src/commands/deploy.js",
      {},
      { prod: false, prebuilt: false, ref: "feature/x", json: true },
      makeCtx(dir, fetchImpl),
    );
    expect(res.ok).toBe(true);
    expect(res.output).toMatchObject({
      phase: "deploy",
      env: "preview",
      targetType: "ever",
      url: "https://acme-feature-x.sites.example",
      deploymentId: "dpl_01",
      ref: "feature/x",
      refSource: "flag",
      status: "ready",
    });
    expect(seen.find((s) => s.method === "POST")!.body).toEqual({ project: "acme", environment: "preview", ref: "feature/x" });
  }, 90_000);
});

describe("0 promote / 0 rollback re-point a HOSTED deployment (no local render guard)", () => {
  it("promote dpl_… calls Ever One even though no local render has that id", async () => {
    const { fetchImpl, seen } = fakeEverOne();
    const res = await runVerb("../../src/commands/promote.js", { deployment: "dpl_01" }, {}, makeCtx(dir, fetchImpl));
    expect(res.ok).toBe(true);
    expect(seen.map((s) => `${s.method} ${s.path}`)).toContain("POST /v1/deployments/dpl_01/promote");
  });

  it("an unknown hosted deployment id is the not-found exit (4) for promote and rollback", async () => {
    const { fetchImpl } = fakeEverOne();
    const missing = (async (input: string, init?: RequestInit) => {
      if (new URL(input).pathname.startsWith("/v1/deployments/dpl_missing")) {
        return new Response(JSON.stringify({ type: "urn:ever-one:not-found", status: 404, detail: "no such deployment" }), {
          status: 404,
          headers: { "content-type": "application/problem+json" },
        });
      }
      return fetchImpl(input, init);
    }) as unknown as typeof fetch;
    for (const verb of ["promote", "rollback"]) {
      const res = await runVerb(`../../src/commands/${verb}.js`, { deployment: "dpl_missing" }, {}, makeCtx(dir, missing));
      expect(res.exitCode).toBe(4);
      expect(res.output).toMatchObject({ error: "deployment-not-found", deployment: "dpl_missing" });
    }
  });

  it("a 404 on the PROJECT (rollback status, an unknown linked project) stays rollback-failed, exit 1", async () => {
    const { fetchImpl } = fakeEverOne();
    const noProject = (async (input: string, init?: RequestInit) => {
      const p = new URL(input).pathname;
      if (p === "/v1/deployments/current" || p === "/v1/deployments/rollback") {
        return new Response(JSON.stringify({ type: "urn:ever-one:not-found", status: 404, detail: "no such project" }), {
          status: 404,
          headers: { "content-type": "application/problem+json" },
        });
      }
      return fetchImpl(input, init);
    }) as unknown as typeof fetch;
    for (const deployment of ["status", "dpl_01"]) {
      const res = await runVerb("../../src/commands/rollback.js", { deployment }, {}, makeCtx(dir, noProject));
      expect(res.exitCode).toBe(1);
      expect(res.output).toMatchObject({ error: "rollback-failed" });
    }
  });

  it("only an Ever One error counts as hosted not-found — not any error carrying status 404", () => {
    expect(isEverOneNotFound({ code: "ever-one-api-error", status: 404 })).toBe(true);
    expect(isEverOneNotFound({ code: "ever-one-api-error", status: 404, route: "GET /v1/deployments/dpl_9" }, "dpl_9")).toBe(true);
    expect(isEverOneNotFound({ code: "ever-one-api-error", status: 404, route: "POST /v1/deployments/rollback" }, "dpl_9")).toBe(false);
    expect(isEverOneNotFound({ status: 404 })).toBe(false);
    expect(isEverOneNotFound({ code: "ever-one-api-error", status: 403 })).toBe(false);
    expect(isEverOneNotFound(null)).toBe(false);
  });

  it("a bare rollback asks Ever One (no local 'nothing to roll back to')", async () => {
    const { fetchImpl, seen } = fakeEverOne();
    const res = await runVerb("../../src/commands/rollback.js", {}, {}, makeCtx(dir, fetchImpl));
    expect(res.ok).toBe(true);
    expect(seen.find((s) => s.path === "/v1/deployments/rollback")!.body).toEqual({ project: "acme", environment: "production" });
  });
});

describe("0 deployments / 0 logs / 0 domains read the hosted project", () => {
  it("0 deployments lists Ever One's history", async () => {
    const { fetchImpl } = fakeEverOne();
    const res = await runVerb("../../src/commands/deployments.js", {}, { json: true }, makeCtx(dir, fetchImpl));
    expect(res.ok).toBe(true);
    expect(res.output).toMatchObject({ configured: true, count: 1 });
  });

  it("0 logs queries Ever One with the filters", async () => {
    const { fetchImpl, seen } = fakeEverOne();
    const res = await runVerb("../../src/commands/logs.js", {}, { follow: false, json: true, level: "warn" }, makeCtx(dir, fetchImpl));
    expect(res.ok).toBe(true);
    expect((res.output as { entries: unknown[] }).entries).toHaveLength(1);
    expect(seen.find((s) => s.path.startsWith("/v1/logs"))!.path).toContain("level=warn");
  });

  it("0 domains ls lists Ever One's domains", async () => {
    const { fetchImpl } = fakeEverOne();
    const res = await runVerb("../../src/commands/domains.js", { action: "ls" }, {}, makeCtx(dir, fetchImpl));
    expect(res.ok).toBe(true);
    expect((res.output as { domains: Array<{ name: string }> }).domains[0]!.name).toBe("careers.example.com");
  });
});

describe("a repo NOT linked to Ever One is untouched", () => {
  it("0 deployments on the node target makes no Ever One request", async () => {
    const { fetchImpl, seen } = fakeEverOne();
    await makeEverRepo(dir, "plugins: []\n");
    await runVerb("../../src/commands/deployments.js", {}, { json: true }, makeCtx(dir, fetchImpl, { deployTargetType: "node" }));
    expect(seen).toHaveLength(0);
  });
});
