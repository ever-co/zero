/** 058 FR-006. The real runtime and HTML kit consume the same goldens as rust/web. */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { project } from "../../../plugins/kit-html/src/engine/project.js";
import type { UINode, UIPlan } from "../../../plugins/kit-html/src/ir/ir-types.js";
import { createMemoryPageStore, openPublicPage, createDocumentApplication, type DocumentArtifact, type DocumentRoute, type DocumentSite } from "../../src/index.js";
import { frameHtml } from "../../src/web/site.js";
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

function application(actor?: string, site?: DocumentSite) {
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
    ...(site ? { site } : {}),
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

/** 058 FR-008. The same full response bytes and invalid settings run in the Rust host. */
const pages: {
  site: DocumentSite;
  cases: (Case & { frame?: string; location?: string })[];
  templates: Record<string, string>;
  invalid: NonNullable<DocumentSite["redirects"]>;
} = JSON.parse(readFileSync(new URL("./site-v1.json", import.meta.url), "utf8"));

describe("site-v1", () => {
  it.each(pages.cases)("$name", async row => {
    const { app, onRetrieve } = application(row.actor, pages.site);
    const headers = new Headers();
    if (row.accept) headers.set("accept", row.accept);
    if (row.credential) headers.set(row.credential, "");
    const res = await app.handle(new Request("https://site.test" + row.path, { method: row.method, headers }));
    expect(res.status).toBe(row.status);
    expect(res.headers.get("cache-control")).toBe(row.public ? "no-cache" : "private, no-store");
    expect(res.headers.get("content-type")).toBe(row.media ? row.media + "; charset=utf-8" : null);
    expect(res.headers.get("location")).toBe(row.location ?? null);
    expect(res.headers.get("allow")).toBe(row.status === 405 ? "GET, HEAD" : null);
    const body = row.frame
      ? pages.templates[row.frame]!.replace("{fragment}", () => expectedBody(row))
      : expectedBody(row);
    expect(await res.text()).toBe(body);
    expect(onRetrieve).toHaveBeenCalledTimes(row.status === 200 || row.status === 500 ? 1 : 0);
  });

  it("uses the same page frame for export and excludes aliases", async () => {
    const { app } = application(undefined, pages.site);
    const files = await app.exportStaticFiles(["/"]);
    const html = await app.handle(new Request("https://site.test/"));
    expect(files["index.html"]).toBe(await html.text());
    expect(files["index.html"]).toContain("<!doctype html>");
    await expect(app.exportStaticFiles(["/start"])).rejects.toThrow();
  });

  it("validates the full site before loading documents", () => {
    const site = pages.site;
    for (const redirect of pages.invalid) {
      expect(() => application(undefined, { ...site, redirects: [...site.redirects!, redirect] })).toThrow();
    }
    for (const change of [{ language: 'en" onload=' }, { pages: {} },
      { error: { title: "é".repeat(129), description: "message" } }]) {
      expect(() => application(undefined, { ...site, ...change })).toThrow();
    }
  });

  it("delivers the head before a slow fragment and cancels the pending read", async () => {
    const cancel = vi.fn();
    const reader = frameHtml("head", new ReadableStream<Uint8Array>({ cancel })).getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("head");
    const pending = reader.read();
    await reader.cancel("browser closed");
    expect((await pending).done).toBe(true);
    expect(cancel).toHaveBeenCalledExactlyOnceWith("browser closed");
  });

  it("propagates a late failure without a successful closing tag", async () => {
    const reader = frameHtml("head", new ReadableStream<Uint8Array>({
      pull(controller) { controller.error(new Error("fragment failed")); },
    })).getReader();
    expect((await reader.read()).done).toBe(false);
    await expect(reader.read()).rejects.toThrow("fragment failed");
  });
});

it("serves three formats from one exported public application without repeated grounding", async () => {
  const { app, onRetrieve } = application();
  const addr = { application: "library", tenant: "blue", release: "r1", path: "/" };
  const page = await openPublicPage(app, addr, createMemoryPageStore());
  const files = await app.exportStaticFiles(["/"]);
  expect((await page.refresh()).status).toBe("committed");
  onRetrieve.mockClear();
  for (const [accept, file] of [["text/html", "index.html"], ["application/json", "index.json"], ["text/markdown", "index.md"]] as const) {
    const req = new Request("https://library.test/", { headers: { accept } });
    expect(await (await page.serve(req, "public"))?.text()).toBe(files[file]);
  }
  expect(onRetrieve).not.toHaveBeenCalled();
});

describe("progressive site delivery (058 FR-017–018)", () => {
  const data = JSON.parse(readFileSync(new URL("./progressive-v1.json", import.meta.url), "utf8")) as {
    navigation: NonNullable<DocumentSite["navigation"]>; markup: string; invalid: string[];
    section: { heading: string; paragraphs: string[] }; html: string; failure: string;
  };
  const site = { ...pages.site, navigation: data.navigation };
  const url = "https://library.test/";
  const decode = (part: { value?: Uint8Array }) => new TextDecoder().decode(part.value);

  it("only links to declared public destinations", () => {
    for (const path of data.invalid) {
      expect(() => application(undefined, { ...site, navigation: {
        label: "Library", links: [{path:"/", title:"Home"}, {path, title:"Target"}],
      } })).toThrow();
    }
    expect(() => application().app.handleProgressive(new Request(url), () => undefined)).toThrow();
  });

  it("sends the original article before reading a section and closes after an isolated error", async () => {
    const { app } = application(undefined, site);
    const files = await app.exportStaticFiles(["/"]);
    const html = files["index.html"]!;
    expect(html).toContain(data.markup);
    expect(html).not.toContain(data.section.heading);
    const next = vi.fn().mockResolvedValueOnce(data.section).mockRejectedValueOnce(new Error("secret"));
    const response = await app.handleProgressive(new Request(url), next);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const reader = response.body!.getReader();
    let first = decode(await reader.read());
    expect(first).toContain(data.markup);
    while (first.length < html.length - "</body></html>".length) {
      const part = await reader.read();
      expect(part.done).toBe(false);
      first += decode(part);
    }
    expect(next).not.toHaveBeenCalled();
    expect(first + "</body></html>").toBe(html);
    expect(decode(await reader.read())).toBe(data.html);
    expect(decode(await reader.read())).toBe(data.failure);
    expect(decode(await reader.read())).toBe("</body></html>");
    expect((await reader.read()).done).toBe(true);
    expect(next).toHaveBeenCalledTimes(2);
  });

  it("does not evaluate a section for a rejected, machine, redirect or HEAD request", async () => {
    const { app } = application(undefined, site);
    for (const [path,method,accept] of [
      ["start","GET","text/html"], ["missing","GET","text/html"], ["workspace/blue","GET","text/html"],
      ["","HEAD","text/html"], ["","POST","text/html"], ["","GET","application/json"], ["","GET","text/markdown"],
    ] as const) {
      const next = vi.fn();
      const request = new Request(url + path, { method, headers: { accept } });
      const response = await app.handleProgressive(request,next);
      expect(await response.text()).toBe(await (await app.handle(request)).text());
      expect(next).not.toHaveBeenCalled();
    }
  });

  it("interrupts a delayed section when a reader leaves", async () => {
    const { app } = application("blue", site);
    let announce!: (signal: AbortSignal) => void;
    const seen = new Promise<AbortSignal>(resolve => { announce = resolve; });
    const response = await app.handleProgressive(new Request(url + "workspace/blue"), signal => {
      announce(signal);
      return new Promise(resolve => signal.addEventListener("abort", () => resolve(undefined)));
    });
    const reader = response.body!.getReader();
    const waiting = (async () => { while (!(await reader.read()).done) { /* drain */ } })();
    const signal = await seen;
    await reader.cancel();
    expect(signal.aborted).toBe(true);
    await waiting;
  });

  it("enforces a finite budget even for an infinite source", async () => {
    const { app } = application(undefined,site);
    for (const [paragraph, count] of [["notes",16],["é".repeat(2048),15],[" ",0]] as const) {
      const response = await app.handleProgressive(new Request(url), () => ({heading:"Index", paragraphs:[paragraph]}));
      const body = await response.text();
      expect(body.split("<h2>Index</h2>").length - 1).toBe(count);
      expect(body.endsWith(data.failure + "</body></html>")).toBe(true);
    }
  });
});
