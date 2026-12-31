/**
 * @ever-zero/deploy-node — the REAL Nitro BAKE seam (re-audit gap #4, §15.3 d, FR-006/007, §37).
 *
 * The deploy step consumes a `BuildArtifact.runtimeBundleRef` — a web-standard Nitro build output
 * that must actually EXIST on disk. This module is where that bundle is genuinely produced: it
 * IMPORTS + INVOKES `nitropack` (createNitro → prepare → copyPublicAssets → build) to bake a
 * deployable, runtime-agnostic server bundle locally.
 *
 * CREDS-FREE: baking is a purely local operation (a Rollup build over a scaffolded Nitro source
 * tree + the committed Tier-0 heads). It reaches NO production DB and NO network (FR-013,
 * Principle 4); the genuinely privileged half (remote upload / process supervision) stays gated in
 * `target.ts#ship`. The Ever Zero `DeployPreset` selects the Nitro preset, so bun / deno-server /
 * deno-deploy bake through the SAME seam — no separate deploy-* package (FR-007, §72.6).
 *
 * Determinism (NFR-002): the scaffold is derived entirely from the committed artifact (the Tier-0
 * route heads + the artifact's data/traffic versions), so the same artifact bakes the same bundle.
 *
 * Trace: FR-006/007/013, NFR-002, §15.3 d, §37, §N.2, Appendix L.1/L.5.
 */

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve as resolvePath } from "node:path";

import type { BuildArtifact, DeployPreset } from "./deploy-target.js";
import { projectTier0StaticHeads } from "./static-path.js";

/**
 * The Nitro preset string each Ever Zero `DeployPreset` bakes through. Kept here (next to the bake) so
 * the mapping the build ACTUALLY uses lives beside `nitropack`'s invocation, never guessed.
 */
const NITRO_PRESET_FOR: Record<DeployPreset, string> = {
  "node-server": "node-server",
  bun: "bun",
  "deno-server": "deno-server",
  "deno-deploy": "deno-deploy",
};

/** Options for a real local bake. All optional; defaults match the standalone runtime. */
export interface BakeOptions {
  /** Ever Zero deploy preset → selects the Nitro preset baked (default `node-server`). */
  readonly preset?: DeployPreset;
  /**
   * Where the baked output is written. Absolute, or resolved against `cwd`. Defaults to a unique
   * temp dir so concurrent bakes never collide and tests run in isolation.
   */
  readonly outputDir?: string;
  /** Working dir a relative `outputDir` resolves against (default `process.cwd()`). */
  readonly cwd?: string;
  /**
   * Working dir the throwaway Nitro SOURCE scaffold is staged under before the build. Defaults to a
   * unique temp dir, removed after the bake. The bundle in `outputDir` is the durable deliverable.
   */
  readonly scaffoldDir?: string;
  /** When true (default), the scaffold source tree is removed after a successful build. */
  readonly cleanScaffold?: boolean;
  /**
   * Nitro compatibility date (silences the "please add compatibilityDate" warning and pins the
   * preset behaviour deterministically). Defaults to a fixed date so bakes are reproducible.
   */
  readonly compatibilityDate?: string;
  /** Nitro log level (0 = silent; default 0 so a creds-free bake is quiet in CI). */
  readonly logLevel?: number;
}

/** The real, on-disk result of a bake — a deployable bundle the deploy step can consume. */
export interface BakedBundle {
  /**
   * A real `runtimeBundleRef`: the absolute path of the produced web-standard server entry
   * (`<outputDir>/server/index.mjs`). This is the value `BuildArtifact.runtimeBundleRef` should
   * carry once a bake has actually run — it points at a file that EXISTS on disk.
   */
  readonly runtimeBundleRef: string;
  /** Absolute path of the Nitro output root (`<outputDir>`). */
  readonly outputDir: string;
  /** Absolute path of the baked server output dir (holds `index.mjs`). */
  readonly serverDir: string;
  /** Absolute path of the baked Tier-0 static head dir (the public dir). */
  readonly publicDir: string;
  /** The Nitro preset string the bundle was baked with. */
  readonly nitroPreset: string;
  /** Size in bytes of the produced server entry (proves a real artifact, not an empty file). */
  readonly bytes: number;
}

/** Resolve a (possibly relative) path against a working dir. */
function absolutize(p: string, cwd: string): string {
  return isAbsolute(p) ? p : resolvePath(cwd, p);
}

/**
 * Nitro serves public files before route middleware. Its request hook runs first,
 * so an agent can ask for the same URL as a browser and get the recorded body.
 * Only snapshot keys select a response. Serialize the data as entries to preserve arbitrary keys.
 */
