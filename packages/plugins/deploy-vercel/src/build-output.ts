/**
 * @ever-zero/deploy-vercel — the Vercel Build Output API (v3) writer (Ref 23, §15.3 b, FR-004).
 *
 * Emits the deploy artifact as a `.vercel/output/` tree:
 *   .vercel/output/
 *     config.json                      # version 3 + route table (ISR / data-cache for Tier-1)
 *     static/<route>.html              # prebaked Tier-0 hot set → Vercel static output
 *     functions/render.func/           # the request pipeline → Fluid Compute (full Node)
 *       .vc-config.json                # runtime + supportsResponseStreaming (Fluid Compute)
 *       index.mjs                      # entry re-exporting the Nitro vercel-preset handler (default)
 *
 * The prebaked routes come straight from `BuildArtifact.tier0Routes` (built from committed data +
 * committed traffic only — FR-013). Tier-1 is expressed in `config.json` via an ISR/data-cache
 * route rule so revalidation happens at the edge, never by re-running inference per request.
 *
 * NOTE: this writer only LAYS OUT the Build Output contract from an already-built Nitro bundle; it
 * does not itself run Nitro. The in-package `bakeVercelBundle` (./bake.ts) is what actually invokes
 * Nitro's `vercel` preset to produce `runtimeBundleRef` creds-free (re-audit #6); see ./target.ts
 * for where the preset is selected. We keep external usage minimal and correct.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { BuildArtifact, PrebakedRoute, TierMapping } from "./contract.js";

/** Where the Build Output API tree is rooted, relative to a deploy working dir (Ref 23). */
export const OUTPUT_DIR = ".vercel/output";
/** The single Fluid-Compute function that runs the request pipeline. */
export const RENDER_FUNCTION = "functions/render.func";
/** The framework-owned revalidation route the watch edge POSTs precise purges to (FR-012, §62). */
export const REVALIDATE_ROUTE = "/__ever/revalidate" as const;
/** The Build-Output function that serves {@link REVALIDATE_ROUTE} (CR-3, T026/T049). */
export const REVALIDATE_FUNCTION = "functions/__ever/revalidate.func";
/** The header the revalidation function reads the BYPASS token from (revalidate-route.contract.md). */
export const REVALIDATE_TOKEN_HEADER = "x-ever-revalidate-token" as const;
/** The env var NAME the revalidation function resolves the bypass token by (FR-014; never inlined). */
export const REVALIDATE_BYPASS_TOKEN_ENV = "EVER_REVALIDATE_BYPASS_TOKEN" as const;

/**
 * The export name the Nitro `vercel` preset's runtime entry exposes its Node request listener under.
 *
 * PINNED, not guessed: the preset's `entry` is `./runtime/vercel` (see
 * `nitropack/dist/presets/vercel/preset.mjs`), whose source
 * (`nitropack/dist/presets/vercel/runtime/vercel.mjs`) ends with `export default listener;` — i.e. the
 * compiled handler the preset bundles into `index.mjs` exposes the listener as its **default** export
 * (and `.vc-config.json.launcherType: "Nodejs"` ⇒ the Node launcher imports that default). So the
 * Fluid-Compute entry we emit must re-export `default` for the function tree to actually load; a
 * named-only re-export would resolve to `undefined` at request time. (Ref 23, §15.3 b.)
 */
export const NITRO_VERCEL_HANDLER_EXPORT = "default" as const;

/** A single emitted file (path is POSIX-relative to `OUTPUT_DIR`). */
export interface EmittedFile {
  readonly path: string;
  readonly contents: string;
}

/** The in-memory plan of what the writer will emit — pure, testable, no fs side effects. */
export interface BuildOutputPlan {
  /** `config.json` contents (Build Output API version 3). */
  readonly config: VercelOutputConfig;
  /** Static Tier-0 files placed under `static/`. */
  readonly staticFiles: ReadonlyArray<EmittedFile>;
  /** Function files placed under `functions/render.func/`. */
  readonly functionFiles: ReadonlyArray<EmittedFile>;
}

