/** Conditional publication of a complete public page (§10, spec 058 FR-013–016). */
import { planStaticDocuments, portablePath } from "./application.js";
import { decideWebRequest } from "./policy.js";
import type { DocumentTable } from "./routes.js";

export interface PageAddress {
  readonly application: string;
  readonly tenant: string;
  readonly release: string;
  readonly path: string;
}
export interface PageContent {
  readonly html: string;
  readonly json: string;
  readonly markdown: string;
}
export interface PageRecord {
  readonly revision: number;
  readonly content: PageContent | null;
}
export interface PageStore {
  read(tag: string): Promise<PageRecord>;
  /** Advance exactly one revision, including when withdrawing an absent page. */
  commit(tag: string, expected: number, content: PageContent | null): Promise<boolean>;
}
export interface PageEdge {
  headers(tag: string): Readonly<Record<string, string>>;
  purge(tag: string): Promise<void>;
}
export interface PublicPageSource extends Pick<DocumentTable, "resolve"> {
  exportStaticFiles(paths: readonly string[]): Promise<Readonly<Record<string, string>>>;
}

const encoder = new TextEncoder();
const media = { html: "text/html", json: "application/json", markdown: "text/markdown" } as const;
const formats = ["html", "json", "markdown"] as const;
const bypass = [
  "cookie", "authorization", "proxy-authorization", "x-ever-role", "x-ever-preview",
  "x-prerender-revalidate", "range", "if-range", "if-match", "if-none-match",
  "if-modified-since", "if-unmodified-since", "cache-control", "pragma",
];

export async function pageTag({ application, tenant, release, path }: PageAddress): Promise<string> {
  const ids = [application, tenant, release];
  if (!ids.every(id => typeof id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(id)) ||
      typeof path !== "string" || !portablePath(path)) throw new TypeError("Invalid page address");
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode([...ids, path].join("\n")));
  return "ezp1-" + [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, "0")).join("");
}

export function assertPageRecord({ revision, content }: PageRecord): void {
  if (!Number.isSafeInteger(revision) || revision < 0 || (revision === 0 && content !== null)) {
    throw new TypeError("Invalid page revision");
  }
  if (content === null) return;
  let left = 4 * 1024 * 1024;
  for (const format of formats) {
    const body = content[format];
    if (typeof body !== "string" || body.length > left || /[\ud800-\udfff]/u.test(body) ||
        (left -= encoder.encode(body).byteLength) < 0) throw new TypeError("Invalid public page");
  }
}

export function createMemoryPageStore(): PageStore {
  const records = new Map<string, PageRecord>();
  return {
    async read(tag) {
      return records.get(tag) ?? { revision: 0, content: null };
    },
    async commit(tag, expected, content) {
      if ((records.get(tag)?.revision ?? 0) !== expected) return false;
      const record = { revision: expected + 1, content: content && Object.freeze({ ...content }) };
      assertPageRecord(record);
      records.set(tag, Object.freeze(record));
      return true;
    },
  };
}

export async function openPublicPage(
  source: PublicPageSource,
  address: PageAddress,
  store: PageStore,
  edge?: PageEdge,
) {
  const path = address.path;
  const tag = await pageTag({ ...address, path });
  const published = () => {
    const match = source.resolve(path);
    return match.status === 200 && match.access === "public";
  };
  const read = async () => {
    const record = await store.read(tag);
    assertPageRecord(record);
    return record;
  };
  const file = (revision: number, format: keyof PageContent) =>
    `/_ever/pages/${tag}/${revision}/index.${format === "markdown" ? "md" : format}`;
  async function commit(expected: number, content: PageContent | null) {
    const revision = expected + 1;
    assertPageRecord({ revision, content });
    if (!await store.commit(tag, expected, content)) return { status: "conflict" } as const;
    if (edge) {
      try { await edge.purge(tag); }
      catch { return { status: "purge-pending", revision } as const; }
    }
    return { status: "committed", revision } as const;
  }
  return {
    tag, file,
    async refresh() {
      if (!published()) throw new TypeError("Expected a public document");
      const { revision } = await read();
      const files = await source.exportStaticFiles([path]);
      const [html, json, markdown] = planStaticDocuments(files, [path]);
      if (!published()) throw new TypeError("Document no longer public");
      return commit(revision, { html: html!.body, json: json!.body, markdown: markdown!.body });
    },
    async withdraw() {
      return commit((await read()).revision, null);
    },
    retryPurge: async () => { await edge?.purge(tag); },
    /** Call after host authentication and preview detection. A miss returns control to the host. */
    async serve(request: Request, access: "public" | "isolated"): Promise<Response | undefined> {
      if (access !== "public" || (request.method !== "GET" && request.method !== "HEAD") ||
          bypass.some(name => request.headers.has(name)) || request.cache !== "default") return;
      const url = new URL(request.url);
      const direct = url.pathname === path;
      if (url.href.includes("?") || url.hash || url.username || url.password ||
          (!direct && !url.pathname.startsWith("/_ever/pages/" + tag + "/")) || !published()) return;
      const policy = decideWebRequest({ method: request.method, accept: request.headers.get("accept"),
        credentials: false, privateRoute: false });
      if (direct && policy.status !== 200) return;
      const { revision, content } = await read();
      if (!content) return;
      const format = formats.find(f => direct ? policy.status === 200 && policy.mediaType === media[f]
        : file(revision, f) === url.pathname);
      if (!format) return;
      const headers = new Headers(!direct && edge ? edge.headers(tag) : {});
      headers.set("cache-control", direct ? "private, no-store" : "no-cache");
      if (direct) headers.set("vary", "Accept");
      headers.set("content-type", media[format] + "; charset=utf-8");
      headers.set("x-content-type-options", "nosniff");
      if (format === "html") headers.set("content-security-policy",
        "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      return new Response(request.method === "HEAD" ? null : content[format], { headers });
    },
  };
}
