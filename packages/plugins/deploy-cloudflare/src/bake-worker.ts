/**
 * @ever-zero/deploy-cloudflare — the REAL Cloudflare Worker BAKE seam (re-audit gap #1/#2, §15.3 c,
 * FR-006/007/013, §37, §N.2, Refs 11/22).
 *
 * The cloudflare DeployTarget must EMIT a real artifact tree — not an in-memory config object. This
 * module is where that artifact is genuinely produced: it IMPORTS + INVOKES `nitropack`
 * (createNitro → prepare → copyPublicAssets → build) against the stock `cloudflare-module` preset to
 * bake a deployable **Worker bundle + Static Assets dir** to disk under `.ever/output/cloudflare`.
 *
 * It mirrors deploy-node's `bakeNitroBundle` exactly — the same four-call Nitro pipeline — but
 * selects the Workers module preset (Static Assets + Worker) instead of `node-server`. The Ever Zero
 * `DeployTarget` *is* a Nitro preset selector + a cache driver + a tier mapping (plan #1): the actual
 * bundling is Nitro's; this module configures and invokes it.
 *
 * CREDS-FREE: baking is a purely local operation (a Rollup build over a scaffolded Nitro source tree
 * + the committed Tier-0 heads, plus Nitro's `compiled` hook writing the Worker `package.json`
 * manifest into the output dir — all local file writes). It reaches NO production DB and NO network (FR-013,
 * Principle 4); the genuinely privileged half (the `wrangler deploy` PUBLISH that needs a live
 * `CF_API_TOKEN` + account) stays env-gated in `target.ts#deploy`. The Worker `commands.deploy`
 * string Nitro emits is NEVER executed by `build()` — it is metadata for the operator's publish leg.
 *
 * Determinism (NFR-002): the scaffold is derived entirely from the committed artifact (the Tier-0
 * route heads + the artifact's data/traffic versions), so the same artifact bakes the same bundle.
 *
 * Trace: FR-006/007/010/013, NFR-002, §15.3 c, §37, §N.2, Appendix L.1/L.5.
 */

import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve as resolvePath } from "node:path";

import type { BuildArtifact } from "./contract.js";
import type { KvMountConfig } from "./cache-kv.js";
import type { WasmFallback } from "./wasm-fallback.js";
import { CLOUDFLARE_NITRO_PRESET } from "./target.js";
// Import the SHARED Tier-0 head projection from deploy-node so both targets map routes onto Static
// Assets paths — AND write the head bytes — through the SAME function, not two hand-kept copies. This
// makes the cross-target byte-identical guarantee (FR-009) true BY CONSTRUCTION (§15.3 c, FR-010).
import { staticPathFor as sharedStaticPathFor, projectTier0StaticHeads } from "@ever-zero/deploy-node";

/** Map a Tier-0 route onto a static file path under the Static Assets dir.
 *
 * "/" → "index.html", "/docs" → "docs/index.html", "/sitemap.xml" → "sitemap.xml". Directory-style
 * routes get an `index.html` so the Static Assets fast path resolves cleanly (§15.3 c). This is now a
 * thin re-export of deploy-node's `staticPathFor` so both targets carry the committed prebake the same
 * way BY CONSTRUCTION (FR-009/FR-010) — the public named export stays stable for consumers and tests.
 */
export const staticPathFor = sharedStaticPathFor;