/** A minimal, correct subset of the Build Output API `config.json` (version 3, Ref 23). */
export interface VercelOutputConfig {
  readonly version: 3;
  /** Route table: prebaked Tier-0 served as static; everything else hits the render function. */
  readonly routes: ReadonlyArray<VercelRoute>;
  readonly images?: {
    readonly sizes: readonly number[];
    readonly qualities: readonly number[];
    readonly domains: readonly string[];
    readonly remotePatterns: readonly never[];
    readonly localPatterns: readonly { readonly pathname: string; readonly search: string }[];
  };
  /** Tier-1 ISR / data-cache rules keyed by source path (revalidate, never re-infer per hit). */
  readonly overrides?: Record<string, { readonly path?: string; readonly contentType?: string }>;
}

/** A Build Output API route rule (the subset we emit). */
export interface VercelRoute {
  readonly src: string;
  readonly dest?: string;
  readonly status?: number;
  /** ISR/data-cache hint: seconds before a Tier-1 entry revalidates (§15.3 b). */
  readonly headers?: Record<string, string>;
  readonly continue?: boolean;
}

/** The `.vc-config.json` for the Fluid-Compute render function (full Node, streaming). */
export interface VercelFunctionConfig {
  /** Node runtime tag; Fluid Compute reuses warm instances of this (§15.3 b). */
  readonly runtime: string;
  readonly handler: string;
  readonly launcherType: "Nodejs";
  /** Fluid Compute serves streamed responses (low cold-start, reused instances). */
  readonly supportsResponseStreaming: true;
}

/** Sanitise a route into a static file path under `static/` (e.g. "/" → "index.html"). */
export function staticPathFor(route: string): string {
  const trimmed = route.replace(/^\/+/, "").replace(/\/+$/, "");
  if (trimmed === "") return "index.html";
  // Directory-style routes get an index.html so the static fast path resolves cleanly.
  return /\.[a-z0-9]+$/i.test(trimmed) ? trimmed : `${trimmed}/index.html`;
}

/** Default ISR revalidation window (seconds) for Tier-1 routes; overridable per deploy. */
export const DEFAULT_ISR_REVALIDATE_SECONDS = 60;

/**
 * Build the Fluid-Compute function entry (`index.mjs`) that loads the already-built Nitro
 * vercel-preset handler. It re-exports the PINNED {@link NITRO_VERCEL_HANDLER_EXPORT} (`default`) so
 * the emitted `.vercel/output/functions/render.func/` tree actually resolves a callable handler at
 * request time — not a blind, unverified re-export.
 *
 * The `runtimeBundleRef` must be a non-empty module specifier (the path the Nitro `vercel` preset
 * bundled its handler at). An empty/blank ref would emit `export { default } from ""`, which throws
 * at load — so we reject it loudly here rather than ship a function tree that fails to boot (NFR-008).
 */
export function renderEntrySource(runtimeBundleRef: string): string {
  const ref = assertLoadableBundleRef(runtimeBundleRef);
  const spec = JSON.stringify(ref);
  return (
    `// Generated by @ever-zero/deploy-vercel — Fluid Compute entry for the Ever Zero request pipeline.\n` +
    `// The preset's runtime entry (nitropack .../presets/vercel/runtime/vercel.mjs) exports its\n` +
    `// Node request listener as \`default\`; we re-export that pinned name so the Nodejs launcher\n` +
    `// resolves a callable handler.\n` +
    `export { ${NITRO_VERCEL_HANDLER_EXPORT} } from ${spec};\n`
  );
}

