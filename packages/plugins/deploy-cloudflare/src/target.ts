/**
 * T041 — the `@ever-zero/deploy-cloudflare` DeployTarget implementation.
 *
 * Packages the already-built `BuildArtifact` as a Cloudflare **Worker** (the OpenNext/Workers
 * approach, Ref 22): Tier-0 served from **Static Assets**, Tier-1 + the semantic cache held in
 * **Workers KV** via the `cf-kv` unstorage driver. Maps tiers via `CLOUDFLARE_TIERS`, declares
 * least-privilege `needs` (api.cloudflare.com + `CF_API_TOKEN`/`CF_ZONE_ANALYTICS_TOKEN` by name +
 * fs), and runs the WASM-fallback guard before packaging (FR-005, NFR-008, §15.3 c, Refs 11/22).
 *
 * The DeployTarget *is* a Nitro v3 preset selector + a cache driver + a tier mapping (plan #1):
 * the actual bundling is done by Nitro's stock `cloudflare`/`cloudflare-module` preset; this module
 * configures and invokes it, then returns the stable host URL (NFR-006). MUST NOT reach a
 * production DB (FR-013) — it consumes only the committed artifact + committed traffic.
 */

import { join } from "node:path";

import type {
  BuildArtifact,
  CacheDriverChoice,
  DeployContext,
  DeployProvisioning,
  DeployResult,
  DeployTarget,
  HostResourceNeeds,
  NotProvisionedReason,
  TierMapping,
  TrafficIngestAdapter,
} from "./contract.js";
import { CLOUDFLARE_TIERS } from "./tiers.js";
import { CLOUDFLARE_CACHE_DRIVER, kvMount, type KvMountConfig } from "./cache-kv.js";
import { selectWasmFallbacks, type WasmFallback } from "./wasm-fallback.js";
import { cloudflareTrafficIngest } from "./zone-analytics.js";
import {
  bakeWorkerArtifact,
  writeCloudflareDeployManifest,
  CLOUDFLARE_DEPLOY_MANIFEST,
  type BakedWorker,
  type WorkerBakeOptions,
} from "./bake-worker.js";

/** The resolved DeployTargetRef name surfaced to the operator (data-model: "cloudflare"). */
export const CLOUDFLARE_TARGET_NAME = "cloudflare" as const;

/** The CF control-plane host the target is granted to reach (least privilege, Principle 9). */
export const CLOUDFLARE_API_HOST = "api.cloudflare.com" as const;

/**
 * Least-privilege resources the cloudflare target declares (FR-014, NFR-005). The kernel grants
 * ONLY these; the target never broadens scope at deploy time. Secrets are NAMES only.
 */
export const CLOUDFLARE_NEEDS: HostResourceNeeds = {
  network: [CLOUDFLARE_API_HOST],
  secrets: ["CF_API_TOKEN", "CF_ZONE_ANALYTICS_TOKEN"],
  filesystem: [".ever/output/cloudflare"],
};

/**
 * The Nitro preset the cloudflare target maps the build-output contract onto. Nitro v3 exposes the
 * Workers module preset as `cloudflare-module` (Static Assets + Worker); we keep usage minimal and
 * route churn through this one constant (plan "Nitro v3 is in beta … absorb churn in the plugin").
 */
export const CLOUDFLARE_NITRO_PRESET = "cloudflare-module" as const;

/** Default output root the EMIT writes the baked Worker artifact tree to (the granted fs path). */
export const CLOUDFLARE_OUTPUT_DIR = ".ever/output/cloudflare" as const;

/**
 * Env var that GATES the live `wrangler deploy` PUBLISH leg. When unset (the creds-free default),
 * `deploy()` EMITs the real artifact tree to disk but reports the publish leg as `NotProvisioned`
 * rather than reaching `api.cloudflare.com`. Resolving the token still goes by NAME via
 * `ctx.secrets.resolve("CF_API_TOKEN")` (Principle 9) — this env var is only the *presence* gate.
 */
