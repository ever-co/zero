/**
 * ops/plan — deterministic, NO-INFRA op PLANS read from the repo + ever.yml (T0xx, FR-005/-006/-008).
 *
 * Every ops verb (`0 build`/`0 dev`/`0 deploy`/`0 link`/`0 pull`) has a REAL, side-effect-free
 * planning half: read the data repo + the declarative `ever.yml` + the `ever.output/` render index,
 * and emit exactly what the verb WOULD do — routes, the resolved deploy target, the per-environment
 * model, the env-var references in scope, the existing immutable render. This half needs no live
 * creds and runs the same way for self-host or hosted (Principle 8). The LIVE half (mint a token,
 * upload bytes, start the dev server) is the resolved provider's, marked `TODO(infra)`.
 *
 * The plan is DATA (machine-readable, deterministic) so another agent can drive `0` (FR-030) and so
 * a one-shot verb never prompts (FR-013, §70.3).
 *
 * Route discovery has TWO disjoint passes that BOTH feed the same sorted plan (additive — neither
 * replaces the other): (1) the {@link CONTENT_DIRS} scan over `content`/`pages`/`data`, and (2) the
 * {@link scanCollections} pass over `use: collection`-marked subdirs (§13.1 folder-role inference,
 * FR-008/FR-006). The runtime grounding already serves flat `<collection>/<id>` (grounding-data-repo),
 * so the collection pass closes the CLI-side gap where a routed collection like the jobs-site `jobs/`
 * folder produced `routeCount:0` because only the three content roots were ever scanned.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { parse as parseYaml } from "yaml";
import { readEverYml, type EverYml } from "../ever-yml.js";
import { listRenders, latestRender } from "./artifact.js";
import { resolveEnvVars, resolveModelFor, type DeployEnvironment } from "./environments.js";
import type { Environment, ImmutableRender } from "./contracts.js";

/** A content/data file under the repo that contributes a route (the cheap, no-model route scan). */
export interface PlannedRoute {
  /** the route path the file maps to, e.g. "/" or "/about". */
  readonly route: string;
  /** the source data file the route renders from, RELATIVE TO ITS CONTENT ROOT (e.g. `index.md`). */
  readonly source: string;
  /**
   * the content root the source lives under (`content`/`pages`/`data`). The on-disk path is
   * `<cwd>/<dir>/<source>`. Carried so a reader (e.g. `0 dev`) resolves the REAL body file — `source`
   * alone is relative to the root, so `<cwd>/<source>` would miss it (the BUG 2 root cause). Additive:
   * existing consumers that treat `source` as a label are unchanged; only file-readers need `dir`.
   */
  readonly dir: string;
}

/** The deterministic plan a verb prints; the LIVE half is the provider's (TODO(infra)). */
export interface OpPlan {
  readonly phase: "build" | "dev" | "deploy" | "link" | "pull";
  /** the routes discovered by the no-model content scan (FR-006). */
  readonly routes: readonly PlannedRoute[];
  /** the resolved deploy-target NAME from ever.yml selection (never a concrete import). */
  readonly target: string | null;
  /** the per-environment model selection (cheap local in preview, hosted in prod — FR-007). */
  readonly model: string | null;
  /** the env-var REFERENCES in scope (by name only — Principle 9). */
  readonly env: Readonly<Record<string, string>>;
  /** the existing immutable render for this env, when one was already built (FR-005). */
  readonly existingRender: ImmutableRender | null;
}

/** The conventional content roots an Ever Zero repo renders routes from (no framework code, Principle 1). */
const CONTENT_DIRS = ["content", "pages", "data"] as const;

/** Map a content file path (relative to a content root) to its route. `index.*` → the parent route. */
function fileToRoute(relPath: string): string {
  const noExt = relPath.replace(/\.(md|mdx|json|ya?ml)$/i, "");
  const segments = noExt.split(/[\\/]/).filter((s) => s.length > 0);
  if (segments.length > 0 && segments[segments.length - 1] === "index") segments.pop();
  return "/" + segments.join("/");
}

/** Recursively scan a content root for data files, mapping each to a route (read-only, no model). */
async function scanRoutes(root: string, base: string, dir: string): Promise<PlannedRoute[]> {
  const out: PlannedRoute[] = [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return out; // missing content root — no routes from here.
  }
  for (const entry of entries) {
    const abs = path.join(root, entry.name);
    const rel = path.join(base, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await scanRoutes(abs, rel, dir)));
    } else if (/\.(md|mdx|json|ya?ml)$/i.test(entry.name)) {
      out.push({ route: fileToRoute(rel), source: rel.replace(/\\/g, "/"), dir });
    }
  }
  return out;
}

