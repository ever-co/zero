/** 058 FR-030–032. Compile reviewed public metadata once, independently of page rendering. */
import { portablePath, type DocumentTable } from "./routes.js";
import type { PageMetadata } from "./site.js";

export interface DocumentDiscovery extends PageMetadata {
  readonly origin: string;
  readonly pages: readonly (PageMetadata & { readonly path: string; readonly modified?: string })[];
}

function check(value: unknown): asserts value {
  if (!value) throw new TypeError("Invalid public discovery settings");
}

function copy(value: string, limit: number) {
  check(typeof value === "string" && value.trim() && value === value.trim() &&
    !/[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff\ud800-\udfff]/u.test(value) &&
    new TextEncoder().encode(value).length <= limit);
  // Escape Markdown syntax, including link delimiters and raw HTML.
  return value.replace(/[\\[\]()*_!<>#&`~|]/g, "\\$&");
}

function compile(settings: DocumentDiscovery, approved: (path: string) => boolean) {
  const { origin, pages } = settings;
  check(typeof origin === "string" && origin.startsWith("https://") && origin.length <= 261);
  const labels = origin.slice(8).split(".");
  check(labels.length >= 2 && labels.every(label => !label.startsWith("xn--") && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) &&
    /^[a-z]{2,63}$/.test(labels.at(-1)!) && new URL(origin).origin === origin);
  check(Array.isArray(pages) && pages.length >= 1 && pages.length <= 1000);
  const entries = Array.from(pages, ({ path, modified, title, description }) => {
    check(typeof path === "string" && portablePath(path) && approved(path));
    if (modified !== undefined) {
      check(typeof modified === "string" && /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(modified));
      const date = new Date(modified + "T00:00:00Z");
      check(Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === modified);
    }
    return { path, modified, title: copy(title, 256), description: copy(description, 1024) };
  }).sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

  const links = new Map<string, string>();
  const markdown = new Map<string, string>();
  const index = ["# " + copy(settings.title, 256), "> " + copy(settings.description, 1024), "", "## Content"];
  const xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'];
  const robots = ["User-agent: *", "Disallow: /", "Allow: /llms.txt$", "Allow: /sitemap.xml$"];
  for (const { path, modified, title, description } of entries) {
    check(!links.has(path));
    const md = (path === "/" ? "" : path) + "/index.md";
    markdown.set(md, path);
    links.set(path, md);
    robots.push("Allow: " + path + "$", "Allow: " + md + "$");
    index.push("- [" + title + "](" + origin + md + "): " + description);
    xml.push("  <url><loc>" + origin + path + "</loc>" +
      (modified ? "<lastmod>" + modified + "</lastmod>" : "") + "</url>");
  }
  xml.push("</urlset>");
  robots.push("", "Sitemap: " + origin + "/sitemap.xml");
  const files = [
    { path: "robots.txt", contentType: "text/plain; charset=utf-8", body: robots.join("\n") + "\n" },
    { path: "sitemap.xml", contentType: "application/xml; charset=utf-8", body: xml.join("\n") + "\n" },
    { path: "llms.txt", contentType: "text/plain; charset=utf-8", body: index.join("\n") + "\n" },
  ];
  check(files[0]!.body.length <= 500 * 1024);
  return { origin, links, markdown, files };
}

/** Rebuild from settings and the publisher's approved export. Never accept arbitrary root files. */
export function planDiscovery(settings: DocumentDiscovery, approved: readonly string[]) {
  const paths = new Set(approved);
  return compile(settings, path => paths.has(path)).files;
}

export function discoveryHandler(
  settings: DocumentDiscovery, table: DocumentTable, redirects: readonly { readonly from: string }[],
) {
  const { origin, links, markdown, files } = compile(settings, path => {
    const match = table.resolve(path);
    return match.status === 200 && match.access === "public";
  });
  const paths = new Map(files.map(file => ["/" + file.path, file]));
  const aliases = new Set(redirects.map(rule => rule.from));
  for (const path of [...paths.keys(), ...markdown.keys()]) check(!aliases.has(path) && table.resolve(path).status === 404);
  const described = "<" + origin + '/llms.txt>; rel="describedby"';
  return {
    files: () => Object.fromEntries(files.map(({ path, body }) => [path, body])),
    async handle(request: Request, render: (request: Request) => Promise<Response>) {
      const url = new URL(request.url);
      const path = url.pathname;
      const file = paths.get(path);
      const page = markdown.get(path);
      if (file || page) {
        const headers = new Headers({ "cache-control": "private, no-store", "x-content-type-options": "nosniff" });
        if (request.method !== "GET" && request.method !== "HEAD") {
          headers.set("allow", "GET, HEAD");
          return new Response(null, { status: 405, headers });
        }
        if (request.url.includes("?") || request.url.includes("#")) return new Response(null, { status: 404, headers });
        if (file) {
          if (!request.headers.has("authorization") && !request.headers.has("cookie")) headers.set("cache-control", "no-cache");
          headers.set("vary", "Authorization, Cookie");
          headers.set("content-type", file.contentType);
          headers.set("content-length", String(new TextEncoder().encode(file.body).length));
          return new Response(request.method === "HEAD" ? null : file.body, { headers });
        }
      }
      const md = links.get(path);
      if (!md && !page) return render(request);
      let target = request;
      if (page) {
        const headers = new Headers(request.headers);
        headers.set("accept", "text/markdown");
        target = new Request(new URL(page, url), { method: request.method, headers, signal: request.signal });
      }
      const reply = await render(target);
      if (reply.status !== 200 || (request.method !== "GET" && request.method !== "HEAD")) return reply;
      const headers = new Headers(reply.headers);
      headers.append("link", described + ", <" + origin + (page ?? md) +
        (page ? '>; rel="canonical"' : '>; rel="alternate"; type="text/markdown"'));
      return new Response(reply.body, { status: reply.status, headers });
    },
  };
}