export const CLOUDFLARE_API_TOKEN_ENV = "CF_API_TOKEN" as const;

/**
 * Typed result of the genuinely-privileged PUBLISH leg (the `wrangler deploy` upload). It is its own
 * value (never a thrown error) so the creds-free path is the *normal* path: EMIT always runs; PUBLISH
 * is `NotProvisioned` when no CF token is granted, or `published` once a real upload runs.
 */
export type WorkerPublishOutcome =
  | {
      /** No `CF_API_TOKEN` was granted: the artifact was EMITted but not uploaded (creds-free path). */
      readonly status: "NotProvisioned";
      /** Why the publish leg was skipped (the missing-credential reason, for diagnostics). */
      readonly reason: string;
    }
  | {
      /** A real `wrangler deploy` upload ran against `api.cloudflare.com`. */
      readonly status: "published";
      /**
       * The live host URL the published Worker serves on, when the publish actually surfaced one
       * (the hook's `url=` line, the `CLOUDFLARE_DEPLOY_URL` the publish exported, or the
       * operator-configured host). It is `undefined` when an upload ran but did not yield an
       * addressable URL — we report that honestly rather than fabricate a `*.workers.dev` guess.
       */
      readonly url?: string;
    };

/** What `packageWorker` produces — the Nitro/Wrangler-ready Worker bundle description. */
export interface WorkerPackage {
  /** The Nitro preset used to bundle the Worker. */
  readonly preset: typeof CLOUDFLARE_NITRO_PRESET;
  /** Tier-0 static-assets directory (prebaked HTML routes from the artifact). */
  readonly staticAssetsDir: string;
  /** The Tier-1 + semantic-cache KV mount (unstorage cf-kv binding). */
  readonly kv: KvMountConfig;
  /** WASM substitutions applied for the Workers runtime (NAPI → WASM), if any. */
  readonly wasmFallbacks: ReadonlyArray<{ dep: string; fallback: WasmFallback }>;
  /** The number of Tier-0 routes shipped as Static Assets (provenance/diagnostics). */
  readonly tier0RouteCount: number;
  /** Provenance carried through from the artifact (committed-only, FR-013). */
  readonly dataVersion: string;
  readonly trafficVersion: string;
}

/**
 * Dependencies whose Worker-runtime compatibility must be checked before packaging. The transformer
 * (`oxc-transform`) is the doc-named NAPI case; it normally runs at build on Node, but we run it
 * through the guard so any future Worker-loaded native dep is caught and WASM-substituted (L.5).
 */
const WORKER_DEP_CLOSURE: readonly string[] = ["oxc-transform"];

/**
 * Package the built artifact as a Cloudflare Worker. Pure assembly over the committed artifact —
 * no production DB, no live host I/O (FR-013). Runs the WASM-fallback guard first (NFR-008).
 */
export function packageWorker(artifact: BuildArtifact): WorkerPackage {
  // Guard: refuse to ship a NAPI-only dep on Workers without a WASM build; select WASM where needed.
  const selected = selectWasmFallbacks(CLOUDFLARE_TARGET_NAME, WORKER_DEP_CLOSURE);
  const wasmFallbacks = [...selected.entries()].map(([dep, fallback]) => ({ dep, fallback }));

  return {
    preset: CLOUDFLARE_NITRO_PRESET,
    staticAssetsDir: ".ever/output/cloudflare/assets",
    kv: kvMount(),
    wasmFallbacks,
    tier0RouteCount: artifact.tier0Routes.length,
    dataVersion: artifact.dataVersion,
    trafficVersion: artifact.trafficVersion,
  };
}

