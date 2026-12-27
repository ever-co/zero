/**
 * @ever-zero/deploy-node — the `node` DeployTarget: a standalone, long-running, web-standard
 * server (Nitro `node-server` preset, or the Bun/Deno presets) behind any reverse proxy.
 *
 * Responsibilities (FR-001, FR-006, §15.3 d, §N.2):
 *   - map Ever Zero's render tiers onto the standalone runtime's primitives (Tier-0 → static dir;
 *     Tier-1 + semantic cache → disk/Redis);
 *   - select the Nitro preset (node-server default; bun / deno-server / deno-deploy via FR-007);
 *   - package the already-built `BuildArtifact` (prebaked Tier-0 head + runtime bundle) — reading
 *     ONLY committed data + committed traffic, NEVER a production DB (FR-013, Principle 4);
 *   - preserve the committed traffic-aware prebake on every target (FR-010);
 *   - ship and return a stable, crawlable host URL (NFR-006).
 *
 * Trace: FR-001/006/007/010/013, NFR-002/006, §15.3 d, §37, §N.2, Appendix L.5.
 */

import { spawn } from "node:child_process";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve as resolvePath } from "node:path";

import { type BakedBundle, type BakeOptions, bakeNitroBundle } from "./bake.js";
import { resolveNodeCacheDriver } from "./cache.js";
import {
  type LocalServerHandle,
  type StartLocalServerOptions,
  startLocalNitroServer,
} from "./serve.js";
import type {
  BuildArtifact,
  CacheDriverChoice,
  DeployContext,
  DeployPreset,
  DeployResult,
  DeployTarget,
  HostResourceNeeds,
  TierMapping,
} from "./deploy-target.js";
import { assertKnownTarget, deployGuards } from "./guard.js";
import { bunPreset } from "./presets/bun.js";
import { denoDeployPreset, denoServerPreset } from "./presets/deno.js";
import { type NitroBuildConfig, nodeServerPreset, nodeTierMapping } from "./presets/node.js";
import { staticPathFor } from "./static-path.js";

/** Options for constructing the Node target (defaults match the standalone runtime). */
export interface NodeDeployTargetOptions {
  /** Cache driver the Node target prefers per deploy (orthogonal CacheProvider — §72.6). */
  readonly cacheDriver?: CacheDriverChoice;
  /** Output dir Nitro writes the build to (default `.output`). */
  readonly outputDir?: string;
  /** Where the long-running process listens (stable, crawlable URL — NFR-006). */
  readonly serveUrl?: string;
  /**
   * Working directory the deployable bundle is staged under (default `process.cwd()`).
   * The static head + runtime entry are written beneath `<cwd>/<outputDir>`; tests pass a
   * temp dir so the real fs write is exercised in isolation.
   */
  readonly cwd?: string;
  /**
   * Run a REAL Nitro bake during `deploy()` (creds-free; building is local — gap #4). When `true`
   * (or an object of `BakeOptions`), `deploy()` invokes `nitropack` to BUILD a deployable
   * `<outputDir>/server/index.mjs` bundle on disk and packages against that real `runtimeBundleRef`
   * instead of the one carried on the inbound artifact. Defaults to `false` so the fast path
   * (consume an already-baked artifact ref) is unchanged; opt in to bake-on-deploy. The seam itself
   * (`bake()` / `bakeNitroBundle`) is always real regardless of this flag.
   */
  readonly bake?: boolean | Omit<BakeOptions, "cwd" | "preset" | "outputDir">;
  /**
   * START the baked bundle as a REAL local process during `ship()` (creds-free; serving is local —
   * gap #6). When `true` (or an object of `StartLocalServerOptions`), `ship()` SPAWNS the baked
   * `<outputDir>/server/index.mjs` as a long-running child, waits until it is actually LISTENING,
   * and returns the REAL bound URL (host:port) it serves on (NFR-006) instead of the static
   * `serveUrl`. Requires a real baked bundle on disk (turn on `bake`, or hand the target an artifact
   * whose `runtimeBundleRef` already points at the staged `server/index.mjs`). Defaults to `false`,
   * so the unchanged path returns the configured `serveUrl` deterministically with no side effect.
   * The remote operator launch stays separately env-gated via `EVER_NODE_DEPLOY_HOOK`.
   */
  readonly start?: boolean | StartLocalServerOptions;
}