/**
 * Folders the collection scan NEVER treats as a routed collection: the content roots (already scanned
 * by {@link scanRoutes}), plus the conventional non-content dirs. Underscore/dot-prefixed dirs are
 * skipped separately (staging like `_incoming`, plus `.ever`/`.git`). Keeps the two passes disjoint.
 */
const NON_COLLECTION_DIRS = new Set<string>([...CONTENT_DIRS, "node_modules"]);

/** Record file extensions a collection item may be authored in (the §13.1 collection record shapes). */
const RECORD_FILE_RE = /\.(md|mdx|json|ya?ml)$/i;

/** Strip a trailing route parameter segment (`/:id`, `/:slug`, `:param`) from a `route:` marker. */
function routeBaseFromMarker(route: string): string {
  // Drop one trailing `/:param` (or a bare `:param`) so `/jobs/:id` → `/jobs`; keep the rest verbatim.
  const stripped = route.replace(/\/?:[^/]+\/?$/, "");
  const trimmed = stripped.replace(/\/+$/, "");
  return trimmed.length > 0 ? trimmed : "/";
}

/** Derive a record's route slug: front-matter `id` when present, else the filename sans extension. */
async function slugForRecord(abs: string, fileName: string): Promise<string> {
  const fallback = fileName.replace(RECORD_FILE_RE, "");
  let raw: string;
  try {
    raw = await fs.readFile(abs, "utf8");
  } catch {
    return fallback;
  }
  // YAML front-matter (`--- … ---`) for .md/.mdx; the whole document for .json/.ya?ml records.
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  const front = fmMatch ? fmMatch[1]! : raw;
  try {
    const parsed = parseYaml(front) as unknown;
    if (parsed && typeof parsed === "object" && "id" in (parsed as Record<string, unknown>)) {
      const id = (parsed as Record<string, unknown>)["id"];
      if (typeof id === "string" && id.trim().length > 0) return id.trim();
      if (typeof id === "number") return String(id);
    }
  } catch {
    /* unparseable front-matter — fall back to the filename slug */
  }
  return fallback;
}

/**
 * Discover ROUTED COLLECTIONS — immediate subdirs of the repo marked `use: collection` in their own
 * `<dir>/.ever.yml` (§13.1, FR-008). This runs ALONGSIDE the {@link CONTENT_DIRS} scan, never replacing
 * it: the runtime grounding already serves flat `<collection>/<id>` (grounding-data-repo), so the CLI
 * `0 build` SCAN is the only leg that needed a collection pass (the jobs-site `routeCount:0` root cause).
 *
 * For each routed collection we emit ONE index route {route: base} + ONE detail route per record
 * {route: `${base}/${slug}`}. The route base is `route:` marker (its `/:id` suffix stripped) >
 * ever.yml `site.routeBase` > `/<dirname>`. The slug is the record's front-matter `id` else its
 * filename sans extension. The schema file (`item schema:`), the `.ever.yml` marker, and underscore-
 * prefixed staging dirs (e.g. `_incoming`) are excluded. The emitted {@link PlannedRoute} shape is
 * unchanged (`dir` is the collection folder so a reader resolves `<cwd>/<dir>/<source>`).
 */