/**
 * Derive the stable, crawlable host URL the operator ALREADY KNOWS for this deploy (NFR-006) — or
 * `undefined` when it is genuinely not known yet.
 *
 * `ctx.env` carries the *target host* the operator configured for the environment. When it is an
 * addressable host we honour it as the known URL:
 *  - an explicit `https?://…` origin → returned verbatim;
 *  - a bare host with a dot (a custom domain like `app.example.com`, or an operator-supplied
 *    `my-app.workers.dev` subdomain) → `https://`-prefixed.
 *
 * A BARE ENVIRONMENT LABEL (e.g. `"production"`, or empty) carries no host: the real account
 * `*.workers.dev` subdomain is assigned by Cloudflare only at publish time and is NOT derivable from
 * the label. We therefore return `undefined` rather than fabricating `https://<label>.workers.dev`
 * (the old M3 guess) — a wrong URL is worse than an honestly-absent one (Principle 11). The deploy
 * then reports `pending`/NotProvisioned until the env-gated publish surfaces the genuine URL.
 */
export function resolveDeployUrl(ctx: DeployContext): string | undefined {
  const env = ctx.env.trim();
  if (env === "") return undefined;
  if (/^https?:\/\//i.test(env)) {
    return isAddressableHost(env) ? env : undefined;
  }
  // A host carries a dot (custom domain or operator-supplied *.workers.dev subdomain); honour it.
  if (env.includes(".")) {
    const candidate = `https://${env}`;
    return isAddressableHost(candidate) ? candidate : undefined;
  }
  // Bare environment label (e.g. "production"): no host is known until Cloudflare assigns it at
  // publish time. Do NOT fabricate `https://<label>.workers.dev` — report it as unknown instead.
  return undefined;
}

/** True when `candidate` parses to an addressable, dotted-hostname origin (never a fabricated one). */
function isAddressableHost(candidate: string): boolean {
  try {
    const parsed = new URL(candidate);
    // A real deployment host has a dotted hostname; reject obviously non-addressable values.
    return parsed.hostname.includes(".");
  } catch {
    return false;
  }
}

/**
 * The env var the post-publish step exports to the deployment's REAL host once a `wrangler deploy`
 * upload has actually run (e.g. the account `*.workers.dev` subdomain or the bound custom domain).
 * This is the genuine, post-publish URL — set by the publish leg / operator, never fabricated by us.
 */
export const CLOUDFLARE_DEPLOY_URL_ENV = "CLOUDFLARE_DEPLOY_URL" as const;

/**
 * Resolve the deploy's host-URL provisioning state WITHOUT fabricating a URL (NFR-006, Principle 11).
 *
 * Two honest sources of a KNOWN url:
 *  1. the operator-configured host carried in `ctx.env` (an explicit origin / custom domain /
 *     `*.workers.dev` subdomain the operator already owns) — {@link resolveDeployUrl}; and
 *  2. a real post-publish URL surfaced via {@link CLOUDFLARE_DEPLOY_URL_ENV} (set only once an actual
 *     `wrangler deploy` upload ran). A passed `publishedUrl` (from the env-gated publish hook's
 *     `url=` line) takes precedence over both.
 *
 * When none of those yield an addressable host, the URL is genuinely unknown: we report `pending`.
 * The reason distinguishes "no publish ran" from "a publish ran but returned no usable URL", so a
 * caller never mistakes an honest pending state for a fabricated host.
 */
export function resolveProvisioning(
  ctx: DeployContext,
  publishedUrl?: string,
): DeployProvisioning {
  const known = normalizeKnownUrl(publishedUrl) ?? readPublishedDeployUrl() ?? resolveDeployUrl(ctx);
  if (known !== undefined) {
    return { status: "provisioned", url: known };
  }
  // No addressable URL is known. If a publish env var was SET but unusable, a publish ran and
  // failed to yield a URL; otherwise the env-gated publish simply has not run in this (creds-free) deploy.
  const publishWasSet = (process.env[CLOUDFLARE_DEPLOY_URL_ENV] ?? "").trim() !== "";
  const reason: NotProvisionedReason = publishWasSet ? "publish-failed" : "publish-not-run";
  return { status: "pending", reason };
}

/** Read the REAL post-publish deploy URL from the environment, or `undefined` when none/unusable. */
function readPublishedDeployUrl(): string | undefined {
  return normalizeKnownUrl(process.env[CLOUDFLARE_DEPLOY_URL_ENV]);
}