/** Result of the local (creds-free) packaging step — the staged-on-disk bundle layout. */
export interface PackagedBundle {
  /** Absolute path of the Nitro output root (`<cwd>/<outputDir>`). */
  readonly outputDir: string;
  /** Absolute path of the Tier-0 static head directory (the public dir). */
  readonly publicDir: string;
  /** Absolute path of the Nitro server output directory. */
  readonly serverDir: string;
  /**
   * Absolute path of the spawnable server entry: the REAL baked `server/index.mjs` when one is on
   * disk, otherwise the staged operator re-export. This is the file a local start (`ship()` with
   * `start` enabled) launches as the long-running process (gap #6).
   */
  readonly serverEntry: string;
  /**
   * Whether `serverEntry` is a REAL, runnable Nitro build (true) or the operator re-export stub that
   * imports an unresolved `runtimeBundleRef` and CANNOT be spawned directly (false). A local start is
   * only attempted when this is true, so the target never tries to run a dangling stub (gap #6).
   */
  readonly serverEntryIsReal: boolean;
  /** Absolute paths of every file written by the local packaging step. */
  readonly written: ReadonlyArray<string>;
  /** The unstorage driver Tier-1 + the semantic cache are backed by on this deploy. */
  readonly unstorageDriver: "fs" | "redis";
}

/**
 * Select the Nitro build config for a preset. Bun/Deno are reached HERE as presets, with NO
 * separate package (FR-007). Throws on an unknown preset rather than failing silently.
 */
export function buildNitroConfig(preset: DeployPreset, outputDir?: string): NitroBuildConfig {
  switch (preset) {
    case "node-server":
      return nodeServerPreset(outputDir);
    case "bun":
      return bunPreset(outputDir);
    case "deno-server":
      return denoServerPreset(outputDir);
    case "deno-deploy":
      return denoDeployPreset(outputDir);
    default: {
      // Exhaustive: a new DeployPreset member is a compile error here until handled.
      const _never: never = preset;
      throw new Error(`Unknown Nitro preset: ${String(_never)}`);
    }
  }
}

/**
 * The `node` DeployTarget. Provided behind `DeployTargetRef`; one target wins per environment.
 */
export class NodeDeployTarget implements DeployTarget {
  readonly name = "node";
  readonly cacheDriver: CacheDriverChoice;
  readonly tiers: TierMapping;
  readonly needs: HostResourceNeeds;
  // The node target has no native host-analytics source; it always uses the in-repo log (§8.1).
  // (trafficIngest is intentionally absent — the default in-repo summary already travels with the repo.)

  private readonly outputDir: string;
  private readonly serveUrl: string;
  /** Working dir the deployable bundle is staged under (defaults to the process cwd). */
  private readonly cwd: string;
  /** Whether (and how) `deploy()` runs a REAL Nitro bake before packaging (gap #4). */
  private readonly bakeOpt: boolean | Omit<BakeOptions, "cwd" | "preset" | "outputDir">;
  /** Whether (and how) `ship()` STARTS the baked bundle as a real local process (gap #6). */
  private readonly startOpt: boolean | StartLocalServerOptions;
  /**
   * The handle of the last locally-started server (when `start` is enabled). Callers stop the
   * long-running process via `target.stop()`; left undefined when no local start occurred.
   */
  private localServer: LocalServerHandle | undefined;

  constructor(opts: NodeDeployTargetOptions = {}) {
    this.cacheDriver = opts.cacheDriver ?? "fs";
    this.outputDir = opts.outputDir ?? ".output";
    this.serveUrl = opts.serveUrl ?? "http://localhost:3000";
    this.cwd = opts.cwd ?? process.cwd();
    this.bakeOpt = opts.bake ?? false;
    this.startOpt = opts.start ?? false;

    const cache = resolveNodeCacheDriver(this.cacheDriver);
    this.tiers = nodeTierMapping(this.cacheDriver);
    this.needs = {
      // Long-running process writes the Nitro build output; declared as a least-privilege fs need.
      filesystem: [this.outputDir],
      // Network is only needed when the cache driver is Redis (declared by-name; granted by kernel).
      ...(cache.network ? { network: cache.network } : {}),
      // No host secrets are required to run a standalone Node server (FR-014).
      secrets: [],
    };
  }

