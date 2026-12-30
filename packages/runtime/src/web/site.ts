/** 058 FR-008. Optional site presentation for a trusted fragment renderer. */
import { decideWebRequest } from "./policy.js";
import type { DocumentTable } from "./routes.js";

export interface PageMetadata {
  readonly title: string;
  readonly description: string;
}

export interface DocumentSite<Path extends string = string> {
  readonly language: string;
  readonly navigation?: SiteNavigation;
  readonly pages: Readonly<Record<Path, PageMetadata>>;
  readonly notFound: PageMetadata;
  readonly error: PageMetadata;
  readonly redirects?: readonly { readonly from: string; readonly to: string; readonly status: 307 | 308 }[];
}

const encoder = new TextEncoder();
const end = "</body></html>";

function text(value: string, limit: number) {
  if (typeof value !== "string" || !value.trim() || value.length > limit ||
      /[\u0000-\u001f\u007f\ud800-\udfff]/u.test(value) || encoder.encode(value).length > limit) {
    throw new TypeError("Invalid site text");
  }
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function head(language: string, page: PageMetadata, privatePage: boolean) {
  const title = text(page.title, 256);
  const description = text(page.description, 1024);
  const prefix = '<!doctype html><html lang="' + language + '"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><title>' + title +
    '</title><meta name="description" content="' + description + '">' +
    (privatePage ? '<meta name="robots" content="noindex">' : "") + "</head><body>";
  return { prefix, title, description };
}

function fallback(language: string, page: PageMetadata) {
  const { prefix, title, description } = head(language, page, true);
  return prefix + "<main><h1>" + title + "</h1><p>" + description + "</p></main>" + end;
}

/** Preserve backpressure and propagate cancellation, including before the first fragment byte. */
export function frameHtml(prefix: string, body: ReadableStream<Uint8Array>, extra?: {
  next: SectionReader; failure: string; signal: AbortSignal;
}) {
  const reader = body.getReader();
  const controller = new AbortController();
  const signal = extra ? AbortSignal.any([controller.signal, extra.signal]) : controller.signal;
  let article = true;
  let stopped = false;
  let bytes = 0;
  let count = 0;
  return new ReadableStream<Uint8Array>({
    start(out) { out.enqueue(encoder.encode(prefix)); },
    async pull(out) {
      if (article) {
        try {
          const part = await reader.read();
          if (stopped) return;
          if (!part.done) return out.enqueue(part.value);
          article = false;
          reader.releaseLock();
        } catch (error) {
          if (!stopped) {
            reader.releaseLock();
            out.error(error);
          }
          return;
        }
      }
      if (extra && !signal.aborted) {
        try {
          const section = await extra.next(signal);
          if (stopped) return;
          if (section !== undefined && !signal.aborted) {
            if (++count > 16 || !Array.isArray(section.paragraphs) ||
                section.paragraphs.length < 1 || section.paragraphs.length > 16) throw new RangeError();
            const value = (s: string, limit: number) => {
              const html = text(s, limit);
              bytes += encoder.encode(s).length;
              if (bytes > 65536) throw new RangeError();
              return html;
            };
            const title = value(section.heading, 256);
            const paragraphs = Array.from(section.paragraphs, s => "<p>" + value(s, 4096) + "</p>").join("");
            out.enqueue(encoder.encode("<section><h2>" + title + "</h2>" + paragraphs + "</section>"));
            return;
          }
        } catch {
          if (stopped) return;
          if (!signal.aborted) out.enqueue(encoder.encode(extra.failure));
        }
      }
      controller.abort();
      out.enqueue(encoder.encode(end));
      out.close();
    },
    async cancel(reason) {
      stopped = true;
      controller.abort();
      if (article) {
        try { await reader.cancel(reason); } finally { reader.releaseLock(); }
      }
    },
  }, { highWaterMark: 0 });
}

export interface SiteNavigation {
  readonly label: string;
  readonly links: readonly { readonly path: string; readonly title: string }[];
}
export interface PageSection {
  readonly heading: string;
  readonly paragraphs: readonly string[];
}
/** One section per pull. Returning undefined finishes the response. */
export type SectionReader = (signal: AbortSignal) => PageSection | undefined | Promise<PageSection | undefined>;

function compileNavigation(menu: SiteNavigation | undefined, table: DocumentTable) {
  if (menu === undefined) return () => "";
  const label = text(menu.label, 128);
  if (!Array.isArray(menu.links) || !menu.links.length || menu.links.length > 16) throw new TypeError("Invalid menu");
  const paths = new Set<string>();
  const links = Array.from(menu.links, ({ path, title }) => {
    const target = table.resolve(path);
    if (paths.has(path) || target.status !== 200 || target.access !== "public") throw new TypeError("Invalid navigation path");
    paths.add(path);
    return { path, href: text(path, 2048), title: text(title, 128) };
  });
  return (current: string) => '<nav aria-label="' + label + '">' +
    links.map(({ path, href, title }) => '<a href="' + href + '"' +
      (current === path ? ' aria-current="page"><strong>' + title + "</strong>" : ">" + title) + "</a>").join(" · ") + "</nav>";
}

export function siteHandler<Path extends string>(
  site: DocumentSite<Path>,
  table: DocumentTable<Path>,
  routes: readonly { pattern: Path; access: "public" | "private" }[],
  handle: (request: Request) => Promise<Response>,
) {
  const { language, pages } = site;
  if (typeof language !== "string" || !/^[a-zA-Z]{2,3}(?:-[a-zA-Z]{2})?$/.test(language) ||
      Object.keys(pages).length !== routes.length) throw new TypeError("Invalid site settings");
  const navigation = compileNavigation(site.navigation, table);
  const failure = "<section><h2>" + text(site.error.title, 256) + "</h2><p>" + text(site.error.description, 1024) + "</p></section>";
  const prefixes = new Map<string, string>();
  for (const { pattern, access } of routes) {
    if (!Object.hasOwn(pages, pattern)) throw new TypeError("Missing site page");
    prefixes.set(pattern, head(language, pages[pattern], access === "private").prefix);
  }
  const missing = fallback(language, site.notFound);
  const failed = fallback(language, site.error);
  const aliases = new Map<string, { to: string; status: number }>();
  for (const { from, to, status } of site.redirects ?? []) {
    if (typeof from !== "string" || typeof to !== "string" ||
        aliases.has(from) || table.resolve(from).status !== 404 || (status !== 307 && status !== 308)) {
      throw new TypeError("Invalid site redirect");
    }
    const target = table.resolve(to);
    if (target.status !== 200 || target.access !== "public") throw new TypeError("Invalid site redirect target");
    aliases.set(from, { to, status });
  }
  return async (request: Request, next?: SectionReader): Promise<Response> => {
    const path = new URL(request.url).pathname;
    const alias = aliases.get(path);
    const read = request.method === "GET" || request.method === "HEAD";
    if (alias) {
      const headers = new Headers({ "cache-control": "private, no-store" });
      headers.set(read ? "location" : "allow", read ? alias.to : "GET, HEAD");
      return new Response(null, { status: read ? alias.status : 405, headers });
    }
    const response = await handle(request);
    if (!read) return response;
    const { status } = response;
    const headers = new Headers(response.headers);
    if (status === 404 || status >= 500) {
      const policy = decideWebRequest({
        method: request.method, accept: request.headers.get("accept"), credentials: true, privateRoute: true,
      });
      if (policy.status !== 200 || policy.mediaType !== "text/html") return response;
      void response.body?.cancel().catch(() => {});
      headers.set("cache-control", "private, no-store");
      if (!headers.has("vary")) headers.set("vary", "Accept");
      headers.set("content-type", "text/html; charset=utf-8");
      headers.set("x-content-type-options", "nosniff");
      return new Response(policy.sendBody ? status === 404 ? missing : failed : null, { status, headers });
    }
    if (status !== 200 || headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "text/html" ||
        headers.has("x-ever-build-state") || headers.has("content-encoding")) return response;
    const match = table.resolve(path);
    if (match.status !== 200) return response;
    for (const name of ["content-length", "etag", "content-md5", "digest", "content-digest", "last-modified"]) headers.delete(name);
    headers.set("x-content-type-options", "nosniff");
    if (next) headers.set("cache-control", "private, no-store");
    const body = response.body && frameHtml(prefixes.get(match.pattern)! + navigation(path), response.body,
      next && request.method === "GET" ? { next, failure, signal: request.signal } : undefined);
    return new Response(body, { status, headers });
  };
}
