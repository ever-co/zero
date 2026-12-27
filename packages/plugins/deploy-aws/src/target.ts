/**
 * @ever-zero/deploy-aws — the AWS DeployTarget implementation (pricing Phase 5, plan §5.1, FR-001).
 *
 * AWS host-primitive mapping (plan §5.1): Tier-0 → S3 + CloudFront (static head); Tier-1 →
 * DynamoDB / ElastiCache (semantic cache); the request pipeline runs as a CONTAINER (Lambda
 * container / ECS) built from the committed Nitro `node-server` bundle via the SHARED
 * `@ever-zero/deploy-container` bake helper (so the Docker layout is not duplicated per cloud).
 *
 * `deploy(ctx)` is the ship-only packaging phase:
 *   1. guard:  assert the token is ours + the preset is allowed (NFR-008).
 *   2. select: the Nitro `node-server` preset, baked into a Docker build context (shared helper).
 *   3. emit:   the deployable container context on disk (creds-free, local).
 *   4. return: the host-URL provisioning state — the REAL URL only once the env-gated upload/push
 *              returns it, else a typed `pending`/NotProvisioned. We NEVER fabricate a URL.
 *
 * It reads ONLY the committed `BuildArtifact` (FR-013) and reaches no production DB. The privileged
 * image build + push to ECR + CloudFront wiring is the env-gated half — it runs only when the AWS
 * credentials (`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`) and a deploy URL are present, and only
 * then is a real URL known (the honesty rule, NFR-006, Principle 11).
 */

import { bakeContainerContext } from "@ever-zero/deploy-container";
import type {
  BuildArtifact,
  CacheDriverChoice,
  DeployContext,
  DeployProvisioning,
  DeployResult,
  DeployTarget,
  HostResourceNeeds,
  TierMapping,
} from "@ever-zero/core";

import { assertKnownTarget, assertPresetAllowed } from "./guard.js";

/** The Nitro preset this target packages through (a container running the standalone server). */
export const NITRO_AWS_PRESET = "node-server" as const;

/** AWS credentials this plugin needs — NAMES only, resolved via the secrets provider (Principle 9). */
export const AWS_SECRET_ACCESS_KEY_ID = "AWS_ACCESS_KEY_ID";
export const AWS_SECRET_SECRET_ACCESS_KEY = "AWS_SECRET_ACCESS_KEY";

/**
 * The env var an actual AWS publish sets to the deployed CloudFront/ALB host. This is the REAL,
 * post-upload URL — set by the privileged deploy step, never fabricated by us. Absent ⇒ no publish
 * has run ⇒ we honestly report `pending` instead of guessing a host (NFR-006).
 */
export const AWS_DEPLOY_URL_ENV = "AWS_DEPLOY_URL";

/** Least-privilege `needs` declared by the plugin (mirrors package.json "ever".needs — FR-014). */
export const AWS_NEEDS: HostResourceNeeds = Object.freeze({
  network: ["ecr.amazonaws.com", "s3.amazonaws.com", "cloudfront.amazonaws.com"],
  secrets: [AWS_SECRET_ACCESS_KEY_ID, AWS_SECRET_SECRET_ACCESS_KEY],
  filesystem: [".ever/deploy/aws"],
}) as HostResourceNeeds;

/** Default unstorage driver preference on AWS (ElastiCache/Redis); the CacheProvider stays authority. */
export const AWS_CACHE_DRIVER: CacheDriverChoice = "redis";

/**
 * AWS tier mapping (plan §5.1): Tier-0 ships as a static dir (served from S3+CloudFront), Tier-1 +
 * the semantic cache live on a managed Redis/disk (ElastiCache/DynamoDB), and the request pipeline
 * runs as a long-running container (Lambda container / ECS). Uses the core-supported, vendor-neutral
 * tier kinds the closed `TierMapping` union allows (the container is a long-running process).
 */