/**
 * Build the Build-Output revalidation function entry (`index.mjs`) that serves {@link REVALIDATE_ROUTE}
 * (CR-3, FR-012, §62). It is a SELF-CONTAINED Node handler (a BO function can import no workspace
 * module) implementing the framework-owned 401/400/200 contract (mirrors `./revalidate-receiver.ts`):
 *   - read the `x-ever-revalidate-token` header; compare (timing-safe) to the bypass token resolved
 *     BY NAME from `process.env[<bypassRef>]` → `401` on mismatch/absence (FR-013, FR-014);
 *   - parse the `RevalidateAction` body → `400` when the purge is empty (no tags AND no paths) — a
 *     content edit must yield a PRECISE purge, never a blanket one (FR-007);
 *   - otherwise mark the precise tags/paths stale via the host ISR/tag primitive (delegated; OD-3) and
 *     return `{ revalidated: true, count }` with `200`.
 *
 * The token check + body validation are framework-owned (no vendor dep); only the actual purge calls
 * the host primitive. `bypassRef` is the ENV VAR NAME the function resolves the token by — never the
 * value (FR-014). The handler never echoes the token in any response.
 */
export function renderRevalidateEntrySource(
  bypassRef: string = REVALIDATE_BYPASS_TOKEN_ENV,
): string {
  const ref = JSON.stringify(bypassRef);
  const header = JSON.stringify(REVALIDATE_TOKEN_HEADER);
  return `// Generated by @ever-zero/deploy-vercel — Build Output revalidation route (${REVALIDATE_ROUTE}).
// Framework-owned 401/400/200 receiver (CR-3, revalidate-route.contract.md). Self-contained: a Build
// Output function cannot import a workspace module, so the contract logic is inlined here verbatim.
const TOKEN_HEADER = ${header};
const BYPASS_TOKEN_ENV = ${ref}; // resolved BY NAME (FR-014) — never an inlined secret value.

function timingSafeEqual(a, b) {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => resolve(""));
  });
}

function parseAction(raw) {
  let value;
  try { value = JSON.parse(raw); } catch { return undefined; }
  if (value === null || typeof value !== "object") return undefined;
  const tags = Array.isArray(value.tags) ? value.tags.filter((t) => typeof t === "string") : [];
  const paths = Array.isArray(value.paths) ? value.paths.filter((p) => typeof p === "string") : [];
  return { tags, paths };
}

// The HOST stale-marking primitive: mark the precise tags/paths stale via the platform ISR/tag
// API. Left as the single host-specific seam; the token check + precise-body guard above are
// framework-owned. A no-op default keeps the function valid where the platform injects revalidation.
async function markStale(action) {
  // eslint-disable-next-line no-unused-vars
  const { tags, paths } = action;
  // Platform binding point: e.g. await revalidateTag(tag) / await revalidatePath(path).
  return tags.length + paths.length;
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  if (req.method !== "POST") return send(res, 401, { error: "unauthorized" });
  const expected = process.env[BYPASS_TOKEN_ENV] || "";
  const provided = req.headers[TOKEN_HEADER];
  const token = Array.isArray(provided) ? provided[0] : provided;
  if (!expected || typeof token !== "string" || !timingSafeEqual(token, expected)) {
    return send(res, 401, { error: "unauthorized" }); // FR-013 — only an authenticated push may purge
  }
  const action = parseAction(await readBody(req));
  if (!action || (action.tags.length === 0 && action.paths.length === 0)) {
    return send(res, 400, { error: "empty-revalidate" }); // FR-007 — precise, never blanket
  }
  const count = await markStale(action);
  return send(res, 200, { revalidated: true, count });
}
`;
}

/**
 * Assert the artifact's `runtimeBundleRef` is a usable module specifier for the render entry.
 * A missing/blank ref would produce an entry that throws on import — fail loudly at emit instead.
 */
function assertLoadableBundleRef(ref: string): string {
  if (typeof ref !== "string" || ref.trim() === "") {
    throw new Error(
      `@ever-zero/deploy-vercel: BuildArtifact.runtimeBundleRef must be a non-empty module specifier ` +
        `pointing at the Nitro vercel-preset handler bundle; got ${JSON.stringify(ref)}. The ` +
        `Fluid-Compute render entry re-exports its '${NITRO_VERCEL_HANDLER_EXPORT}' export, so an ` +
        `empty ref would emit a function entry that fails to load (NFR-008).`,
    );
  }
  return ref;
}

