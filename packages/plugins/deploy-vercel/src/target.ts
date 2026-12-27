/**
 * @ever-zero/deploy-vercel — the Vercel DeployTarget implementation (FR-001, FR-004, §15.3 b, §N.2).
 *
 * `deploy(ctx)` is the ship-only packaging phase:
 *   1. guard:  reject the `bun` preset on Vercel + assert the token is ours (NFR-008).
 *   2. select: the Nitro `vercel` preset (full Node on Fluid Compute) — never a bespoke packager.
 *   3. emit:   the Build Output API tree under `.vercel/output/` (Tier-0 static, Tier-1 ISR).
 *   4. return: the host-URL provisioning state (the real URL once the env-gated upload yields it,
 *              else a typed `pending`/NotProvisioned — we never fabricate one) + the tier mapping
 *              (NFR-006).
 *
 * It reads ONLY the committed `BuildArtifact` (built from committed data + committed traffic) and
 * NEVER touches a production DB (FR-013). The cache driver is orthogonal — the target only states a
 * preference (`cacheDriver`); the CacheProvider owns cache semantics (§72.6).
 */

import { vercelAnalyticsIngest, VERCEL_ANALYTICS_HOST, VERCEL_TOKEN_SECRET } from "./analytics.js";
import { type BakedVercelBundle, type BakeVercelOptions, bakeVercelBundle } from "./bake.js";
import { emitBuildOutput } from "./build-output.js";
import type {
  BuildArtifact,
  CacheDriverChoice,
  DeployContext,
  DeployProvisioning,
  DeployResult,
  DeployTargetContract,
  HostResourceNeeds,
  TierMapping,
} from "./contract.js";
import { assertKnownTarget, assertPresetAllowed } from "./guard.js";
import { VERCEL_TIERS } from "./tiers.js";

/** The Nitro preset this target packages through (§37 "those adapters are Nitro deploy presets"). */
export const NITRO_VERCEL_PRESET = "vercel";

/** Least-privilege `needs` declared by the plugin (mirrors package.json "ever".needs — FR-014). */
export const VERCEL_NEEDS: HostResourceNeeds = Object.freeze({
  network: [VERCEL_ANALYTICS_HOST],
  secrets: [VERCEL_TOKEN_SECRET], // NAME only — resolved via the secrets provider (Principle 9)
  filesystem: [".vercel/output"], // the Build Output API tree the writer may write
}) as HostResourceNeeds;

/** Default unstorage driver preference on Vercel; the CacheProvider stays the authority (§72.6). */
export const VERCEL_CACHE_DRIVER: CacheDriverChoice = "fs";

/** The concrete Vercel target. Pure-JS; no @ever-zero/core vendor edge; no DB access (NFR-007, FR-013). */
export class VercelDeployTarget implements DeployTargetContract {
  readonly name = "vercel";
  readonly tiers: TierMapping = VERCEL_TIERS;
  readonly cacheDriver: CacheDriverChoice = VERCEL_CACHE_DRIVER;
  readonly needs: HostResourceNeeds = VERCEL_NEEDS;
  /** Optional enrichment; the in-repo log stays the default signal (FR-011, §8.1). */
  readonly trafficIngest = vercelAnalyticsIngest;

  constructor(private readonly opts: { readonly cwd?: string } = {}) {}

  /**
   * Run the REAL in-package Nitro bake for this target and return the produced Build Output bundle
   * (re-audit #6). This is the genuine self-bake seam: it IMPORTS + INVOKES `nitropack` with the
   * `vercel` preset (createNitro → prepare → copyPublicAssets → build) to produce a real
   * `.vercel/output/` Build Output API v3 tree on disk — including the compiled Fluid-Compute handler
   * at `functions/__fallback.func/index.mjs` — and returns a real `runtimeBundleRef` pointing at it.
   *
   * Unlike the previous behaviour (which laid out the Build Output tree but deferred the actual
   * bundle to an external `vc build`), the Vercel target now owns the bundle build like deploy-node /
   * deploy-cloudflare do. CREDS-FREE — building is local; the privileged remote UPLOAD of the tree
   * (`vc deploy --prebuilt`) stays env-gated (it only resolves a URL once Vercel sets `VERCEL_URL`).
   *
   * @param artifact the committed snapshot to bake (its Tier-0 heads seed the static scaffold).
   * @param opts extra bake options; `cwd` is derived from the target when unset.
   */
  async bake(
    artifact: BuildArtifact,
    opts: Omit<BakeVercelOptions, "cwd"> = {},
  ): Promise<BakedVercelBundle> {
    return bakeVercelBundle(artifact, {
      ...opts,
      cwd: this.opts.cwd,
    });
  }