/** Normalise a raw host/origin string to an addressable `https://` origin, or `undefined`. */
function normalizeKnownUrl(raw: string | undefined): string | undefined {
  if (typeof raw !== "string" || raw.trim() === "") return undefined;
  const trimmed = raw.trim();
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (!parsed.hostname.includes(".")) return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}

/**
 * Options for constructing a cloudflare `DeployTarget` (defaults match the creds-free CI path).
 * Additive over the original singleton: the existing {@link cloudflareTarget} export is the default
 * instance ({@link createCloudflareDeployTarget}()), so consumers are unchanged.
 */
export interface CloudflareDeployTargetOptions {
  /**
   * Whether (and how) `deploy()` runs the REAL creds-free Worker bake — the EMIT half (gap #1/#2).
   * When `true` (default) `deploy()` BUILDs the Worker bundle + Static Assets tree to disk via the
   * Nitro `cloudflare-module` preset and reports the produced tree. Pass `WorkerBakeOptions` to tune
   * the bake (e.g. `outputDir`, `scaffoldDir`, `logLevel`), or `false` to skip the build (e.g. when
   * an upstream step already emitted the tree). The EMIT itself is always creds-free; only the
   * PUBLISH leg is env-gated.
   */
  readonly emit?: boolean | WorkerBakeOptions;
  /** Output root the EMIT writes the artifact tree to (default {@link CLOUDFLARE_OUTPUT_DIR}). */
  readonly outputDir?: string;
}

/** The rich cloudflare `DeployTarget` plus the env-gated publish seam (additive surface). */
export interface CloudflareDeployTarget extends DeployTarget {
  /**
   * The env-gated PUBLISH leg, exposed so callers/tests can assert the creds-free `NotProvisioned`
   * outcome directly. EMIT (the artifact tree) is always creds-free; this is the only privileged leg.
   */
  publishWorker(ctx: DeployContext, emitted: BakedWorker | undefined): Promise<WorkerPublishOutcome>;
}

/**
 * Construct a cloudflare `DeployTarget`. Implements the full core contract; also structurally
 * satisfies the loose `@ever-zero/plugin` `DeployTarget` placeholder so it can be provided for
 * `DeployTargetRef`. The default instance is exported as {@link cloudflareTarget}.
 */
