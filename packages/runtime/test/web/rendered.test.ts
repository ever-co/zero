/** 058 FR-006. The real runtime and HTML kit consume the same goldens as rust/web. */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { project } from "../../../plugins/kit-html/src/engine/project.js";
import type { UINode, UIPlan } from "../../../plugins/kit-html/src/ir/ir-types.js";
import { createDocumentApplication, type DocumentArtifact, type DocumentRoute } from "../../src/index.js";
import { makeFakeAgent, makeFakeGrounding, makeProviders, planFor } from "../fakes.js";

interface Case {
  name: string;
  method: string;
  path: string;
  accept?: string;
  credential?: string;
  actor?: string;
  status: number;
  media?: string;
  public?: boolean;
}

const fixture: { plan: UIPlan; routes: DocumentRoute[]; export: string[]; cases: Case[] } =
  JSON.parse(readFileSync(new URL("./rendered-v1.json", import.meta.url), "utf8"));
const artifact: DocumentArtifact =
  JSON.parse(readFileSync(new URL("./rendered-artifact-v1.json", import.meta.url), "utf8"));

// Bridge the runtime's type field and the kit's component field at the provider boundary.
const schema = z.strictObject({
  type: z.enum(["Main", "Section", "Article", "Paragraph", "Text"]),
  props: z.strictObject({ text: z.string().optional() }),
  children: z.array(z.unknown()),
});

function runtimeNode(node: UINode): unknown {
  return { type: node.component, props: node.props, children: (node.children ?? []).map(runtimeNode) };
}

function kitNode(value: unknown): UINode {
  const node = schema.parse(value);
  return { component: node.type, props: node.props, children: node.children.map(kitNode) };
}

function application(actor?: string) {
  const onRetrieve = vi.fn();
  const app = createDocumentApplication(makeProviders({
    agent: makeFakeAgent({ plan: { ...planFor("article"), ir: runtimeNode(fixture.plan.root) } }),
    grounding: makeFakeGrounding({ onRetrieve }),
    render: {
      schema,
      kitVersion: fixture.plan.catalogVersion,
      project(plan, audience) {
        const surface = audience === "agent-md" ? "agent-markdown"
          : audience === "agent-json" ? "agent-json" : "human-html";
        const media = surface === "agent-json" ? "application/json"
          : surface === "agent-markdown" ? "text/markdown" : "text/html";
        const { body } = project({ ...fixture.plan, root: kitNode(plan.ir) }, surface);
        return { body: new Response(body).body!, contentType: media + "; charset=utf-8" };
      },
    },
  }), {
    routes: fixture.routes,
    authorize: (_, match) => !!actor && match.params.team === actor,
  });
  return { app, onRetrieve };
}

function expectedBody(row: Case) {
  if (row.method === "HEAD") return "";
  if (row.status === 500) return '{"error":"projection-failed"}';
  if (row.status !== 200) return "";
  // The granted workspace uses the exact same plan and layout as the public article.
  const path = row.path === "/workspace/blue" ? "/articles/%C3%A9" : row.path;
  if (row.media === "text/html") return artifact.tier0Routes.find((r) => r.route === path)!.html;
  const surface = artifact.routeAudiences[path]![row.media === "application/json" ? "json" : "markdown"];
  return artifact.surfaces[surface]!.body;
}

describe("rendered-v1", () => {
  it.each(fixture.cases)("$name", async (row) => {
    const { app, onRetrieve } = application(row.actor);
    const headers = new Headers();
    if (row.accept) headers.set("accept", row.accept);
    if (row.credential) headers.set(row.credential, "");
    const res = await app.handle(new Request("https://site.test" + row.path, { method: row.method, headers }));
    expect(res.status).toBe(row.status);
    expect(res.headers.get("cache-control")).toBe(row.public ? "no-cache" : "private, no-store");
    expect(res.headers.get("content-type")).toBe(row.media ? row.media + "; charset=utf-8" : null);
    expect(res.headers.get("allow")).toBe(row.status === 405 ? "GET, HEAD" : null);
    expect(await res.text()).toBe(expectedBody(row));
    expect(onRetrieve).toHaveBeenCalledTimes(row.status === 200 || row.status === 500 ? 1 : 0);
  });

  it("exports the shared public artifact and refuses invalid or private targets", async () => {
    const { app, onRetrieve } = application();
    await expect(app.exportStatic(["/", "/workspace/blue"])).rejects.toThrow();
    expect(onRetrieve).not.toHaveBeenCalled();
    await expect(app.exportStatic(fixture.export)).resolves.toEqual(artifact);
    await expect(app.exportStatic(["/", "/broken"])).rejects.toThrow();
  });
});

it("exports the public HTML, JSON and Markdown file tree shared with Rust (058 FR-007)", async () => {
  const cases: { paths: string[]; reject: string[]; expected: Record<string, string> } =
    JSON.parse(readFileSync(new URL("./static-files-v1.json", import.meta.url), "utf8"));
  const { app } = application("blue");
  for (const bad of cases.reject) await expect(app.exportStaticFiles(["/", bad])).rejects.toThrow();
  const expected: Record<string, string> = {};
  for (const [prefix, route] of Object.entries(cases.expected)) {
    const { json, markdown } = artifact.routeAudiences[route]!;
    expected[prefix + "index.html"] = artifact.tier0Routes.find(r => r.route === route)!.html;
    expected[prefix + "index.json"] = artifact.surfaces[json]!.body;
    expected[prefix + "index.md"] = artifact.surfaces[markdown]!.body;
  }
  const files = await app.exportStaticFiles(cases.paths);
  expect(files).toEqual(expected);
  expect(Object.keys(files)).toEqual(Object.keys(expected).sort());
});