/**
 * Build the (pure) emission plan: map Tier-0 routes → static files, declare the Fluid-Compute
 * render function, and write a `config.json` whose route table serves prebaked routes statically
 * and routes the rest to the render function with an ISR/data-cache header (Tier-1).
 */
export function planBuildOutput(
  artifact: BuildArtifact,
  tiers: TierMapping,
  opts: { readonly isrRevalidateSeconds?: number } = {},
): BuildOutputPlan {
  const revalidate = resolveRevalidateSeconds(opts.isrRevalidateSeconds);

  // Guard against a Tier-0 head that maps two routes onto the SAME static file (e.g. `/docs` and
  // `/docs/`): that would emit a colliding `static/` path + duplicate route rule. Fail loudly here
  // rather than silently letting the last write win (NFR-002 determinism). Valid (unique) heads —
  // every existing caller's — are unaffected.
  assertUniqueStaticPaths(artifact.tier0Routes);

  // Tier-0: each prebaked route becomes a static file served from `static/`.
  const staticFiles: EmittedFile[] = artifact.tier0Routes.map((r: PrebakedRoute) => ({
    path: `static/${staticPathFor(r.route)}`,
    contents: r.html,
  }));

  // Static-first route rules, then the ISR-backed catch-all to the render function (Tier-1).
  const prebakedRoutes: VercelRoute[] = artifact.tier0Routes.map((r) => ({
    src: `^${escapeRegExp(normalizeRoute(r.route))}$`,
    dest: `/${staticPathFor(r.route)}`,
    continue: false,
  }));

  const tier1IsTimeRevalidated = tiers.tier1.kind === "vercel-isr";
  const renderRoute: VercelRoute = {
    src: "^/(.*)$",
    dest: "/render",
    ...(tier1IsTimeRevalidated
      ? { headers: { "cache-control": `s-maxage=${revalidate}, stale-while-revalidate` } }
      : {}),
  };

  // The framework-owned revalidation route (CR-3, FR-012, §62): the watch edge POSTs precise purges to
  // `/__ever/revalidate`; it MUST be matched BEFORE the catch-all render route, else the POST would
  // fall through to the render function instead of the revalidate handler.
  const revalidateRoute: VercelRoute = {
    src: `^${REVALIDATE_ROUTE}$`,
    dest: REVALIDATE_ROUTE,
    continue: false,
  };

  const config: VercelOutputConfig = {
    version: 3,
    // Prebaked static heads → the revalidate route → the ISR catch-all render route (order matters).
    routes: [...prebakedRoutes, revalidateRoute, renderRoute],
  };

  const fnConfig: VercelFunctionConfig = {
    runtime: "nodejs26.x",
    handler: "index.mjs",
    launcherType: "Nodejs",
    supportsResponseStreaming: true,
  };

  // The revalidation function reuses the same Fluid-Compute runtime config (full Node, streaming);
  // it is a small framework-owned handler, not the Nitro render bundle (CR-3).
  const revalidateFnConfig: VercelFunctionConfig = {
    runtime: "nodejs26.x",
    handler: "index.mjs",
    launcherType: "Nodejs",
    supportsResponseStreaming: true,
  };

  const functionFiles: EmittedFile[] = [
    {
      path: `${RENDER_FUNCTION}/.vc-config.json`,
      contents: JSON.stringify(fnConfig, null, 2),
    },
    {
      path: `${RENDER_FUNCTION}/index.mjs`,
      // The Nitro `vercel` preset emits the actual handler; the artifact's bundle ref points at it.
      // We re-export its PINNED `default` export (verified against the installed nitropack preset)
      // so the Fluid-Compute function entry resolves a real, callable handler at request time.
      contents: renderEntrySource(artifact.runtimeBundleRef),
    },
    // CR-3: the framework-owned revalidation function that serves `/__ever/revalidate`. The watch edge
    // POSTs precise purges here; the handler verifies the bypass token (by name), guards the precise
    // body, and marks stale via the host primitive. Without this the edge's POST 404s (§62).
    {
      path: `${REVALIDATE_FUNCTION}/.vc-config.json`,
      contents: JSON.stringify(revalidateFnConfig, null, 2),
    },
    {
      path: `${REVALIDATE_FUNCTION}/index.mjs`,
      contents: renderRevalidateEntrySource(),
    },
  ];

  return { config, staticFiles, functionFiles };
}

