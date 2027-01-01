/**
 * ops/serve-surfaces — the BI-MODAL default agent surfaces the `0` binary serves out of the box
 * (Constitution P7 "one source, every audience"; specs 009 FR-001/FR-002/FR-006/FR-008/FR-017, 025).
 *
 * THE GAP THIS CLOSES: the creds-free dev server (`apps/cli/src/dev-server.ts`) and the local bake
 * (`apps/cli/src/ops/bake-seam.ts`) keyed ONLY on path + hardcoded `text/html`, so every audience —
 * a crawler asking for `Accept: text/markdown`, an agent asking for `application/json`, an MCP client
 * POSTing JSON-RPC — got HTML, and `/api`, `/llms.txt`, `/mcp` were plain 404s. The proto-rest,
 * llms-txt, and proto-mcp plugins ALREADY generate these surfaces from ONE Standard-Schema data
 * definition, but they were never in the `0` binary and `0 add` cannot install them offline. This
 * module statically imports those FIRST-PARTY OSS surfaces (honoring OSS-only-defaults — proto-graphql
 * stays opt-in) and wires them into the binary, so day-0 an Ever Zero site is bi-modal by construction.
 *
 * HOW: derive the ONE {@link DataDefinition} from the SAME content scan `planRoutes`/`scanCollections`
 * use (the data repo's routed collections + the content-dir pages), build each surface's `FetchHandler`
 * via `restContribution()` / `llmsTxtContribution()` / `mcpContribution()`, run the EXISTING
 * deterministic conflict gate (`resolveContributions` from proto-rest/conflict — re-exported on the
 * plugin index) over their paths so a duplicate mount is a hard error not a silent merge (FR-017), and
 * return a `Map<path, FetchHandler>` plus a {@link negotiate} helper that maps an Accept header + a
 * human route to the matching agent surface. CREDS-FREE: every surface reads the local data repo over
 * `node:fs` (the plugins' default pipelines) — no model, no network (Principle 1/4). An empty repo
 * yields an EMPTY surface map, so the dev server / bake behavior is byte-unchanged when there is no
 * content to project (the default `Accept: text/html` path is never touched).
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";

import {
  buildRestSurface,
  resolveContributions,
  localDataRepoPipeline,
  REST_PATH,
  OPENAPI_PATH,
  type DataDefinition,
  type FieldDef,
  type CollectionDef,
  type FetchHandler,
  type NamedContribution,
  type Intent,
  type RestPipeline,
} from "@ever-zero/proto-rest";
import {
  buildLlmsTxtHandler,
  localDataRepoContentSource,
  LLMS_TXT_PATH,
  LLMS_FULL_TXT_PATH,
  type DataDefinition as LlmsDataDefinition,
  type RepoContentSource,
  type RepoContent,
  type ContentSource,
} from "@ever-zero/llms-txt";
import {
  mcpContribution,
  localDataRepoResolver,
  MCP_PATH,
  type PlanResolver as McpPlanResolver,
  type Intent as McpIntent,
  type ResponsePlan as McpResponsePlan,
} from "@ever-zero/proto-mcp";

import { readEverYml } from "../ever-yml.js";
import { scanCollections, planRoutes } from "./plan.js";

/** Re-export the surface Fetch-handler shape so the dev server / bake import it from one place. */
export type SurfaceFetchHandler = FetchHandler;

/** A permissive Standard-Schema every derived field carries (a passthrough validator, §75.3). */
const PASSTHROUGH_FIELD_SCHEMA = {
  "~standard": {
    version: 1 as const,
    vendor: "ever-cli-serve-surfaces",
    validate: (value: unknown) => ({ value }),
  },
};

/** The conventional content roots (mirrors ops/plan CONTENT_DIRS) the page collection is read from. */
const CONTENT_DIRS = ["content", "pages", "data"] as const;

/** The fact-file extensions a collection record may use (mirrors the sibling readers). */
const FACT_RE = /\.(md|mdx|json|ya?ml)$/i;

/** The external name of the synthesized content-root page collection (its REST route is `/api/pages`). */
const PAGES_COLLECTION = "pages";

/** The canonical agent-surface content types, by audience (used by {@link negotiate}). */
export const SURFACE_CONTENT_TYPES = {
  json: "application/json",
  markdown: "text/markdown",
  mcp: "application/json",
} as const;