export function createCloudflareDeployTarget(
  opts: CloudflareDeployTargetOptions = {},
): CloudflareDeployTarget {
  const emitOpt = opts.emit ?? true;
  const outputDir = opts.outputDir ?? CLOUDFLARE_OUTPUT_DIR;

  /**
   * The env-gated PUBLISH leg (the live `wrangler deploy` upload). Kept separate so the EMIT path
   * stays creds-free and the privileged upload is the only place a CF token is touched.
   *
   *  - When `CF_API_TOKEN` is NOT present in the environment (the creds-free default), returns a
   *    typed `NotProvisioned` outcome — the artifact tree was emitted, the upload was skipped, and
   *    NOTHING reached `api.cloudflare.com`.
   *  - When it IS present, resolves the token BY NAME (Principle 9) and runs the operator publish
   *    hook (`CLOUDFLARE_PUBLISH_HOOK`) against the emitted artifact tree, honouring a printed
   *    `url=<...>` line as the live URL. The concrete `wrangler`/account publish stays the hook's
   *    concern; this target never reads or logs the token. When neither the hook nor the environment
   *    surfaces a real URL, the operator-configured `ctx.env` host (if any) is the fallback — and if
   *    even that is unknown, `url` stays `undefined` (we never fabricate a `*.workers.dev` guess).
   */
  async function publishWorker(
    ctx: DeployContext,
    emitted: BakedWorker | undefined,
  ): Promise<WorkerPublishOutcome> {
    // GATE on the presence of the CF token in the environment (the live-cred leg).
    const tokenPresent = (process.env[CLOUDFLARE_API_TOKEN_ENV] ?? "").trim() !== "";
    if (!tokenPresent) {
      return {
        status: "NotProvisioned",
        reason:
          `${CLOUDFLARE_API_TOKEN_ENV} is not granted; emitted the Worker artifact tree` +
          (emitted ? ` to ${emitted.outputDir}` : "") +
          ` but skipped the wrangler publish (creds-free EMIT, env-gated PUBLISH).`,
      };
    }

    // The token is present: resolve it BY NAME (never from ever.yml; never logged — Principle 9).
    const token = await ctx.secrets.resolve(CLOUDFLARE_API_TOKEN_ENV);

    // Run the operator publish hook against the emitted artifact tree. The hook owns the concrete
    // `wrangler deploy` invocation (it has the live account); its stdout `url=` line is the genuine
    // post-publish URL. Spawned lazily so the creds-free path never imports it. When the hook prints
    // no URL we fall through to a KNOWN url (the exported env var or the operator host), else leave it
    // undefined — never a fabricated subdomain.
    const hookUrl = await runCloudflarePublishHook(ctx, emitted, token);
    const provisioned = resolveProvisioning(ctx, hookUrl);
    return {
      status: "published",
      ...(provisioned.status === "provisioned" ? { url: provisioned.url } : {}),
    };
  }

  return {
    name: CLOUDFLARE_TARGET_NAME,
    tiers: CLOUDFLARE_TIERS satisfies TierMapping,
    cacheDriver: CLOUDFLARE_CACHE_DRIVER satisfies CacheDriverChoice,
    needs: CLOUDFLARE_NEEDS,
    trafficIngest: cloudflareTrafficIngest satisfies TrafficIngestAdapter,
    publishWorker,

    async deploy(ctx: DeployContext): Promise<DeployResult> {
      // INVARIANT: built from committed repo only — never a production DB (FR-013, Principle 4).
      if (ctx.artifact.builtFromRepoOnly !== true) {
        throw new Error(
          `[deploy-cloudflare] refusing to deploy: artifact was not built from the committed ` +
            `repo only (FR-013). dataVersion=${ctx.artifact.dataVersion}`,
        );
      }

      // Package as a Worker (runs the WASM-fallback guard inside, selects the preset + KV mount).
      // This is the pure config the EMIT below realises; running the guard first fails an illegal
      // config loudly before any build work (NFR-008). The plan's KV binding + Static Assets dir are
      // not discarded — they are WIRED into the emitted manifest below so the publish leg uses them.
      const pkg = packageWorker(ctx.artifact);

      // EMIT (creds-free): actually BUILD the real Worker artifact tree to disk via the stock Nitro
      // `cloudflare-module` preset — the Worker bundle (`server/index.mjs`) + the Static Assets dir
      // (Tier-0 heads) under `.ever/output/cloudflare`. Mirrors deploy-node's bake: a local Rollup
      // build over the committed artifact, no DB and no network (FR-013). On by default; an operator
      // can opt out (e.g. when an upstream step already emitted the tree).
      let emitted: BakedWorker | undefined;
      if (emitOpt !== false) {
        const emitExtra = emitOpt === true ? {} : emitOpt;
        emitted = await bakeWorkerArtifact(ctx.artifact, { outputDir, ...emitExtra });

        // WIRE the packaging plan into the artifact tree: write `ever-deploy.json` carrying the
        // plan's Tier-1/semantic-cache **KV binding** (`pkg.kv`) + the **Static Assets** dir
        // (`pkg.staticAssetsDir`) + the selected WASM fallbacks + committed provenance. This is the
        // step that genuinely USES `packageWorker`'s output: the env-gated `wrangler deploy` publish
        // leg reads it to bind the SAME KV namespace + serve the assets, rather than recomputing them
        // (re-audit gap #6). Pure local fs write — no DB, no network (FR-013).
        await writeCloudflareDeployManifest(
          emitted,
          {
            preset: pkg.preset,
            kv: pkg.kv,
            staticAssetsDir: pkg.staticAssetsDir,
            wasmFallbacks: pkg.wasmFallbacks,
            tier0RouteCount: pkg.tier0RouteCount,
            dataVersion: pkg.dataVersion,
            trafficVersion: pkg.trafficVersion,
          },
          ctx.artifact,
          CLOUDFLARE_TARGET_NAME,
        );
      }

      // PUBLISH (env-gated): the genuinely-privileged `wrangler deploy` upload. When no CF token is
      // granted (the creds-free default) this is a typed `NotProvisioned` outcome — the artifact tree
      // was EMITted but never uploaded; nothing touches `api.cloudflare.com`. With a token granted it
      // resolves the token BY NAME and performs the real publish over the granted host.
      const publish = await publishWorker(ctx, emitted);

      // Resolve the host-URL PROVISIONING STATE without fabricating one (NFR-006, Principle 11). The
      // URL is known only when the publish surfaced a real one, the env exported `CLOUDFLARE_DEPLOY_URL`,
      // or the operator configured an addressable `ctx.env` host; otherwise this is a typed `pending`
      // /NotProvisioned — never the old `https://<label>.workers.dev` guess.
      const provisioning = resolveProvisioning(
        ctx,
        publish.status === "published" ? publish.url : undefined,
      );

      return {
        ...(provisioning.status === "provisioned" ? { url: provisioning.url } : {}),
        provisioning,
        target: CLOUDFLARE_TARGET_NAME,
        tierMapping: CLOUDFLARE_TIERS,
      };
    },
  };
}

