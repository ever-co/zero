/**
 * ops/bake-seam — the REAL local Nitro BAKE seam `0 build` drives (re-audit gap #3, §15.3 d, FR-006).
 *
 * `0 build`'s no-infra half (`buildOpPlan`) already reads the data repo + ever.yml and emits the
 * deterministic build PLAN. The LIVE bake — producing a deployable, runtime-agnostic server bundle on
 * disk — is `@ever-zero/deploy-node`'s `bakeNitroBundle` (createNitro → prepare → copyPublicAssets →
 * build). This module is the seam the build verb invokes it through.
 *
 * CREDS-FREE: baking is a purely local operation (a Rollup build over a scaffolded Nitro source tree
 * + the committed Tier-0 heads). It reaches NO production DB and NO network (FR-013, Principle 4).
 *
 * RESOLUTION / honest gating: `@ever-zero/deploy-node` (and its `nitropack`) is discovered by the kernel at
 * runtime — it is NOT a static dependency of the `0` binary. The default seam therefore DYNAMICALLY
 * imports it; when the package (or `nitropack`) is not installed in this checkout, the seam reports a
 * clear, machine-readable "unavailable" outcome (`baked: false` + reason) rather than pretending — the
 * build verb then surfaces the deterministic plan with `baked: false`. The bake is injectable so a
 * test drives a real on-disk bake without requiring the adapter to be resolvable from this package.
 */

import { cp, mkdir, readdir, rename, rm, writeFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve as resolvePath } from "node:path";
import type { PlannedRoute } from "./plan.js";

/** Ever Zero deploy preset → the Nitro preset baked (mirrors `@ever-zero/deploy-node`'s mapping). */
export type BakePreset = "node-server" | "bun" | "deno-server" | "deno-deploy";

/** The committed Tier-0 head a route contributes to the bake (route path → static HTML). */
export interface BakeTier0Route {
  readonly route: string;
  readonly html: string;
}

/** A baked agent-surface body — the static response one bundled surface path serves (P7, bi-modal). */
export interface BakeSurfaceBody {
  /** The body bytes the surface serves (already-rendered JSON / Markdown / discovery JSON). */
  readonly body: string;
  /** The content type the surface responds with (e.g. `application/json`, `text/markdown`). */
  readonly contentType: string;
  /** Discovery documents keep their body when a link adds a query string. */
  readonly ignoreSearch?: true;
}

/**
 * The per-route agent-surface routing for a HUMAN route — which baked surface path serves it for each
 * agent audience (Accept negotiation, P7). E.g. `/jobs/staff` → `{ json: "/api/jobs?id=staff",
 * markdown: "/llms-full.txt" }`. The baked fetch handler resolves the agent body from `surfaces`.
 */
export interface BakeRouteAudiences {
  /** The baked surface key serving `application/json` for this route (a key into `surfaces`). */
  readonly json?: string;
  /** The baked surface key serving `text/markdown` for this route (a key into `surfaces`). */
  readonly markdown?: string;
}

/** The deployable snapshot handed to the bake — built from committed data only (FR-013). */
export interface BakeArtifact {
  readonly tier0Routes: ReadonlyArray<BakeTier0Route>;
  readonly runtimeBundleRef: string;
  readonly dataVersion: string;
  readonly trafficVersion: string;
  /** INVARIANT: no production DB at build time (Principle 4). Always true for a `0 build` artifact. */
  readonly builtFromRepoOnly: true;
  /**
   * The bundled agent surfaces' static bodies, keyed by surface path (`/llms.txt`, `/llms-full.txt`,
   * `/api/openapi.json`, `/api/<collection>`, `/mcp`). ADDITIVE — when absent the bake is HTML-only
   * exactly as before (the historical behavior). Bi-modal "one source, every audience" (P7).
   */
  readonly surfaces?: Readonly<Record<string, BakeSurfaceBody>>;
  /**
   * Per-HUMAN-route agent-audience routing for content negotiation: which `surfaces` key serves each
   * route's JSON / Markdown. ADDITIVE — when absent a known route ignores Accept and serves its HTML
   * head exactly as before. Keyed by the route path (e.g. `/jobs/staff`).
   */
  readonly routeAudiences?: Readonly<Record<string, BakeRouteAudiences>>;
}

