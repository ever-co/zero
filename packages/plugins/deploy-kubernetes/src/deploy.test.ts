/**
 * @ever-zero/deploy-kubernetes — behavioural tests over the deploy() pipeline (pricing §5.1 row 4).
 *
 * Asserts the REAL target: identity/tiers/needs; the honesty-gated provisioning (no fabricated URL
 * creds-free → typed `pending`; a real Ingress URL once `KUBERNETES_DEPLOY_URL` is set; a set-but-
 * unusable value → `publish-failed`); the FR-013 no-production-DB refusal; the preset guard; and the
 * BYO-cluster credential being declared by NAME only (`KUBECONFIG`). The deploy() path runs the
 * SHARED container bake (real Nitro `node-server`), so it carries a timeout.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { BuildArtifact, DeployContext, TrafficSummary } from "@ever-zero/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  KubernetesDeployTarget,
  kubernetesTarget,
  KUBERNETES_DEPLOY_URL_ENV,
  KUBERNETES_SECRET_KUBECONFIG,
} from "./target.js";
import { DeployGuardError } from "./guard.js";

const BAKE_TIMEOUT_MS = 120_000;

function fakeArtifact(overrides: Partial<BuildArtifact> = {}): BuildArtifact {
  return {
    tier0Routes: [{ route: "/", html: "<!doctype html><title>home</title>" }],
    runtimeBundleRef: "nitro://unbaked/placeholder.mjs",
    dataVersion: "data@abc",
    trafficVersion: "traffic@def",
    builtFromRepoOnly: true,
    ...overrides,
  };
}

const traffic: TrafficSummary = {
  version: "traffic@def",
  routes: [{ route: "/", demand: 10, recency: 1, tierHits: 5, genCost: 2 }],
  source: "in-repo-log",
};

function fakeContext(overrides: Partial<DeployContext> = {}): DeployContext {
  return {
    artifact: fakeArtifact(),
    env: "production",
    preset: "node-server",
    cache: { driver: "redis" },
    secrets: { resolve: vi.fn(async (name: string) => `value-of-${name}`) },
    grants: { secrets: ["KUBECONFIG"] },
    traffic,
    source: "cli",
    ...overrides,
  };
}

describe("KubernetesDeployTarget — identity, tier mapping, BYO KUBECONFIG-by-name needs", () => {
  it("exposes the kubernetes identity, container tiers, redis cache pref, NAME-only KUBECONFIG", () => {
    const t = kubernetesTarget();
    expect(t.name).toBe("kubernetes");
    expect(t.tiers.tier0).toEqual({ kind: "node-static-dir" });
    expect(t.tiers.tier1).toEqual({ kind: "redis" });
    expect(t.tiers.pipeline).toBe("long-running-process");
    expect(t.cacheDriver).toBe("redis");
    // BYO cluster: the customer's cluster is referenced by the KUBECONFIG secret NAME only.
    expect(t.needs.secrets).toEqual([KUBERNETES_SECRET_KUBECONFIG]);
    expect(KUBERNETES_SECRET_KUBECONFIG).toBe("KUBECONFIG");
  });
});

describe("KubernetesDeployTarget.deploy — container context + honest provisioning (NFR-006)", () => {
  let cwd: string;
  let saved: string | undefined;
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), "ever-k8s-"));
    saved = process.env[KUBERNETES_DEPLOY_URL_ENV];
    delete process.env[KUBERNETES_DEPLOY_URL_ENV];
  });
  afterEach(async () => {
    await rm(cwd, { recursive: true, force: true });
    if (saved === undefined) delete process.env[KUBERNETES_DEPLOY_URL_ENV];
    else process.env[KUBERNETES_DEPLOY_URL_ENV] = saved;
  });

  it(
    "never fabricates an Ingress URL creds-free — reports typed pending + omits url",
    async () => {
      const t = new KubernetesDeployTarget({ cwd });
      const result = await t.deploy(fakeContext());
      expect(result.url).toBeUndefined();
      expect(result.provisioning).toEqual({ status: "pending", reason: "publish-not-run" });
      expect(result.target).toBe("kubernetes");
      expect(Object.isFrozen(result)).toBe(true);
    },
    BAKE_TIMEOUT_MS,
  );

  it(
    "reports the REAL Ingress URL once the (env-gated) apply has surfaced one",
    async () => {
      const t = new KubernetesDeployTarget({ cwd });
      process.env[KUBERNETES_DEPLOY_URL_ENV] = "app.my-cluster.example.com";
      const result = await t.deploy(fakeContext());
      expect(result.provisioning).toEqual({
        status: "provisioned",
        url: "https://app.my-cluster.example.com",
      });
      expect(result.url).toBe("https://app.my-cluster.example.com");
    },
    BAKE_TIMEOUT_MS,
  );

  it(
    "treats a set-but-unusable KUBERNETES_DEPLOY_URL as typed 'publish-failed', not fabricated",
    async () => {
      const t = new KubernetesDeployTarget({ cwd });
      process.env[KUBERNETES_DEPLOY_URL_ENV] = "localhost";
      const result = await t.deploy(fakeContext());
      expect(result.url).toBeUndefined();
      expect(result.provisioning).toEqual({ status: "pending", reason: "publish-failed" });
    },
    BAKE_TIMEOUT_MS,
  );

  it(
    "treats an UNPARSEABLE KUBERNETES_DEPLOY_URL as 'publish-failed' (URL constructor throws → catch)",
    async () => {
      const t = new KubernetesDeployTarget({ cwd });
      process.env[KUBERNETES_DEPLOY_URL_ENV] = "https://exa mple .com/space"; // spaces → invalid URL
      const result = await t.deploy(fakeContext());
      expect(result.url).toBeUndefined();
      expect(result.provisioning).toEqual({ status: "pending", reason: "publish-failed" });
    },
    BAKE_TIMEOUT_MS,
  );

  it("refuses an artifact not built from the repo alone — FR-013 (before any bake)", async () => {
    const t = new KubernetesDeployTarget({ cwd });
    await expect(
      t.deploy(fakeContext({ artifact: fakeArtifact({ builtFromRepoOnly: false as unknown as true }) })),
    ).rejects.toThrow(/builtFromRepoOnly|production DB|FR-013/i);
  });

  it("rejects the deno-deploy (edge) preset on the kubernetes container target", async () => {
    const t = new KubernetesDeployTarget({ cwd });
    await expect(t.deploy(fakeContext({ preset: "deno-deploy" }))).rejects.toBeInstanceOf(
      DeployGuardError,
    );
  });
});
