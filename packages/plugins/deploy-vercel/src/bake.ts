/**
 * @ever-zero/deploy-vercel — the in-package Nitro BAKE seam (re-audit #6, §15.3 b, FR-004/006/007).
 *
 * `build-output.ts` only LAYS OUT the Vercel Build Output API tree from an ALREADY-built bundle —
 * unlike deploy-node/deploy-cloudflare it never invoked `createNitro`, deferring the actual bundle
 * to an external `vc build`. This module closes that gap: it mirrors deploy-node's `bake.ts` so the
 * Vercel target SELF-BAKES a real, deployable bundle through the Nitro `vercel` preset, creds-free.
 *
 * It IMPORTS + INVOKES `nitropack` (createNitro → prepare → copyPublicAssets → build), with the
 * `vercel` preset selected, to produce a genuine `.vercel/output/` Build Output API v3 tree on disk:
 *   <outputDir>/
 *     config.json                              # Build Output API v3 (written by the preset)
 *     functions/__fallback.func/
 *       index.mjs                              # the REAL compiled Fluid-Compute handler bundle
 *       .vc-config.json                        # runtime + launcherType + supportsResponseStreaming
 *     static/<route>.html                      # the committed Tier-0 heads (copyPublicAssets)
 *
 * The produced `functions/__fallback.func/index.mjs` is the value `BuildArtifact.runtimeBundleRef`
 * should carry once a bake has run — a file that EXISTS on disk, not a `nitro://unbaked` placeholder.
 *
 * CREDS-FREE: baking is a purely local Rollup build over a scaffolded Nitro source tree + the
 * committed Tier-0 heads. It reaches NO production DB and NO network (FR-013, Principle 4); the
 * genuinely privileged half — the UPLOAD of `.vercel/output/` (`vc deploy --prebuilt`) — stays
 * env-gated in `target.ts` (it only runs once Vercel sets `VERCEL_URL`). Determinism (NFR-002): the
 * scaffold is derived entirely from the committed artifact, so the same artifact bakes the same tree.
 *
 * Trace: FR-004/006/007/013, NFR-002, §15.3 b, §37, §N.2, Ref 23, Appendix L.1/L.5.
 */

import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve as resolvePath } from "node:path";

import type { BuildArtifact } from "./contract.js";
import { OUTPUT_DIR, staticPathFor } from "./build-output.js";

/**
 * The Nitro preset the Vercel target bakes through. PINNED here (next to the `createNitro` call) so
 * the mapping the build ACTUALLY uses lives beside `nitropack`'s invocation, never guessed. The
 * `vercel` preset emits a Build Output API v3 tree (full Node on Fluid Compute) — see `target.ts`
 * `NITRO_VERCEL_PRESET` for the same value at the packaging seam.
 */
export const NITRO_VERCEL_PRESET = "vercel" as const;

/**
 * The function dir the Nitro `vercel` preset bundles its compiled handler into, relative to
 * `<outputDir>`. PINNED, not guessed: the preset config sets `output.serverDir` to
 * `{{ output.dir }}/functions/__fallback.func` (see
 * `nitropack/dist/presets/vercel/preset.mjs`), and `generateFunctionFiles` writes the handler there
 * as `index.mjs` with a `.vc-config.json` whose `handler` is `"index.mjs"`. The deploy step's
 * laid-out re-export wrapper (`functions/render.func` — `RENDER_FUNCTION` in `build-output.ts`)
 * wraps THIS baked bundle, so the two are kept distinct on disk.
 */
export const VERCEL_FALLBACK_FUNCTION = "functions/__fallback.func";

/** The compiled handler entry the preset writes inside {@link VERCEL_FALLBACK_FUNCTION}. */
export const VERCEL_FUNCTION_ENTRY = "index.mjs";