  /**
   * Run the REAL Nitro bake for this target and return the produced deployable bundle (gap #4).
   *
   * This is the genuine build/bake seam: it IMPORTS + INVOKES `nitropack` (createNitro → prepare →
   * copyPublicAssets → build) to produce a `<outputDir>/server/index.mjs` web-standard bundle on
   * disk, and returns a real `runtimeBundleRef` pointing at it. CREDS-FREE — building is local; the
   * privileged remote upload stays in `ship()`. The Ever Zero preset selects the Nitro preset so bun /
   * deno-server / deno-deploy bake through the SAME seam (FR-007).
   *
   * @param artifact the committed snapshot to bake (its Tier-0 heads seed the static scaffold).
   * @param preset the Ever Zero deploy preset (defaults to `node-server`).
   * @param opts extra bake options; `cwd`/`outputDir`/`preset` are derived from the target.
   */
  async bake(
    artifact: BuildArtifact,
    preset: DeployPreset = "node-server",
    opts: Omit<BakeOptions, "cwd" | "preset" | "outputDir"> = {},
  ): Promise<BakedBundle> {
    return bakeNitroBundle(artifact, {
      ...opts,
      preset,
      cwd: this.cwd,
      // Bake into the SAME output root the deploy step stages under, so the baked server bundle and
      // the staged static head/manifest share one `<cwd>/<outputDir>` tree.
      outputDir: this.outputDir,
    });
  }

  /**
   * Package the artifact for the standalone runtime and ship it.
   *
   * INVARIANTS enforced here:
   *  - the artifact MUST be built from the repo only — we assert it, never reach a DB (FR-013);
   *  - the committed prebaked Tier-0 head travels into the static dir on every target (FR-010);
   *  - guards run BEFORE any packaging so an illegal config fails loudly (NFR-008).
   *
   * When bake-on-deploy is enabled (`bake` option), a REAL Nitro bundle is built first and the
   * packaging consumes that produced `runtimeBundleRef` (gap #4); otherwise the artifact's own
   * already-baked ref is used (the unchanged fast path).
   */
  async deploy(ctx: DeployContext): Promise<DeployResult> {
    assertKnownTarget(this.name);

    // Guard: this target packages a long-running process; the preset must be one it can ship.
    deployGuards.assertPresetAllowed(this.name, ctx.preset);

    // INVARIANT (FR-013, Principle 4): refuse to ship an artifact that touched a live DB.
    this.assertBuiltFromRepoOnly(ctx.artifact);

    // Resolve the Nitro preset config (node-server | bun | deno-server | deno-deploy).
    const nitro = buildNitroConfig(ctx.preset, this.outputDir);

    // Re-derive the tier mapping from the deploy-time cache choice (the operator may override
    // the constructed default per deploy). Tier-0 prebaked head → static dir; Tier-1 → disk/redis.
    const cache = resolveNodeCacheDriver(ctx.cache.driver);
    const tierMapping = nodeTierMapping(ctx.cache.driver);

    // Resolve any host secret by NAME only, through the secrets provider (never ever.yml).
    // The node target needs none today; this honors the by-name contract for any future need.
    for (const name of this.needs.secrets ?? []) {
      // Resolved (and discarded) to prove the by-name path; never logged (Principle 9, FR-014).
      await ctx.secrets.resolve(name);
    }

    // BAKE (gap #4): when enabled, actually build the deployable Nitro bundle now and package
    // against the REAL on-disk `runtimeBundleRef` it produces. Off by default so the unchanged
    // fast path consumes an already-baked artifact ref.
    let artifact = ctx.artifact;
    let baked: BakedBundle | undefined;
    if (this.bakeOpt !== false) {
      const bakeExtra = this.bakeOpt === true ? {} : this.bakeOpt;
      baked = await this.bake(ctx.artifact, ctx.preset, bakeExtra);
      // Substitute the produced bundle ref; everything else on the committed artifact is preserved.
      artifact = { ...ctx.artifact, runtimeBundleRef: baked.runtimeBundleRef };
    }

    // Package: write the prebaked Tier-0 head into the static dir and stage the runtime bundle.
    const bundle = await this.packageArtifact(artifact, nitro, cache.unstorageDriver);

    // Ship: start/refresh the long-running process. When a real bake produced a spawnable bundle,
    // its server entry is the one `ship()` can actually START locally (gap #6); the concrete remote
    // process supervision (systemd / PM2 / container entrypoint) stays host-operator policy.
    const url = await this.ship(nitro, bundle, baked);

    return { url, target: this.name, tierMapping };
  }

