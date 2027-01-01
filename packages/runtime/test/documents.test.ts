/** §7, §11, 058 FR-005. Closed document routes, nested layouts and deterministic export. */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  compileDocumentRoutes, createDocumentApplication, type DocumentRoute,
} from "../src/index.js";
import { makeFakeAgent, makeFakeGrounding, makeFakeRender, makeProviders } from "./fakes.js";

const rows = (file: string) => readFileSync(new URL("./fixtures/" + file + ".tsv", import.meta.url), "utf8")
  .trimEnd().split(/\r?\n/).slice(1).map((line) => line.split("\t"));

const routes = rows("document-routes-v1").map(([pattern, access, layouts]): DocumentRoute => ({
  pattern: pattern!, access: access as DocumentRoute["access"],
  layouts: layouts === "-" ? [] : layouts!.split(","),
}));
const table = compileDocumentRoutes(routes);
const request = (path: string, headers: Record<string, string> = {}) =>
  new Request("https://site.test" + path, { headers });

describe("document-v1", () => {
  it.each(rows("document-v1"))("%s", (path, status, pattern, access, params, layout) => {
    const result = table.resolve(path);
    expect(result.status).toBe(Number(status));
    if (result.status !== 200) return;
    expect(result.pattern).toBe(pattern);
    expect(result.access).toBe(access);
    expect(Object.entries(result.params).sort().map(([k, v]) => k + "=" + v).join(",") || "-").toBe(params);
    expect(result.layouts.reduceRight((child, name) => name + "(" + child + ")", "page")).toBe(layout);
  });

  it("rejects ambiguous declarations, invalid segments and repeated names", () => {
    const compile = (...paths: string[]) => compileDocumentRoutes(paths.map((pattern) => ({ pattern, access: "public" })));
    expect(() => compile("/docs/:id", "/docs/:other")).toThrow();
    expect(() => compile("/docs/:id/:id")).toThrow();
    expect(() => compile("/docs/:bad-name")).toThrow();
    expect(() => compile("/../docs")).toThrow();
    expect(() => compileDocumentRoutes([{ pattern: "/", access: "public", layouts: ["<script>"] }])).toThrow();
    expect(table.resolve("/docs/" + "a".repeat(2048)).status).toBe(400);
  });
});

describe("document applications", () => {
  it("authorizes typed private parameters before grounding and isolates every granted render", async () => {
    const onRetrieve = vi.fn();
    const app = createDocumentApplication(makeProviders({ grounding: makeFakeGrounding({ onRetrieve }) }), {
      routes: [
        { pattern: "/teams/:team/members/:id", access: "private" },
        { pattern: "/jobs/:id", access: "public" },
      ],
      authorize: (request, match) => {
        if (match.pattern !== "/teams/:team/members/:id") return false;
        const id: string = match.params.id;
        return request.headers.get("x-member") === id && match.params.team === "blue";
      },
    });
    const path = "/teams/blue/members/3";
    expect((await app.handle(request(path))).status).toBe(403);
    expect((await app.handle(request("/jobs/%2F"))).status).toBe(400);
    expect((await app.handle(request("/unmounted"))).status).toBe(404);
    expect(onRetrieve).not.toHaveBeenCalled();
    const authorized = await app.handle(request(path, { "x-member": "3" }));
    expect(authorized.status).toBe(200);
    expect(authorized.headers.get("cache-control")).toBe("private, no-store");
    expect(onRetrieve).toHaveBeenCalledTimes(1);
    const closed = createDocumentApplication(makeProviders(), { routes });
    expect((await closed.handle(request("/jobs/new"))).status).toBe(403);
  });

  it("applies the same nested components once per projection and keeps shared plan hits intact", async () => {
    const ir: unknown[] = [];
    const engine = makeFakeRender();
    const onCall = vi.fn();
    const app = createDocumentApplication(makeProviders({
      agent: makeFakeAgent({ onCall }),
      render: {
        ...engine,
        project(plan, audience) {
          ir.push(plan.ir);
          return engine.project(plan, audience);
        },
      },
    }), { routes });
    for (const accept of ["text/html", "application/json", "text/markdown", "text/html"]) {
      const result = await app.handle(request("/docs/topic", { accept }));
      expect(result.status).toBe(200);
      await result.text();
    }
    expect(onCall).toHaveBeenCalledTimes(1);
    expect(ir).toHaveLength(4);
    for (const tree of ir) {
      expect(tree).toMatchObject({ type: "Site", children: [{ type: "Docs", children: [{ type: "Page" }] }] });
    }
  });

  it("never projects an invalid component tree", async () => {
    const onProject = vi.fn();
    const app = createDocumentApplication(makeProviders({
      render: { ...makeFakeRender({ onProject }), schema: z.object({ type: z.enum(["Page", "Site"]) }) },
    }), { routes });
    expect((await app.handle(request("/docs/topic"))).status).toBe(500);
    expect(onProject).not.toHaveBeenCalled();
    expect((await app.handle(request("/plain"))).status).toBe(200);
  });

  it("refuses a renderer that serves HTML instead of a requested machine representation", async () => {
    const render = makeFakeRender();
    const app = createDocumentApplication(makeProviders({ render: {
      ...render, project(plan) { return render.project(plan, "human-html"); },
    } }), { routes });
    await expect(app.exportStatic(["/"])).rejects.toThrow("Cannot export");
  });

  it("exports a stable tier-zero artifact with both machine projections and no credentialed output", async () => {
    const onCall = vi.fn();
    const app = createDocumentApplication(makeProviders({ agent: makeFakeAgent({ onCall }) }), { routes });
    for (const bad of ["/jobs/new", "/missing", "/docs/%2F", "/docs/:id", "/docs?session=x"]) {
      await expect(app.exportStatic(["/", bad])).rejects.toThrow();
    }
    expect(onCall).not.toHaveBeenCalled();
    const first = await app.exportStatic(["/jobs/1", "/", "/jobs/1"]);
    expect(first.tier0Routes.map((entry) => entry.route)).toEqual(["/", "/jobs/1"]);
    expect(first.tier0Routes[0]?.html).toContain("human-html");
    const audience = first.routeAudiences["/jobs/1"]!;
    expect(first.surfaces[audience.json]?.contentType).toContain("application/json");
    expect(first.surfaces[audience.markdown]?.body).toContain("agent-md");
    expect(await app.exportStatic(["/", "/jobs/1"])).toEqual(first);
    const privateHost = createDocumentApplication(makeProviders(), {
      routes, runtime: { cohort: { authSource: () => ({ authenticated: true }) } },
    });
    await expect(privateHost.exportStatic(["/"])).rejects.toThrow();
  });
});