/** The audiences the negotiate helper resolves a request to. `html` is the default human path. */
export type SurfaceAudience = "html" | "json" | "markdown" | "mcp";

/** The bundled default surfaces: the path→handler map + a content-negotiation helper. */
export interface DefaultSurfaces {
  /** The bundled agent-surface paths → their Fetch handlers (`/api`, `/api/<collection>`, `/llms.txt`, …). */
  readonly handlers: ReadonlyMap<string, FetchHandler>;
  /** The one derived data definition every surface projects from (exposed for tests / introspection). */
  readonly dataSchema: DataDefinition;
  /** The names of the collections the scan derived (deterministic, sorted). */
  readonly collections: readonly string[];
  /**
   * Resolve a request to the agent surface that should serve it, given the requested HTML route and
   * the `Accept` header. Returns `undefined` when the default human HTML path should be served instead
   * (no agent surface preferred, or no surface can serve the route). The returned `{ audience, handler,
   * url }` lets the caller delegate to the matching `FetchHandler` with the rewritten surface URL.
   */
  negotiate(route: string, acceptHeader: string | null): NegotiatedSurface | undefined;
}

/** The surface a {@link DefaultSurfaces.negotiate} call resolved a request to. */
export interface NegotiatedSurface {
  readonly audience: Exclude<SurfaceAudience, "html">;
  readonly handler: FetchHandler;
  /** The surface URL path (+ query) the handler should be driven with for this route. */
  readonly url: string;
}

/** Read a UTF-8 file, returning undefined (never throwing) when absent/unreadable. */
async function readTextIfPresent(p: string): Promise<string | undefined> {
  try {
    return await fs.readFile(p, "utf8");
  } catch {
    return undefined;
  }
}