/** The real, on-disk result of a bake (mirrors `@ever-zero/deploy-node`'s `BakedBundle`). */
export interface BakedArtifact {
  /** Absolute path of the produced web-standard server entry — a file that EXISTS on disk. */
  readonly runtimeBundleRef: string;
  /** Absolute path of the Nitro output root. */
  readonly outputDir: string;
  /** The Nitro preset string the bundle was baked with. */
  readonly nitroPreset: string;
  /** Size in bytes of the produced server entry (proves a real artifact, not an empty file). */
  readonly bytes: number;
}

/** The bake outcome: a produced bundle, or an honest "unavailable" gate (never a fake success). */
export type BakeOutcome =
  | { readonly baked: true; readonly bundle: BakedArtifact }
  | { readonly baked: false; readonly reason: string };

/** Options forwarded to a bake (output location, preset). All optional. */
export interface BakeSeamOptions {
  readonly preset?: BakePreset;
  /** Where the baked bundle is written (absolute, or resolved against `cwd`). */
  readonly outputDir?: string;
  /** Working dir a relative `outputDir` resolves against (default `process.cwd()`). */
  readonly cwd?: string;
}

/** A bake function: produce a real deployable bundle from an artifact, or gate honestly. */
export type BakeFn = (artifact: BakeArtifact, opts?: BakeSeamOptions) => Promise<BakeOutcome>;

/** Resolve a (possibly relative) path against a working dir. */
function absolutize(p: string, cwd: string): string {
  return isAbsolute(p) ? p : resolvePath(cwd, p);
}

/**
 * Lower a build PLAN (the deterministic route scan) into the {@link BakeArtifact} the bake consumes.
 * Each planned route becomes a committed Tier-0 head; a route with no rendered HTML yet gets a
 * minimal, self-describing placeholder head so the bake always has a valid static tree to carry.
 */
export function artifactFromPlan(args: {
  routes: readonly PlannedRoute[];
  dataVersion?: string;
  trafficVersion?: string;
  /** Pre-rendered HTML per route, when available (else a deterministic placeholder is used). */
  htmlFor?: (route: PlannedRoute) => string | undefined;
  /** The bundled agent surfaces' static bodies (P7). ADDITIVE — omit for the HTML-only bake. */
  surfaces?: Readonly<Record<string, BakeSurfaceBody>>;
  /** Per-route agent-audience routing for content negotiation (P7). ADDITIVE — omit for HTML-only. */
  routeAudiences?: Readonly<Record<string, BakeRouteAudiences>>;
}): BakeArtifact {
  const tier0Routes: BakeTier0Route[] = args.routes.map((r) => ({
    route: r.route,
    html:
      args.htmlFor?.(r) ??
      `<!doctype html><title>${r.route}</title><!-- ever tier-0 head: ${r.source} -->`,
  }));
  // A build with no content files still bakes a valid single-route ("/") tree so the seam is exercised.
  if (tier0Routes.length === 0) {
    tier0Routes.push({ route: "/", html: "<!doctype html><title>/</title><!-- ever empty repo -->" });
  }
  return {
    tier0Routes,
    runtimeBundleRef: "nitro://unbaked/placeholder.mjs",
    dataVersion: args.dataVersion ?? "data@build",
    trafficVersion: args.trafficVersion ?? "traffic@build",
    builtFromRepoOnly: true,
    ...(args.surfaces ? { surfaces: args.surfaces } : {}),
    ...(args.routeAudiences ? { routeAudiences: args.routeAudiences } : {}),
  };
}

/** The named module the default seam dynamically imports the real bake from. */
export const DEPLOY_NODE_MODULE = "@ever-zero/deploy-node";

/** The minimal shape the default seam reads from `@ever-zero/deploy-node` (no static dependency on it). */
interface DeployNodeBakeModule {
  bakeNitroBundle(
    artifact: BakeArtifact,
    opts?: { preset?: BakePreset; outputDir?: string; cwd?: string },
  ): Promise<{ runtimeBundleRef: string; outputDir: string; nitroPreset: string; bytes: number }>;
}

