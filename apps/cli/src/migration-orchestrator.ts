/**
 * migration-orchestrator — DRIVE the real Detect → Extract → Import → Map → Verify → Cut-over
 * migration pass over a local Next/Astro/CMS repo (feature 015; migration.contract.ts
 * `MigrationOrchestrator.run`). Creds-free: the WHOLE pass runs on local fs + the resolved offline
 * `AgentProvider`; only the LIVE source fetch (a remote CMS API walk) is env-gated.
 *
 * `0 migrate` previously returned a hard-coded zero summary (the pass was deferred to M2). This
 * module now makes Detect → Extract → Import → Map → Verify REAL; only the live remote-CMS fetch
 * stays env-gated:
 *
 *   - DETECT (no model): the framework + carried env refs are scanned from the local repo
 *     (`repo-context.ts` already gates this; we deepen it to component shapes + CMS signals).
 *   - EXTRACT (offline model): each detected component shape is lowered to a markup-free `KitSchema`
 *     and each data access becomes a `SkillFile` (guidance) + `ToolDecl` (declaration) — NEVER query
 *     code (the facts-only invariant). The offline provider supplies the per-shape distillation.
 *   - IMPORT (local fs by default; LIVE fetch env-gated): a local CMS export under the repo is walked
 *     into `content/<slug>.md` records; a remote API walk is the env-gated leg (left declared, not run,
 *     when no `CmsSource` is injected).
 *   - MAP → content/skills/tools written as one reviewable DATA diff through the GitProvider.
 *   - VERIFY / RE-CHECK: the iterative extract→regenerate→re-check loop re-derives the produced facts
 *     until they are STABLE (the offline synthesis is deterministic, so it converges in one re-check).
 *
 * NON-DESTRUCTIVE BY DEFAULT (FR-001/FR-002, NFR-001): a migration MUST NOT mutate the
 * SOURCE app. READS use `opts.cwd` (the source); WRITES use a resolved `out` dir. When the cwd is a
 * detected FOREIGN source app and no `--out` is given, `out` DEFAULTS to a sibling `../<appname>-ever`
 * (never the source); the source dir is left untouched. Only `--in-place` (or a cwd that is already a
 * Ever Zero repo) writes into the source. When `out !== cwd` the destructive `retireCmsDeps` package.json
 * edit is SKIPPED entirely — instead a declarative `.ever/retired-deps.md` note is written in OUT
 * listing the CMS packages the owner MAY remove from the source. Even in-place, a known-CMS allowlist +
 * a framework denylist (next/astro/react/…) gate `retireCmsDeps`, so a framework dep can NEVER be
 * stripped (the old bug: `--import next` deleting the source's `next`).
 *
 * INVARIANT (`appCodeLines: 0`): every produced artifact is a FACT path (content markdown,
 * per-skill SKILL.md, the tools/schemas docs under .ever/) — the facts-only commit gate accepts them
 * and would refuse a code path. The orchestrator NEVER writes application code (Principle 1, NFR-001).
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import type { AgentProvider, Output, StandardSchema } from "@ever-zero/core";
import { unwrap } from "@ever-zero/core";
import type { DetectedApp } from "./repo-context.js";
import type { ProjectedFile } from "./projection.js";
import { LocalGitProvider, type TeachingGitProvider } from "./git-bridge.js";
import type { MigrationEvalResult } from "./migration-eval-types.js";
import { resolveAuthor } from "./author.js";
import { readEverYml, withPlugin, withSecretRef, writeEverYml, type EverYml } from "./ever-yml.js";

/** The permissive kit Output schema threaded to the provider so the offline path converges (§75.3). */
const MIGRATE_OUTPUT_SCHEMA: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "ever-cli-migrate",
    validate: (value: unknown) => ({ value }),
  },
};

/** A component shape extracted markup-free (migration.contract `KitSchema`). */
export interface ExtractedSchema {
  /** the component name, e.g. "JobsBoard" (provenance: the source file). */
  readonly name: string;
  /** the source file the shape came from (provenance). */
  readonly origin: string;
  /** the field names the shape exposes (markup-free — the props, never the JSX). */
  readonly fields: readonly string[];
  /** INVARIANT: an extracted schema NEVER carries markup. */
  readonly containsMarkup: false;
}

/**
 * The PAIR of guidance SkillFiles distilled for a data access (FR-005): a "query this source" skill
 * and an "understand the schema" skill. BOTH are guidance markdown — NEVER executable query code. The
 * legacy `body` is retained as the QUERY body so existing callers keep working; `schemaBody` is the
 * added schema-understanding half. The migration emits `SKILL.md` (query) + `SCHEMA.md` (schema).
 */
export interface ExtractedSkill {
  /** the skill slug (the data access it documents). */
  readonly slug: string;
  /** the QUERY-guidance markdown body (how to query the source — prose, not code). */
  readonly body: string;
  /** the SCHEMA-guidance markdown body (how to understand the source's shape — prose, not code). */
  readonly schemaBody: string;
}

/** A capability declaration to call a service / retained CMS — old code not reused (FR-006/FR-015). */
export interface ExtractedTool {
  readonly name: string;
  readonly service: string;
  /** env-var REFERENCES by NAME only (Principle 9) — never a literal value. */
  readonly envRefs: readonly string[];
  readonly origin: "third-party-service" | "retained-cms" | "mutation-endpoint";
  /** INVARIANT: a declared tool never re-uses the old query code. */
  readonly reusesOldCode: false;
}

/** A content record imported from a CMS export (markdown record under content/). */
export interface ImportedContentFile {
  /** repo-relative path under content/. */
  readonly path: string;
  /** the source the record came from (provenance). */
  readonly cms: string;
  /** the source entry id (provenance, NFR-003). */
  readonly entryId: string;
}

/**
 * The reconciliation of the imported CMS content model against the extracted component schemas
 * (FR-013, contract `SchemaReconciliation`, research R4). Matching is EXACT on field name (no fuzzy
 * auto-mapping — a gap is REPORTED, never silently bridged), so the owner sees which fields each
 * surface needs. Deterministic: all lists are sorted + de-duplicated.
 */
export interface SchemaReconciliation {
  /** CMS fields that an extracted schema also consumes (exact name match) — {cmsField, schemaField}. */
  readonly matched: readonly { readonly cmsField: string; readonly schemaField: string }[];
  /** CMS fields present in imported entries that NO extracted schema consumes (unused import data). */
  readonly unmatchedCmsFields: readonly string[];
  /** Schema fields a surface NEEDS that NO imported CMS entry supplies (an unmet render dependency). */
  readonly unmetSchemaFields: readonly string[];
}

/** A media asset fetched into the repo during import (FR-012). */
export interface ImportedMedia {
  /** the original media URL/ref the CMS export carried. */
  readonly source: string;
  /** the repo-relative path the asset landed at (e.g. `content/media/hero.png`). */
  readonly path: string;
  /** how it was fetched: a local export copy (creds-free) or a live remote fetch (env-gated). */
  readonly via: "local" | "remote";
}

/**
 * An OPTIONAL media fetcher for the LIVE (remote) leg of import (FR-012). When injected, an
 * `http(s)://` media URL is fetched through it into the repo; when absent, only LOCAL media
 * (`file://` + on-disk export paths) is pulled (creds-free) and remote URLs are left as-is. The fetcher
 * returns the asset bytes, or null to skip (e.g. an auth failure) without failing the migration.
 */
export interface MediaFetcher {
  fetch(url: string): Promise<Uint8Array | null>;
}

/**
 * A LIVE CMS source the import leg walks. The LOCAL default reads an on-disk export under the repo
 * (creds-free); a remote API walk is the env-gated leg — when no source is injected the orchestrator
 * imports the local export only and DECLARES the retained CMS as a tool (it does not hit the network).
 */
export interface CmsSource {
  readonly kind: string;
  /** walk the source and yield the entries to import (id + the record fields). */
  entries(): Promise<ReadonlyArray<{ id: string; slug: string; fields: Record<string, unknown> }>>;
}

/** A per-CMS import/retain decision the owner passes (`--import` / `--retain`). */
export interface CmsDecision {
  readonly kind: string;
  readonly decision: "import" | "retain-as-tool";
  /** true once the CMS is dropped from deps (import retires it, FR-014); false on retain. */
  readonly retired: boolean;
  /**
   * true iff the retired CMS's package was actually REMOVED from the repo's package.json (FR-014). A
   * retired decision whose package was not declared (no package.json, or the dep was absent) keeps
   * this false — `retired` is the intent, `depRemoved` is the realized edit.
   */
  readonly depRemoved?: boolean;
}

/** A package dropped from package.json when a CMS was retired (FR-014). */
export interface RemovedDep {
  /** the CMS kind the removal was driven by (e.g. "contentful"). */
  readonly kind: string;
  /** the package name removed (e.g. "contentful"). */
  readonly pkg: string;
  /** which manifest section it came out of. */
  readonly from: "dependencies" | "devDependencies";
}

/** What `0 migrate` reports to the owner (migration.contract.ts `MigrationSummary`). */
export interface MigrationSummary {
  readonly routesMigrated: readonly string[];
  readonly produced: {
    contentFiles: number;
    schemas: number;
    skills: number;
    connections: number;
    tools: number;
    /** media assets pulled into the repo during import (FR-012). */
    media: number;
  };
  readonly cms: readonly CmsDecision[];
  /** A migration must write zero application code to the data repo. */
  readonly appCodeLines: 0;
  /** how many extract→re-check iterations ran before the produced facts were stable. */
  readonly iterations: number;
  /**
   * true iff a skeleton `ever.yml` + `.ever/` was scaffolded for this run (FR-002) — the dir was a
   * detected-app that was not yet an Ever Zero repo, so the migration created the declarative anchor the
   * produced facts attach to. false when the dir was already an Ever Zero repo (nothing to scaffold).
   */
  readonly scaffolded: boolean;
  /**
   * EVERY env var the old app received, carried over BY NAME (FR-007) — read from the old process's
   * `.env`/`.env.local` NAMES (never values, Principle 9) UNIONed with the names referenced inside
   * scanned components. Written to `ever.yml` as name-only secret refs so all tools/skills can see
   * them, even the ones no single component referenced. Sorted, deduped; NO literal value ever leaks.
   */
  readonly carriedEnv: readonly string[];
  /** the CMS packages dropped from package.json because their CMS was retired (FR-014). */
  readonly removedDeps: readonly RemovedDep[];
  /**
   * Where the migration WROTE its output (the resolved `out` dir; FR-001 non-destructive default). When
   * the cwd was a detected FOREIGN source app and no `--out`/`--in-place` was given, this is the sibling
   * `../<appname>-ever` the facts landed in (the source was left untouched); when the run was in-place
   * (a cwd that is already an Ever Zero repo, or explicit `--in-place`), this equals the source cwd. Absent on
   * a pre-existing-summary read; present on every `driveMigration` run so the CLI can report it.
   */
  readonly outDir?: string;
  /**
   * true iff the SOURCE app at `opts.cwd` was left UNTOUCHED — i.e. the migration wrote to a DIFFERENT
   * `out` dir (the non-destructive default for a foreign source app). false when the run wrote in-place
   * (out === cwd). The rule: a migration MUST NOT mutate the source app unless asked.
   */
  readonly sourceUntouched?: boolean;
  /**
   * The §24.2 migration-benchmark result (FR-017 / FR-020) — the per-route content-parity + latency
   * scores the owner sees after running `0 eval --migration`. OPTIONAL + absent for a plain `0 migrate`
   * run (the benchmark is a SEPARATE step that needs a captured-original corpus, §71.2 "finally he runs
   * the migration eval"); present when the migration is driven WITH a parity corpus so the summary can
   * carry the scores the contract's `MigrationSummary` describes. Absent ⇒ "not yet benchmarked".
   */
  readonly eval?: MigrationEvalResult;
  /**
   * The reconciliation of the imported CMS content model against the extracted component schemas
   * (FR-013). Present on every `driveMigration` run so the owner sees the field-match gaps: CMS fields
   * no surface consumes (`unmatchedCmsFields`) and schema fields no entry supplies (`unmetSchemaFields`).
   * Written as a reviewable `.ever/reconciliation.md` in the same diff. Absent only on a pre-existing
   * summary read.
   */
  readonly reconciliation?: SchemaReconciliation;
}