  /** FR-013 guard: the deployable snapshot must be reproducible from the committed repo alone. */
  private assertBuiltFromRepoOnly(artifact: BuildArtifact): void {
    if (artifact.builtFromRepoOnly !== true) {
      throw new Error(
        "Refusing to deploy: BuildArtifact was not built from the committed repo alone " +
          "(builtFromRepoOnly !== true). The deploy build MUST NOT reach a production DB " +
          "(FR-013, Principle 4).",
      );
    }
  }

  /**
   * Stage the build for the standalone runtime: the prebaked Tier-0 routes become the static
   * head, the runtime bundle is the Nitro server output, and the chosen unstorage driver backs
   * Tier-1 + the semantic cache. The committed prebake travels untouched (FR-010, §8.1).
   *
   * This is the CREDS-FREE half: a real filesystem write of `artifact.tier0Routes` into
   * `nitro.output.publicDir` and a staged server entry under `nitro.output.serverDir` that points
   * at `artifact.runtimeBundleRef`. No DB and no network are touched (FR-013) — everything written
   * is derived from the committed artifact alone, so it is deterministic (NFR-002). The privileged
   * remote upload / process supervision stays in `ship()`.
   */
  private async packageArtifact(
    artifact: BuildArtifact,
    nitro: NitroBuildConfig,
    unstorageDriver: "fs" | "redis",
  ): Promise<PackagedBundle> {
    // Resolve the staged layout under the working dir. Nitro's preset dictates the public/server
    // dirs; we honor them (falling back to the conventional `<outputDir>/{public,server}`).
    const outputRoot = this.absolutize(nitro.output?.dir ?? this.outputDir);
    const publicDir = this.absolutize(nitro.output?.publicDir ?? `${this.outputDir}/public`);
    const serverDir = this.absolutize(nitro.output?.serverDir ?? `${this.outputDir}/server`);

    // Determinism check (NFR-002): the same (data-version, traffic-version) must produce the same
    // static head. We assert the prebaked head is non-degenerate and addressable. The check
    // over-validates conservatively (absolute route + unique static path) so an ill-formed artifact
    // fails LOUDLY here rather than producing a colliding or unreachable static file later (NFR-008).
    const written: string[] = [];
    const seenRoutes = new Set<string>();
    const byStaticPath = new Map<string, string>();
    for (const route of artifact.tier0Routes) {
      if (!route.route.startsWith("/")) {
        throw new Error(
          `Prebaked Tier-0 route "${route.route}" is not absolute; cannot map to a static path.`,
        );
      }
      // Reject an exact-duplicate route string: two static heads on the SAME path collide.
      if (seenRoutes.has(route.route)) {
        throw new Error(
          `Prebaked Tier-0 route "${route.route}" is duplicated in the artifact; two static heads ` +
            `would collide on the same path (NFR-002 determinism).`,
        );
      }
      seenRoutes.add(route.route);

      // Reject two DISTINCT routes that resolve to the same static file (e.g. "/docs" and "/docs/").
      const rel = staticPathFor(route.route);
      const prior = byStaticPath.get(rel);
      if (prior !== undefined && prior !== route.route) {
        throw new Error(
          `Prebaked Tier-0 routes "${prior}" and "${route.route}" both map to the static file ` +
            `"${rel}"; two static heads would collide on the same path (NFR-002 determinism).`,
        );
      }
      byStaticPath.set(rel, route.route);

      // REAL fs write: the prebaked Tier-0 HTML head lands in the static public dir (§15.3 d).
      const abs = join(publicDir, rel);
      await writeFileEnsured(abs, route.html);
      written.push(abs);
    }

    // Stage the Nitro server entry that re-exports the already-built runtime bundle. We do NOT run
    // Nitro here (the build step produced `runtimeBundleRef`); we write the long-running-process
    // entry point that the host's supervisor will launch. The unstorage driver Tier-1 binds to is
    // recorded so the entry is self-describing for the operator (fs by default, redis when chosen).
    //
    // PRESERVE the real bundle (gap #6): when a bake-on-deploy already produced a REAL spawnable
    // `server/index.mjs` (i.e. `runtimeBundleRef` IS this exact path and the file exists on disk),
    // writing the operator re-export to `index.mjs` would both clobber the runnable bundle and create
    // a self-import. In that case we keep the real `index.mjs` as the spawnable entry and write the
    // operator re-export alongside as `index.operator.mjs`. Otherwise `index.mjs` is the re-export.
    const canonicalEntry = join(serverDir, "index.mjs");
    const bundleIsRealCanonicalEntry =
      this.absolutize(artifact.runtimeBundleRef) === canonicalEntry &&
      (await isExistingNonEmptyFile(canonicalEntry));
    const operatorEntry = bundleIsRealCanonicalEntry
      ? join(serverDir, "index.operator.mjs")
      : canonicalEntry;
    await writeFileEnsured(
      operatorEntry,
      `// Generated by @ever-zero/deploy-node — standalone long-running server entry (§15.3 d).\n` +
        `// Re-exports the Nitro node-server bundle built at: ${artifact.runtimeBundleRef}\n` +
        `// Tier-1 + semantic cache driver: ${unstorageDriver}.\n` +
        `export { default } from ${JSON.stringify(artifact.runtimeBundleRef)};\n`,
    );
    written.push(operatorEntry);
    // The entry a local start can actually SPAWN: the real baked bundle when present, else the stub
    // (which re-exports an unresolved ref and is NOT directly runnable — flagged via serverEntryIsReal).
    const serverEntry = bundleIsRealCanonicalEntry ? canonicalEntry : operatorEntry;
    const serverEntryIsReal = bundleIsRealCanonicalEntry;

    // A small deploy manifest carries committed-only provenance + the resolved tier backing so the
    // staged bundle is fully self-describing (diagnostics; never a DB read — FR-013).
    const manifest = join(outputRoot, "ever-deploy.json");
    await writeFileEnsured(
      manifest,
      JSON.stringify(
        {
          target: this.name,
          preset: nitro.preset,
          dataVersion: artifact.dataVersion,
          trafficVersion: artifact.trafficVersion,
          builtFromRepoOnly: artifact.builtFromRepoOnly,
          tier0RouteCount: artifact.tier0Routes.length,
          unstorageDriver,
          serveUrl: this.serveUrl,
        },
        null,
        2,
      ),
    );
    written.push(manifest);

    return {
      outputDir: outputRoot,
      publicDir,
      serverDir,
      serverEntry,
      serverEntryIsReal,
      written,
      unstorageDriver,
    };
  }