export async function scanCollections(cwd: string, doc: EverYml): Promise<PlannedRoute[]> {
  const out: PlannedRoute[] = [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(cwd, { withFileTypes: true });
  } catch {
    return out; // unreadable repo root — no collection routes.
  }
  // The ever.yml fallback route base (one collection convention shared across the repo, §13.1).
  const site = doc["site"];
  const siteRouteBase =
    site && typeof site === "object" && typeof (site as Record<string, unknown>)["routeBase"] === "string"
      ? ((site as Record<string, unknown>)["routeBase"] as string)
      : undefined;

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const name = entry.name;
    // Skip content roots / node_modules (the other pass) and any dot/underscore-prefixed staging dir.
    if (NON_COLLECTION_DIRS.has(name) || name.startsWith(".") || name.startsWith("_")) continue;

    const collDir = path.join(cwd, name);
    // Read the optional folder marker; absent or non-`use: collection` ⇒ not a routed collection.
    let marker: Record<string, unknown> = {};
    try {
      const raw = await fs.readFile(path.join(collDir, ".ever.yml"), "utf8");
      const parsed = parseYaml(raw) as unknown;
      if (parsed && typeof parsed === "object") marker = parsed as Record<string, unknown>;
    } catch {
      continue; // no `.ever.yml` marker — only EXPLICITLY-marked collections route in `0 build` (locked default).
    }
    if (marker["use"] !== "collection") continue;

    // Route base precedence: marker `route` (suffix stripped) > ever.yml `site.routeBase` > `/<dirname>`.
    const markerRoute = typeof marker["route"] === "string" ? (marker["route"] as string) : undefined;
    const base = markerRoute ? routeBaseFromMarker(markerRoute) : (siteRouteBase ?? `/${name}`);

    // The schema file named by the marker (`item schema: ./job.schema.yaml`) is NOT a record — exclude it.
    const itemSchema = typeof marker["item schema"] === "string" ? (marker["item schema"] as string) : undefined;
    const schemaBase = itemSchema ? path.basename(itemSchema.replace(/^\.\//, "")) : undefined;

    // One INDEX route for the collection itself (source = the marker that defines it).
    out.push({ route: base, source: `${name}/.ever.yml`, dir: name });

    // List the immediate record files (no recursion into underscore-prefixed staging subdirs).
    let recordEntries: import("node:fs").Dirent[];
    try {
      recordEntries = await fs.readdir(collDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const rec of recordEntries) {
      if (!rec.isFile()) continue;
      const fileName = rec.name;
      if (fileName === ".ever.yml") continue; // the marker, not a record.
      if (schemaBase && fileName === schemaBase) continue; // the extraction/kit schema, not a record.
      if (!RECORD_FILE_RE.test(fileName)) continue; // only record-shaped files contribute a detail route.
      const slug = await slugForRecord(path.join(collDir, fileName), fileName);
      out.push({ route: `${base}/${slug}`, source: `${name}/${fileName}`, dir: name });
    }
  }
  return out;
}

/** Discover the routes a render WOULD produce by a cheap, deterministic content scan (no model). */
export async function planRoutes(cwd: string, doc?: EverYml): Promise<PlannedRoute[]> {
  const all: PlannedRoute[] = [];
  for (const dir of CONTENT_DIRS) {
    // Carry `dir` (the content root) so a file-reader can resolve `<cwd>/<dir>/<source>`; `source`
    // stays relative to the root (a stable route/identifier for every other consumer).
    all.push(...(await scanRoutes(path.join(cwd, dir), "", dir)));
  }
  // Routed collections (§13.1) run ALONGSIDE the content-root scan — additive, never replacing it.
  // Accept an already-read `doc` (buildOpPlan passes it) and default to reading ever.yml for single-arg
  // callers, so the `site.routeBase` fallback is honored without changing any existing call site.
  const resolvedDoc = doc ?? (await readEverYml(cwd));
  all.push(...(await scanCollections(cwd, resolvedDoc)));
  // Deterministic order (FR-013): sort by route then source so the plan is reproducible.
  return all.sort((a, b) => (a.route === b.route ? a.source.localeCompare(b.source) : a.route.localeCompare(b.route)));
}

/** Read the resolved deploy-target NAME from declarative ever.yml selection (never a concrete import). */
export function planTarget(doc: EverYml): string | null {
  // Conventional selection keys: `target:` (the deploy target) and the `link.target` binding.
  const direct = doc["target"];
  if (typeof direct === "string") return direct;
  const linked = doc.link?.target;
  return typeof linked === "string" ? linked : null;
}

/**
 * Assemble the deterministic op PLAN for `env` from the repo + ever.yml + the render index. This is
 * the REAL, no-infra half every ops verb prints; the live half is the resolved provider's.
 */
export async function buildOpPlan(
  cwd: string,
  phase: OpPlan["phase"],
  env: DeployEnvironment,
  branch?: string,
): Promise<OpPlan> {
  const doc = await readEverYml(cwd);
  // A custom `--target` env has no built-in render index; latestRender returns null for it (synthetic
  // path), while resolveModelFor/resolveEnvVars read the named scope from ever.yml (RESOLVED 03 oq 2).
  // Pass the already-read `doc` into planRoutes so the collection pass honors `site.routeBase` without
  // a second ever.yml read (the single-arg callers still default to reading it themselves).
  const [routes, existingRender] = await Promise.all([planRoutes(cwd, doc), latestRender(cwd, env as Environment)]);
  return {
    phase,
    routes,
    target: planTarget(doc),
    model: resolveModelFor(doc, env),
    env: resolveEnvVars(doc, env, branch),
    existingRender,
  };
}

/** The retained render window for an environment (rollback depth the plan surfaces). */
export async function planRenders(cwd: string, env: Environment): Promise<readonly ImmutableRender[]> {
  return listRenders(cwd, env);
}