/** The full result of a migration run (the summary + the projected files committed). */
export interface MigrationRun {
  readonly summary: MigrationSummary;
  /** the real commit sha the produced facts landed as (empty when nothing was produced). */
  readonly commit: string;
  /** the repo-relative paths the migration wrote (so callers/tests assert real writes). */
  readonly files: readonly string[];
  /** the extracted shapes (markup-free KitSchemas). */
  readonly schemas: readonly ExtractedSchema[];
  /** the distilled guidance skills. */
  readonly skills: readonly ExtractedSkill[];
  /** the declared capability tools. */
  readonly tools: readonly ExtractedTool[];
  /** the media assets pulled into the repo during import (FR-012). */
  readonly media: readonly ImportedMedia[];
}

/** Options for a migration run. */
export interface MigrateOptions {
  readonly cwd: string;
  /**
   * Where the migration WRITES its produced facts (FR-001 non-destructive default). READS always use
   * `cwd` (the source); WRITES go here. When omitted, the out dir is DERIVED: a cwd that is already a
   * Ever Zero repo (or `inPlace: true`) writes in-place (`out === cwd`); a detected FOREIGN source app with
   * no `--out` defaults to a sibling `../<appname>-ever` so the SOURCE is never mutated.
   * An explicit `outDir` always wins (relative paths resolve against `cwd`).
   */
  readonly outDir?: string;
  /**
   * Force an IN-PLACE migration that writes into `cwd` (the source). Off by default for a foreign source
   * app (the non-destructive default writes to a sibling). Ignored when `outDir` is given explicitly.
   * Use with care: in-place enables the (allowlist+denylist-guarded) `retireCmsDeps` package.json edit.
   */
  readonly inPlace?: boolean;
  /** the resolved model (the deterministic OFFLINE provider when creds-free, Principle 8). */
  readonly agent: AgentProvider;
  /** the Git data-plane the produced facts commit through (the local floor by default). */
  readonly git: TeachingGitProvider;
  /** the detected framework (from repo-context); narrows the component scan. */
  readonly detectedApp: DetectedApp;
  /** limit the migration to a section, e.g. "/blog" (matches a content/source prefix). */
  readonly section?: string;
  /** the CMS import/retain decisions (`--import`/`--retain`). */
  readonly imports?: readonly string[];
  readonly retains?: readonly string[];
  /**
   * the LIVE CMS sources to walk (the env-gated leg). When omitted the import reads a local on-disk
   * export only; a retained CMS is DECLARED as a tool, never fetched.
   */
  readonly sources?: ReadonlyArray<CmsSource>;
  /** the conventional source roots to scan for component shapes (defaults to the framework's). */
  readonly componentDirs?: readonly string[];
  /**
   * an OPTIONAL media fetcher for the LIVE (remote) import leg (FR-012). When present, `http(s)://`
   * media URLs in imported entries are fetched into the repo through it; when absent, only LOCAL media
   * (`file://` + on-disk export paths) is pulled (creds-free), remote URLs are left referenced as-is.
   */
  readonly media?: MediaFetcher;
}

/** The conventional component source roots per framework (read-only scan, no model). */
const COMPONENT_DIRS: Record<"next" | "astro" | "default", readonly string[]> = {
  next: ["components", "app", "pages", "src/components"],
  astro: ["src/components", "src/pages", "components"],
  default: ["components", "src/components"],
};

/** The conventional local CMS export roots the creds-free import walks. */
const LOCAL_CMS_EXPORT_DIRS = ["cms-export", "export", "data/cms"] as const;

/** A source file that looks like a component (a shape we can extract markup-free). */
const COMPONENT_FILE = /\.(tsx|jsx|astro|vue|svelte)$/i;

/** Read a UTF-8 file, or null if absent. */
async function readMaybe(abs: string): Promise<string | null> {
  try {
    return await fs.readFile(abs, "utf8");
  } catch {
    return null;
  }
}

/** Slugify a name for a content/skill path (lowercase, hyphenated, ≤ 48 chars; never empty). */
export function migrateSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "entry"
  );
}

/** Extract the component NAME from a source file (the default export / the file basename). */
function componentName(relPath: string, body: string): string {
  // Prefer an explicit `export default function Name` / `export function Name` / `const Name =`.
  const named =
    /export\s+default\s+function\s+([A-Z][A-Za-z0-9_]*)/.exec(body) ??
    /export\s+function\s+([A-Z][A-Za-z0-9_]*)/.exec(body) ??
    /(?:const|class)\s+([A-Z][A-Za-z0-9_]*)/.exec(body);
  if (named?.[1]) return named[1];
  const base = path.basename(relPath).replace(COMPONENT_FILE, "");
  return base.charAt(0).toUpperCase() + base.slice(1);
}

/**
 * Scan a component source body for its PROPS — the markup-free field surface. We read the conventional
 * prop signals (a destructured `{ a, b }` props arg, a `Props` interface, `props.<field>` accesses).
 * This is a deterministic, creds-free read of the SHAPE, never the JSX (markup is excluded entirely).
 */
export function extractFields(body: string): string[] {
  const fields = new Set<string>();

  // 1) a `interface Props { a: string; b: number }` / `type Props = { … }` block.
  const propsBlock = /(?:interface|type)\s+\w*Props\w*\s*(?:=\s*)?\{([\s\S]*?)\}/.exec(body);
  if (propsBlock?.[1]) {
    for (const m of propsBlock[1].matchAll(/^\s*([A-Za-z_]\w*)\s*[?:]?/gm)) {
      if (m[1]) fields.add(m[1]);
    }
  }

  // 2) a destructured props arg: `function X({ title, items }: …)` / `({ title, items }) =>`.
  const destructured = /\(\s*\{([^}]*)\}\s*(?::|\))/.exec(body);
  if (destructured?.[1]) {
    for (const raw of destructured[1].split(",")) {
      const name = raw.trim().split(/[:=]/)[0]?.trim();
      if (name && /^[A-Za-z_]\w*$/.test(name)) fields.add(name);
    }
  }

  // 3) `props.<field>` accesses (a non-destructured props arg).
  for (const m of body.matchAll(/\bprops\.([A-Za-z_]\w*)/g)) {
    if (m[1]) fields.add(m[1]);
  }

  return [...fields].sort();
}