function surfacePlugin(artifact: BuildArtifact): string {
  return `const surfaces = new Map(${JSON.stringify(Object.entries(artifact.surfaces ?? {}))});
const routes = new Map(${JSON.stringify(Object.entries(artifact.routeAudiences ?? {}))});

export default function install(app) {
  app.hooks.hook("request", (event) => {
    const { req, res } = event.node;
    if (req.method !== "GET" && req.method !== "HEAD") return;
    const url = event.path;
    const path = url.split("?", 1)[0];
    const route = routes.get(path);
    const direct = surfaces.get(path);
    let response = surfaces.get(url) ?? (direct?.ignoreSearch ? direct : undefined);
    if (!response && route) {
      const vary = res.getHeader("Vary");
      res.setHeader("Vary", vary ? vary + ", Accept" : "Accept");
      const types = String(req.headers.accept || "").toLowerCase().split(",")
        .map(item => item.split(";").map(part => part.trim()))
        .filter(([, ...params]) => !params.some(param => /^q\\s*=\\s*0(?:\\.0*)?$/.test(param)))
        .map(([type]) => type);
      if (types.includes("text/html")) return;
      if (types.includes("application/json")) response = surfaces.get(route.json);
      else if (types.includes("text/markdown") || types.includes("text/x-markdown")) {
        response = surfaces.get(route.markdown);
      }
    }
    if (!response) return;
    res.setHeader("Content-Type", response.contentType);
    res.end(req.method === "HEAD" ? undefined : response.body);
  });
}
`;
}

/**
 * Scaffold a minimal, VALID Nitro source project from the committed artifact so the real Nitro
 * build has something to bundle. The scaffold is derived entirely from the artifact (determinism,
 * NFR-002) and touches only the throwaway `rootDir` — no DB, no network (FR-013).
 *
 * It writes:
 *  - `routes/index.ts` — a real web-standard event handler (the long-running server's runtime
 *    entry). It echoes the committed data/traffic versions so the baked bundle is self-describing.
 *  - `plugins/ever-surfaces.mjs` when the snapshot has static responses for agents.
 *  - `public/<staticPath>` — every committed Tier-0 head, so `copyPublicAssets` carries the
 *    prebaked static head into `<outputDir>/public` exactly as the deploy step expects (§15.3 d).
 */
async function scaffoldNitroSource(rootDir: string, artifact: BuildArtifact): Promise<void> {
  const routesDir = join(rootDir, "routes");
  const publicSrc = join(rootDir, "public");
  await mkdir(routesDir, { recursive: true });
  await mkdir(publicSrc, { recursive: true });

  // A real Nitro event handler — the runtime entry the long-running process serves. `defineEventHandler`
  // is a Nitro auto-import (resolved by the build), so this is a valid handler with no extra imports.
  const dataVersion = JSON.stringify(artifact.dataVersion);
  const trafficVersion = JSON.stringify(artifact.trafficVersion);
  await writeFile(
    join(routesDir, "index.ts"),
    `// Generated by @ever-zero/deploy-node bake — the standalone runtime entry (§15.3 d).\n` +
      `// Baked from the committed artifact alone (no DB, no network — FR-013).\n` +
      `export default defineEventHandler(() => ({\n` +
      `  runtime: "ever-node",\n` +
      `  dataVersion: ${dataVersion},\n` +
      `  trafficVersion: ${trafficVersion},\n` +
      `}));\n`,
  );

  // Nitro discovers plugins in this static scaffold. Keep the response table beside
  // its route sources so a separate application entry can own its whole request path.
  const plugins = join(rootDir, "plugins");
  const file = join(plugins, "ever-surfaces.mjs");
  if (artifact.surfaces && Object.keys(artifact.surfaces).length > 0) {
    await mkdir(plugins, { recursive: true });
    await writeFile(file, surfacePlugin(artifact), "utf8");
  } else if (existsSync(file)) {
    // A caller-supplied scaffold may have held a previous snapshot.
    await writeFile(file, "export default () => {};\n", "utf8");
  }

  // The committed Tier-0 heads become Nitro public assets, mapped onto the same static paths the
  // deploy step resolves ("/" → index.html, "/docs" → docs/index.html, …). copyPublicAssets then
  // carries them into <outputDir>/public verbatim (FR-010, the committed prebake travels untouched).
  // The `<staticPath> → html` projection is the SHARED, exported `projectTier0StaticHeads` — the SAME
  // deterministic map the cloudflare bake writes, so both targets project a byte-identical head (FR-009).
  for (const [rel, html] of projectTier0StaticHeads(artifact.tier0Routes)) {
    const abs = join(publicSrc, rel);
    await mkdir(join(abs, ".."), { recursive: true });
    await writeFile(abs, html, "utf8");
  }
}

/**
 * Assert that the Nitro bake produced a REAL, non-empty server entry on disk and return its byte
 * size. Fails LOUDLY (never silently) when the entry is missing (the build emitted nothing) or is
 * present-but-empty (a degenerate 0-byte file), so the deploy step is never handed a dangling or
 * empty bundle ref (NFR-008). Exported so the missing/empty/non-empty branches are unit-tested
 * directly against a REAL file on disk without forcing the (always non-empty) Rollup build to misbehave.
 *
 * @param runtimeBundleRef absolute path of the expected server entry (`<output>/server/index.mjs`).
 * @param nitroPreset the Nitro preset string (for the diagnostic message).
 * @returns the file's byte size (always > 0 on success).
 */