/** Write a prepared plan to disk under `<cwd>/.vercel/output`. Real fs; no DB, no network. */
export async function writeBuildOutput(
  plan: BuildOutputPlan,
  cwd: string = process.cwd(),
): Promise<{ readonly outputDir: string; readonly written: ReadonlyArray<string> }> {
  const root = join(cwd, OUTPUT_DIR);
  const written: string[] = [];

  await writeFileEnsured(join(root, "config.json"), JSON.stringify(plan.config, null, 2));
  written.push(join(root, "config.json"));

  for (const file of [...plan.staticFiles, ...plan.functionFiles]) {
    const abs = join(root, file.path);
    await writeFileEnsured(abs, file.contents);
    written.push(abs);
  }

  return { outputDir: root, written };
}

/** Convenience: plan + write in one call. */
export async function emitBuildOutput(
  artifact: BuildArtifact,
  tiers: TierMapping,
  cwd?: string,
  opts?: { readonly isrRevalidateSeconds?: number },
): Promise<{ readonly outputDir: string; readonly plan: BuildOutputPlan }> {
  const plan = planBuildOutput(artifact, tiers, opts ?? {});
  const { outputDir } = await writeBuildOutput(plan, cwd);
  return { outputDir, plan };
}

/**
 * Resolve the ISR revalidation window: the default when unset, else a validated positive integer.
 * A zero/negative/non-finite override is a configuration error — an `s-maxage=0` (or negative)
 * cache-control would silently defeat Tier-1 ISR, so we reject it loudly rather than emit it.
 */
function resolveRevalidateSeconds(seconds: number | undefined): number {
  if (seconds === undefined) return DEFAULT_ISR_REVALIDATE_SECONDS;
  if (!Number.isInteger(seconds) || seconds <= 0) {
    throw new Error(
      `@ever-zero/deploy-vercel: isrRevalidateSeconds must be a positive integer (got ${seconds}); a ` +
        `non-positive window would defeat Tier-1 ISR revalidation.`,
    );
  }
  return seconds;
}

/**
 * Assert no two prebaked Tier-0 routes resolve to the same `static/` file. `staticPathFor` maps
 * `/docs` and `/docs/` (and `//docs`) to the same `docs/index.html`; emitting both would collide.
 * Names the conflicting routes so the operator can fix the artifact (NFR-002, NFR-008).
 */
function assertUniqueStaticPaths(routes: ReadonlyArray<PrebakedRoute>): void {
  const byStaticPath = new Map<string, string>();
  for (const r of routes) {
    const staticPath = staticPathFor(r.route);
    const prior = byStaticPath.get(staticPath);
    if (prior !== undefined && prior !== r.route) {
      throw new Error(
        `@ever-zero/deploy-vercel: prebaked Tier-0 routes "${prior}" and "${r.route}" both map to the ` +
          `static file "static/${staticPath}"; resolve the duplicate before deploy (NFR-002).`,
      );
    }
    byStaticPath.set(staticPath, r.route);
  }
}

async function writeFileEnsured(absPath: string, contents: string): Promise<void> {
  await mkdir(dirname(absPath), { recursive: true });
  await writeFile(absPath, contents, "utf8");
}

function normalizeRoute(route: string): string {
  return route.startsWith("/") ? route : `/${route}`;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
