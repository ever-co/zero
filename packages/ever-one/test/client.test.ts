/**
 * The typed `/v1` client against a scripted fake Ever One (no network): the exact paths, methods,
 * query + body field names (Ever One refuses unknown fields), the bearer header, and the error
 * mapping — problem+json, plain-text extractor rejections, and "signed out" for both 401 and
 * 403 `sign in required`.
 */

import { describe, expect, it } from "vitest";

import {
  EverOneApiError,
  EverOneSignedOutError,
  createEverOneClient,
  isNotFound,
  isSignedOut,
} from "../src/index.js";
import type { FetchLike } from "../src/index.js";

interface Seen {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: unknown;
}

/** A fake fetch: records each request and answers from `respond`. */
function fakeFetch(respond: (req: Seen) => Response | Promise<Response>): { fetchImpl: FetchLike; seen: Seen[] } {
  const seen: Seen[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>));
    const req: Seen = {
      method: init?.method ?? "GET",
      url: new URL(input),
      headers,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    seen.push(req);
    return respond(req);
  };
  return { fetchImpl, seen };
}

const json = (status: number, body: unknown, type = "application/json"): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": type } });

const problem = (status: number, kind: string, detail: string, reason?: string): Response =>
  json(status, { type: `urn:ever-one:${kind}`, title: kind, status, detail, ...(reason ? { reason } : {}) }, "application/problem+json");

const deployment = {
  id: "dpl_01jb",
  projectId: "01JB",
  project: "acme",
  env: "preview",
  target: "ever",
  gitRef: "refs/pull/42/merge",
  ref: "pr:42",
  commit: null,
  renderId: null,
  status: "building",
  provisioning: { status: "pending", reason: "publish-not-run" },
  source: "console",
  createdAt: "2026-10-22T10:00:00Z",
};

describe("createEverOneClient — requests", () => {
  it("sends the bearer key and JSON accept on every call, never in the URL", async () => {
    const { fetchImpl, seen } = fakeFetch(() => json(200, { projects: [{ id: "01JB", slug: "acme", name: "Acme" }] }));
    const client = createEverOneClient({ baseUrl: "https://one-app.ever.co/", token: "one_k_s", fetchImpl });
    expect(await client.listProjects()).toEqual([{ id: "01JB", slug: "acme", name: "Acme" }]);
    expect(seen[0]!.url.toString()).toBe("https://one-app.ever.co/v1/projects");
    expect(seen[0]!.headers["authorization"]).toBe("Bearer one_k_s");
    expect(seen[0]!.headers["accept"]).toBe("application/json");
    expect(seen[0]!.url.toString()).not.toContain("one_k_s");
  });

  it("createDeployment sends exactly {project, environment, ref?, target?}", async () => {
    const { fetchImpl, seen } = fakeFetch(() => json(201, deployment));
    const client = createEverOneClient({ baseUrl: "https://one-app.ever.co", token: "t", fetchImpl });
    const d = await client.createDeployment({ project: "acme", environment: "preview", ref: "refs/pull/42/merge" });
    expect(d.id).toBe("dpl_01jb");
    expect(seen[0]!.method).toBe("POST");
    expect(seen[0]!.url.pathname).toBe("/v1/deployments");
    expect(seen[0]!.headers["content-type"]).toBe("application/json");
    expect(seen[0]!.body).toEqual({ project: "acme", environment: "preview", ref: "refs/pull/42/merge" });
  });

  it("maps the list, current, promote, rollback and cancel routes", async () => {
    const { fetchImpl, seen } = fakeFetch((req) => {
      if (req.url.pathname === "/v1/deployments" && req.method === "GET") return json(200, { items: [deployment], nextCursor: null });
      if (req.url.pathname === "/v1/deployments/current") return json(200, [{ env: "production", current: null, latest: null, rolledBack: false }]);
      return json(200, deployment);
    });
    const client = createEverOneClient({ baseUrl: "https://one-app.ever.co", token: "t", fetchImpl });
    await client.listDeployments({ project: "acme", env: "preview", limit: 5 });
    await client.currentDeployments("acme");
    await client.promoteDeployment("dpl_01jb");
    await client.rollbackDeployment({ project: "acme", ref: "branch:feature/a" });
    await client.cancelDeployment("dpl_01jb");
    expect(seen.map((s) => `${s.method} ${s.url.pathname}${s.url.search}`)).toEqual([
      "GET /v1/deployments?project=acme&env=preview&limit=5",
      "GET /v1/deployments/current?project=acme",
      "POST /v1/deployments/dpl_01jb/promote",
      "POST /v1/deployments/rollback",
      "POST /v1/deployments/dpl_01jb/cancel",
    ]);
    expect(seen[3]!.body).toEqual({ project: "acme", ref: "branch:feature/a" });
  });

  it("deleteSecret throws on a 404 that is NOT `no such secret` (an unknown project)", async () => {
    const { fetchImpl } = fakeFetch(() => problem(404, "not-found", "project"));
    const client = createEverOneClient({ baseUrl: "https://one-app.ever.co", token: "t", fetchImpl });
    await expect(client.deleteSecret({ project: "nope", environment: "preview", name: "A" })).rejects.toMatchObject({ status: 404 });
  });

  it("secrets: list by project + environment, put with the exact body, delete answers false on 404", async () => {
    const { fetchImpl, seen } = fakeFetch((req) => {
      if (req.method === "GET") {
        return json(200, { backend: "ever", source: "project", readable: true, secrets: [{ name: "API_KEY", environment: "preview", readable: true }] });
      }
      if (req.method === "DELETE") return problem(404, "not-found", "no such secret");
      return new Response(null, { status: 204 });
    });
    const client = createEverOneClient({ baseUrl: "https://one-app.ever.co", token: "t", fetchImpl });
    expect((await client.listSecrets({ project: "acme", environment: "preview" })).secrets[0]!.name).toBe("API_KEY");
    await client.putSecret({ project: "acme", environment: "preview", name: "API_KEY", value: "v" });
    expect(await client.deleteSecret({ project: "acme", environment: "preview", name: "GONE" })).toBe(false);
    expect(seen[0]!.url.search).toBe("?project=acme&environment=preview");
    expect(seen[1]!.body).toEqual({ project: "acme", environment: "preview", name: "API_KEY", value: "v" });
    expect(seen[2]!.url.search).toBe("?project=acme&environment=preview&name=GONE");
  });

  it("projectSettings reads the settings route, resolve=1 only when asked, and an unknown project is a 404 error", async () => {
    const { fetchImpl, seen } = fakeFetch((req) =>
      req.url.searchParams.get("project") === "missing"
        ? problem(404, "not-found", "project")
        : json(200, { link: { project: "acme", target: "ever" }, env: { A: "secret:A" } }),
    );
    const client = createEverOneClient({ baseUrl: "https://one-app.ever.co", token: "t", fetchImpl });
    expect((await client.projectSettings("acme", { env: "preview" }))?.link?.target).toBe("ever");
    await client.projectSettings("acme", { env: "preview", resolve: true });
    await expect(client.projectSettings("missing")).rejects.toSatisfy(isNotFound);
    expect(seen[0]!.url.search).toBe("?project=acme&env=preview");
    expect(seen[1]!.url.search).toBe("?project=acme&env=preview&resolve=1");
  });

  it("logs and domains use their routes", async () => {
    const { fetchImpl, seen } = fakeFetch((req) =>
      req.url.pathname === "/v1/logs" ? json(200, { items: [], nextCursor: null }) : json(200, { mirrored: [] }),
    );
    const client = createEverOneClient({ baseUrl: "https://one-app.ever.co", token: "t", fetchImpl });
    await client.queryLogs({ project: "acme", level: "warn", limit: 50 });
    await client.attachDomain("careers.example.com", ["acme"]);
    expect(`${seen[0]!.url.pathname}${seen[0]!.url.search}`).toBe("/v1/logs?project=acme&level=warn&limit=50");
    expect(seen[1]!.url.pathname).toBe("/v1/domains/careers.example.com/attach");
    expect(seen[1]!.body).toEqual({ projects: ["acme"] });
  });
});