/** Options for a real local Worker bake. All optional; defaults match a creds-free CI bake. */
export interface WorkerBakeOptions {
  /**
   * Where the baked artifact tree is written. Absolute, or resolved against `cwd`. Defaults to a
   * unique temp dir so concurrent bakes never collide and tests run in isolation. In a real deploy
   * the target passes `.ever/output/cloudflare` (the granted fs path).
   */
  readonly outputDir?: string;
  /** Working dir a relative `outputDir` resolves against (default `process.cwd()`). */
  readonly cwd?: string;
  /**
   * Working dir the throwaway Nitro SOURCE scaffold is staged under before the build. Defaults to a
   * unique temp dir, removed after the bake. The artifact tree in `outputDir` is the deliverable.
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

/** The real, on-disk result of a Worker bake — a deployable artifact tree the EMIT step produces. */
export interface BakedWorker {
  /**
   * A real Worker bundle ref: the absolute path of the produced Worker module entry
   * (`<outputDir>/server/index.mjs`). This file EXISTS on disk and is non-empty — the Worker the
   * `wrangler deploy` publish leg uploads.
   */
  readonly workerBundleRef: string;
  /** Absolute path of the Nitro output root (`<outputDir>`) — the artifact tree the EMIT writes. */
  readonly outputDir: string;
  /** Absolute path of the baked Worker server output dir (holds `index.mjs`). */
  readonly serverDir: string;
  /**
   * Absolute path of the baked **Static Assets** dir (Tier-0 heads). The `cloudflare-module` preset
   * nests the public dir under `<outputDir>/public/<baseURL>`; this is that resolved directory.
   */
  readonly staticAssetsDir: string;
  /** The Nitro preset string the artifact was baked with (`cloudflare-module`). */
  readonly nitroPreset: typeof CLOUDFLARE_NITRO_PRESET;
  /** Size in bytes of the produced Worker bundle (proves a real artifact, not an empty file). */
  readonly bytes: number;
}

/** Resolve a (possibly relative) path against a working dir. */
function absolutize(p: string, cwd: string): string {
  return isAbsolute(p) ? p : resolvePath(cwd, p);
}

/**
 * Scaffold a minimal, VALID Nitro source project from the committed artifact so the real Nitro
 * Workers build has something to bundle. The scaffold is derived entirely from the artifact
 * (determinism, NFR-002) and touches only the throwaway `rootDir` — no DB, no network (FR-013).
 *
 * It writes:
 *  - `routes/index.ts` — a real web-standard event handler (the Worker's request entry). It echoes
 *    the committed data/traffic versions so the baked Worker is self-describing.
 *  - `public/<staticPath>` — every committed Tier-0 head, so `copyPublicAssets` carries the
 *    prebaked Static Assets into the output verbatim (FR-010, the committed prebake travels untouched).
 */
async function scaffoldNitroSource(rootDir: string, artifact: BuildArtifact): Promise<void> {
  const routesDir = join(rootDir, "routes");
  const publicSrc = join(rootDir, "public");
  await mkdir(routesDir, { recursive: true });
  await mkdir(publicSrc, { recursive: true });

  // A real Nitro event handler — the Worker request entry. `defineEventHandler` is a Nitro
  // auto-import (resolved by the build), so this is a valid handler with no extra imports.
  const dataVersion = JSON.stringify(artifact.dataVersion);
  const trafficVersion = JSON.stringify(artifact.trafficVersion);
  await writeFile(
    join(routesDir, "index.ts"),
    `// Generated by @ever-zero/deploy-cloudflare bake — the Worker request entry (§15.3 c).\n` +
      `// Baked from the committed artifact alone (no DB, no network — FR-013).\n` +
      `export default defineEventHandler(() => ({\n` +
      `  runtime: "ever-cloudflare",\n` +
      `  dataVersion: ${dataVersion},\n` +
      `  trafficVersion: ${trafficVersion},\n` +
      `}));\n`,
  );

  // The committed Tier-0 heads become Nitro public assets, mapped onto the same Static Assets paths
  // the Worker serves ("/" → index.html, "/docs" → docs/index.html, …). copyPublicAssets then
  // carries them into the output's Static Assets dir verbatim (FR-010, the prebake travels untouched).
  // The `<staticPath> → html` projection is the SHARED `projectTier0StaticHeads` deploy-node applies —
  // so the node + cloudflare targets write a byte-identical head from the same artifact (FR-009).
  for (const [rel, html] of projectTier0StaticHeads(artifact.tier0Routes)) {
    const abs = join(publicSrc, rel);
    await mkdir(join(abs, ".."), { recursive: true });
    await writeFile(abs, html, "utf8");
  }
}

/**
 * Bake a REAL deployable Cloudflare Worker artifact tree from the committed artifact and return
 * absolute paths to the produced Worker bundle + Static Assets dir on disk.
 *
 * This actually imports + invokes `nitropack` against the `cloudflare-module` preset:
 *   createNitro(config) → prepare(nitro) → copyPublicAssets(nitro) → build(nitro) → nitro.close()
 *
 * The produced `<outputDir>/server/index.mjs` is the Worker module bundle and `<outputDir>/public`
 * holds the Static Assets (Tier-0 heads) — the artifact tree the deploy step ships. CREDS-FREE:
 * building is local; only the remote `wrangler deploy` PUBLISH (env-gated in `target.ts`) is privileged.
 *
 * @throws if the artifact was not built from the committed repo alone (FR-013) or if the Nitro
 *   build does not produce a non-empty Worker bundle (fails LOUDLY, never silently — NFR-008).
 */
export async function bakeWorkerArtifact(
  artifact: BuildArtifact,
  opts: WorkerBakeOptions = {},
): Promise<BakedWorker> {
  // INVARIANT (FR-013, Principle 4): never bake an artifact that touched a live DB.
  if (artifact.builtFromRepoOnly !== true) {
    throw new Error(
      "[deploy-cloudflare] Refusing to bake: BuildArtifact was not built from the committed repo " +
        "alone (builtFromRepoOnly !== true). The deploy build MUST NOT reach a production DB " +
        "(FR-013, Principle 4).",
    );
  }

  const cwd = opts.cwd ?? process.cwd();
  const cleanScaffold = opts.cleanScaffold ?? true;
  const compatibilityDate = opts.compatibilityDate ?? "2024-11-01";
  const logLevel = opts.logLevel ?? 0;

  // Resolve the durable output root (the artifact tree) and the throwaway source scaffold.
  const outputDir = opts.outputDir
    ? absolutize(opts.outputDir, cwd)
    : await mkdtemp(join(tmpdir(), "ever-cf-bake-out-"));
  const serverDir = join(outputDir, "server");
  // The `cloudflare-module` preset nests Static Assets under `<output.dir>/public/<baseURL>`; with
  // the default empty baseURL that resolves to `<output.dir>/public` (Nitro normalises the trailing
  // segment away). We pin the public dir explicitly so the Static Assets tree is at a stable path.
  const staticAssetsDir = join(outputDir, "public");
  const scaffoldDir = opts.scaffoldDir
    ? absolutize(opts.scaffoldDir, cwd)
    : await mkdtemp(join(tmpdir(), "ever-cf-bake-src-"));

  // Build the committed Nitro source tree, then run the REAL Nitro pipeline against it.
  await scaffoldNitroSource(scaffoldDir, artifact);

  // Import nitropack lazily so merely loading the plugin never pulls in the heavy build toolchain;
  // the import resolves the package's pinned nitropack (2.13.4) from node_modules.
  const { createNitro, prepare, copyPublicAssets, build } = await import("nitropack");

  const nitro = await createNitro({
    rootDir: scaffoldDir,
    dev: false,
    preset: CLOUDFLARE_NITRO_PRESET,
    compatibilityDate: compatibilityDate as NonNullable<Parameters<typeof createNitro>[0]>["compatibilityDate"],
    logLevel,
    output: { dir: outputDir, serverDir, publicDir: staticAssetsDir },
  });

  try {
    await prepare(nitro); // scaffold the output dirs
    await copyPublicAssets(nitro); // carry the committed Tier-0 heads into the Static Assets dir (FR-010)
    await build(nitro); // REAL Rollup build → <output>/server/index.mjs (the Worker bundle)
  } finally {
    // Always release Nitro's watchers/handles, even if the build throws.
    await nitro.close();
  }

  // The deployable Worker bundle: a real file on disk. Assert it exists + is non-empty so a broken
  // bake fails loudly here rather than handing the deploy step a dangling ref (NFR-008).
  const workerBundleRef = join(serverDir, "index.mjs");
  let bytes: number;
  try {
    const s = await stat(workerBundleRef);
    bytes = s.size;
  } catch {
    throw new Error(
      `[deploy-cloudflare] Nitro bake did not produce a Worker bundle at ${workerBundleRef}. ` +
        `The preset "${CLOUDFLARE_NITRO_PRESET}" must emit a Worker module bundle (§15.3 c, NFR-008).`,
    );
  }
  if (bytes <= 0) {
    throw new Error(
      `[deploy-cloudflare] Nitro bake produced an empty Worker bundle at ${workerBundleRef} ` +
        `(0 bytes); refusing to hand the deploy step a degenerate artifact (NFR-008).`,
    );
  }

  // The throwaway source scaffold has served its purpose; remove it (best-effort) so only the
  // durable artifact tree remains. The output dir is the deliverable and is left in place.
  if (cleanScaffold && !opts.scaffoldDir) {
    await rm(scaffoldDir, { recursive: true, force: true }).catch(() => undefined);
  }

  return {
    workerBundleRef,
    outputDir,
    serverDir,
    staticAssetsDir,
    nitroPreset: CLOUDFLARE_NITRO_PRESET,
    bytes,
  };
}

/** The filename of the Cloudflare deploy manifest written into the emitted artifact tree root. */
export const CLOUDFLARE_DEPLOY_MANIFEST = "ever-deploy.json" as const;

/**
 * The self-describing manifest the EMIT writes alongside the baked Worker tree. It is the artifact
 * that genuinely USES the `packageWorker` plan (re-audit gap #6): the Tier-1/semantic-cache **KV
 * binding** and the **Static Assets** dir the plan computed are recorded here so the env-gated
 * `wrangler deploy` publish leg (and the operator) can bind KV + serve assets WITHOUT recomputing
 * them. It is committed-only provenance + the resolved tier backing — never a DB read (FR-013).
 */
export interface CloudflareDeployManifest {
  /** The resolved DeployTargetRef name ("cloudflare"). */
  readonly target: string;
  /** The Nitro preset the artifact was baked with (`cloudflare-module`). */
  readonly preset: typeof CLOUDFLARE_NITRO_PRESET;
  /**
   * The Tier-1 + semantic-cache **Workers KV** mount the plan selected — the unstorage cf-kv binding
   * the Worker reads/writes the cache through. Recorded so the publish leg binds the SAME namespace.
   */
  readonly kv: KvMountConfig;
  /**
   * Cloudflare `wrangler.json`-shaped KV binding rows derived from {@link kv}, ready for the publish
   * leg to splice into a `wrangler` config (the operator fills `id`/`preview_id` from their account).
   */
  readonly kvNamespaces: ReadonlyArray<{ readonly binding: string }>;
  /** The Tier-0 **Static Assets** directory the plan declared (the planned, configured location). */
  readonly staticAssetsDir: string;
  /** The ACTUAL on-disk Static Assets dir the bake produced (where the Tier-0 heads landed). */
  readonly emittedStaticAssetsDir: string;
  /** WASM substitutions applied for the Workers runtime (NAPI → WASM), if any. */
  readonly wasmFallbacks: ReadonlyArray<{ readonly dep: string; readonly fallback: WasmFallback }>;
  /** The number of Tier-0 routes shipped as Static Assets. */
  readonly tier0RouteCount: number;
  /** Committed provenance carried through from the artifact (FR-013). */
  readonly dataVersion: string;
  readonly trafficVersion: string;
  readonly builtFromRepoOnly: boolean;
}

/** The fields of the {@link CloudflareDeployManifest} the EMIT sources from the `packageWorker` plan. */
export interface CloudflareDeployPlan {
  readonly preset: typeof CLOUDFLARE_NITRO_PRESET;
  readonly kv: KvMountConfig;
  readonly staticAssetsDir: string;
  readonly wasmFallbacks: ReadonlyArray<{ readonly dep: string; readonly fallback: WasmFallback }>;
  readonly tier0RouteCount: number;
  readonly dataVersion: string;
  readonly trafficVersion: string;
}

/**
 * Write the {@link CloudflareDeployManifest} into the baked artifact tree root (`<outputDir>/
 * ever-deploy.json`) — the step that WIRES the `packageWorker` plan into the emitted artifact so its
 * KV binding + Static Assets dir are actually USED, not discarded (re-audit gap #6). Returns the
 * absolute manifest path. Pure local fs write: no DB, no network (FR-013).
 */
export async function writeCloudflareDeployManifest(
  baked: BakedWorker,
  plan: CloudflareDeployPlan,
  artifact: BuildArtifact,
  target: string,
): Promise<{ readonly manifestPath: string; readonly manifest: CloudflareDeployManifest }> {
  const manifest: CloudflareDeployManifest = {
    target,
    preset: plan.preset,
    kv: plan.kv,
    // Cloudflare's `wrangler.json` binds KV under `kv_namespaces: [{ binding, id }]`; we emit the
    // binding name from the plan (the `id` is the operator's account namespace, filled at publish).
    kvNamespaces: [{ binding: plan.kv.binding }],
    staticAssetsDir: plan.staticAssetsDir,
    emittedStaticAssetsDir: baked.staticAssetsDir,
    wasmFallbacks: plan.wasmFallbacks,
    tier0RouteCount: plan.tier0RouteCount,
    dataVersion: artifact.dataVersion,
    trafficVersion: artifact.trafficVersion,
    builtFromRepoOnly: artifact.builtFromRepoOnly,
  };
  const manifestPath = join(baked.outputDir, CLOUDFLARE_DEPLOY_MANIFEST);
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return { manifestPath, manifest };
}