/** Options for a real local Vercel bake. All optional; defaults match a creds-free CI bake. */
export interface BakeVercelOptions {
  /**
   * Where the `.vercel/output/` Build Output tree is written. Absolute, or resolved against `cwd`.
   * Defaults to a unique temp dir so concurrent bakes never collide and tests run in isolation.
   * (The Nitro `vercel` preset normally anchors this at `<rootDir>/.vercel/output`; we override it
   * so the durable deliverable lands at a caller-controlled, isolated location.)
   */
  readonly outputDir?: string;
  /** Working dir a relative `outputDir` resolves against (default `process.cwd()`). */
  readonly cwd?: string;
  /**
   * Working dir the throwaway Nitro SOURCE scaffold is staged under before the build. Defaults to a
   * unique temp dir, removed after the bake. The tree in `outputDir` is the durable deliverable.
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

/** The real, on-disk result of a Vercel bake — a deployable Build Output tree the upload ships. */
export interface BakedVercelBundle {
  /**
   * A real `runtimeBundleRef`: the absolute path of the compiled Fluid-Compute handler bundle the
   * Nitro `vercel` preset produced (`<outputDir>/functions/__fallback.func/index.mjs`). This is the
   * value `BuildArtifact.runtimeBundleRef` should carry once a bake has actually run — it points at a
   * file that EXISTS on disk, not a placeholder ref the external `vc build` would later have to fill.
   */
  readonly runtimeBundleRef: string;
  /** Absolute path of the `.vercel/output/` Build Output API root (`<outputDir>`). */
  readonly outputDir: string;
  /** Absolute path of the baked Fluid-Compute function dir (holds `index.mjs` + `.vc-config.json`). */
  readonly functionDir: string;
  /** Absolute path of the Build Output API `config.json` (version 3) the preset wrote. */
  readonly configPath: string;
  /** Absolute path of the baked static dir (the committed Tier-0 heads carried by copyPublicAssets). */
  readonly staticDir: string;
  /** The Nitro preset string the tree was baked with (always {@link NITRO_VERCEL_PRESET}). */
  readonly nitroPreset: string;
  /** Size in bytes of the produced handler entry (proves a real artifact, not an empty file). */
  readonly bytes: number;
}

/** Resolve a (possibly relative) path against a working dir. */
function absolutize(p: string, cwd: string): string {
  return isAbsolute(p) ? p : resolvePath(cwd, p);
}

/**
 * Scaffold a minimal, VALID Nitro source project from the committed artifact so the real Nitro
 * `vercel` build has something to bundle. The scaffold is derived entirely from the artifact
 * (determinism, NFR-002) and touches only the throwaway `rootDir` — no DB, no network (FR-013).
 *
 * It writes:
 *  - `routes/index.ts` — a real web-standard event handler (the Fluid-Compute runtime entry). It
 *    echoes the committed data/traffic versions so the baked bundle is self-describing.
 *  - `public/<staticPath>` — every committed Tier-0 head, so `copyPublicAssets` carries the prebaked
 *    static head into `<outputDir>/static` exactly as the Build Output contract expects (§15.3 b).
 */
async function scaffoldNitroSource(rootDir: string, artifact: BuildArtifact): Promise<void> {
  const routesDir = join(rootDir, "routes");
  const publicSrc = join(rootDir, "public");
  await mkdir(routesDir, { recursive: true });
  await mkdir(publicSrc, { recursive: true });

  // A real Nitro event handler — the request pipeline the Fluid-Compute function runs.
  // `defineEventHandler` is a Nitro auto-import (resolved by the build), so this is a valid handler
  // with no extra imports.
  const dataVersion = JSON.stringify(artifact.dataVersion);
  const trafficVersion = JSON.stringify(artifact.trafficVersion);
  await writeFile(
    join(routesDir, "index.ts"),
    `// Generated by @ever-zero/deploy-vercel bake — the Fluid-Compute runtime entry (§15.3 b).\n` +
      `// Baked from the committed artifact alone (no DB, no network — FR-013).\n` +
      `export default defineEventHandler(() => ({\n` +
      `  runtime: "ever-vercel",\n` +
      `  dataVersion: ${dataVersion},\n` +
      `  trafficVersion: ${trafficVersion},\n` +
      `}));\n`,
  );

  // The committed Tier-0 heads become Nitro public assets, mapped onto the same static paths the
  // Build Output writer resolves ("/" → index.html, "/docs" → docs/index.html, …). copyPublicAssets
  // then carries them into <outputDir>/static verbatim (FR-010, the committed prebake travels untouched).
  for (const route of artifact.tier0Routes) {
    const rel = staticPathFor(route.route);
    const abs = join(publicSrc, rel);
    await mkdir(join(abs, ".."), { recursive: true });
    await writeFile(abs, route.html, "utf8");
  }
}

/**
 * Bake a REAL deployable Vercel Build Output tree from the committed artifact, through the Nitro
 * `vercel` preset, and return a real `runtimeBundleRef` pointing at the compiled handler bundle on
 * disk.
 *
 * This actually imports + invokes `nitropack`:
 *   createNitro({ preset: "vercel", … }) → prepare(nitro) → copyPublicAssets(nitro) → build(nitro)
 *
 * The produced `<outputDir>/functions/__fallback.func/index.mjs` is the compiled Fluid-Compute
 * handler — the deployable bundle the (env-gated) upload ships. Self-baking here means the Vercel
 * target no longer DEFERS the bundle to an external `vc build`: it owns the build like deploy-node /
 * deploy-cloudflare do. CREDS-FREE: building is local; only the remote UPLOAD (in `target.ts`,
 * gated on `VERCEL_URL`) is creds-gated.
 *
 * @throws if the artifact was not built from the committed repo alone (FR-013) or if the Nitro
 *   build does not produce a non-empty handler entry (fails LOUDLY, never silently — NFR-008).
 */
/**
 * Assert that the Nitro `vercel`-preset bake produced a REAL, non-empty Fluid-Compute handler entry
 * on disk and return its byte size. Fails LOUDLY when the entry is missing (the build emitted
 * nothing) or present-but-empty (a degenerate 0-byte file), so the upload is never handed a dangling
 * or empty bundle ref (NFR-008). Exported so the missing/empty/non-empty branches are unit-tested
 * directly against a REAL file on disk without forcing the (always non-empty) Rollup build to misbehave.
 *
 * @param runtimeBundleRef absolute path of the expected handler entry (`<fn>/index.mjs`).
 * @returns the file's byte size (always > 0 on success).
 */
export async function assertNonEmptyBundle(runtimeBundleRef: string): Promise<number> {
  let bytes: number;
  try {
    const s = await stat(runtimeBundleRef);
    bytes = s.size;
  } catch {
    throw new Error(
      `@ever-zero/deploy-vercel: Nitro bake did not produce a handler entry at ${runtimeBundleRef}. ` +
        `The "${NITRO_VERCEL_PRESET}" preset must emit a Fluid-Compute function bundle (§15.3 b, NFR-008).`,
    );
  }
  if (bytes <= 0) {
    throw new Error(
      `@ever-zero/deploy-vercel: Nitro bake produced an empty handler entry at ${runtimeBundleRef} ` +
        `(0 bytes); refusing to hand the upload a degenerate bundle (NFR-008).`,
    );
  }
  return bytes;
}

export async function bakeVercelBundle(
  artifact: BuildArtifact,
  opts: BakeVercelOptions = {},
): Promise<BakedVercelBundle> {
  // INVARIANT (FR-013, Principle 4): never bake an artifact that touched a live DB.
  if (artifact.builtFromRepoOnly !== true) {
    throw new Error(
      "@ever-zero/deploy-vercel: refusing to bake — BuildArtifact was not built from the committed " +
        "repo alone (builtFromRepoOnly !== true). The deploy build MUST NOT reach a production DB " +
        "(FR-013, Principle 4).",
    );
  }

  const cwd = opts.cwd ?? process.cwd();
  const cleanScaffold = opts.cleanScaffold ?? true;
  const compatibilityDate = opts.compatibilityDate ?? "2024-11-01";
  const logLevel = opts.logLevel ?? 0;

  // Resolve the durable Build Output root (the deliverable) and the throwaway source scaffold. The
  // default lands the tree at a unique temp `.../<...>/.vercel/output` so the override mirrors the
  // preset's native `<rootDir>/.vercel/output` shape while staying isolated per bake.
  const outputDir = opts.outputDir
    ? absolutize(opts.outputDir, cwd)
    : join(await mkdtemp(join(tmpdir(), "ever-vercel-bake-out-")), OUTPUT_DIR);
  // The Nitro `vercel` preset's pinned layout, re-anchored under our chosen output root.
  const functionDir = join(outputDir, VERCEL_FALLBACK_FUNCTION);
  const staticDir = join(outputDir, "static");
  const configPath = join(outputDir, "config.json");
  const scaffoldDir = opts.scaffoldDir
    ? absolutize(opts.scaffoldDir, cwd)
    : await mkdtemp(join(tmpdir(), "ever-vercel-bake-src-"));

  // Build the committed Nitro source tree, then run the REAL Nitro pipeline against it.
  await scaffoldNitroSource(scaffoldDir, artifact);

  // Import nitropack lazily so merely loading the plugin never pulls in the heavy build toolchain;
  // the import resolves the package's pinned nitropack (~2.13.4) from node_modules.
  const { createNitro, prepare, copyPublicAssets, build } = await import("nitropack");

  const nitro = await createNitro({
    rootDir: scaffoldDir,
    dev: false,
    preset: NITRO_VERCEL_PRESET,
    compatibilityDate: compatibilityDate as NonNullable<Parameters<typeof createNitro>[0]>["compatibilityDate"],
    logLevel,
    // Override the preset's templated `<rootDir>/.vercel/output` so the durable Build Output tree
    // lands at our isolated `outputDir`; the function/static dirs keep the preset's pinned layout.
    output: { dir: outputDir, serverDir: functionDir, publicDir: staticDir },
  });

  try {
    await prepare(nitro); // scaffold the output dirs
    await copyPublicAssets(nitro); // carry the committed Tier-0 heads into <output>/static (FR-010)
    await build(nitro); // REAL Rollup build → functions/__fallback.func/index.mjs (+ config.json)
  } finally {
    // Always release Nitro's watchers/handles, even if the build throws.
    await nitro.close();
  }

  // The deployable handler bundle: a real file on disk. Assert it exists + is non-empty so a broken
  // bake fails loudly here rather than handing the upload a dangling ref (NFR-008).
  const runtimeBundleRef = join(functionDir, VERCEL_FUNCTION_ENTRY);
  const bytes = await assertNonEmptyBundle(runtimeBundleRef);

  // The throwaway source scaffold has served its purpose; remove it (best-effort) so only the
  // durable Build Output tree remains. The output dir is the deliverable and is left in place.
  if (cleanScaffold && !opts.scaffoldDir) {
    await rm(scaffoldDir, { recursive: true, force: true }).catch(() => undefined);
  }

  return {
    runtimeBundleRef,
    outputDir,
    functionDir,
    configPath,
    staticDir,
    nitroPreset: NITRO_VERCEL_PRESET,
    bytes,
  };
}
