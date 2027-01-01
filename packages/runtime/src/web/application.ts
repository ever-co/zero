/**
 * Document application boot and static artifact export (§7, §11, 058 FR-005).
 * Produces the same tier0Routes/surfaces/routeAudiences fields the deployment seam consumes.
 */
import type { AssetCatalog } from "./assets.js";
import { siteHandler, type DocumentSite, type SectionReader } from "./site.js";
import type { ResolvedProviders } from "../providers.js";
import { createRuntime, type Runtime, type RuntimeConfig } from "../runtime.js";
import { discoveryHandler, type DocumentDiscovery } from "./discovery.js";
import { compileDocumentRoutes, portablePath, type DocumentMatch, type DocumentRoute } from "./routes.js";

export interface DocumentApplicationOptions<Path extends string> {
  readonly routes: readonly DocumentRoute<Path>[];
  readonly version?: string;
  readonly assets?: AssetCatalog;
  readonly discovery?: DocumentDiscovery;
  readonly site?: DocumentSite<NoInfer<Path>>;
  readonly authorize?: (request: Request, match: DocumentMatch<Path>) => boolean | Promise<boolean>;
  readonly runtime?: Omit<RuntimeConfig, "manifest" | "webRoutes" | "documents" | "shadow">;
}

export interface DocumentArtifact {
  readonly tier0Routes: readonly { readonly route: string; readonly html: string }[];
  readonly surfaces: Readonly<Record<string, { readonly body: string; readonly contentType: string }>>;
  readonly routeAudiences: Readonly<Record<string, { readonly json: string; readonly markdown: string }>>;
}

export function createDocumentApplication<const Path extends string>(
  providers: ResolvedProviders,
  options: DocumentApplicationOptions<Path>,
) {
  const table = compileDocumentRoutes(options.routes, options.version);
  const discovery = options.discovery && discoveryHandler(options.discovery, table, options.site?.redirects ?? []);
  const authorize = options.authorize;
  const runtime = createRuntime(providers, {
    ...options.runtime,
    documents: {
      table,
      ...(authorize ? { authorize: (request, match) => authorize(request, match as DocumentMatch<Path>) } : {}),
    },
  });
  const site = options.site && siteHandler(options.site, table, options.routes, runtime.handle);
  const assets = options.assets;
  function serve(request: Request, next?: SectionReader) {
    const render = (target: Request) => site ? site(target, next) : runtime.handle(target);
    const file = assets?.serve(request);
    if (file) return Promise.resolve(file);
    return discovery ? discovery.handle(request, render) : render(request);
  }
  const application = site || assets || discovery ? {
    ...runtime, handle: (request: Request) => serve(request),
  } : runtime;
  function handleProgressive(request: Request, next: SectionReader) {
    if (!site || typeof next !== "function") throw new TypeError("A site and section reader are required");
    return serve(request, next);
  }
  async function exportStatic(paths: readonly string[]): Promise<DocumentArtifact> {
    const targets = [...new Set(paths)].sort();
    if (!targets.length || targets.some((path) => {
      const match = table.resolve(path);
      return match.status !== 200 || match.access !== "public";
    })) {
      throw new TypeError("Static export requires concrete public document paths");
    }
    const tier0Routes = [];
    const surfaces: Record<string, { body: string; contentType: string }> = {};
    const routeAudiences: Record<string, { json: string; markdown: string }> = {};
    for (const route of targets) {
      const { body: html } = await render(application, route, "text/html");
      const json = route + "?format=json";
      const markdown = route + "?format=markdown";
      surfaces[json] = await render(application, route, "application/json");
      surfaces[markdown] = await render(application, route, "text/markdown");
      tier0Routes.push({ route, html });
      routeAudiences[route] = { json, markdown };
    }
    return { tier0Routes, surfaces, routeAudiences };
  }

  /** 058 FR-007. Materialize only public, preflighted documents as static file contents. */
  async function exportStaticFiles(paths: readonly string[]): Promise<Readonly<Record<string, string>>> {
    const targets = Array.from(paths);
    if (!targets.every(portablePath)) throw new TypeError("Unsupported static file path");
    const artifact = await exportStatic(targets);
    const files: Record<string, string> = {};
    for (const { route, html } of artifact.tier0Routes) {
      const prefix = route === "/" ? "" : route.slice(1) + "/";
      const { json, markdown } = artifact.routeAudiences[route]!;
      files[prefix + "index.html"] = html;
      files[prefix + "index.json"] = artifact.surfaces[json]!.body;
      files[prefix + "index.md"] = artifact.surfaces[markdown]!.body;
    }
    return Object.fromEntries(Object.keys(files).sort().map(key => [key, files[key]!]));
  }

  return Object.assign(application, { resolve: table.resolve, exportStatic, exportStaticFiles, handleProgressive,
    discoveryFiles: (): Readonly<Record<string, string>> => discovery?.files() ?? {},
  });
}

export { portablePath } from "./routes.js";

async function render(runtime: Runtime, route: string, accept: string) {
  const response = await runtime.handle(new Request("https://export.invalid" + route, { headers: { accept } }));
  const contentType = response.headers.get("content-type");
  if (response.status !== 200 || !contentType || contentType.split(";")[0]?.trim().toLowerCase() !== accept || response.headers.has("x-ever-degraded") ||
      response.headers.get("cache-control") !== "no-cache") {
    void response.body?.cancel().catch(() => {});
    throw new Error("Cannot export a failed, degraded or isolated document");
  }
  return { body: await response.text(), contentType };
}

/** 058 FR-007. Recheck the approved routes at the publisher, including data loaded from Rust. */
export function planStaticDocuments(files: Readonly<Record<string, string>>, approved: readonly string[]) {
  const paths = [...new Set(approved)].sort();
  if (!paths.length || !paths.every(portablePath) || paths.length * 3 !== Object.keys(files).length) {
    throw new TypeError("Expected complete static documents for the approved paths");
  }
  const plan: { route: string; path: string; body: string; contentType: string }[] = [];
  for (const route of paths) {
    const prefix = route === "/" ? "" : route.slice(1) + "/";
    for (const [file, type] of [
      ["index.html", "text/html"], ["index.json", "application/json"], ["index.md", "text/markdown"],
    ] as const) {
      const path = prefix + file;
      const body = Object.getOwnPropertyDescriptor(files, path)?.value;
      if (typeof body !== "string" || /[\ud800-\udfff]/u.test(body)) {
        throw new TypeError("Missing or invalid static document");
      }
      plan.push({ route, path, body, contentType: type + "; charset=utf-8" });
    }
  }
  return plan;
}