/**
 * The default cloudflare `DeployTarget` instance (EMIT on, output `.ever/output/cloudflare`). The
 * historical named export — unchanged for consumers; configure via {@link createCloudflareDeployTarget}.
 */
export const cloudflareTarget: CloudflareDeployTarget = createCloudflareDeployTarget();

/**
 * Run the env-gated operator publish hook (`CLOUDFLARE_PUBLISH_HOOK`) — the live `wrangler deploy`
 * leg. The hook is spawned with the emitted artifact-tree layout + the granted host in its env so it
 * can upload the Worker + bind KV. If it prints a `url=<...>` line we honour it as the live URL.
 * The CF token is passed through the env to the hook (it owns the upload); this module never logs it.
 */
async function runCloudflarePublishHook(
  ctx: DeployContext,
  emitted: BakedWorker | undefined,
  token: string,
): Promise<string | undefined> {
  const hook = (process.env.CLOUDFLARE_PUBLISH_HOOK ?? "").trim();
  if (hook === "") {
    // Token granted but no concrete publish hook configured: the upload mechanism is the operator's.
    // Report the operator-configured host if `ctx.env` carries an addressable one, else `undefined`
    // (never a fabricated `*.workers.dev` subdomain) — the caller then surfaces a pending state.
    return resolveDeployUrl(ctx);
  }
  const { spawn } = await import("node:child_process");
  return new Promise<string | undefined>((resolve, reject) => {
    const child = spawn(hook, {
      shell: true,
      env: {
        ...process.env,
        [CLOUDFLARE_API_TOKEN_ENV]: token,
        EVER_CF_OUTPUT_DIR: emitted?.outputDir ?? "",
        EVER_CF_WORKER_BUNDLE: emitted?.workerBundleRef ?? "",
        EVER_CF_STATIC_ASSETS_DIR: emitted?.staticAssetsDir ?? "",
        // The wired deploy manifest (KV binding + Static Assets dir + provenance) the publish leg
        // reads to bind the SAME KV namespace + serve assets without recomputing them (gap #6).
        EVER_CF_DEPLOY_MANIFEST: emitted ? join(emitted.outputDir, CLOUDFLARE_DEPLOY_MANIFEST) : "",
        EVER_CF_DEPLOY_HOST: CLOUDFLARE_API_HOST,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout?.on("data", (d) => (out += d.toString()));
    child.stderr?.on("data", (d) => (out += d.toString()));
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code !== 0) {
        reject(new Error(`CLOUDFLARE_PUBLISH_HOOK exited with code ${String(code)}.\n${out}`));
        return;
      }
      resolve(out.match(/^\s*url=(\S+)\s*$/m)?.[1]);
    });
  });
}