/** Scan a body for data-access signals: a CMS sdk import, a fetch, a db client, an env reference. */
function dataAccessSignals(body: string): { services: string[]; envRefs: string[] } {
  const services = new Set<string>();
  const envRefs = new Set<string>();

  // Known CMS/data SDK imports → a service the access talks to.
  for (const m of body.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
    const mod = m[1] ?? "";
    if (/contentful|@sanity|sanity|strapi|graphql-request|@apollo|prisma|pg|mysql|mongoose/.test(mod)) {
      services.add(mod.replace(/^@/, "").split("/")[0] ?? mod);
    }
  }
  // a bare fetch to an absolute URL is an http service access (quote, dquote, or backtick string).
  if (/\bfetch\s*\(\s*["'`]https?:\/\//.test(body)) services.add("http");

  // env references carried over — BY NAME only (Principle 9). `process.env.NAME` / `import.meta.env.NAME`.
  for (const m of body.matchAll(/(?:process\.env|import\.meta\.env)\.([A-Z][A-Z0-9_]*)/g)) {
    if (m[1]) envRefs.add(m[1]);
  }

  return { services: [...services].sort(), envRefs: [...envRefs].sort() };
}

/** Recursively list component source files under a root (read-only scan). */
async function scanComponents(root: string, base: string, section?: string): Promise<string[]> {
  const out: string[] = [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const abs = path.join(root, entry.name);
    const rel = path.join(base, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await scanComponents(abs, rel, section)));
    } else if (COMPONENT_FILE.test(entry.name)) {
      const relPosix = rel.replace(/\\/g, "/");
      if (section && !relPosix.includes(section.replace(/^\//, ""))) continue;
      out.push(relPosix);
    }
  }
  return out;
}

/* ───────────────────────── Mutation-endpoint scanner (Edge Case / Out-of-Scope; §24.6) ────────── */

/** The HTTP methods that MUTATE / side-effect (checkout, login, form posts) — surfaced, never converted. */
const MUTATION_METHODS = ["POST", "PUT", "PATCH", "DELETE"] as const;

/** A write/side-effecting endpoint found in the source, surfaced for owner confirmation (never a route). */
export interface MutationEndpoint {
  /** the repo-relative source file the handler lives in (provenance). */
  readonly source: string;
  /** the route the endpoint answers, derived from the file path (e.g. "/api/checkout"). */
  readonly route: string;
  /** the mutating HTTP methods the handler declares (sorted, de-duplicated). */
  readonly methods: readonly string[];
  /** a stable tool slug for the surfaced capability (e.g. "mutation-api-checkout"). */
  readonly toolName: string;
}

/** The API-route roots per framework the mutation scan walks (Next `app` route handlers + `pages/api`). */
const API_ROUTE_DIRS: Record<"next" | "astro" | "default", readonly string[]> = {
  next: ["app", "pages/api", "src/app", "src/pages/api"],
  astro: ["src/pages/api", "src/pages", "pages/api"],
  default: ["app", "pages/api"],
};

/** A server route-handler file the mutation scan reads (never a client component). */
const API_ROUTE_FILE = /\.(ts|js|mjs|tsx|jsx)$/i;
/** A Next `app/**` route-handler is specifically named `route.(ts|js|…)`. */
const APP_ROUTE_HANDLER = /(^|[\\/])route\.(ts|js|mjs|tsx|jsx)$/i;

/**
 * Map an API-handler source path to the route it answers (deterministic, framework-conventional):
 *   - a Next app-router `route.ts` handler → the dir path under `app/` (e.g. `app/api/checkout/route.ts`
 *     answers `/api/checkout`).
 *   - a `pages/api` file → the file path under `pages/` sans extension (`pages/api/login.ts` → `/api/login`).
 * A dynamic `[id]` segment is preserved verbatim. The result always starts with `/`.
 */
function apiRouteFor(rel: string): string {
  const posix = rel.replace(/\\/g, "/");
  let p = posix;
  if (APP_ROUTE_HANDLER.test(posix)) {
    // strip the leading (src/)?app/ prefix and the trailing /route.ext
    p = posix.replace(/^(?:src\/)?app\//, "").replace(/\/route\.[^/]+$/i, "");
  } else {
    // pages/api convention: strip the leading (src/)?pages/ prefix and the extension.
    p = posix.replace(/^(?:src\/)?pages\//, "").replace(/\.[^./]+$/i, "");
    if (p.endsWith("/index")) p = p.slice(0, -"/index".length);
  }
  return "/" + p.replace(/^\/+/, "");
}

/**
 * Detect the MUTATING methods a route-handler body declares (Edge Case / §24.6). Two conventional shapes:
 *   - a Next app-router `route.ts`: an exported `POST`/`PUT`/`PATCH`/`DELETE` function
 *     (`export async function POST` / `export const PUT = …`).
 *   - a `pages/api` handler: a `req.method === 'POST'` / `switch (req.method)` guard inside the default handler.
 * Returns the sorted, de-duplicated set (empty ⇒ not a mutation endpoint — a GET-only reader is ignored).
 */
function mutationMethodsIn(body: string, isAppHandler: boolean): string[] {
  const found = new Set<string>();
  for (const method of MUTATION_METHODS) {
    if (isAppHandler) {
      // exported handler function/const named for the method (Next app-router route handlers).
      const exported = new RegExp(
        `export\\s+(?:async\\s+)?function\\s+${method}\\b|export\\s+(?:const|let|var)\\s+${method}\\s*=`,
      );
      if (exported.test(body)) found.add(method);
    } else {
      // pages/api: a method guard on the request (`req.method === "POST"`, `method === 'POST'`).
      const guard = new RegExp(`\\bmethod\\s*===?\\s*["'\`]${method}["'\`]`, "i");
      const caseGuard = new RegExp(`\\bcase\\s+["'\`]${method}["'\`]`, "i");
      if (guard.test(body) || caseGuard.test(body)) found.add(method);
    }
  }
  return [...found].sort();
}

/** Recursively collect API-route-handler source files under a root (bounded, ignores deps/build output). */
async function collectApiRoutes(root: string, base: string, budget: { left: number }): Promise<string[]> {
  const out: string[] = [];
  if (budget.left <= 0) return out;
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (budget.left <= 0) break;
    if (SOURCE_SCAN_IGNORE.has(entry.name)) continue;
    const abs = path.join(root, entry.name);
    const rel = path.join(base, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await collectApiRoutes(abs, rel, budget)));
    } else if (API_ROUTE_FILE.test(entry.name)) {
      out.push(rel.replace(/\\/g, "/"));
      budget.left -= 1;
    }
  }
  return out;
}

/**
 * Scan the source for WRITE / side-effecting endpoints (checkout, login, form posts) and surface each as
 * a reviewable {@link MutationEndpoint} (Edge Case / Out-of-Scope; spec.md:48/203). These are NEVER
 * reconstructed as renderable routes — they are surfaced so the owner can confirm each as an explicit
 * author-defined tool. Deterministic + creds-free (a bounded local read; sorted output). A file with only
 * GET/reader handlers yields nothing. `section` narrows the scan exactly like the component/route scans.
 */
export async function scanMutationEndpoints(
  cwd: string,
  detectedApp: DetectedApp,
  section?: string,
): Promise<MutationEndpoint[]> {
  const dirs = API_ROUTE_DIRS[detectedApp === "next" ? "next" : detectedApp === "astro" ? "astro" : "default"];
  const budget = { left: 4000 };
  const seen = new Set<string>();
  const out: MutationEndpoint[] = [];
  for (const dir of dirs) {
    for (const rel of await collectApiRoutes(path.join(cwd, dir), dir, budget)) {
      if (seen.has(rel)) continue;
      seen.add(rel);
      if (section && !rel.includes(section.replace(/^\//, ""))) continue;
      const body = await readMaybe(path.join(cwd, rel));
      if (body === null) continue;
      const isAppHandler = APP_ROUTE_HANDLER.test(rel);
      const methods = mutationMethodsIn(body, isAppHandler);
      if (methods.length === 0) continue; // GET-only reader — not a mutation endpoint.
      const route = apiRouteFor(rel);
      out.push({
        source: rel,
        route,
        methods,
        toolName: `mutation-${migrateSlug(route)}`,
      });
    }
  }
  // Deterministic order (by route, then source) so the produced tools list is reproducible.
  out.sort((a, b) => (a.route === b.route ? a.source.localeCompare(b.source) : a.route.localeCompare(b.route)));
  return out;
}

/* ───────────────────────── Route-content extractor (FR-001/FR-003, minimal M1) ───────────────── */

/** The conventional route-source roots per framework Next/Astro scan for page-level content. */
const ROUTE_DIRS: Record<"next" | "astro" | "default", readonly string[]> = {
  next: ["app", "pages", "src/app", "src/pages"],
  astro: ["src/pages", "pages"],
  default: ["app", "pages"],
};

/** A page/route source file the extractor reads content out of (prose verbatim; .tsx/.jsx static text). */
const ROUTE_FILE = /\.(tsx|jsx|mdx|md)$/i;
/** A co-located structured data file the extractor reads into records alongside its route. */
const ROUTE_DATA_FILE = /\.(json|ya?ml)$/i;

/** A page produced by the route-content extractor: a content/*.md fact grounded in a real source file. */
export interface ExtractedRoutePage {
  /** the route the source file maps to via Next conventions (e.g. "/about", "/blog/post"). */
  readonly route: string;
  /** the repo-relative content path the page lands at (content/<route>.md). */
  readonly path: string;
  /** the source file the content came from (provenance). */
  readonly source: string;
  /** the page body markdown (prose verbatim for .md/.mdx; STATIC TEXT ONLY for .tsx/.jsx). */
  readonly body: string;
  /** OPTIONAL frontmatter the page declares (verbatim for .md/.mdx; {title,description} for .tsx/.jsx). */
  readonly frontmatter: Record<string, string>;
  /** co-located structured data records read from sibling *.json / *.yaml files (FR-011 records). */
  readonly data: ReadonlyArray<{ path: string; source: string; record: unknown }>;
}

/**
 * Map a route-source file's repo-relative path to its ROUTE via Next/Astro conventions:
 *   - the leading route-dir segment (app/pages/src/...) is stripped;
 *   - a `(group)` segment is dropped entirely (route groups don't affect the URL);
 *   - a `[slug]` dynamic segment becomes the LITERAL placeholder `:slug` (we never fabricate a value);
 *   - a trailing `index`/`page` filename collapses to its parent dir.
 * Returns a stable, leading-slash route ("/" for the root). Deterministic + filesystem-safe.
 */
export function routeForFile(relPosix: string): string {
  const noExt = relPosix.replace(ROUTE_FILE, "");
  const segs = noExt.split("/").filter(Boolean);
  // Drop the leading route-dir anchor (app | pages | src/app | src/pages → handled segment-by-segment).
  if (segs[0] === "src") segs.shift();
  if (segs[0] === "app" || segs[0] === "pages") segs.shift();
  const mapped: string[] = [];
  for (const seg of segs) {
    if (/^\(.*\)$/.test(seg)) continue; // a (group) segment never affects the URL.
    if (seg === "index" || seg === "page") continue; // index/page collapse to the parent dir.
    // a [slug] / [...rest] dynamic segment → the literal `:name` placeholder (never a fabricated value).
    const dyn = /^\[\.{0,3}([A-Za-z0-9_]+)\]$/.exec(seg);
    mapped.push(dyn?.[1] ? `:${dyn[1]}` : seg);
  }
  return "/" + mapped.join("/");
}

/** A content path for a route under content/ (root → content/index.md; "/a/b" → content/a/b.md). */
function routeToContentPath(route: string): string {
  const segs = route.split("/").filter(Boolean).map((s) => migrateSlug(s.replace(/^:/, "")));
  if (segs.length === 0) return "content/index.md";
  return `content/${segs.join("/")}.md`;
}

/** Split a leading `---\n…\n---` YAML-ish frontmatter block off a markdown body. Verbatim, no parse. */
function splitFrontmatter(raw: string): { frontmatter: Record<string, string>; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(raw);
  if (!m) return { frontmatter: {}, body: raw.trim() };
  const fm: Record<string, string> = {};
  for (const line of (m[1] ?? "").split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line.trim());
    if (kv?.[1]) fm[kv[1]] = (kv[2] ?? "").replace(/^["']|["']$/g, "").trim();
  }
  return { frontmatter: fm, body: (m[2] ?? "").trim() };
}

/**
 * Extract STATIC TEXT ONLY from a .tsx/.jsx page source (FR-003, markup discarded): JSX TEXT NODES,
 * string-literal props the conventional content props carry (`title=`, `description=`, `heading=`,
 * `subtitle=`, `label=`), and an exported `metadata = { title, description }` object. Markup tags and
 * `{expression}` interpolations are dropped — we NEVER fabricate content, only ground in real on-disk
 * literal text. Returns the assembled prose body + the metadata frontmatter.
 */
function extractStaticText(body: string): { frontmatter: Record<string, string>; text: string } {
  const frontmatter: Record<string, string> = {};

  // exported metadata = { title: "...", description: "..." } (Next App Router convention).
  const meta = /export\s+const\s+metadata\s*(?::[^=]+)?=\s*\{([\s\S]*?)\}/.exec(body);
  if (meta?.[1]) {
    for (const key of ["title", "description"]) {
      const v = new RegExp(`${key}\\s*:\\s*["'\\\`]([^"'\\\`]+)["'\\\`]`).exec(meta[1]);
      if (v?.[1]) frontmatter[key] = v[1].trim();
    }
  }

  // string-literal content props anywhere in the markup (title="..." etc.) — static, never expressions.
  const propParts: string[] = [];
  for (const m of body.matchAll(/\b(title|description|heading|subtitle|label)\s*=\s*["'`]([^"'`]+)["'`]/g)) {
    if (m[1] && m[2]) {
      if ((m[1] === "title" || m[1] === "description") && frontmatter[m[1]] === undefined) {
        frontmatter[m[1]] = m[2].trim();
      } else {
        propParts.push(m[2].trim());
      }
    }
  }

  // JSX TEXT NODES: literal text runs that sit between markup/expression boundaries — they OPEN after a
  // `>` (tag close) or `}` (expression close) and CLOSE at the next `<` (tag open) or `{` (expression
  // open). This discards every tag AND every `{expression}` while preserving the literal prose on EITHER
  // side of an inline `{expr}` (e.g. `Founded {year}.` keeps "Founded" + "."). We only look inside the
  // rendered region (after the first `return (` / `return <`) to avoid imports/types/metadata.
  const textParts: string[] = [];
  const retIdx = body.search(/return\s*[(<]/);
  const region = retIdx >= 0 ? body.slice(retIdx) : body;
  for (const m of region.matchAll(/[>}]([^<>{}]+)[<{]/g)) {
    const t = (m[1] ?? "").replace(/\s+/g, " ").trim();
    if (t.length > 0 && !/^[\s.,;:|/\\-]+$/.test(t)) textParts.push(t);
  }

  const text = [...propParts, ...textParts].filter(Boolean).join("\n\n").trim();
  return { frontmatter, text };
}

/** Parse a co-located structured data file (JSON or minimal YAML-via-json) into a record, or null. */
function parseDataRecord(name: string, raw: string): unknown | null {
  try {
    if (/\.json$/i.test(name)) return JSON.parse(raw);
    // .yaml/.yml — parse leniently; the YAML lib accepts JSON too. Defer import to avoid a hot dep here.
  } catch {
    return null;
  }
  // Minimal YAML: `key: value` lines into a flat record (deeper YAML stays a TODO(M2), never fabricated).
  const rec: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line.trim());
    if (kv?.[1] && (kv[2] ?? "").length > 0) rec[kv[1]] = (kv[2] ?? "").replace(/^["']|["']$/g, "").trim();
  }
  return Object.keys(rec).length > 0 ? rec : null;
}

/**
 * MINIMAL Next/Astro route-content extractor (FR-001/FR-003). Walks the conventional route roots
 * (app/** + pages/**) for page-level `page.{tsx,jsx,mdx,md}` / `*.{mdx,md}` sources, maps each to a
 * route via Next conventions ({@link routeForFile}), and grounds a `content/<route>.md` FACT in the
 * REAL on-disk text:
 *   - `.md`/`.mdx` → prose + frontmatter copied VERBATIM (it is already content);
 *   - `.tsx`/`.jsx` → STATIC TEXT ONLY (JSX text nodes + string-literal content props + exported
 *     `metadata`), markup + expressions discarded (FR-003 "schemas only, no markup");
 *   - co-located `*.json`/`*.yaml` data files are read into structured records (FR-011).
 * Deeper dynamic/data-fetch extraction is a `TODO(M2)` — we NEVER fabricate, only ground in real text.
 * READS only (from `cwd`, the source); pure — the caller lowers the pages to ProjectedFiles in `out`.
 */
export async function extractRouteContent(
  cwd: string,
  detectedApp: DetectedApp,
  section?: string,
): Promise<ExtractedRoutePage[]> {
  const roots =
    ROUTE_DIRS[detectedApp === "next" ? "next" : detectedApp === "astro" ? "astro" : "default"];
  const pages: ExtractedRoutePage[] = [];
  const seenRoute = new Set<string>();

  // Gather all candidate route source files + the co-located data files, by root.
  for (const root of roots) {
    const sources = await scanRouteSources(path.join(cwd, root), root, section);
    for (const relPosix of sources.routes) {
      const raw = await readMaybe(path.join(cwd, relPosix));
      if (raw === null) continue;
      const route = routeForFile(relPosix);
      if (seenRoute.has(route)) continue; // first source wins per route (deterministic).
      seenRoute.add(route);

      let frontmatter: Record<string, string>;
      let bodyText: string;
      if (/\.(md|mdx)$/i.test(relPosix)) {
        const split = splitFrontmatter(raw); // prose copied verbatim (it is already content).
        frontmatter = split.frontmatter;
        bodyText = split.body;
      } else {
        const ex = extractStaticText(raw); // .tsx/.jsx → static text only, markup discarded.
        frontmatter = ex.frontmatter;
        bodyText = ex.text;
      }
      // Skip a code page that yielded no real static text (nothing to ground — never fabricate).
      if (bodyText.trim() === "" && Object.keys(frontmatter).length === 0) continue;

      // co-located data files that sit in the SAME dir as this page source.
      const dirPosix = relPosix.slice(0, relPosix.lastIndexOf("/"));
      const data: Array<{ path: string; source: string; record: unknown }> = [];
      for (const dataRel of sources.data) {
        if (dataRel.slice(0, dataRel.lastIndexOf("/")) !== dirPosix) continue;
        const dRaw = await readMaybe(path.join(cwd, dataRel));
        if (dRaw === null) continue;
        const record = parseDataRecord(dataRel, dRaw);
        if (record !== null) data.push({ path: dataRel, source: dataRel, record });
      }

      pages.push({ route, path: routeToContentPath(route), source: relPosix, body: bodyText, frontmatter, data });
    }
  }
  pages.sort((a, b) => a.route.localeCompare(b.route));
  return pages;
}

/** Recursively collect route source files + co-located data files under a route root (read-only). */
async function scanRouteSources(
  root: string,
  base: string,
  section?: string,
): Promise<{ routes: string[]; data: string[] }> {
  const routes: string[] = [];
  const data: string[] = [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return { routes, data };
  }
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const abs = path.join(root, entry.name);
    const relPosix = path.join(base, entry.name).replace(/\\/g, "/");
    if (entry.isDirectory()) {
      const sub = await scanRouteSources(abs, relPosix, section);
      routes.push(...sub.routes);
      data.push(...sub.data);
    } else if (ROUTE_FILE.test(entry.name)) {
      if (section && !relPosix.includes(section.replace(/^\//, ""))) continue;
      routes.push(relPosix);
    } else if (ROUTE_DATA_FILE.test(entry.name)) {
      data.push(relPosix);
    }
  }
  return { routes, data };
}

/** Render an extracted route page as a content/*.md fact with {route,source,provenance} frontmatter. */
function routePageToMarkdown(page: ExtractedRoutePage): string {
  const lines: string[] = ["---", `route: ${page.route}`, `source: ${page.source}`, "provenance: migration"];
  for (const [k, v] of Object.entries(page.frontmatter)) {
    if (k === "route" || k === "source" || k === "provenance") continue;
    lines.push(`${k}: ${v}`);
  }
  lines.push("---", "");
  if (page.body.trim() !== "") lines.push(page.body.trim());
  return lines.join("\n") + "\n";
}

/** ONE generate() through the resolved provider → the lowered markdown text (or "" if the plan was empty). */
async function distillText(
  agent: AgentProvider,
  intent: Record<string, unknown>,
): Promise<string> {
  // The Output is a typed plan; we lower it to markdown guidance. The model decides the WORDS; we keep
  // it facts-only (the offline provider when creds-free — deterministic, no network).
  const out: Output = await agent.generate(
    { intent },
    { providerOptions: { outputSchema: MIGRATE_OUTPUT_SCHEMA } },
  );
  return planText(out).trim();
}

/**
 * Distill the data-access skill PAIR (FR-005): a "query this source" guidance body + an "understand
 * the schema" guidance body. Each is prose, NEVER executable code (the migration asserts no fenced
 * query block survives). When the offline plan is empty a deterministic facts-only fallback is used so
 * BOTH bodies are always non-empty and creds-free.
 */
async function distillSkillPair(
  agent: AgentProvider,
  componentNm: string,
  services: readonly string[],
  fields: readonly string[],
  origin: string,
): Promise<{ body: string; schemaBody: string }> {
  const src = services.join(", ") || "the data repo";
  // 1) the QUERY skill — how to ask the source for what this surface needs.
  const queryText = await distillText(agent, {
    verb: "migrate-extract-skill",
    text:
      `Write guidance (prose, not code) for how the "${componentNm}" surface (from ${origin}) ` +
      `reads its data from ${src}. Describe the query intent, not the implementation.`,
    component: componentNm,
    services,
  });
  const body =
    queryText !== ""
      ? queryText
      : `Guidance for querying the ${componentNm} data (origin: ${origin}). Describes the query ` +
        `intent for ${src} — guidance, never executable code.`;

  // 2) the SCHEMA skill — how to UNDERSTAND the shape the source exposes (the fields), prose only.
  const schemaText = await distillText(agent, {
    verb: "migrate-extract-schema-skill",
    text:
      `Write guidance (prose, not code) for understanding the SCHEMA the "${componentNm}" surface ` +
      `consumes from ${src}: the fields ${fields.length > 0 ? fields.join(", ") : "(none detected)"} ` +
      `and what each represents. Describe the shape, not the query.`,
    component: componentNm,
    services,
    fields,
  });
  const schemaBody =
    schemaText !== ""
      ? schemaText
      : `Schema guidance for the ${componentNm} data (origin: ${origin}). The shape exposes the ` +
        `fields: ${fields.length > 0 ? fields.join(", ") : "(none detected)"} — understand these ` +
        `before querying ${src}. Guidance, never executable code.`;

  return { body, schemaBody };
}

/** Collect the readable text from a model Output's plan (mirrors projection's planToText read). */
function planText(output: Output): string {
  try {
    const payload = unwrap(output);
    const parts: string[] = [];
    const walk = (node: unknown): void => {
      if (node === null || typeof node !== "object") return;
      const props = (node as { props?: unknown }).props;
      if (props && typeof props === "object") {
        for (const key of ["text", "content", "markdown", "value", "body", "title"]) {
          const v = (props as Record<string, unknown>)[key];
          if (typeof v === "string" && v.trim() !== "") parts.push(v);
        }
      }
      for (const child of (node as { children?: unknown[] }).children ?? []) walk(child);
    };
    walk((payload as { plan?: unknown }).plan);
    return parts.join("\n\n").trim();
  } catch {
    return "";
  }
}

/** Read a frontmatter+body record from an imported CMS entry's fields → a content markdown file. */
function recordToMarkdown(fields: Record<string, unknown>, provenance: { cms: string; entryId: string }): string {
  const lines: string[] = ["---"];
  lines.push(`cms: ${provenance.cms}`);
  lines.push(`entryId: ${provenance.entryId}`);
  for (const [k, v] of Object.entries(fields)) {
    if (k === "body" || k === "content") continue;
    lines.push(`${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
  }
  lines.push("---", "");
  const body = fields["body"] ?? fields["content"];
  if (typeof body === "string") lines.push(body);
  return lines.join("\n") + "\n";
}

/** Where pulled media lands in the repo (FR-012). */
const MEDIA_DIR = "content/media";

/** A field value that looks like a media URL/ref (an image/asset URL or a local file path). */
const MEDIA_URL = /^(https?:\/\/|file:\/\/|\.?\/)[^\s]+\.(png|jpe?g|gif|webp|svg|avif|mp4|webm|pdf)$/i;

/**
 * Pull ONE media asset into the repo (FR-012). LOCAL refs (`file://` + on-disk export paths) are read
 * straight off disk (creds-free); a remote `http(s)://` URL is fetched ONLY through an injected
 * {@link MediaFetcher} (the env-gated leg) — with no fetcher a remote URL is left as-is (returns null).
 * Returns the {@link ImportedMedia} record + the bytes to write, or null when nothing could be pulled.
 */
async function pullMedia(
  cwd: string,
  url: string,
  fetcher: MediaFetcher | undefined,
): Promise<{ media: ImportedMedia; file: ProjectedFile } | null> {
  const base = migrateSlug(url.split(/[?#]/)[0]!.split("/").pop()!.replace(/\.[^.]+$/, "")) +
    "." + (url.split(/[?#]/)[0]!.split(".").pop() ?? "bin").toLowerCase();
  const repoPath = `${MEDIA_DIR}/${base}`;

  let bytes: Uint8Array | null = null;
  let via: "local" | "remote" = "local";
  if (/^https?:\/\//i.test(url)) {
    if (!fetcher) return null; // remote without a fetcher → the env-gated leg is off; leave the ref.
    bytes = await fetcher.fetch(url);
    via = "remote";
    if (bytes === null) return null;
  } else {
    // LOCAL: a file:// URL or a repo-relative/absolute path → read the bytes off disk (creds-free).
    const local = url.startsWith("file://") ? fileUrlToPath(url) : path.resolve(cwd, url);
    try {
      bytes = new Uint8Array(await fs.readFile(local));
    } catch {
      return null; // a dangling local ref → skip (the migration proceeds).
    }
  }
  return {
    media: { source: url, path: repoPath, via },
    file: { path: repoPath, text: bytesToBinaryText(bytes), append: false },
  };
}

/** Convert a `file://` URL to a filesystem path (cross-platform, minimal). */
function fileUrlToPath(url: string): string {
  let p = url.replace(/^file:\/\//, "");
  // A Windows drive URL is `file:///C:/...` → strip the leading slash before the drive letter.
  if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
  return decodeURIComponent(p);
}

/** Marker so the git provider writes media bytes verbatim (a ProjectedFile carries text by contract). */
function bytesToBinaryText(bytes: Uint8Array): string {
  // The git data-plane writes UTF-8; media is committed as a base64 data payload the repo can decode.
  // (Keeping ProjectedFile a text contract; binary assets are stored base64-encoded + flagged.)
  return Buffer.from(bytes).toString("base64");
}

/**
 * Rewrite an entry's FIELDS for import (FR-012): (a) any field value that REFERENCES another imported
 * entry (by id or slug) becomes a `[[content/<slug>]]` cross-link; (b) any media URL is pulled into the
 * repo and the field is rewritten to the local repo path. Returns the rewritten fields + the media
 * pulled. `index` maps an entry id OR slug → the target slug; `self` is the current entry's slug (so a
 * self-reference is not rewritten). Pure except for the media pull (which writes to `mediaOut`).
 */
async function rewriteFields(
  cwd: string,
  fields: Record<string, unknown>,
  index: Map<string, string>,
  self: string,
  fetcher: MediaFetcher | undefined,
  mediaOut: { media: ImportedMedia[]; files: ProjectedFile[]; seen: Set<string> },
): Promise<Record<string, unknown>> {
  const rewriteValue = async (v: unknown): Promise<unknown> => {
    if (typeof v === "string") {
      // media URL → pull into the repo, rewrite to the local path.
      if (MEDIA_URL.test(v.trim())) {
        const key = v.trim();
        if (!mediaOut.seen.has(key)) {
          const pulled = await pullMedia(cwd, key, fetcher);
          if (pulled) {
            mediaOut.seen.add(key);
            mediaOut.media.push(pulled.media);
            mediaOut.files.push(pulled.file);
            return pulled.media.path;
          }
        } else {
          const existing = mediaOut.media.find((m) => m.source === key);
          if (existing) return existing.path;
        }
        return v;
      }
      // entry reference → a `[[content/<slug>]]` cross-link (FR-012), but never a self-reference.
      const target = index.get(v) ?? index.get(migrateSlug(v));
      if (target && target !== self) return `[[content/${target}]]`;
      return v;
    }
    if (Array.isArray(v)) return Promise.all(v.map(rewriteValue));
    return v;
  };

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = await rewriteValue(v);
  }
  return out;
}

/** Walk the conventional local CMS export dirs for entries (the creds-free import; no network). */
async function readLocalCmsExport(
  cwd: string,
): Promise<ReadonlyArray<{ id: string; slug: string; fields: Record<string, unknown>; cms: string }>> {
  const out: Array<{ id: string; slug: string; fields: Record<string, unknown>; cms: string }> = [];
  for (const dir of LOCAL_CMS_EXPORT_DIRS) {
    const root = path.join(cwd, dir);
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !/\.json$/i.test(entry.name)) continue;
      const raw = await readMaybe(path.join(root, entry.name));
      if (raw === null) continue;
      try {
        const parsed = JSON.parse(raw) as unknown;
        const records = Array.isArray(parsed) ? parsed : [parsed];
        for (const rec of records) {
          if (rec === null || typeof rec !== "object") continue;
          const r = rec as Record<string, unknown>;
          const id = String(r["id"] ?? r["_id"] ?? entry.name.replace(/\.json$/i, ""));
          const slug = migrateSlug(String(r["slug"] ?? r["title"] ?? id));
          out.push({ id, slug, fields: r, cms: dir });
        }
      } catch {
        /* skip an unreadable export file. */
      }
    }
  }
  return out;
}

/**
 * Candidate npm package names a CMS "kind" may be declared under (FR-014 dep retirement). The kind
 * itself is always tried first (e.g. `contentful`), then the conventional client packages. The FIRST
 * candidate present in the manifest is the one removed.
 */
const CMS_DEP_CANDIDATES: Record<string, readonly string[]> = {
  contentful: ["contentful", "contentful-management"],
  sanity: ["@sanity/client", "sanity"],
  strapi: ["@strapi/strapi", "strapi-sdk-js"],
  hygraph: ["@hygraph/management-sdk", "graphcms"],
  graphcms: ["graphcms"],
  wordpress: ["@wordpress/api-fetch", "wpapi"],
  prismic: ["@prismicio/client", "prismic-javascript"],
  storyblok: ["storyblok-js-client", "@storyblok/js"],
};

/** Resolve the npm package candidates for a CMS kind (the kind name first, then known client pkgs). */
function depCandidatesFor(kind: string): string[] {
  const known = CMS_DEP_CANDIDATES[kind.toLowerCase()] ?? [];
  // Dedupe while keeping the kind itself as the first-tried candidate.
  return [...new Set([kind, ...known])];
}

/**
 * SAFE-RETIRE DENYLIST: framework/runtime/build packages that MUST NEVER be removed from a manifest,
 * even when the owner passes `--import <name>` naming one of them. The original bug was `--import next`
 * deleting the source app's `next` dependency (and `retireCmsDeps` had NO allowlist, so any kind dropped
 * its same-named dep). A "kind" that resolves to a denylisted package is refused — a framework dep can
 * NEVER be stripped. Compared case-insensitively against the candidate package name.
 */
const RETIRE_DENYLIST = new Set<string>([
  "next",
  "astro",
  "react",
  "react-dom",
  "vite",
  "nitropack",
  "typescript",
]);

/**
 * SAFE-RETIRE ALLOWLIST: the npm packages a retirement is ALLOWED to remove — every conventional CMS
 * client package (the union of {@link CMS_DEP_CANDIDATES}). A removal is gated behind this allowlist AND
 * the {@link RETIRE_DENYLIST}: only a known-CMS package that is NOT denylisted may be dropped. This makes
 * `retireCmsDeps` safe even in-place: a non-CMS dep (or a framework dep) is never a removal candidate.
 */
const RETIRE_ALLOWLIST = new Set<string>(
  Object.values(CMS_DEP_CANDIDATES).flat().map((p) => p.toLowerCase()),
);

/** A package may be retired iff it is a known CMS client AND not on the framework denylist. */
function maySafelyRetire(pkg: string): boolean {
  const lower = pkg.toLowerCase();
  return RETIRE_ALLOWLIST.has(lower) && !RETIRE_DENYLIST.has(lower);
}

/**
 * RETIRE (FR-014): drop each retired CMS's package from the repo's package.json. For every retired
 * kind, the first candidate package present in `dependencies`/`devDependencies` is removed (a reviewable
 * edit). Returns the removals + the rewritten manifest TEXT (so it commits in the same diff) — or
 * `updatedPackageJson: null` when nothing changed (no package.json, or no retired dep was declared).
 * Never throws on a missing/garbled manifest (best-effort, the migration proceeds regardless).
 */
async function retireCmsDeps(
  cwd: string,
  retiredKinds: readonly string[],
): Promise<{ removedDeps: RemovedDep[]; updatedPackageJson: string | null }> {
  const removedDeps: RemovedDep[] = [];
  if (retiredKinds.length === 0) return { removedDeps, updatedPackageJson: null };
  const raw = await readMaybe(path.join(cwd, "package.json"));
  if (raw === null) return { removedDeps, updatedPackageJson: null };

  let pkg: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed === null || typeof parsed !== "object") return { removedDeps, updatedPackageJson: null };
    pkg = parsed as Record<string, unknown>;
  } catch {
    return { removedDeps, updatedPackageJson: null };
  }

  const sections = ["dependencies", "devDependencies"] as const;
  let changed = false;
  for (const kind of retiredKinds) {
    for (const candidate of depCandidatesFor(kind)) {
      // SAFE-RETIRE GUARD: only a known-CMS client package that is NOT on the framework denylist may be
      // dropped. A framework dep (next/astro/react/…) named via `--import` can NEVER be stripped — the
      // root-cause fix for `--import next` deleting the source's `next`. A non-CMS candidate is skipped.
      if (!maySafelyRetire(candidate)) continue;
      let removedThisKind = false;
      for (const section of sections) {
        const block = pkg[section];
        if (block !== null && typeof block === "object" && candidate in (block as Record<string, unknown>)) {
          delete (block as Record<string, unknown>)[candidate];
          removedDeps.push({ kind, pkg: candidate, from: section });
          changed = true;
          removedThisKind = true;
        }
      }
      // One package per kind: stop at the first candidate that was actually declared.
      if (removedThisKind) break;
    }
  }
  if (!changed) return { removedDeps, updatedPackageJson: null };
  // Preserve trailing newline convention; serialize with 2-space indent (the npm default).
  const text = JSON.stringify(pkg, null, 2) + (raw.endsWith("\n") ? "\n" : "");
  await fs.writeFile(path.join(cwd, "package.json"), text, "utf8");
  return { removedDeps, updatedPackageJson: text };
}

/** The conventional dotenv files the old app received its env from (NAMES carried over, FR-007). */
const DOTENV_FILES = [".env", ".env.local", ".env.production", ".env.development"] as const;

/** A `KEY` line in a dotenv file: an identifier, optionally `export`-prefixed, before the `=`. */
const DOTENV_KEY = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/;

/**
 * Read the NAMES of every env var the old app declared in its dotenv files (FR-007) — NAMES ONLY, the
 * value after `=` is NEVER read or carried (Principle 9). Comment (`#`) and blank lines are skipped.
 * Returns the deduped, sorted set across all conventional dotenv files present in the repo. A repo
 * with no dotenv files yields `[]` (only the component-referenced names are then carried).
 */
async function readCarriedEnvNames(cwd: string): Promise<string[]> {
  const names = new Set<string>();
  for (const file of DOTENV_FILES) {
    const raw = await readMaybe(path.join(cwd, file));
    if (raw === null) continue;
    for (const line of raw.split(/\r?\n/)) {
      if (line.trim() === "" || line.trim().startsWith("#")) continue;
      const m = DOTENV_KEY.exec(line);
      if (m?.[1]) names.add(m[1]); // the KEY only — the value is intentionally dropped (Principle 9).
    }
  }
  return [...names].sort();
}

/**
 * SCAFFOLD a skeleton `ever.yml` + `.ever/` when migrating a BARE detected-app dir (FR-002).
 *
 * A real Next/Astro repo has no Ever Zero anchor, so the produced facts (content/skills/tools) have nowhere
 * to attach. This writes the minimal DECLARATIVE config — a framework note + the kit token + an empty
 * `plugins:` — and creates the `.ever/` dir, so the migration's facts land in a real Ever Zero repo. It is
 * a no-op (returns false) when the dir is ALREADY an Ever Zero repo: both `ever.yml` AND `.ever/` present.
 *
 * The scaffold is config, NOT code — `appCodeLines: 0` still holds (the skeleton declares the
 * framework provenance + kit selection; it never writes application source). The kit token mirrors the
 * `kit-html` default so a freshly-migrated repo can render. Idempotent: an existing `ever.yml` is read
 * and only the absent keys are filled (the owner's edits are preserved — a minimal reviewable diff).
 *
 * @returns true iff a skeleton was newly scaffolded (the dir was a bare detected-app).
 */
async function scaffoldEverRepo(cwd: string, detectedApp: DetectedApp): Promise<boolean> {
  const hasYml = (await readMaybe(path.join(cwd, "ever.yml"))) !== null;
  let hasEverDir = false;
  try {
    const st = await fs.stat(path.join(cwd, ".ever"));
    hasEverDir = st.isDirectory();
  } catch {
    hasEverDir = false;
  }
  // Already an Ever Zero repo (both anchors present) → nothing to scaffold (the facts already have a home).
  if (hasYml && hasEverDir) return false;

  // Always ensure the `.ever/` dir exists (the facts-only commit gate writes under it).
  await fs.mkdir(path.join(cwd, ".ever"), { recursive: true });

  // Read any pre-existing ever.yml (idempotent), then fill only the keys the skeleton declares.
  const existing: EverYml = await readEverYml(cwd);
  let doc: EverYml = { ...existing };
  // Record the framework provenance the migration detected (declarative; never code).
  if (doc["migratedFrom"] === undefined && detectedApp !== null) doc["migratedFrom"] = detectedApp;
  // Declare the default kit so the migrated repo can render (mirrors the kit-html default token).
  if (doc["kit"] === undefined) doc["kit"] = { name: "html", version: "v01" };
  // Ensure a plugins: list exists (idempotent set semantics via the shared builder).
  doc = withPlugin(doc, "@ever-zero/kit-html");

  await writeEverYml(cwd, doc);
  return true;
}

/**
 * The facts produced by ONE extract pass — deterministic given the same repo + offline provider, so a
 * re-check yields the IDENTICAL set (the migration loop converges). Used by the iterate→re-check loop.
 */
interface ExtractPass {
  schemas: ExtractedSchema[];
  skills: ExtractedSkill[];
  tools: ExtractedTool[];
  content: ImportedContentFile[];
  media: ImportedMedia[];
  files: ProjectedFile[];
  routes: string[];
  /** the pages the Next/Astro route-content extractor grounded from real on-disk source text (FR-003). */
  routePages: ExtractedRoutePage[];
  /** the CMS-content-model ↔ component-schema reconciliation (FR-013). */
  reconciliation: SchemaReconciliation;
}

/**
 * A broader source-file matcher for CMS-client env-name recovery: it ADDS plain `.js`/`.ts`/`.mjs`/
 * `.cjs` (which the component matcher {@link COMPONENT_FILE} deliberately excludes) to the component
 * extensions, so a `.js`/`.ts` CMS client is scanned for the `process.env.*` names it references.
 */
const CMS_CLIENT_FILE = /\.(tsx|jsx|ts|js|mjs|cjs|astro|vue|svelte)$/i;

/**
 * The roots a CMS client commonly lives in beyond the framework component dirs (which {@link
 * COMPONENT_DIRS} covers). `src` is scanned recursively so `src/lib`, `src/services`, etc. are included.
 */
const CMS_CLIENT_DIRS = ["lib", "utils", "services", "components", "app", "pages", "src"] as const;

/** Dirs the CMS-client source scan never descends into (deps + build output — noise, not app source). */
const SOURCE_SCAN_IGNORE = new Set<string>([
  "node_modules", ".git", ".next", "dist", "build", "out", "coverage", "ever.output", ".ever-build",
]);

/** Recursively collect absolute paths of {@link CMS_CLIENT_FILE} source files under a root (bounded). */
async function collectClientSources(root: string, budget: { left: number }): Promise<string[]> {
  const out: string[] = [];
  if (budget.left <= 0) return out;
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (budget.left <= 0) break;
    if (SOURCE_SCAN_IGNORE.has(entry.name)) continue;
    const abs = path.join(root, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await collectClientSources(abs, budget)));
    } else if (CMS_CLIENT_FILE.test(entry.name)) {
      out.push(abs);
      budget.left -= 1;
    }
  }
  return out;
}

/**
 * Recover the env-var NAMES a retained CMS client references DIRECTLY FROM SOURCE (Principle 9 — names
 * only, never a value), covering the realistic Next/Astro shapes the component scan misses: a plain
 * `.js`/`.ts` client ({@link COMPONENT_FILE} excludes those extensions) OR a client under `lib/`/`utils/`/
 * `services/` ({@link COMPONENT_DIRS} excludes those dirs). Scans the broader {@link CMS_CLIENT_FILE} set
 * under {@link CMS_CLIENT_DIRS}, and keeps `process.env.*`/`import.meta.env.*` names ONLY from a file that
 * IMPORTS or MENTIONS this CMS kind — so an unrelated file's env refs never leak in. Bounded (a file
 * budget) + deterministic (sorted, de-duplicated).
 */
async function libEnvRefsForKind(cwd: string, kind: string): Promise<string[]> {
  const kindLower = kind.toLowerCase();
  const names = new Set<string>();
  const budget = { left: 4000 }; // hard cap on files scanned (deterministic; avoids pathological repos).
  for (const root of CMS_CLIENT_DIRS) {
    for (const abs of await collectClientSources(path.join(cwd, root), budget)) {
      const body = await readMaybe(abs);
      if (body === null) continue;
      // Only a file that talks to THIS CMS (imports/mentions the kind) contributes its env names.
      if (!body.toLowerCase().includes(kindLower)) continue;
      for (const ref of dataAccessSignals(body).envRefs) names.add(ref);
    }
  }
  return [...names].sort();
}

/**
 * Discover the env-var names a retained CMS references, BY NAME ONLY (Principle 9 — never a literal
 * value). Unions three creds-free sources: (a) the env refs already scanned OUT of the components (a tool
 * that talks to this CMS carries its `process.env.*` names), (b) the carried dotenv KEYS whose name
 * matches the CMS kind's conventional uppercase prefix (e.g. `contentful` → `CONTENTFUL_SPACE_ID`,
 * `CONTENTFUL_ACCESS_TOKEN`), and (c) env names referenced directly in a CMS CLIENT source file the
 * component scan misses — a plain `.js`/`.ts` client or one under `lib/`/`utils/`/`services/` ({@link
 * libEnvRefsForKind}). Deterministic (sorted, de-duplicated). Returns `[]` when no name matches — the
 * retained tool is still declared, just with `(none)` env refs.
 */
async function retainedCmsEnvRefs(
  cwd: string,
  kind: string,
  scannedTools: readonly ExtractedTool[],
): Promise<string[]> {
  const prefix = kind.replace(/[^A-Za-z0-9]+/g, "_").toUpperCase();
  const names = new Set<string>();
  // (a) env refs the component scan already tied to a tool whose service names this CMS kind.
  for (const t of scannedTools) {
    if (t.service.toLowerCase().includes(kind.toLowerCase())) {
      for (const ref of t.envRefs) names.add(ref);
    }
  }
  // (b) carried dotenv KEYS matching the CMS kind's conventional prefix (name-only — value dropped).
  for (const name of await readCarriedEnvNames(cwd)) {
    if (name.startsWith(`${prefix}_`) || name === prefix) names.add(name);
  }
  // (c) env NAMES referenced directly in a CMS CLIENT source file the component scan misses — a plain
  // `.js`/`.ts` client, or a client under lib/utils/services (Principle 9, name-only). Closes the gap
  // where a realistic Next shape (runtime-injected secrets, no committed .env, client in `lib/`) lost
  // ALL env refs and the retained-cms tool collapsed to `(none)`.
  for (const ref of await libEnvRefsForKind(cwd, kind)) names.add(ref);
  return [...names].sort();
}

/** Run ONE deterministic extract → import → map pass over the local repo (the offline model for skills). */
async function runExtractPass(opts: MigrateOptions): Promise<ExtractPass> {
  const { cwd, agent, section } = opts;
  const dirs =
    opts.componentDirs ??
    COMPONENT_DIRS[opts.detectedApp === "next" ? "next" : opts.detectedApp === "astro" ? "astro" : "default"];

  // EXTRACT: scan the component shapes (markup-free) + their data-access signals.
  const schemas: ExtractedSchema[] = [];
  const skills: ExtractedSkill[] = [];
  const tools: ExtractedTool[] = [];
  const seenSkill = new Set<string>();
  const seenTool = new Set<string>();

  const componentFiles: string[] = [];
  for (const dir of dirs) {
    componentFiles.push(...(await scanComponents(path.join(cwd, dir), dir, section)));
  }
  componentFiles.sort();

  for (const rel of componentFiles) {
    const body = await readMaybe(path.join(cwd, rel));
    if (body === null) continue;
    const name = componentName(rel, body);
    const fields = extractFields(body);
    schemas.push({ name, origin: rel, fields, containsMarkup: false });

    const { services, envRefs } = dataAccessSignals(body);
    if (services.length > 0) {
      const slug = migrateSlug(name);
      if (!seenSkill.has(slug)) {
        seenSkill.add(slug);
        // FR-005: the PAIR — a "query this source" skill + an "understand the schema" skill.
        const pair = await distillSkillPair(agent, name, services, fields, rel);
        skills.push({ slug, body: pair.body, schemaBody: pair.schemaBody });
      }
      // each external service access becomes a capability declaration (never reused code).
      for (const service of services) {
        const toolName = `${migrateSlug(name)}-${migrateSlug(service)}`;
        if (seenTool.has(toolName)) continue;
        seenTool.add(toolName);
        tools.push({
          name: toolName,
          service,
          envRefs,
          origin: "third-party-service",
          reusesOldCode: false,
        });
      }
    }
  }

  // IMPORT (FR-012): COLLECT every entry first (local export + non-retained LIVE sources), so cross-
  // references between entries can be rewritten to `[[content/<slug>]]` and media can be pulled. A
  // retained CMS is declared as a tool, not imported (FR-015).
  interface RawEntry { id: string; slug: string; fields: Record<string, unknown>; cms: string }
  const raw: RawEntry[] = [];
  for (const rec of await readLocalCmsExport(cwd)) {
    raw.push({ id: rec.id, slug: rec.slug, fields: rec.fields, cms: rec.cms });
  }
  for (const source of opts.sources ?? []) {
    if ((opts.retains ?? []).includes(source.kind)) {
      const toolName = `cms-${migrateSlug(source.kind)}`;
      if (!seenTool.has(toolName)) {
        seenTool.add(toolName);
        tools.push({
          name: toolName,
          service: source.kind,
          envRefs: await retainedCmsEnvRefs(cwd, source.kind, tools),
          origin: "retained-cms",
          reusesOldCode: false,
        });
      }
      continue;
    }
    for (const e of await source.entries()) {
      raw.push({ id: e.id, slug: migrateSlug(e.slug), fields: e.fields, cms: source.kind });
    }
  }

  // RETAIN-AS-TOOL, creds-free (FR-015): `--retain <cms>` records the retain DECISION even with NO live
  // `CmsSource` injected (the offline/creds-free path — `opts.sources` is empty). The decision alone must
  // still MATERIALIZE a capability declaration so the retained live CMS is a real, reviewable tool in
  // `.ever/tools.md` (not an orphaned decision). For each retained kind not already covered by a matching
  // live source above, synthesize a `retained-cms` tool that references the CMS's env vars BY NAME only
  // (Principle 9), discovered from the carried dotenv + the scanned components — never a literal value.
  for (const kind of opts.retains ?? []) {
    const toolName = `cms-${migrateSlug(kind)}`;
    if (seenTool.has(toolName)) continue;
    seenTool.add(toolName);
    tools.push({
      name: toolName,
      service: kind,
      envRefs: await retainedCmsEnvRefs(cwd, kind, tools),
      origin: "retained-cms",
      reusesOldCode: false,
    });
  }

  // MUTATION ENDPOINTS (Edge Case / Out-of-Scope; spec.md:48/203, §24.6): a write/side-effecting endpoint
  // (checkout, login, form post) is NEVER reconstructed as a renderable route — it is surfaced as an
  // explicit author-defined tool the owner must CONFIRM. Each found endpoint becomes an
  // `ExtractedTool{ origin: 'mutation-endpoint', reusesOldCode: false }` (the previously-dead union member),
  // referencing the endpoint's env vars BY NAME only (Principle 9). Creds-free + deterministic.
  const mutationEndpoints = await scanMutationEndpoints(cwd, opts.detectedApp, section);
  for (const ep of mutationEndpoints) {
    if (seenTool.has(ep.toolName)) continue;
    seenTool.add(ep.toolName);
    const body = await readMaybe(path.join(cwd, ep.source));
    const envRefs = body !== null ? dataAccessSignals(body).envRefs : [];
    tools.push({
      name: ep.toolName,
      service: ep.route,
      envRefs,
      origin: "mutation-endpoint",
      reusesOldCode: false,
    });
  }

  // Build the reference index: an entry id OR slug → its content slug (so a field that names another
  // entry resolves to a `[[content/<slug>]]` link). Deterministic over the collected set.
  const refIndex = new Map<string, string>();
  for (const e of raw) {
    refIndex.set(e.id, e.slug);
    refIndex.set(e.slug, e.slug);
  }

  // RENDER each entry: rewrite entry refs → [[links]] and pull media into the repo (FR-012).
  const content: ImportedContentFile[] = [];
  const contentFiles: ProjectedFile[] = [];
  const contentPaths = new Set<string>();
  const mediaOut = { media: [] as ImportedMedia[], files: [] as ProjectedFile[], seen: new Set<string>() };
  for (const e of raw) {
    const rewritten = await rewriteFields(cwd, e.fields, refIndex, e.slug, opts.media, mediaOut);
    const p = `content/${e.slug}.md`;
    contentFiles.push({
      path: p,
      text: recordToMarkdown(rewritten, { cms: e.cms, entryId: e.id }),
      append: false,
    });
    content.push({ path: p, cms: e.cms, entryId: e.id });
    contentPaths.add(p);
  }

  // ROUTE-CONTENT EXTRACT (FR-001/FR-003): walk app/** + pages/** for page-level sources and ground a
  // content/<route>.md FACT in the REAL on-disk text (prose verbatim for .md/.mdx; STATIC TEXT ONLY for
  // .tsx/.jsx). A page whose content path collides with an imported CMS record is skipped (the CMS
  // record wins — it carries provenance). Co-located *.json/*.yaml data files become structured records.
  const routePages = await extractRouteContent(cwd, opts.detectedApp, section);
  for (const page of routePages) {
    if (contentPaths.has(page.path)) continue; // a CMS-imported record already claims this path.
    contentPaths.add(page.path);
    contentFiles.push({ path: page.path, text: routePageToMarkdown(page), append: false });
    content.push({ path: page.path, cms: "route", entryId: page.source });
    // co-located data records land as sibling structured facts (deterministic; FR-011).
    for (let i = 0; i < page.data.length; i++) {
      const d = page.data[i]!;
      const recPath = page.path.replace(/\.md$/, `.data-${i}.json`);
      if (contentPaths.has(recPath)) continue;
      contentPaths.add(recPath);
      contentFiles.push({
        path: recPath,
        text: JSON.stringify({ route: page.route, source: d.source, provenance: "migration", record: d.record }, null, 2) + "\n",
        append: false,
      });
      content.push({ path: recPath, cms: "route-data", entryId: d.source });
    }
  }

  // MAP: lower the extracted facts to data-repo files — every one a FACT path (Principle 1). FR-005:
  // each reused source emits the PAIR — SKILL.md (query guidance) + SCHEMA.md (schema understanding).
  // The pulled media assets (FR-012) are content facts too (under content/media/).
  const files: ProjectedFile[] = [...contentFiles, ...mediaOut.files];
  for (const skill of skills) {
    files.push({
      path: `.ever/skills/${skill.slug}/SKILL.md`,
      text: `---\nname: ${skill.slug}\nkind: query\norigin: migration\n---\n\n${skill.body}\n`,
      append: false,
    });
    files.push({
      path: `.ever/skills/${skill.slug}/SCHEMA.md`,
      text: `---\nname: ${skill.slug}-schema\nkind: schema\norigin: migration\n---\n\n${skill.schemaBody}\n`,
      append: false,
    });
  }
  if (tools.length > 0) {
    files.push({ path: `.ever/tools.md`, text: renderToolsDoc(tools), append: false });
  }
  if (schemas.length > 0) {
    files.push({ path: `.ever/schemas.md`, text: renderSchemasDoc(schemas), append: false });
  }

  // RECONCILE (FR-013): match the imported CMS content model (every imported entry's field NAMES) against
  // the extracted component schemas — EXACT names, no fuzzy auto-mapping. Written as a reviewable
  // `.ever/reconciliation.md` whenever there is something to reconcile (any schema OR any imported entry),
  // so the owner sees the field-match gaps (unmatched CMS fields / unmet schema fields). A run with
  // neither schemas nor imported entries has nothing to reconcile ⇒ no doc (an empty report is noise).
  const reconciliation = computeReconciliation(schemas, raw.map((e) => Object.keys(e.fields).sort()));
  if (schemas.length > 0 || raw.length > 0) {
    files.push({
      path: `.ever/reconciliation.md`,
      text: renderReconciliationDoc(reconciliation),
      append: false,
    });
  }

  // The routes the migration mapped (the imported content's routes, deterministic order). Media files
  // are assets, not routes; co-located data records (`route-data`) are records, not routes — both are
  // excluded from the route set.
  const routes = [
    ...new Set(content.filter((c) => c.cms !== "route-data").map((c) => contentPathToRoute(c.path))),
  ].sort();

  return { schemas, skills, tools, content, media: mediaOut.media, files, routes, routePages, reconciliation };
}

/** Map a content/*.md path to its route (index → parent). */
function contentPathToRoute(p: string): string {
  const noExt = p.replace(/^content\//, "").replace(/\.md$/i, "");
  const segs = noExt.split("/").filter(Boolean);
  if (segs[segs.length - 1] === "index") segs.pop();
  return "/" + segs.join("/");
}

/**
 * Reconcile the imported CMS content model (the union of every imported entry's field NAMES) against
 * the extracted component schemas (FR-013, contract `SchemaReconciliation`, research R4). Matching is
 * EXACT on field name — no fuzzy auto-mapping (a gap is REPORTED, never silently bridged, so the owner
 * decides). Produces three sorted, de-duplicated lists:
 *   - `matched`             — a CMS field an extracted schema also consumes (by exact name).
 *   - `unmatchedCmsFields`  — CMS fields present in entries that NO schema consumes (unused import data).
 *   - `unmetSchemaFields`   — schema fields a surface NEEDS that NO CMS entry supplies (unmet dependency).
 *
 * `cmsFieldSets` is the per-entry field-name set for every imported entry (empty when nothing was
 * imported — a schema-only run yields all schema fields as `unmetSchemaFields`, an honest gap report).
 * Deterministic + creds-free (pure set algebra over names).
 */
export function computeReconciliation(
  schemas: readonly ExtractedSchema[],
  cmsFieldSets: readonly (readonly string[])[],
): SchemaReconciliation {
  const cmsFields = new Set<string>();
  for (const set of cmsFieldSets) for (const f of set) cmsFields.add(f);
  const schemaFields = new Set<string>();
  for (const s of schemas) for (const f of s.fields) schemaFields.add(f);

  // matched: an exact-name field present in BOTH the CMS model and some schema. Pair it with the FIRST
  // schema (sorted) that consumes it, so the {cmsField, schemaField} pairing is deterministic.
  const matched: { cmsField: string; schemaField: string }[] = [];
  for (const field of [...cmsFields].sort()) {
    if (schemaFields.has(field)) matched.push({ cmsField: field, schemaField: field });
  }
  const unmatchedCmsFields = [...cmsFields].filter((f) => !schemaFields.has(f)).sort();
  const unmetSchemaFields = [...schemaFields].filter((f) => !cmsFields.has(f)).sort();
  return { matched, unmatchedCmsFields, unmetSchemaFields };
}

/** Render the schema ↔ CMS reconciliation as a reviewable `.ever/reconciliation.md` data doc (FR-013). */
export function renderReconciliationDoc(rec: SchemaReconciliation): string {
  const lines = [
    "# Schema ↔ CMS reconciliation (FR-013)",
    "",
    "Exact field-name matching between the extracted component schemas and the imported CMS content",
    "model. Gaps are REPORTED for the owner to resolve — never silently auto-mapped.",
    "",
    "## Matched fields",
    "",
  ];
  if (rec.matched.length > 0) {
    for (const m of rec.matched) lines.push(`- \`${m.cmsField}\` → schema field \`${m.schemaField}\``);
  } else {
    lines.push("_(none)_");
  }
  lines.push("", "## Unmatched CMS fields (no surface consumes them)", "");
  if (rec.unmatchedCmsFields.length > 0) {
    for (const f of rec.unmatchedCmsFields) lines.push(`- \`${f}\``);
  } else {
    lines.push("_(none)_");
  }
  lines.push("", "## Unmet schema fields (a surface needs a field no entry supplies)", "");
  if (rec.unmetSchemaFields.length > 0) {
    for (const f of rec.unmetSchemaFields) lines.push(`- \`${f}\``);
  } else {
    lines.push("_(none)_");
  }
  lines.push("");
  return lines.join("\n");
}

/** Render the declared capability tools as a reviewable `.ever/tools.md` data doc (never code). */
export function renderToolsDoc(tools: readonly ExtractedTool[]): string {
  const lines = ["# Tools (migrated capability declarations)", ""];
  for (const t of tools) {
    lines.push(`## ${t.name}`);
    lines.push(`- service: ${t.service}`);
    lines.push(`- origin: ${t.origin}`);
    lines.push(`- env: ${t.envRefs.length > 0 ? t.envRefs.map((r) => `\`${r}\``).join(", ") : "(none)"}`);
    // A write/side-effecting endpoint is NEVER auto-converted to a route — it is surfaced here for the
    // owner to CONFIRM as an explicit author-defined tool (Edge Case / Out-of-Scope; spec.md:48/203).
    if (t.origin === "mutation-endpoint") {
      lines.push(`- **needs owner confirmation** — a write/mutation endpoint, surfaced (not auto-converted).`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

/** Render the extracted markup-free schemas as a reviewable `.ever/schemas.md` data doc. */
export function renderSchemasDoc(schemas: readonly ExtractedSchema[]): string {
  const lines = ["# Schemas (markup-free component shapes)", ""];
  for (const s of schemas) {
    lines.push(`## ${s.name}`);
    lines.push(`- origin: ${s.origin}`);
    lines.push(`- fields: ${s.fields.length > 0 ? s.fields.map((f) => `\`${f}\``).join(", ") : "(none)"}`);
    lines.push("");
  }
  return lines.join("\n");
}

/** A stable fingerprint of a produced fact set (so the re-check loop knows when it converged). */
function fingerprint(pass: ExtractPass): string {
  return JSON.stringify(
    pass.files
      .map((f) => `${f.path}:${f.text.length}`)
      .sort(),
  );
}

/** True iff `dir` is already an Ever Zero repo (both `ever.yml` AND `.ever/` present). */
async function isEverRepoDir(dir: string): Promise<boolean> {
  const hasYml = (await readMaybe(path.join(dir, "ever.yml"))) !== null;
  let hasEverDir = false;
  try {
    hasEverDir = (await fs.stat(path.join(dir, ".ever"))).isDirectory();
  } catch {
    hasEverDir = false;
  }
  return hasYml && hasEverDir;
}

/**
 * RESOLVE the WRITE dir for a migration (FR-001 non-destructive default). READS always use `cwd`; the
 * returned `out` is where WRITES land:
 *   - an explicit `opts.outDir` always wins (resolved against cwd if relative);
 *   - `inPlace: true` OR a cwd that is ALREADY an Ever Zero repo → write in-place (`out === cwd`);
 *   - a detected FOREIGN source app with neither → DEFAULT to a sibling `../<appname>-ever` so the
 *     SOURCE is never mutated (a migration MUST NOT mutate the source app).
 * `sourceUntouched` is true exactly when `out !== cwd`.
 */
export async function resolveMigrationOut(
  opts: Pick<MigrateOptions, "cwd" | "outDir" | "inPlace">,
): Promise<{ out: string; sourceUntouched: boolean }> {
  const cwd = path.resolve(opts.cwd);
  if (opts.outDir !== undefined && opts.outDir !== "") {
    const out = path.resolve(cwd, opts.outDir);
    return { out, sourceUntouched: out !== cwd };
  }
  if (opts.inPlace === true || (await isEverRepoDir(cwd))) {
    return { out: cwd, sourceUntouched: false };
  }
  // A foreign source app with no --out/--in-place → a sibling `../<appname>-ever` (never the source).
  const appName = path.basename(cwd) || "site";
  const out = path.resolve(cwd, "..", `${appName}-ever`);
  return { out, sourceUntouched: out !== cwd };
}

/** Render the declarative `.ever/retired-deps.md` note (the safe, non-destructive alternative to a strip). */
function renderRetiredDepsNote(cwd: string, retiredKinds: readonly string[], candidates: readonly string[]): string {
  const lines = [
    "# Retired CMS dependencies (non-destructive note)",
    "",
    "This migration wrote to a SEPARATE output directory, so the SOURCE app was left untouched.",
    `Source: \`${cwd}\``,
    "",
    "The following CMS packages are now REDUNDANT (their content was imported as facts). You MAY remove",
    "them from the source app's `package.json` when you retire the original — the migration does NOT do",
    "this for you when writing out-of-place (it never mutates the source).",
    "",
  ];
  if (candidates.length > 0) {
    for (const pkg of candidates) lines.push(`- \`${pkg}\``);
  } else {
    for (const kind of retiredKinds) lines.push(`- ${kind} (no conventional package detected)`);
  }
  lines.push("");
  return lines.join("\n");
}

/**
 * DRIVE the migration: detect → (extract → import → map → re-check) until the produced facts are
 * STABLE, then commit them as ONE reviewable DATA diff through the Git data-plane. Creds-free; the
 * LIVE source fetch is the only env-gated leg (an injected {@link CmsSource}). Returns the summary,
 * the real commit sha, and the produced facts. The `appCodeLines: 0` invariant holds by construction:
 * every produced file is a FACT path.
 *
 * NON-DESTRUCTIVE BY DEFAULT (FR-001): READS use `opts.cwd` (the source); WRITES use a resolved `out`
 * dir ({@link resolveMigrationOut}). For a foreign source app with no `--out`/`--in-place`, `out`
 * defaults to a sibling `../<appname>-ever` and the SOURCE is left untouched; only an in-place run
 * (a cwd that is already an Ever Zero repo, or explicit `--in-place`) writes into the source. When `out !==
 * cwd` the destructive `retireCmsDeps` package.json edit is SKIPPED — a declarative `.ever/retired-deps.md`
 * note is written in OUT instead.
 */
export async function driveMigration(opts: MigrateOptions): Promise<MigrationRun> {
  // Resolve where WRITES land (the non-destructive default writes to a sibling, never the source).
  const { out, sourceUntouched } = await resolveMigrationOut(opts);
  // The git data-plane is rooted at OUT. In-place reuses the caller's injected provider (which targets
  // the source == out); out-of-place builds an out-rooted local floor so the source repo is never written.
  const git: TeachingGitProvider = sourceUntouched ? new LocalGitProvider(out) : opts.git;

  // SCAFFOLD (FR-002): a bare detected-app OUT dir gets a skeleton ever.yml + .ever/ so the produced
  // facts have a real Ever Zero anchor to attach to. A no-op when OUT is already an Ever Zero repo. Runs FIRST so
  // the `.ever/` dir exists for the skill/tool/schema writes and the scaffolded ever.yml is committed.
  // When writing to a fresh sibling, the dir is created here (the scaffold's mkdir).
  await fs.mkdir(out, { recursive: true });
  const scaffolded = await scaffoldEverRepo(out, opts.detectedApp);

  // ITERATE: extract → re-check until the produced fact set is stable. The offline synthesis is
  // deterministic, so a second pass yields the identical set and the loop converges (one re-check).
  const MAX_ITER = 3;
  let pass = await runExtractPass(opts);
  let iterations = 1;
  let prev = fingerprint(pass);
  while (iterations < MAX_ITER) {
    const next = await runExtractPass(opts);
    iterations += 1;
    const fp = fingerprint(next);
    pass = next;
    if (fp === prev) break;
    prev = fp;
  }

  // The per-CMS decisions the summary reports (import retires; retain keeps it as a tool).
  const cmsKinds = new Set<string>([
    ...(opts.imports ?? []),
    ...(opts.retains ?? []),
    ...(opts.sources ?? []).map((s) => s.kind),
    ...[...new Set(pass.content.map((c) => c.cms))],
  ]);
  const retains = new Set(opts.retains ?? []);
  let cms: CmsDecision[] = [...cmsKinds].sort().map((kind) => {
    const retainChosen = retains.has(kind);
    return {
      kind,
      decision: retainChosen ? "retain-as-tool" : "import",
      retired: !retainChosen,
    };
  });

  // RETIRE DEPS (FR-014): a retired (imported) CMS is DROPPED from the repo's package.json — the old
  // dep stays dead weight otherwise. This is DESTRUCTIVE (it mutates the source manifest), so it runs
  // ONLY for an IN-PLACE migration (out === cwd). When writing out-of-place (the non-destructive
  // default) it is SKIPPED entirely; a declarative `.ever/retired-deps.md` note is written in OUT
  // instead, listing the CMS packages the owner MAY remove from the source. Even in-place, the removal
  // is gated by the known-CMS allowlist + the framework denylist (a framework dep can NEVER be stripped).
  const retiredKinds = cms.filter((c) => c.retired).map((c) => c.kind);
  let removedDeps: RemovedDep[] = [];
  let updatedPackageJson: string | null = null;
  let retiredDepsNote: ProjectedFile | null = null;
  if (!sourceUntouched) {
    const res = await retireCmsDeps(opts.cwd, retiredKinds);
    removedDeps = res.removedDeps;
    updatedPackageJson = res.updatedPackageJson;
    if (removedDeps.length > 0) {
      const removedSet = new Set(removedDeps.map((r) => r.kind));
      cms = cms.map((c) => (removedSet.has(c.kind) ? { ...c, depRemoved: true } : c));
    }
  } else if (retiredKinds.length > 0) {
    // Out-of-place: never touch the source manifest. Emit a declarative note listing redundant CMS pkgs.
    const candidates = retiredKinds.flatMap((k) => depCandidatesFor(k)).filter(maySafelyRetire);
    retiredDepsNote = {
      path: ".ever/retired-deps.md",
      text: renderRetiredDepsNote(opts.cwd, retiredKinds, [...new Set(candidates)]),
      append: false,
    };
  }

  // CARRY ENV (FR-007): EVERY env var the old app received, by NAME. Union the old dotenv NAMES (read
  // name-only — Principle 9) with the names referenced INSIDE scanned components (the tool envRefs), so
  // a var no single component referenced is still carried for all tools/skills to see. Write each as a
  // name-only secret ref into ever.yml; the env STORE holds the value (never ever.yml).
  const dotenvNames = await readCarriedEnvNames(opts.cwd);
  const componentEnvNames = pass.tools.flatMap((t) => t.envRefs);
  const carriedEnv = [...new Set([...dotenvNames, ...componentEnvNames])].sort();

  // The committed projection = the produced facts PLUS ever.yml (so the carried env refs — and, when
  // bare, the scaffolded skeleton — land in the SAME reviewable diff, FR-002/FR-007). We update the
  // OUT ever.yml with the name-only refs (reads the OUT skeleton the scaffold wrote), then prepend it so
  // `run.files` reflects it. WRITES go to OUT, never the source.
  const committed: ProjectedFile[] = [...pass.files];
  if (carriedEnv.length > 0 || scaffolded) {
    const doc: EverYml = await readEverYml(out);
    let withEnv: EverYml = doc;
    for (const name of carriedEnv) {
      // The ref is the var's own NAME (a reference, never the literal value — Principle 9 / NFR-009).
      withEnv = withSecretRef(withEnv, name, name);
    }
    const ymlText = await writeEverYml(out, withEnv);
    committed.unshift({ path: "ever.yml", text: ymlText, append: false });
  }
  // The retired-dep package.json edit (FR-014, IN-PLACE only) lands in the SAME reviewable diff.
  // package.json is a declarative manifest (NOT application code), so `appCodeLines: 0` still holds.
  if (updatedPackageJson !== null) {
    committed.push({ path: "package.json", text: updatedPackageJson, append: false });
  }
  // Out-of-place: the declarative retired-deps note lands in OUT instead of mutating the source manifest.
  if (retiredDepsNote !== null) {
    committed.push(retiredDepsNote);
  }

  // COMMIT the produced facts as ONE reviewable DATA diff (Principle 1). Nothing to commit → no diff.
  let commit = "";
  if (committed.length > 0) {
    const result = await git.commitProjection(
      committed,
      `migrate: ${opts.detectedApp ?? "site"} → ${pass.routes.length} route(s), ${pass.schemas.length} schema(s)`,
      { name: resolveAuthor(), email: `${resolveAuthor()}@ever-zero.local` },
    );
    commit = result.commit;
  }

  const summary: MigrationSummary = {
    routesMigrated: pass.routes,
    produced: {
      contentFiles: pass.content.length,
      schemas: pass.schemas.length,
      skills: pass.skills.length,
      connections: 0,
      tools: pass.tools.length,
      media: pass.media.length,
    },
    cms,
    appCodeLines: 0,
    iterations,
    scaffolded,
    carriedEnv,
    removedDeps,
    outDir: out,
    sourceUntouched,
    reconciliation: pass.reconciliation,
  };

  return {
    summary,
    commit,
    files: committed.map((f) => f.path),
    schemas: pass.schemas,
    skills: pass.skills,
    tools: pass.tools,
    media: pass.media,
  };
}