  /**
   * Start (or hand off) the long-running web-standard server and return its REAL serving URL.
   *
   * Three concrete paths, in precedence order:
   *
   *  1. REMOTE (env-gated): when `EVER_NODE_DEPLOY_HOOK` names an operator deploy hook, run it
   *     against the staged bundle (the privileged launch needs a live host, so it stays gated). The
   *     hook owns process supervision (systemd / PM2 / container entrypoint); its stdout `url=` line
   *     (or, failing that, the configured `serveUrl`) is returned.
   *
   *  2. LOCAL START (creds-free, gap #6): when the `start` option is enabled AND a REAL baked
   *     `server/index.mjs` bundle is on disk, SPAWN it as a long-running child process, wait until
   *     it is actually LISTENING, and return the REAL bound URL (host:port) it serves on (NFR-006).
   *     This is a genuine local start — no constant, no creds, no network egress beyond loopback.
   *
   *  3. DETERMINISTIC HAND-OFF: otherwise the staged bundle is the deliverable and the configured
   *     `serveUrl` is returned so the CLI/console print a stable, crawlable URL with no side effect.
   *
   * @param baked the real bake result when bake-on-deploy ran; its server entry is the spawnable one.
   */
  private async ship(
    nitro: NitroBuildConfig,
    bundle: PackagedBundle,
    baked?: BakedBundle,
  ): Promise<string> {
    void nitro;

    // (1) REMOTE — env-gated operator deploy hook. The privileged remote launch is opt-in by env.
    const hook = process.env.EVER_NODE_DEPLOY_HOOK;
    if (hook && hook.trim() !== "") {
      return this.runDeployHook(hook.trim(), bundle);
    }

    // (2) LOCAL START — actually spawn the baked bundle and serve it (creds-free; gap #6).
    if (this.startOpt !== false) {
      // Only a REAL Nitro build is runnable: the bake-on-deploy bundle (`baked`) when one ran, or a
      // preserved real `server/index.mjs` (serverEntryIsReal). The operator re-export stub imports an
      // unresolved ref and is NOT spawnable, so we refuse to "start" it and fail LOUDLY rather than
      // crash a child or pretend to serve (NFR-008).
      const entry = baked?.runtimeBundleRef ?? (bundle.serverEntryIsReal ? bundle.serverEntry : undefined);
      if (!entry || !(await isExistingNonEmptyFile(entry))) {
        throw new Error(
          `Cannot start the node target locally: no real baked server bundle on disk. ` +
            `Enable bake-on-deploy (the \`bake\` option) or hand the target an artifact whose ` +
            `runtimeBundleRef points at a built ${join("server", "index.mjs")} (gap #6, NFR-006).`,
        );
      }
      const startExtra = this.startOpt === true ? {} : this.startOpt;
      const handle = await startLocalNitroServer(entry, startExtra);
      this.localServer = handle;
      return handle.url;
    }

    // (3) DETERMINISTIC HAND-OFF — staged bundle is the deliverable; print the stable serve URL.
    await Promise.resolve();
    return this.serveUrl;
  }