export const AWS_TIERS: TierMapping = Object.freeze({
  tier0: { kind: "node-static-dir" },
  tier1: { kind: "redis" },
  pipeline: "long-running-process",
}) as TierMapping;

/** The concrete AWS target. Pure-JS; no production-DB access (NFR-007, FR-013). */
export class AwsDeployTarget implements DeployTarget {
  readonly name = "aws";
  readonly tiers: TierMapping = AWS_TIERS;
  readonly cacheDriver: CacheDriverChoice = AWS_CACHE_DRIVER;
  readonly needs: HostResourceNeeds = AWS_NEEDS;

  constructor(private readonly opts: { readonly cwd?: string } = {}) {}

  /**
   * Bake the deployable Docker build context for this target via the SHARED `@ever-zero/deploy-container`
   * helper (the genuine Nitro `node-server` bundle + a Dockerfile). CREDS-FREE — building is local;
   * the privileged image build + push to ECR stays env-gated in `deploy()`/the publish step.
   */
  async bake(artifact: BuildArtifact, opts: { outputDir?: string } = {}) {
    return bakeContainerContext(artifact, {
      ...(this.opts.cwd !== undefined ? { cwd: this.opts.cwd } : {}),
      ...(opts.outputDir !== undefined ? { outputDir: opts.outputDir } : {}),
    });
  }

  async deploy(ctx: DeployContext): Promise<DeployResult> {
    // (1) Guards — fail loudly, never silently (NFR-008).
    assertKnownTarget(this.name);
    assertPresetAllowed(this.name, ctx.preset);
    assertNoProductionDb(ctx); // FR-013: deploy reads committed repo state only.

    // (2)+(3) Bake the container context from the committed artifact (creds-free, local).
    await bakeContainerContext(ctx.artifact, {
      ...(this.opts.cwd !== undefined ? { cwd: this.opts.cwd } : {}),
    });

    // (4) Resolve the host URL's provisioning state WITHOUT fabricating one. The crawlable URL is
    // known only once the (env-gated) image push + CloudFront wiring actually returns it.
    const provisioning = resolveProvisioning();
    const url = provisioning.status === "provisioned" ? provisioning.url : undefined;
    return Object.freeze({ url, provisioning, target: this.name, tierMapping: this.tiers });
  }
}

/** Factory mirroring the other deploy-* plugins' ergonomics. */
export function awsTarget(opts: { readonly cwd?: string } = {}): AwsDeployTarget {
  return new AwsDeployTarget(opts);
}

/**
 * Resolve the deploy's host-URL provisioning state — WITHOUT fabricating a URL (NFR-006). Creds-free
 * the privileged publish has not run, so the URL is genuinely unknown → `pending`. When a real
 * publish HAS run it exposes the deployed host via {@link AWS_DEPLOY_URL_ENV}; we read that real
 * value (validating it is an addressable host) and report `provisioned`. A set-but-unusable value is
 * surfaced as `pending` ("publish-failed"), never coerced into a fabricated URL.
 */
function resolveProvisioning(): DeployProvisioning {
  const fromPublish = readPublishedDeployUrl();
  if (fromPublish !== undefined) {
    return { status: "provisioned", url: fromPublish };
  }
  const reason = process.env[AWS_DEPLOY_URL_ENV] !== undefined ? "publish-failed" : "publish-not-run";
  return { status: "pending", reason };
}

/** Read the REAL deployment URL produced by an actual publish, or `undefined` when none exists. */
function readPublishedDeployUrl(): string | undefined {
  const raw = process.env[AWS_DEPLOY_URL_ENV];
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

/** Guard the FR-013 invariant at the value boundary: the artifact must be repo-only. */
function assertNoProductionDb(ctx: DeployContext): void {
  if (ctx.artifact.builtFromRepoOnly !== true) {
    throw new Error(
      `@ever-zero/deploy-aws: refusing to deploy — the BuildArtifact is not marked builtFromRepoOnly. ` +
        `Deploy must read only committed data + committed traffic, never a production DB (FR-013).`,
    );
  }
}