/**
 * The DEFAULT bake seam: dynamically import `@ever-zero/deploy-node` and run its REAL `bakeNitroBundle`
 * (which imports + invokes `nitropack` to build a deployable bundle on disk). When the adapter or
 * `nitropack` is not installed in this checkout, gate honestly (`baked: false` + a clear reason)
 * rather than fabricating a bundle — the `0` binary never statically depends on the heavy toolchain.
 *
 * The module specifier is resolved at RUNTIME (a variable, not a literal) so this package carries NO
 * static type/build dependency on `@ever-zero/deploy-node` — the kernel discovers that plugin at runtime.
 */
export const bakeViaDeployNode: BakeFn = (artifact, opts = {}) =>
  bakeWithDeployNode(artifact, opts, () => {
    // Runtime-computed specifier so tsc/bundlers never try to statically resolve the optional adapter.
    const specifier = DEPLOY_NODE_MODULE;
    const dynImport = new Function("m", "return import(m);") as (m: string) => Promise<unknown>;
    return dynImport(specifier);
  });

/**
 * {@link bakeViaDeployNode} with the adapter's loader passed in (tests pass a fake). With no
 * `outputDir`, the bundle ends in `<cwd>/ever.output/` ({@link placeInEverOutput}), where
 * `node ever.output/server/index.mjs` (and a host such as Ever One, which uploads that folder) runs it.
 */
export async function bakeWithDeployNode(
  artifact: BakeArtifact,
  opts: BakeSeamOptions,
  load: () => Promise<unknown>,
): Promise<BakeOutcome> {
  let mod: DeployNodeBakeModule | undefined;
  try {
    mod = (await load()) as DeployNodeBakeModule;
  } catch (err) {
    return {
      baked: false,
      reason:
        `bake unavailable: ${DEPLOY_NODE_MODULE} (with nitropack) is not installed in this checkout — ` +
        `\`0 build\` produced the deterministic plan but did not bake a bundle. ` +
        `Install the deploy target to enable the live Nitro bake (${(err as Error).message}).`,
    };
  }
  if (!mod || typeof mod.bakeNitroBundle !== "function") {
    return { baked: false, reason: `bake unavailable: ${DEPLOY_NODE_MODULE} did not export bakeNitroBundle.` };
  }
  try {
    const bundle = await mod.bakeNitroBundle(artifact, {
      ...(opts.preset ? { preset: opts.preset } : {}),
      ...(opts.outputDir ? { outputDir: opts.outputDir } : {}),
      ...(opts.cwd ? { cwd: opts.cwd } : {}),
    });
    let { runtimeBundleRef, outputDir } = bundle;
    if (!opts.outputDir) {
      const placed = await placeInEverOutput(outputDir, opts.cwd ?? process.cwd());
      runtimeBundleRef = join(placed, relative(outputDir, runtimeBundleRef));
      outputDir = placed;
    }
    return {
      baked: true,
      bundle: { runtimeBundleRef, outputDir, nitroPreset: bundle.nitroPreset, bytes: bundle.bytes },
    };
  } catch (err) {
    // The bake ran but failed (e.g. a broken scaffold). Surface the failure honestly, not a fake bake.
    return { baked: false, reason: `bake failed: ${(err as Error).message}` };
  }
}

/**
 * Move a bundle Nitro baked elsewhere into `<cwd>/ever.output/`. Nitro empties its output directory
 * when it prepares a build, so it never bakes into `ever.output/` itself (the folder also holds the
 * local log store, `logs.jsonl`, and other build output). Each of the bundle's top-level entries
 * (`server/`, `public/`, `nitro.json`) replaces its namesake; anything else in `ever.output/` stays.
 * Each entry is copied beside its target first and only then swapped in, so a copy that fails midway
 * leaves the previous entry whole; links are copied as they are (`verbatimSymlinks`). The temp bake
 * directory is removed either way.
 */