  /**
   * Run an operator deploy hook (env-gated remote launch). The hook is spawned with the staged
   * bundle layout in its environment so it can upload / restart the supervised process. If it prints
   * a `url=<...>` line we honor it as the live URL; otherwise the configured `serveUrl` is returned.
   * CREDS are the hook's concern — this target never reads or logs them (Principle 9, FR-014).
   */
  private async runDeployHook(hook: string, bundle: PackagedBundle): Promise<string> {
    const printed = await new Promise<string | undefined>((resolve, reject) => {
      const child = spawn(hook, {
        shell: true,
        env: {
          ...process.env,
          EVER_DEPLOY_OUTPUT_DIR: bundle.outputDir,
          EVER_DEPLOY_PUBLIC_DIR: bundle.publicDir,
          EVER_DEPLOY_SERVER_DIR: bundle.serverDir,
          EVER_DEPLOY_SERVER_ENTRY: bundle.serverEntry,
          EVER_DEPLOY_SERVE_URL: this.serveUrl,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      child.stdout?.on("data", (d) => (out += d.toString()));
      child.stderr?.on("data", (d) => (out += d.toString()));
      child.once("error", reject);
      child.once("exit", (code) => {
        if (code !== 0) {
          reject(new Error(`EVER_NODE_DEPLOY_HOOK exited with code ${String(code)}.\n${out}`));
          return;
        }
        resolve(out.match(/^\s*url=(\S+)\s*$/m)?.[1]);
      });
    });
    return printed ?? this.serveUrl;
  }

  /**
   * The handle of the currently-running locally-started server, if any (gap #6). Present after a
   * `deploy()` whose `ship()` took the local-start path; lets callers read the real URL/port and
   * stop the process. Undefined when no local start occurred.
   */
  get runningServer(): LocalServerHandle | undefined {
    return this.localServer;
  }

  /**
   * Stop the locally-started server (if one is running) and resolve once the process has exited.
   * Idempotent — safe to call when nothing was started. Pairs with the `start` option so a CLI/test
   * can tear the long-running process down deterministically.
   */
  async stop(): Promise<void> {
    const handle = this.localServer;
    if (!handle) return;
    this.localServer = undefined;
    await handle.close();
  }

  /** Resolve a (possibly relative) preset path against the staging working dir. */
  private absolutize(p: string): string {
    return isAbsolute(p) ? p : resolvePath(this.cwd, p);
  }
}

// `staticPathFor` lives in `./static-path.js` (shared with the bake) and is re-exported below so
// the public named export stays stable for consumers and tests. `projectTier0StaticHeads` is the
// shared pure projection the bake writes to `public/` — exported so the cross-target byte-identical
// determinism guarantee (FR-009) is assertable.
export { staticPathFor, projectTier0StaticHeads } from "./static-path.js";
export type { Tier0Head } from "./static-path.js";

/** Write a file, creating parent directories first. Real fs; no DB, no network (FR-013). */
async function writeFileEnsured(absPath: string, contents: string): Promise<void> {
  await mkdir(dirname(absPath), { recursive: true });
  await writeFile(absPath, contents, "utf8");
}

/** True iff `absPath` is an existing, non-empty regular file (a real baked bundle, not a stub). */
async function isExistingNonEmptyFile(absPath: string): Promise<boolean> {
  try {
    const s = await stat(absPath);
    return s.isFile() && s.size > 0;
  } catch {
    return false;
  }
}

/** Convenience factory used by the plugin's `provides` registration. */
export function createNodeDeployTarget(opts?: NodeDeployTargetOptions): NodeDeployTarget {
  return new NodeDeployTarget(opts);
}
