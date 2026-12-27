/**
 * @ever-zero/deploy-kubernetes — the BYO-Kubernetes DeployTarget implementation (pricing Phase 6, plan
 * §5.1 row 4, FR-001/015). This is the **bring-your-own cluster** target: the customer supplies their
 * OWN Kubernetes cluster via the `KUBECONFIG` secret (resolved BY NAME, Principle 9) — Ever Zero deploys
 * into it but never owns the nodes, so the §3.3 compute markup never applies (the Platform charges
 * only the thin 5%/min-$10 control-plane fee on observed node-hours, pricing Phase 6, decision D3).
 *
 * Kubernetes host-primitive mapping (plan §5.1): the request pipeline runs as a CONTAINER (a
 * Deployment fronted by an Ingress / CDN) built from the committed Nitro `node-server` bundle via the
 * SHARED `@ever-zero/deploy-container` bake helper (so the Docker layout is not duplicated per target);
 * Tier-0 static head is served from the same container's static dir behind the Ingress; Tier-1 +
 * semantic cache live on an in-cluster Redis (PVC-backed) — `cacheDriver:"redis"`.
 *
 * `deploy(ctx)` is the ship-only packaging phase:
 *   1. guard:  assert the token is ours + the preset is allowed (NFR-008).
 *   2. select: the Nitro `node-server` preset, baked into a Docker build context (shared helper).
 *   3. emit:   the deployable container context on disk (creds-free, local).
 *   4. return: the host-URL provisioning state — the REAL URL (the Ingress host) only once the
 *              env-gated apply returns it, else a typed `pending`/NotProvisioned. We NEVER fabricate a
 *              URL (the honesty rule, NFR-006, Principle 11).
 *
 * It reads ONLY the committed `BuildArtifact` (FR-013) and reaches no production DB. The privileged
 * image build + push + `kubectl apply` (Deployment/Service/Ingress) is the env-gated half — it runs
 * only when the cluster credential (`KUBECONFIG`) and a deploy URL are present, and only then is a
 * real Ingress URL known.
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
export const NITRO_KUBERNETES_PRESET = "node-server" as const;

/**
 * The BYO-cluster credential this plugin needs — NAME only, resolved via the secrets provider
 * (Principle 9). It points at the customer's OWN kubeconfig (their cluster), never an Ever Zero cluster.
 */
export const KUBERNETES_SECRET_KUBECONFIG = "KUBECONFIG";

/**
 * The env var an actual `kubectl apply` sets to the deployed Ingress host. This is the REAL,
 * post-apply URL — set by the privileged deploy step, never fabricated by us. Absent ⇒ no apply has
 * run ⇒ we honestly report `pending` instead of guessing a host (NFR-006).
 */
export const KUBERNETES_DEPLOY_URL_ENV = "KUBERNETES_DEPLOY_URL";

/** Least-privilege `needs` declared by the plugin (mirrors package.json "ever".needs — FR-014). */
export const KUBERNETES_NEEDS: HostResourceNeeds = Object.freeze({
  // The cluster API server is the customer's; its host is not knowable here, so we declare the
  // wildcard the kubeconfig resolves at apply time (a BYO cluster can live on any host).
  network: ["*"],
  secrets: [KUBERNETES_SECRET_KUBECONFIG],
  filesystem: [".ever/deploy/kubernetes"],
}) as HostResourceNeeds;

/** Default unstorage driver preference in-cluster (a PVC-backed Redis); CacheProvider stays authority. */
export const KUBERNETES_CACHE_DRIVER: CacheDriverChoice = "redis";

/**
 * Kubernetes tier mapping (plan §5.1 row 4): Tier-0 ships as a static dir served behind the Ingress,
 * Tier-1 + the semantic cache live on an in-cluster (PVC-backed) Redis, and the request pipeline runs
 * as a long-running container (a Deployment). Uses the core-supported, vendor-neutral tier kinds the
 * closed `TierMapping` union allows.
 */
export const KUBERNETES_TIERS: TierMapping = Object.freeze({
  tier0: { kind: "node-static-dir" },
  tier1: { kind: "redis" },
  pipeline: "long-running-process",
}) as TierMapping;

/** The concrete BYO-Kubernetes target. Pure-JS; no production-DB access (NFR-007, FR-013). */
export class KubernetesDeployTarget implements DeployTarget {
  readonly name = "kubernetes";
  readonly tiers: TierMapping = KUBERNETES_TIERS;
  readonly cacheDriver: CacheDriverChoice = KUBERNETES_CACHE_DRIVER;
  readonly needs: HostResourceNeeds = KUBERNETES_NEEDS;

  constructor(private readonly opts: { readonly cwd?: string } = {}) {}

  /**
   * Bake the deployable Docker build context for this target via the SHARED `@ever-zero/deploy-container`
   * helper (the genuine Nitro `node-server` bundle + a Dockerfile). CREDS-FREE — building is local;
   * the privileged image build + push + `kubectl apply` stays env-gated in `deploy()`/the apply step.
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

    // (4) Resolve the Ingress host's provisioning state WITHOUT fabricating one (NFR-006).
    const provisioning = resolveProvisioning();
    const url = provisioning.status === "provisioned" ? provisioning.url : undefined;
    return Object.freeze({ url, provisioning, target: this.name, tierMapping: this.tiers });
  }
}

/** Factory mirroring the other deploy-* plugins' ergonomics. */
export function kubernetesTarget(
  opts: { readonly cwd?: string } = {},
): KubernetesDeployTarget {
  return new KubernetesDeployTarget(opts);
}

/**
 * Resolve the deploy's Ingress-host provisioning state — WITHOUT fabricating a URL (NFR-006).
 * Creds-free the privileged apply has not run, so the host is genuinely unknown → `pending`. When a
 * real apply HAS run it exposes the deployed Ingress host via {@link KUBERNETES_DEPLOY_URL_ENV}; we
 * read that real value (validating it is an addressable host) and report `provisioned`. A set-but-
 * unusable value is surfaced as `pending` ("publish-failed"), never coerced into a fabricated URL.
 * (The `kubectl apply` is this target's "publish" step, so it reuses the core's closed reasons.)
 */
function resolveProvisioning(): DeployProvisioning {
  const fromApply = readPublishedDeployUrl();
  if (fromApply !== undefined) {
    return { status: "provisioned", url: fromApply };
  }
  // The `kubectl apply` IS this target's publish step, so it maps onto the core's closed
  // `publish-not-run`/`publish-failed` reasons (no core edit — the union stays generic).
  const reason =
    process.env[KUBERNETES_DEPLOY_URL_ENV] !== undefined ? "publish-failed" : "publish-not-run";
  return { status: "pending", reason };
}

/** Read the REAL Ingress URL produced by an actual `kubectl apply`, or `undefined` when none exists. */
function readPublishedDeployUrl(): string | undefined {
  const raw = process.env[KUBERNETES_DEPLOY_URL_ENV];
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
      `@ever-zero/deploy-kubernetes: refusing to deploy — the BuildArtifact is not marked ` +
        `builtFromRepoOnly. Deploy must read only committed data + committed traffic, never a ` +
        `production DB (FR-013).`,
    );
  }
}
