/** 058 FR-030–032. Exercise an actual document application with the shared discovery contract. */
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { renderedHost } from "./rendered-host.js";
import { planDiscovery, type DocumentDiscovery } from "../../src/index.js";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(name + "-v1.json", import.meta.url), "utf8"));
const input = fixture("rendered");
const site = fixture("site").site;
const { settings, files, badOrigin, badDate, badPath } = fixture("discovery") as {
  settings: DocumentDiscovery; files: Record<string, string>; badOrigin: string[]; badDate: string[]; badPath: string[];
};
const request = (path: string, init?: RequestInit) => new Request("https://unrelated.test" + path, init);

it("publishes the three reviewed documents without loading a page", async () => {
  const calls = vi.fn();
  const copy = structuredClone(settings);
  const app = renderedHost(input, undefined, site, calls, copy);
  Object.assign(copy.pages[0]!, { path: "/workspace/blue" });
  expect(app.discoveryFiles()).toEqual(files);
  for (const [file, body] of Object.entries(files)) {
    const path = "/" + file;
    const get = await app.handle(request(path));
    expect(get.status).toBe(200);
    expect(get.headers.get("content-type")).toBe((file.endsWith(".xml") ? "application/xml" : "text/plain") + "; charset=utf-8");
    expect(get.headers.get("cache-control")).toBe("no-cache");
    expect(get.headers.get("content-length")).toBe(String(Buffer.byteLength(body)));
    expect(get.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await get.text()).toBe(body);
    const head = await app.handle(request(path, { method: "HEAD", headers: { cookie: "" } }));
    expect(head.headers.get("cache-control")).toBe("private, no-store");
    expect(head.headers.get("content-length")).toBe(String(Buffer.byteLength(body)));
    expect(await head.text()).toBe("");
  }
  for (const path of ["/index.md", "/articles/press_1-a/index.md", "/sitemap.xml", "/robots.txt", "/llms.txt"]) {
    expect((await app.handle(request(path + "?private=1"))).status).toBe(404);
    const post = await app.handle(request(path, { method: "POST" }));
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET, HEAD");
    expect(await post.text()).toBe("");
  }
  expect(calls).not.toHaveBeenCalled();
  expect(renderedHost(input).discoveryFiles()).toEqual({});
});

it("targets the existing public Markdown projection through the regular and progressive handlers", async () => {
  const app = renderedHost(input, undefined, site, undefined, settings);
  const exported = await app.exportStaticFiles(settings.pages.map(page => page.path));
  const later = vi.fn();
  for (const page of settings.pages) {
    const md = (page.path === "/" ? "" : page.path) + "/index.md";
    const original = await app.handle(request(page.path, { headers: { accept: "text/html" } }));
    expect(original.headers.get("link")).toBe('<https://library.example/llms.txt>; rel="describedby", <' +
      settings.origin + md + '>; rel="alternate"; type="text/markdown"');
    const res = await app.handleProgressive(request(md, { headers: { authorization: "", accept: "text/html" } }), later);
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("link")).toContain("<" + settings.origin + page.path + '>; rel="canonical"');
    expect(await res.text()).toBe(exported[md.slice(1)]);
    expect(await (await app.handle(request(md, { method: "HEAD" }))).text()).toBe("");
  }
  expect(later).not.toHaveBeenCalled();
  expect((await app.handle(request("/articles/other"))).headers.has("link")).toBe(false);
  expect((await app.handle(request("/workspace/blue"))).status).toBe(403);
});

it("refuses ambiguous, private and unapproved targets before reading facts", () => {
  const read = vi.fn();
  const build = (config: DocumentDiscovery) => renderedHost(input, undefined, site, read, config);
  const page = settings.pages[0]!;
  for (const origin of badOrigin) expect(() => build({ ...settings, origin })).toThrow();
  for (const path of badPath) expect(() => build({ ...settings, pages: [{ ...page, path }] })).toThrow();
  for (const modified of badDate) expect(() => build({ ...settings, pages: [{ ...page, modified }] })).toThrow();
  for (const title of ["", " injection", "x\r\n# secret", "x\u2028next", "本".repeat(90)]) {
    expect(() => build({ ...settings, title })).toThrow();
  }
  expect(() => build({ ...settings, pages: [page, page] })).toThrow();
  expect(() => planDiscovery(settings, ["/"])).toThrow();
  expect(() => renderedHost(input, undefined,
    { ...site, redirects: [{ from: "/llms.txt", to: "/", status: 308 }] }, read, settings)).toThrow();
  for (const pattern of ["/robots.txt", "/articles/:book/index.md", "/:file"]) {
    expect(() => renderedHost({ ...input, routes: [...input.routes, { pattern, access: "private" }] },
      undefined, undefined, read, settings)).toThrow();
  }
  expect(read).not.toHaveBeenCalled();
});
