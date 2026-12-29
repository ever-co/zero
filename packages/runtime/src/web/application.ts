/**
 * Document application boot and static artifact export (§7, §11, 058 FR-005).
 * Produces the same tier0Routes/surfaces/routeAudiences fields the deployment seam consumes.
 */
import type { ResolvedProviders } from "../providers.js";
import { createRuntime, type Runtime, type RuntimeConfig } from "../runtime.js";
import { compileDocumentRoutes, type DocumentMatch, type DocumentRoute } from "./routes.js";

export interface DocumentApplicationOptions<Path extends string> {
  readonly routes: readonly DocumentRoute<Path>[];
  readonly version?: string;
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
  const authorize = options.authorize;
  const runtime = createRuntime(providers, {
    ...options.runtime,
    documents: {
      table,
      ...(authorize ? { authorize: (request, match) => authorize(request, match as DocumentMatch<Path>) } : {}),
    },
  });
  return Object.assign(runtime, {
    resolve: table.resolve,
    async exportStatic(paths: readonly string[]): Promise<DocumentArtifact> {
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
        const { body: html } = await render(runtime, route, "text/html");
        const json = route + "?format=json";
        const markdown = route + "?format=markdown";
        surfaces[json] = await render(runtime, route, "application/json");
        surfaces[markdown] = await render(runtime, route, "text/markdown");
        tier0Routes.push({ route, html });
        routeAudiences[route] = { json, markdown };
      }
      return { tier0Routes, surfaces, routeAudiences };
    },
  });
}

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