describe("createEverOneClient — errors", () => {
  it("a problem+json answer becomes a typed EverOneApiError (kind, detail, reason)", async () => {
    const { fetchImpl } = fakeFetch(() => problem(400, "invalid", "invalid ref", "bad-ref"));
    const client = createEverOneClient({ baseUrl: "https://one-app.ever.co", token: "t", fetchImpl });
    const err = await client.createDeployment({ project: "acme", environment: "preview", ref: "-x" }).catch((e) => e);
    expect(err).toBeInstanceOf(EverOneApiError);
    expect(err).toMatchObject({ status: 400, kind: "invalid", detail: "invalid ref", reason: "bad-ref" });
    expect(String(err.message)).not.toContain("Bearer");
  });

  it("a plain-text extractor rejection keeps its first line", async () => {
    const { fetchImpl } = fakeFetch(() => new Response("Failed to deserialize: unknown field `env`\nmore", { status: 422 }));
    const client = createEverOneClient({ baseUrl: "https://one-app.ever.co", token: "t", fetchImpl });
    const err = await client.getDeployment("dpl_x").catch((e) => e);
    expect(err).toMatchObject({ status: 422, kind: "http-422", detail: "Failed to deserialize: unknown field `env`" });
  });

  it("401 and 403 `sign in required` are SIGNED OUT; a role 403 is not", async () => {
    for (const res of [problem(401, "unauthenticated", "missing credentials"), problem(403, "forbidden", "sign in required")]) {
      const { fetchImpl } = fakeFetch(() => res);
      const err = await createEverOneClient({ baseUrl: "https://one-app.ever.co", token: "t", fetchImpl }).whoami().catch((e) => e);
      expect(err).toBeInstanceOf(EverOneSignedOutError);
      expect(isSignedOut(err)).toBe(true);
      expect(err.message).toContain("0 login");
    }
    const { fetchImpl } = fakeFetch(() => problem(403, "forbidden", "your role does not include `secrets:manage`"));
    const err = await createEverOneClient({ baseUrl: "https://one-app.ever.co", token: "t", fetchImpl }).listProjects().catch((e) => e);
    expect(isSignedOut(err)).toBe(false);
    expect(err.status).toBe(403);
  });

  it("isNotFound recognises a 404", async () => {
    const { fetchImpl } = fakeFetch(() => problem(404, "not-found", "deployment"));
    const err = await createEverOneClient({ baseUrl: "https://one-app.ever.co", token: "t", fetchImpl }).getDeployment("dpl_nope").catch((e) => e);
    expect(isNotFound(err)).toBe(true);
  });
});