/** Does the path point at an existing directory? Never throws. */
async function isDir(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

/** Collect the flat scalar field keys a fact file declares (frontmatter for .md, the doc otherwise). */
function fieldKeysFromText(text: string, ext: string): string[] {
  const lower = ext.toLowerCase();
  if (lower === ".json") {
    try {
      const value: unknown = JSON.parse(text);
      const rec = Array.isArray(value) ? value[0] : value;
      return rec && typeof rec === "object" ? Object.keys(rec as Record<string, unknown>) : [];
    } catch {
      return [];
    }
  }
  // .md/.mdx → the YAML frontmatter block; .yml/.yaml → the whole flat doc.
  let block = text;
  if (lower === ".md" || lower === ".mdx") {
    const fm = /^---\s*\n([\s\S]*?)\n---/.exec(text);
    block = fm ? fm[1]! : "";
  }
  const keys: string[] = [];
  for (const rawLine of block.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue;
    const colon = trimmed.indexOf(":");
    if (colon <= 0) continue;
    const key = trimmed.slice(0, colon).trim();
    if (key.length > 0 && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

/** Build a filterable string {@link FieldDef} (passthrough validator) for a derived collection field. */
function deriveField(name: string): FieldDef {
  return {
    name,
    schema: PASSTHROUGH_FIELD_SCHEMA as unknown as FieldDef["schema"],
    filterable: true,
  };
}

/**
 * Derive the fields a collection's records expose by reading every record's flat scalar keys (sorted,
 * deterministic). `id` is ALWAYS filterable (every record carries one — the get-by-id key every
 * audience narrows with). Reads are best-effort; an unreadable record contributes no keys.
 */
async function deriveCollectionFields(dir: string): Promise<FieldDef[]> {
  const keys = new Set<string>(["id"]);
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [...keys].sort().map(deriveField);
  }
  for (const entry of entries) {
    // Skip non-records: a dot-prefixed file (`.ever.yml` marker / `item schema:` dotfile / `.git*`) is
    // config, never a fact record (matches the reader exclusions so a marker never derives a field).
    if (!entry.isFile() || entry.name.startsWith(".") || !FACT_RE.test(entry.name)) continue;
    const text = await readTextIfPresent(path.join(dir, entry.name));
    if (text === undefined) continue;
    for (const k of fieldKeysFromText(text, path.extname(entry.name))) keys.add(k);
  }
  return [...keys].sort().map(deriveField);
}

/**
 * Derive the ONE {@link DataDefinition} the bundled surfaces project from, by scanning the SAME data
 * repo `planRoutes` reads (Constitution P1 — facts, never code):
 *   - every ROUTED collection (`use: collection`-marked subdir, via the shared {@link scanCollections})
 *     becomes a `CollectionDef`, its fields derived from its records' scalar keys;
 *   - the content roots (`content`/`pages`/`data`) become a synthesized `pages` collection ONLY when
 *     they hold fact files, so a content-only repo still exposes a machine surface (`/api/pages`).
 *
 * Deterministic (collections sorted by name, fields sorted by key). An empty repo yields an empty
 * definition (no collections) so the surface map is empty and the human-HTML path is unchanged.
 */
export async function deriveDataDefinition(cwd: string): Promise<DataDefinition> {
  const collections: CollectionDef[] = [];
  const seen = new Set<string>();

  // (1) Routed collections — the SAME pass `0 build`'s plan uses (shared, not re-implemented).
  const doc = await readEverYml(cwd);
  const routed = await scanCollections(cwd, doc);
  const routedDirs = new Map<string, string>();
  for (const r of routed) {
    // `r.dir` is the collection folder name; `r.route` is its base. Name the collection by its folder.
    if (!routedDirs.has(r.dir)) routedDirs.set(r.dir, path.join(cwd, r.dir));
  }
  for (const [name, dir] of [...routedDirs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (seen.has(name)) continue;
    seen.add(name);
    const fields = await deriveCollectionFields(dir);
    collections.push({ name, fields });
  }

  // (2) The content roots → a synthesized `pages` collection, so a content-only repo (no routed
  //     collection) still serves a machine surface for its pages. CRITICAL (this bi-modal fix): the
  //     FLAT content scan now admits PLAIN, no-front-matter markdown facts (what `0 fact` writes —
  //     `content/<slug>.md` with no frontmatter) as records too, not only front-matter pages. A plain
  //     fact's only scalar key is the `body` the FACTS parser derives from the markdown, so we accept
  //     a content root that holds ANY fact file (`fields.length >= 1` beyond `id`, or any page route)
  //     rather than requiring real front-matter keys — that was why a plain `0 fact` produced an EMPTY
  //     surface map (/api, /llms.txt, /mcp all 404'd).
  if (!seen.has(PAGES_COLLECTION)) {
    const content = await locateContentRoot(cwd);
    if (content !== undefined) {
      collections.push({ name: PAGES_COLLECTION, fields: content.fields });
      seen.add(PAGES_COLLECTION);
    }
  }

  collections.sort((a, b) => a.name.localeCompare(b.name));
  return { collections, types: collections };
}

/** The discovered content root the synthesized `pages` collection projects from. */
interface ContentRoot {
  /** The content-root directory name (`content` / `pages` / `data`) — what the surfaces read from. */
  readonly dir: string;
  /** The absolute path of that content root. */
  readonly abs: string;
  /** The derived filterable fields (every record's scalar keys, sorted; `id` always present). */
  readonly fields: FieldDef[];
}

/**
 * Find the FIRST content root (`content` / `pages` / `data`) that holds at least one PAGE-ROUTE fact
 * file — recursively (so `content/about.md`, `content/blog/post.md`, and a PLAIN no-front-matter
 * `content/<slug>.md` all count). Returns its dir name + derived fields, or `undefined` for a content-
 * less repo. Reuses the SAME page-route scan {@link scanRoutes} drives (no new discovery logic) so the
 * synthesized collection projects exactly the routes the human site serves (P7, P11).
 */
async function locateContentRoot(cwd: string): Promise<ContentRoot | undefined> {
  for (const dir of CONTENT_DIRS) {
    const abs = path.join(cwd, dir);
    if (!(await isDir(abs))) continue;
    const { keys, hasRecord } = await deriveContentRootFields(abs);
    if (!hasRecord) continue; // present but empty — keep looking for a content root with facts.
    return { dir, abs, fields: [...keys].sort().map(deriveField) };
  }
  return undefined;
}

/**
 * Recursively scan a content root for fact files, collecting every record's flat scalar keys (so a
 * front-matter page contributes `title`/… and a PLAIN markdown fact contributes `body`). `hasRecord`
 * is true as soon as ONE fact file is seen — that admits a plain no-front-matter fact even though its
 * only key is `body` (the residual gap this fix closes).
 */
async function deriveContentRootFields(root: string): Promise<{ keys: Set<string>; hasRecord: boolean }> {
  const keys = new Set<string>(["id"]);
  let hasRecord = false;
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return { keys, hasRecord };
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const nested = await deriveContentRootFields(path.join(root, entry.name));
      if (nested.hasRecord) {
        hasRecord = true;
        for (const k of nested.keys) keys.add(k);
      }
      continue;
    }
    if (entry.isFile() && FACT_RE.test(entry.name)) {
      hasRecord = true;
      const text = await readTextIfPresent(path.join(root, entry.name));
      if (text !== undefined) for (const k of fieldKeysFromText(text, path.extname(entry.name))) keys.add(k);
    }
  }
  return { keys, hasRecord };
}

/**
 * Build the bundled bi-modal default surfaces for the data repo at `cwd`.
 *
 * Derives the one data definition from the content scan, builds the REST + llms.txt + MCP Fetch
 * handlers from it (each over the creds-free local-data-repo pipeline), runs the EXISTING conflict gate
 * over their paths (FR-017 — a duplicate mount throws `ProtocolConflictError`, nothing is mounted), and
 * returns the path→handler map + a content-negotiation helper. When the repo has NO collections the
 * handler map is EMPTY (the human-HTML default path is preserved byte-for-byte).
 */
export async function buildDefaultSurfaces(cwd: string): Promise<DefaultSurfaces> {
  const dataSchema = await deriveDataDefinition(cwd);
  const collections = dataSchema.collections.map((c) => c.name);

  // No content to project → empty surface map (the dev server / bake behavior is unchanged).
  if (dataSchema.collections.length === 0) {
    return {
      handlers: new Map(),
      dataSchema,
      collections,
      negotiate: () => undefined,
    };
  }

  // The three FIRST-PARTY OSS contributions (proto-graphql stays opt-in — OSS-only-defaults). Each is
  // a `{ path, capabilities, build(dataSchema) }`; we run the conflict gate over their canonical paths.
  const named: NamedContribution[] = [
    { plugin: "@ever-zero/proto-rest", contribution: { path: REST_PATH, capabilities: ["read"] } },
    { plugin: "@ever-zero/llms-txt", contribution: { path: LLMS_TXT_PATH, capabilities: ["read"] } },
    { plugin: "@ever-zero/proto-mcp", contribution: { path: MCP_PATH, capabilities: ["read"] } },
  ];
  // Deterministic conflict gate (FR-017): throws before any handler is built if two claim the same path.
  resolveContributions(named);

  // The synthesized `pages` collection reads from the CONTENT ROOT (`content`/`pages`/`data`), whose
  // dir name need NOT equal `pages` (a plain `0 fact` writes `content/<slug>.md`). The creds-free fs
  // readers map a collection NAME → a same-named dir under `root`, so a `pages` intent would look for a
  // non-existent `<cwd>/pages/`. We bridge that with content-root-aware wrappers that rewrite the
  // `pages` collection to the real content dir before delegating to the SAME local-data-repo readers —
  // no new rendering logic, just a name remap (this is the residual gap: plain facts → every audience).
  const contentRoot = collections.includes(PAGES_COLLECTION) ? await locateContentRoot(cwd) : undefined;
  const contentDir = contentRoot?.dir;

  // Build each surface's Fetch handler from the ONE data definition, over the creds-free fs pipelines.
  // The data repo's collections live at the REPO ROOT (e.g. `<cwd>/jobs/`), so the readers' `root` is
  // `cwd` itself (the plugins default `root` to `./data`, which is wrong for a flat data repo).
  const restHandler = buildRestSurface(dataSchema, {
    pipeline: contentRootAwareRestPipeline(cwd, contentDir),
  });
  const llmsHandler = buildLlmsTxtHandler(
    dataSchema as unknown as LlmsDataDefinition,
    contentRootAwareContentSource(cwd, contentDir),
  );
  // MCP must read the SAME content-root-aware data the REST/llms handlers do, or a plain `0 fact`
  // (which writes `content/<slug>.md`, NOT `<cwd>/pages/`) yields ZERO records + ZERO provenance and
  // proto-mcp's provenance guard correctly refuses ("refusing to project ungrounded agent-json
  // output"). We pass a content-root-aware resolver that rewrites the `pages` collection to the real
  // content dir before delegating to the SAME creds-free local-data-repo reader (mirrors the REST
  // pipeline + llms content-source remaps above) — real records + provenance flow, guard UNCHANGED.
  const mcpHandler = mcpContribution({
    resolver: contentRootAwareMcpResolver(cwd, contentDir, dataSchema),
  }).build(dataSchema);

  const handlers = new Map<string, FetchHandler>();
  // REST mounts the whole `/api` surface (OpenAPI + every `/api/<collection>`) on ONE handler — register
  // each addressable path so the dev server can O(1)-match it (the handler self-routes regardless).
  handlers.set(REST_PATH, restHandler);
  handlers.set(OPENAPI_PATH, restHandler);
  for (const name of collections) handlers.set(`${REST_PATH}/${name}`, restHandler);
  // llms.txt serves BOTH stable indexes off the one handler (FR-006).
  handlers.set(LLMS_TXT_PATH, llmsHandler);
  handlers.set(LLMS_FULL_TXT_PATH, llmsHandler);
  // MCP at /mcp.
  handlers.set(MCP_PATH, mcpHandler);

  // Map an HTML route → the collection it belongs to (so negotiate can rewrite to `/api/<coll>?id=…`).
  // A route `/<coll>` (the collection index) or `/<coll>/<id>` (a record) maps to `<coll>`.
  const collectionByRoutePrefix = new Map<string, string>();
  for (const name of collections) {
    if (name === PAGES_COLLECTION) continue; // content pages route at `/<slug>`, not `/<name>` (below).
    collectionByRoutePrefix.set(`/${name}`, name);
  }

  // Content-page routes (a PLAIN `0 fact` → `content/<slug>.md` → route `/<slug>`): map each such HTML
  // route to the `pages` record id it narrows the REST surface to, so `GET /<slug>` Accept JSON serves
  // the grounded fact. Derived from the SAME page-route scan (`planRoutes`), filtered to the content
  // root, so negotiate maps exactly the routes the human site serves (P7, P11) — flat records only (the
  // creds-free REST reader is non-recursive), so a nested content page degrades to the HTML path.
  const contentPageIdByRoute = new Map<string, string>();
  if (contentDir !== undefined) {
    for (const r of await planRoutes(cwd)) {
      if (r.dir !== contentDir) continue; // only the content-root page routes (not routed collections).
      const id = pagesRecordIdForSource(r.source);
      if (id !== undefined && !r.source.includes("/")) contentPageIdByRoute.set(r.route, id);
    }
  }

  const negotiate = (route: string, acceptHeader: string | null): NegotiatedSurface | undefined => {
    const audience = preferredAudience(acceptHeader);
    if (audience === "html") return undefined; // the default human path — caller serves HTML.

    if (audience === "mcp") {
      return { audience, handler: mcpHandler, url: MCP_PATH };
    }
    if (audience === "markdown") {
      // Markdown for agents that READ → the full llms index (the grounded fact inlined per route).
      return { audience, handler: llmsHandler, url: LLMS_FULL_TXT_PATH };
    }
    // JSON → the REST surface. (a) A content-page route (`/<slug>`) → the `pages` record narrowed by id.
    const pageId = contentPageIdByRoute.get(route);
    if (pageId !== undefined) {
      return {
        audience,
        handler: restHandler,
        url: `${REST_PATH}/${PAGES_COLLECTION}?id=${encodeURIComponent(pageId)}`,
      };
    }
    // (b) A routed-collection route. `/<coll>` → list; `/<coll>/<id>` → ?id=<id>.
    const segments = route.split("/").filter((s) => s.length > 0);
    if (segments.length === 0) return undefined;
    const collName = segments[0]!;
    if (!collectionByRoutePrefix.has(`/${collName}`)) return undefined;
    const restUrl =
      segments.length > 1
        ? `${REST_PATH}/${collName}?id=${encodeURIComponent(segments.slice(1).join("/"))}`
        : `${REST_PATH}/${collName}`;
    return { audience, handler: restHandler, url: restUrl };
  };

  return { handlers, dataSchema, collections, negotiate };
}

/** The `pages` record id a content-root page `source` (filename, relative to the root) maps to. */
function pagesRecordIdForSource(source: string): string | undefined {
  const base = source.split("/").pop();
  if (base === undefined || base.length === 0) return undefined;
  return base.replace(FACT_RE, "");
}

/**
 * A {@link RestPipeline} that reads the synthesized `pages` collection from the real CONTENT ROOT.
 * For any other collection it is the plain creds-free `localDataRepoPipeline({ root: cwd })`; for the
 * `pages` intent it rewrites the collection to the content dir name so the SAME fs reader reads
 * `<cwd>/<contentDir>/`. The plan stays self-consistent (its `catalogId`/`provenance` both cite the
 * content dir), so the provenance guard still admits the projection (FR-014) — no new render logic.
 */
function contentRootAwareRestPipeline(cwd: string, contentDir: string | undefined): RestPipeline {
  const base = localDataRepoPipeline({ root: cwd });
  if (contentDir === undefined || contentDir === PAGES_COLLECTION) return base;
  return {
    resolve(intent: Intent): unknown | Promise<unknown> {
      if (intent.collection !== PAGES_COLLECTION) return base.resolve(intent);
      return base.resolve({ ...intent, collection: contentDir });
    },
    render: base.render,
  };
}

/**
 * A {@link RepoContentSource} that reads the synthesized `pages` collection's items from the real
 * CONTENT ROOT. It delegates to `localDataRepoContentSource({ root: cwd })` but, when the synthesized
 * `pages` collection's dir differs from `pages`, swaps the `pages` collection name to the content dir
 * in the schema it loads (so the reader reads `<cwd>/<contentDir>/`) and remaps the returned sources'
 * collection/route back to `pages` so the index stays addressable under the `pages` surface. The
 * grounded body (the only thing the llms index inlines) is byte-identical either way.
 */
function contentRootAwareContentSource(cwd: string, contentDir: string | undefined): RepoContentSource {
  const base = localDataRepoContentSource({ root: cwd });
  if (contentDir === undefined || contentDir === PAGES_COLLECTION) return base;
  return {
    async load(dataSchema: LlmsDataDefinition): Promise<RepoContent> {
      // Present the `pages` collection to the reader as the real content dir so it reads `<cwd>/<dir>/`.
      const remapped = {
        ...dataSchema,
        collections: dataSchema.collections.map((c) =>
          c.name === PAGES_COLLECTION ? { ...c, name: contentDir } : c,
        ),
        types: dataSchema.collections.map((c) =>
          c.name === PAGES_COLLECTION ? { ...c, name: contentDir } : c,
        ),
      } as LlmsDataDefinition;
      const view = await base.load(remapped);
      // Remap the read sources' collection (and `/content/...` routes) back to the `pages` surface.
      // A content-root record is a STANDALONE PAGE (a plain `0 fact`), so re-kind `item` → `page`: the
      // concise `/llms.txt` lists top-level pages, so the fact's title appears in the concise index too
      // (not only `/llms-full.txt`). The collection landing entry is dropped here — the `pages` schema
      // landing is synthesized by the renderer — so the concise index lists the page, not an empty
      // `Pages` collection header.
      const sources: ContentSource[] = [];
      for (const s of view.sources) {
        if (s.collection !== contentDir) {
          sources.push(s);
          continue;
        }
        if (s.kind === "collection") continue; // renderer synthesizes the `pages` landing from the schema.
        const route = s.route.startsWith(`/${contentDir}`)
          ? `/${PAGES_COLLECTION}${s.route.slice(contentDir.length + 1)}`
          : s.route;
        const { collection: _drop, ...rest } = s;
        sources.push({ ...rest, kind: "page", route });
      }
      // Hand the ORIGINAL `pages` schema back so the index renderer derives the `pages` collection
      // landing (`/pages`) — NOT a second `/content` landing — and dedups it against our remapped
      // source (so the concise index lists ONE `Pages` collection, no duplicate).
      return { ...view, sources, dataSchema };
    },
  };
}

/**
 * A {@link McpPlanResolver} that reads the synthesized `pages` collection from the real CONTENT ROOT,
 * mirroring {@link contentRootAwareRestPipeline}. For any other collection it is the plain creds-free
 * `localDataRepoResolver({ root: cwd })`; for a `pages` intent it rewrites the collection to the
 * content dir name so the SAME fs reader reads `<cwd>/<contentDir>/`, then restamps the resolved
 * plan's `catalogId` back to `pages` so the projection stays self-consistent under the `pages` surface.
 *
 * THIS is the residual bi-modal gap this change closes: the MCP handler was previously built with a
 * bare `localDataRepo: { root: cwd }`, so a `pages` intent resolved `<cwd>/pages/` — which a plain
 * `0 fact` (it writes `content/<slug>.md`) never creates — yielding ZERO records + ZERO provenance, so
 * proto-mcp's provenance guard (`!hasRecords && !hasProvenance`) correctly refused with "refusing to
 * project ungrounded agent-json output". With the content-dir remap the MCP server reads the plain
 * fact's REAL records + `datarepo:` provenance, so `resources/read ever://pages` and `tools/call
 * get_pages`/`list_pages` deliver the grounded fact instead of the refusal. The provenance GUARD is
 * unchanged — only the data wiring is fixed (Constitution P5: grounded with provenance).
 *
 * The inner resolver is schema-bound (on a `pages→contentDir`-remapped schema) so it still rejects an
 * unknown collection (FR-013). A `pages` intent's `catalogId`/`provenance` cite the content dir; we
 * restore `catalogId` to `pages` so a downstream consumer keying on the surface name stays consistent
 * (provenance URIs already trace to the real records — the guard reads those, not `catalogId`).
 */
function contentRootAwareMcpResolver(
  cwd: string,
  contentDir: string | undefined,
  dataSchema: DataDefinition,
): McpPlanResolver {
  // The plain default when there is no `pages`→content-dir remap to do (no content root, or the
  // content dir already IS `pages`): read straight from the repo root, schema-bound for FR-013.
  if (contentDir === undefined || contentDir === PAGES_COLLECTION) {
    return localDataRepoResolver({ root: cwd, dataSchema });
  }
  // Present the `pages` collection to the reader AS the real content dir so the fs reader reads
  // `<cwd>/<contentDir>/`; the inner resolver is schema-bound on this remapped schema (FR-013).
  const remappedSchema = {
    ...dataSchema,
    collections: dataSchema.collections.map((c) =>
      c.name === PAGES_COLLECTION ? { ...c, name: contentDir } : c,
    ),
    types: dataSchema.collections.map((c) =>
      c.name === PAGES_COLLECTION ? { ...c, name: contentDir } : c,
    ),
  } as DataDefinition;
  const base = localDataRepoResolver({ root: cwd, dataSchema: remappedSchema });
  return {
    async resolve(intent: McpIntent): Promise<McpResponsePlan> {
      if (intent.collection !== PAGES_COLLECTION) return base.resolve(intent);
      const plan = await base.resolve({ ...intent, collection: contentDir });
      // Restamp the surface name back to `pages` (records + provenance are byte-identical either way).
      return plan.catalogId === contentDir ? { ...plan, catalogId: PAGES_COLLECTION } : plan;
    },
  };
}

/** One baked agent-surface body — the static response a bundled surface path serves in the bake. */
export interface BakedSurfaceBody {
  readonly body: string;
  readonly contentType: string;
  /** Only the fixed discovery documents can ignore a query string. */
  readonly ignoreSearch?: true;
}

/** Per-route agent-audience routing baked into the bundle (which surface key serves each audience). */
export interface BakedRouteAudiences {
  readonly json?: string;
  readonly markdown?: string;
}

/** The static bi-modal surfaces a bake carries: surface bodies + per-route audience routing (P7). */
export interface BakedSurfaces {
  /** Surface path → its statically-rendered body + content type (`/llms.txt`, `/api/<coll>`, …). */
  readonly surfaces: Record<string, BakedSurfaceBody>;
  /** HUMAN route → which surface key serves its JSON / Markdown audience (content negotiation). */
  readonly routeAudiences: Record<string, BakedRouteAudiences>;
}

/**
 * Statically render the bundled bi-modal surfaces for the data repo at `cwd`, for a set of HUMAN
 * routes the bake is producing, so the LOCAL bake can carry agent bodies + content negotiation into the
 * deployable bundle (P7 — "one source, every audience" survives the bake, not just `0 dev`).
 *
 * For each bundled surface PATH (`/api/openapi.json`, `/api/<collection>`, `/llms.txt`,
 * `/llms-full.txt`, the `/mcp` discovery GET) it drives the REAL Fetch handler ONCE and captures the
 * body + content type. For each human route it records which surface key serves its JSON (the REST
 * filtered URL) and its Markdown (`/llms-full.txt`). Creds-free (the surfaces read the local data repo
 * over `node:fs`). Returns EMPTY maps when the repo has no collections, so the bake stays HTML-only.
 */
export async function bakeSurfaceBodies(
  cwd: string,
  routes: readonly string[],
): Promise<BakedSurfaces> {
  const built = await buildDefaultSurfaces(cwd);
  const surfaces: Record<string, BakedSurfaceBody> = {};
  const routeAudiences: Record<string, BakedRouteAudiences> = {};
  if (built.collections.length === 0) return { surfaces, routeAudiences };

  const origin = "http://ever.local";
  const discovery = new Set<string>([OPENAPI_PATH, LLMS_TXT_PATH, LLMS_FULL_TXT_PATH, MCP_PATH]);
  /** Drive one surface path's handler once and capture its body + content type. */
  const capture = async (surfacePath: string, handler: FetchHandler): Promise<void> => {
    if (surfaces[surfacePath]) return; // already captured (one handler serves several paths)
    const res = await handler(new Request(`${origin}${surfacePath}`, { headers: { accept: "*/*" } }));
    if (res.status !== 200) return; // a surface that 404s for this path contributes nothing
    surfaces[surfacePath] = {
      body: await res.text(),
      contentType: res.headers.get("content-type") ?? "application/octet-stream",
      ...(discovery.has(surfacePath) ? { ignoreSearch: true as const } : {}),
    };
  };

  // (1) Capture the STABLE surface paths (the OpenAPI doc, each collection list, both llms indexes, the
  //     MCP discovery GET). Each is keyed by its own path so a direct request to it serves the body.
  for (const [path, handler] of built.handlers) {
    // The bare `/api` mount has no JSON body of its own (the OpenAPI doc + collections cover it); skip.
    if (path === REST_PATH) continue;
    await capture(path, handler);
  }

  // (2) Per HUMAN route, record which surface serves each agent audience (negotiate, but baked). For a
  //     route under a routed collection we capture its REST filtered URL too (`/api/<coll>?id=<id>`).
  for (const route of routes) {
    const json = built.negotiate(route, "application/json");
    const markdown = built.negotiate(route, "text/markdown");
    const entry: BakedRouteAudiences = {};
    if (json) {
      await capture(json.url, json.handler);
      if (surfaces[json.url]) (entry as { json?: string }).json = json.url;
    }
    if (markdown) {
      await capture(markdown.url, markdown.handler);
      if (surfaces[markdown.url]) (entry as { markdown?: string }).markdown = markdown.url;
    }
    if (entry.json !== undefined || entry.markdown !== undefined) routeAudiences[route] = entry;
  }

  return { surfaces, routeAudiences };
}

/**
 * Discard explicitly declined types. Keep an explicit browser request on HTML, then prefer
 * JSON to Markdown. A missing header or a wildcard alone leaves the human default.
 *
 * Exported so the unit test asserts the negotiation table directly.
 */
export function preferredAudience(acceptHeader: string | null): SurfaceAudience {
  if (acceptHeader === null) return "html";
  const types = acceptHeader.toLowerCase().split(",")
    .map(item => item.split(";").map(part => part.trim()))
    .filter(([, ...params]) => !params.some(param => /^q\s*=\s*0(?:\.0*)?$/.test(param)))
    .map(([type]) => type);
  if (types.includes("text/html")) return "html";
  if (types.includes("application/json")) return "json";
  if (types.includes("text/markdown") || types.includes("text/x-markdown")) return "markdown";
  return "html";
}