export async function assertNonEmptyBundle(
  runtimeBundleRef: string,
  nitroPreset: string,
): Promise<number> {
  let bytes: number;
  try {
    const s = await stat(runtimeBundleRef);
    bytes = s.size;
  } catch {
    throw new Error(
      `Nitro bake did not produce a server entry at ${runtimeBundleRef}. ` +
        `The preset "${nitroPreset}" must emit a long-running server bundle (§15.3 d, NFR-008).`,
    );
  }
  if (bytes <= 0) {
    throw new Error(
      `Nitro bake produced an empty server entry at ${runtimeBundleRef} (0 bytes); ` +
        `refusing to hand the deploy step a degenerate bundle (NFR-008).`,
    );
  }
  return bytes;
}

/**
 * Bake a REAL deployable Nitro bundle from the committed artifact and return a real
 * `runtimeBundleRef` pointing at the produced server entry on disk.
 *
 * This actually imports + invokes `nitropack`:
 *   createNitro(config) → prepare(nitro) → copyPublicAssets(nitro) → build(nitro) → nitro.close()
 *
 * The produced `<outputDir>/server/index.mjs` is a web-standard, runtime-agnostic server bundle —
 * the deployable artifact the deploy step ships. CREDS-FREE: building is local; only the remote
 * UPLOAD (in `ship()`) is creds-gated.
 *
 * @throws if the artifact was not built from the committed repo alone (FR-013) or if the Nitro
 *   build does not produce a non-empty server entry (fails LOUDLY, never silently — NFR-008).
 */
export async function bakeNitroBundle(
  artifact: BuildArtifact,
  opts: BakeOptions = {},
): Promise<BakedBundle> {
  // INVARIANT (FR-013, Principle 4): never bake an artifact that touched a live DB.
  if (artifact.builtFromRepoOnly !== true) {
    throw new Error(
      "Refusing to bake: BuildArtifact was not built from the committed repo alone " +
        "(builtFromRepoOnly !== true). The deploy build MUST NOT reach a production DB " +
        "(FR-013, Principle 4).",
    );
  }

  const preset = opts.preset ?? "node-server";
  const nitroPreset = NITRO_PRESET_FOR[preset];
  const cwd = opts.cwd ?? process.cwd();
  const cleanScaffold = opts.cleanScaffold ?? true;
  const compatibilityDate = opts.compatibilityDate ?? "2024-11-01";
  const logLevel = opts.logLevel ?? 0;

  // Resolve the durable output root (the deliverable) and the throwaway source scaffold.
  const outputDir = opts.outputDir
    ? absolutize(opts.outputDir, cwd)
    : await mkdtemp(join(tmpdir(), "ever-bake-out-"));
  const serverDir = join(outputDir, "server");
  const publicDir = join(outputDir, "public");
  const scaffoldDir = opts.scaffoldDir
    ? absolutize(opts.scaffoldDir, cwd)
    : await mkdtemp(join(tmpdir(), "ever-bake-src-"));

  // Build the committed Nitro source tree, then run the REAL Nitro pipeline against it.
  await scaffoldNitroSource(scaffoldDir, artifact);

  // Import nitropack lazily so merely loading the plugin never pulls in the heavy build toolchain;
  // the import resolves the package's pinned nitropack (~2.13.4) from node_modules.
  const { createNitro, prepare, copyPublicAssets, build } = await import("nitropack");

  const nitro = await createNitro({
    rootDir: scaffoldDir,
    dev: false,
    preset: nitroPreset,
    compatibilityDate: compatibilityDate as NonNullable<Parameters<typeof createNitro>[0]>["compatibilityDate"],
    logLevel,
    output: { dir: outputDir, serverDir, publicDir },
  });

  try {
    await prepare(nitro); // scaffold the output dirs
    await copyPublicAssets(nitro); // carry the committed Tier-0 heads into <output>/public (FR-010)
    await build(nitro); // REAL Rollup build → <output>/server/index.mjs
  } finally {
    // Always release Nitro's watchers/handles, even if the build throws.
    await nitro.close();
  }

  // The deployable runtime bundle: a real file on disk. Assert it exists + is non-empty so a broken
  // bake fails loudly here rather than handing the deploy step a dangling ref (NFR-008).
  const runtimeBundleRef = join(serverDir, "index.mjs");
  const bytes = await assertNonEmptyBundle(runtimeBundleRef, nitroPreset);

  // The throwaway source scaffold has served its purpose; remove it (best-effort) so only the
  // durable bundle remains. The output dir is the deliverable and is left in place.
  if (cleanScaffold && !opts.scaffoldDir) {
    await rm(scaffoldDir, { recursive: true, force: true }).catch(() => undefined);
  }

  return { runtimeBundleRef, outputDir, serverDir, publicDir, nitroPreset, bytes };
}