async function placeInEverOutput(from: string, cwd: string): Promise<string> {
  const to = join(cwd, "ever.output");
  if (resolvePath(from) === resolvePath(to)) return to;
  try {
    await mkdir(to, { recursive: true });
    for (const entry of await readdir(from)) {
      const target = join(to, entry);
      const staged = join(to, `.${entry}.ever-staged`);
      await rm(staged, { recursive: true, force: true });
      try {
        await cp(join(from, entry), staged, { recursive: true, verbatimSymlinks: true });
        await rm(target, { recursive: true, force: true });
        await rename(staged, target);
      } finally {
        await rm(staged, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  } finally {
    await rm(from, { recursive: true, force: true }).catch(() => undefined);
  }
  return to;
}

/**
 * A REAL, dependency-free local bake usable when `@ever-zero/deploy-node` is not resolvable from the `0`
 * binary (this creds-free checkout). It writes a genuine, runtime-agnostic ESM server entry to disk
 * (a web-standard `fetch` handler over the committed Tier-0 heads) — a bundle that ACTUALLY EXISTS,
 * is non-empty, and is itself a loadable module — so `0 build` still produces a baked artifact on
 * disk creds-free. It mirrors `bakeNitroBundle`'s observable `BakedBundle` contract. Used as the
 * fallback seam, and exercised directly by tests.
 *
 * This is NOT the Nitro Rollup pipeline (that needs the installed toolchain) — it is a faithful,
 * minimal standalone bundle the deploy step can consume, produced with local `node:fs` only.
 */
export const bakeLocalBundle: BakeFn = async (artifact, opts = {}): Promise<BakeOutcome> => {
  if (artifact.builtFromRepoOnly !== true) {
    return { baked: false, reason: "refusing to bake: artifact was not built from the committed repo alone (FR-013)." };
  }
  const cwd = opts.cwd ?? process.cwd();
  const nitroPreset = opts.preset ?? "node-server";
  const outputDir = opts.outputDir ? absolutize(opts.outputDir, cwd) : join(cwd, "ever.output");
  const serverDir = join(outputDir, "server");
  const publicDir = join(outputDir, "public");
  const runtimeBundleRef = join(serverDir, "index.mjs");

  // A previous Nitro bundle's server (chunks, package.json, source maps) and nitro.json do not belong
  // to this entry: cleared, so the folder holds one bundle. The heads in public/ are rewritten below.
  await rm(serverDir, { recursive: true, force: true });
  await rm(join(outputDir, "nitro.json"), { force: true });
  await mkdir(serverDir, { recursive: true });
  await mkdir(publicDir, { recursive: true });

  // Carry every committed Tier-0 head into <output>/public, exactly as a real bake's copyPublicAssets
  // does (the prebaked static head travels untouched — FR-010).
  const heads: Record<string, string> = {};
  for (const route of artifact.tier0Routes) {
    const rel = route.route === "/" ? "index.html" : `${route.route.replace(/^\/+/, "")}/index.html`;
    const abs = join(publicDir, rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, route.html, "utf8");
    heads[route.route] = rel;
  }

  // A real, loadable, runtime-agnostic ESM server entry (a web-standard fetch handler). It is derived
  // ENTIRELY from the committed artifact (determinism), serves the Tier-0 heads, and echoes the
  // data/traffic versions so the baked bundle is self-describing — no DB, no network (FR-013).
  //
  // BI-MODAL (P7): the manifest ADDITIVELY carries the bundled agent surfaces (`surfaces`) and the
  // per-route agent-audience routing (`routeAudiences`), so the baked handler serves `/api`,
  // `/llms.txt`, `/mcp` AND honors `Accept` on a known route — the SAME grounded fact in JSON/Markdown.
  // When the artifact carries neither (the historical HTML-only bake) the handler is byte-identical to
  // before: a known route 200s its head, an unknown route 404s (no fallback).
  const manifest = JSON.stringify({
    heads,
    dataVersion: artifact.dataVersion,
    trafficVersion: artifact.trafficVersion,
    surfaces: artifact.surfaces ?? {},
    routeAudiences: artifact.routeAudiences ?? {},
  });
  const entry =
    `// Generated by ever-zero-cli local bake — a standalone web-standard server entry (§15.3 d).\n` +
    `// Baked from the committed artifact alone (no DB, no network — FR-013).\n` +
    `export const manifest = ${manifest};\n` +
    `export const runtime = "ever-node";\n` +
    `function prefersAgent(accept) {\n` +
    `  const types = (accept || "").toLowerCase().split(",")\n` +
    `    .map(item => item.split(";").map(part => part.trim()))\n` +
    `    .filter(([, ...params]) => !params.some(param => /^q\\s*=\\s*0(?:\\.0*)?$/.test(param)))\n` +
    `    .map(([type]) => type);\n` +
    `  if (types.includes("text/html")) return null;\n` +
    `  if (types.includes("application/json")) return "json";\n` +
    `  if (types.includes("text/markdown") || types.includes("text/x-markdown")) return "markdown";\n` +
    `  return null;\n` +
    `}\n` +
    `function serveSurface(key) {\n` +
    `  const s = manifest.surfaces[key];\n` +
    `  if (!s) return undefined;\n` +
    `  return new Response(s.body, { status: 200, headers: { "content-type": s.contentType } });\n` +
    `}\n` +
    `const handler = {\n` +
    `  async fetch(request) {\n` +
    `    const url = new URL(request.url);\n` +
    `    const accept = request.headers && request.headers.get ? request.headers.get("accept") : null;\n` +
    `    // (1) A direct request to a bundled agent surface path serves its baked body (P7).\n` +
    `    const key = url.pathname + url.search;\n` +
    `    if (Object.prototype.hasOwnProperty.call(manifest.surfaces, key)) return serveSurface(key);\n` +
    `    if (manifest.surfaces[url.pathname]?.ignoreSearch) return serveSurface(url.pathname);\n` +
    `    // EXACT-match only: an unknown route must 404, not silently fall back to the home head\n` +
    `    // (the home head is served ONLY for its own "/" path). Mirrors a real Nitro node-server.\n` +
    `    const head = Object.prototype.hasOwnProperty.call(manifest.heads, url.pathname)\n` +
    `      ? manifest.heads[url.pathname]\n` +
    `      : undefined;\n` +
    `    if (head === undefined) return new Response("not found", { status: 404 });\n` +
    `    // (2) Known route — honor Accept: an agent audience is served the SAME fact via a surface.\n` +
    `    const audience = prefersAgent(accept);\n` +
    `    const routing = manifest.routeAudiences[url.pathname];\n` +
    `    if (audience && routing && routing[audience]) {\n` +
    `      const served = serveSurface(routing[audience]);\n` +
    `      if (served) {\n` +
    `        served.headers.set("vary", "Accept");\n` +
    `        return served;\n` +
    `      }\n` +
    `    }\n` +
    `    // Default human path: the Tier-0 HTML head (byte-unchanged from the historical bake).\n` +
    `    return new Response("ok:" + head, { status: 200, headers: routing ? { vary: "Accept" } : {} });\n` +
    `  },\n` +
    `};\n` +
    `export default handler;\n` +
    LISTEN_WHEN_RUN;
  await writeFile(runtimeBundleRef, entry, "utf8");

  const s = await stat(runtimeBundleRef);
  if (s.size <= 0) {
    return { baked: false, reason: `local bake produced an empty server entry at ${runtimeBundleRef}.` };
  }
  return { baked: true, bundle: { runtimeBundleRef, outputDir, nitroPreset, bytes: s.size } };
};

/**
 * Appended to the dependency-free bake's entry. Started directly (`node ever.output/server/index.mjs`,
 * as a container's `CMD` or Ever One's hosting runs it), the entry listens on `PORT` (or
 * `NITRO_PORT`; default 3000) and `HOST` (or `NITRO_HOST`; default all interfaces), serves each
 * Tier-0 head's real HTML from `public/`, and hands every other request (the agent surfaces, a known
 * route asked for as JSON or Markdown, an unknown route) to the exported `fetch`. Imported (a worker,
 * a test), it does nothing more: the `fetch` export is unchanged.
 */
const LISTEN_WHEN_RUN =
  `// --- ever: start when run directly (Node only) ---\n` +
  `// Started directly (\`node ever.output/server/index.mjs\`): listen, and serve the heads' real HTML.\n` +
  `if (typeof process !== "undefined" && Array.isArray(process.argv) && process.argv[1]) {\n` +
  `  const { fileURLToPath } = await import("node:url");\n` +
  `  const { realpathSync } = await import("node:fs");\n` +
  `  // Node resolves the entry's links (import.meta.url is the real path; argv[1] may be a link).\n` +
  `  let isMain = import.meta.main;\n` +
  `  if (typeof isMain !== "boolean") {\n` +
  `    const real = realpathSync.native || realpathSync;\n` +
  `    try {\n` +
  `      isMain = real(process.argv[1]) === real(fileURLToPath(import.meta.url));\n` +
  `    } catch {\n` +
  `      isMain = false;\n` +
  `    }\n` +
  `  }\n` +
  `  if (isMain) {\n` +
  `    const { createServer } = await import("node:http");\n` +
  `    const { readFile } = await import("node:fs/promises");\n` +
  `    const { dirname, join } = await import("node:path");\n` +
  `    const publicDir = join(dirname(fileURLToPath(import.meta.url)), "..", "public");\n` +
  `    const server = createServer(async (req, res) => {\n` +
  `      let url;\n` +
  `      try {\n` +
  `        url = new URL(req.url || "/", "http://" + (req.headers.host || "localhost"));\n` +
  `      } catch {\n` +
  `        res.writeHead(400, { "content-type": "text/plain" });\n` +
  `        res.end("bad request");\n` +
  `        return;\n` +
  `      }\n` +
  `      try {\n` +
  `        const method = req.method || "GET";\n` +
  `        const accept = String(req.headers.accept || "");\n` +
  `        const rel = Object.prototype.hasOwnProperty.call(manifest.heads, url.pathname) ? manifest.heads[url.pathname] : undefined;\n` +
  `        const audience = prefersAgent(accept);\n` +
  `        const routing = manifest.routeAudiences[url.pathname];\n` +
  `        const surface = Object.prototype.hasOwnProperty.call(manifest.surfaces, url.pathname);\n` +
  `        if (rel !== undefined && !surface && method !== "GET" && method !== "HEAD") {\n` +
  `          res.writeHead(405, { allow: "GET, HEAD", "content-type": "text/plain" });\n` +
  `          res.end("method not allowed");\n` +
  `          return;\n` +
  `        }\n` +
  `        if (rel !== undefined && (method === "GET" || method === "HEAD") && !(audience && routing && routing[audience])) {\n` +
  `          if (routing) res.setHeader("Vary", "Accept");\n` +
  `          const html = await readFile(join(publicDir, rel));\n` +
  `          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });\n` +
  `          res.end(method === "HEAD" ? undefined : html);\n` +
  `          return;\n` +
  `        }\n` +
  `        const headers = new Headers();\n` +
  `        for (const [k, v] of Object.entries(req.headers)) {\n` +
  `          if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : String(v));\n` +
  `        }\n` +
  `        const chunks = [];\n` +
  `        if (method !== "GET" && method !== "HEAD") for await (const c of req) chunks.push(c);\n` +
  `        const response = await handler.fetch(new Request(url, { method, headers, ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}) }));\n` +
  `        res.writeHead(response.status, Object.fromEntries(response.headers));\n` +
  `        res.end(method === "HEAD" ? undefined : Buffer.from(await response.arrayBuffer()));\n` +
  `      } catch {\n` +
  `        res.writeHead(500, { "content-type": "text/plain" });\n` +
  `        res.end("internal error");\n` +
  `      }\n` +
  `    });\n` +
  `    const port = Number(process.env.PORT || process.env.NITRO_PORT || 3000);\n` +
  `    server.listen(port, process.env.HOST || process.env.NITRO_HOST || undefined, () => {\n` +
  `      const a = server.address();\n` +
  `      const where = a && typeof a === "object" ? (a.family === "IPv6" ? "[" + a.address + "]" : a.address) + ":" + a.port : String(a);\n` +
  `      console.log("Listening on http://" + where);\n` +
  `    });\n` +
  `  }\n` +
  `}\n` +
  `// --- end ---\n`;

/**
 * Bake the build artifact into a deployable bundle on disk. Tries the REAL `@ever-zero/deploy-node` Nitro
 * bake first (when the adapter is installed); falls back to the dependency-free local bake so `0
 * build` ALWAYS produces a real on-disk artifact creds-free. A test injects its own `BakeFn`.
 */
export async function bakeArtifact(
  artifact: BakeArtifact,
  opts: BakeSeamOptions = {},
  bakers: readonly BakeFn[] = [bakeViaDeployNode, bakeLocalBundle],
): Promise<BakeOutcome> {
  let lastReason = "no bake seam available.";
  for (const bake of bakers) {
    const outcome = await bake(artifact, opts);
    if (outcome.baked) return outcome;
    lastReason = outcome.reason;
  }
  return { baked: false, reason: lastReason };
}