  async deploy(ctx: DeployContext): Promise<DeployResult> {
    // (1) Guards — fail loudly, never silently (NFR-008, Appendix L.5).
    assertKnownTarget(this.name);
    assertPresetAllowed(this.name, ctx.preset);
    assertNoProductionDb(ctx); // FR-013: deploy reads committed repo state only.

    // (2)+(3) Select the Nitro vercel preset implicitly via the Build Output writer, and emit the
    // `.vercel/output/` tree from the already-built artifact (Tier-0 static, Tier-1 ISR/data-cache).
    await emitBuildOutput(ctx.artifact, this.tiers, this.opts.cwd);

    // (4) Resolve the host URL's provisioning state. The crawlable URL is only KNOWN once the
    // (env-gated) upload of `.vercel/output/` actually returns it; creds-free we never fabricate a
    // guessed `*.vercel.app` host. So we report `provisioned` with the real URL when the upload step
    // surfaced one, else a typed `pending`/NotProvisioned (NFR-006, Principle 11).
    const provisioning = resolveProvisioning(ctx);
    const url = provisioning.status === "provisioned" ? provisioning.url : undefined;
    return Object.freeze({ url, provisioning, target: this.name, tierMapping: this.tiers });
  }
}

/** Factory mirroring the other `provider-*` plugins' `impl: factory(...)` ergonomics. */
export function vercelTarget(opts: { readonly cwd?: string } = {}): VercelDeployTarget {
  return new VercelDeployTarget(opts);
}

/**
 * The env var the Vercel platform/CLI sets to the deployment's own host (e.g. `my-app-abc123.vercel.app`)
 * for a deploy that has actually been uploaded. This is the REAL, post-upload URL — set by Vercel,
 * never fabricated by us. (https://vercel.com/docs/environment-variables/system-environment-variables)
 */
export const VERCEL_DEPLOY_URL_ENV = "VERCEL_URL";

/**
 * Resolve the deploy's host-URL provisioning state — WITHOUT fabricating a URL.
 *
 * The crawlable host URL is produced by the env-gated upload of `.vercel/output/`
 * (`vc deploy --prebuilt` / the Vercel deploy API). Creds-free, that upload does not run, so the URL
 * is genuinely unknown and we report `pending` (NotProvisioned: "upload-not-run") rather than guess a
 * `https://${slug}.vercel.app` host that may never exist. When a real deploy HAS run, Vercel exposes
 * the deployment's own host via {@link VERCEL_DEPLOY_URL_ENV}; we read that real value (validating it
 * is an addressable host) and report `provisioned` with the genuine URL. A set-but-unusable value is
 * surfaced as `pending` ("upload-failed"), never silently coerced into a fabricated URL (NFR-006).
 */
function resolveProvisioning(ctx: DeployContext): DeployProvisioning {
  const fromUpload = readUploadedDeployUrl(ctx);
  if (fromUpload !== undefined) {
    return { status: "provisioned", url: fromUpload };
  }
  // The upload that yields the URL is env-gated and has not run in this (creds-free) deploy.
  const reason = process.env[VERCEL_DEPLOY_URL_ENV] !== undefined ? "upload-failed" : "upload-not-run";
  return { status: "pending", reason };
}

/**
 * Read the REAL deployment URL produced by an actual upload, or `undefined` when none exists.
 *
 * The only honest source is the value Vercel itself sets post-upload ({@link VERCEL_DEPLOY_URL_ENV});
 * we normalise its bare-host form to an `https://` origin and verify it parses to a real host. We do
 * NOT derive anything from `ctx.env` (the *environment name*, e.g. "production") — that would be the
 * old fabrication. Returns `undefined` if the env is unset, blank, or not a usable host.
 */
function readUploadedDeployUrl(_ctx: DeployContext): string | undefined {
  const raw = process.env[VERCEL_DEPLOY_URL_ENV];
  if (typeof raw !== "string" || raw.trim() === "") return undefined;
  const trimmed = raw.trim();
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    // A real deployment host has a dotted hostname; reject obviously non-addressable values.
    if (!parsed.hostname.includes(".")) return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}

/** Guard the FR-013 invariant at the type+value boundary: the artifact must be repo-only. */
function assertNoProductionDb(ctx: DeployContext): void {
  if (ctx.artifact.builtFromRepoOnly !== true) {
    throw new Error(
      `@ever-zero/deploy-vercel: refusing to deploy — the BuildArtifact is not marked builtFromRepoOnly. ` +
        `Deploy must read only committed data + committed traffic, never a production DB (FR-013).`,
    );
  }
}
