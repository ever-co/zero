/**
 * @ever-zero/deploy-azure — behavioural tests over the deploy() pipeline (pricing §5.1).
 *
 * Asserts the REAL target: identity/tiers/needs; the honesty-gated provisioning (no fabricated URL
 * creds-free → typed `pending`; a real published URL once `AZURE_DEPLOY_URL` is set; a set-but-
 * unusable value → `publish-failed`); the FR-013 no-production-DB refusal; the preset guard. The
 * deploy() path runs the SHARED container bake (real Nitro `node-server`), so it carries a timeout.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { BuildArtifact, DeployContext, TrafficSummary } from "@ever-zero/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AzureDeployTarget, azureTarget, AZURE_DEPLOY_URL_ENV } from "./target.js";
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
    grants: { secrets: ["AZURE_CREDENTIALS"] },
    traffic,
    source: "cli",
    ...overrides,
  };
}

describe("AzureDeployTarget — identity, tier mapping, least-privilege needs", () => {
  it("exposes the azure identity, container tier mapping, redis cache pref, and NAME-only secrets", () => {
    const t = azureTarget();
    expect(t.name).toBe("azure");
    expect(t.tiers.tier0).toEqual({ kind: "node-static-dir" });
    expect(t.tiers.tier1).toEqual({ kind: "redis" });
    expect(t.tiers.pipeline).toBe("long-running-process");
    expect(t.cacheDriver).toBe("redis");
    expect(t.needs.secrets).toEqual(["AZURE_CREDENTIALS"]);
  });
});

describe("AzureDeployTarget.deploy — bakes a container context + honest provisioning (NFR-006)", () => {
  let cwd: string;
  let saved: string | undefined;
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), "ever-azure-"));
    saved = process.env[AZURE_DEPLOY_URL_ENV];
    delete process.env[AZURE_DEPLOY_URL_ENV];
  });
  afterEach(async () => {
    await rm(cwd, { recursive: true, force: true });
    if (saved === undefined) delete process.env[AZURE_DEPLOY_URL_ENV];
    else process.env[AZURE_DEPLOY_URL_ENV] = saved;
  });

  it(
    "never fabricates a host URL creds-free — reports typed pending + omits url",
    async () => {
      const t = new AzureDeployTarget({ cwd });
      const result = await t.deploy(fakeContext());
      expect(result.url).toBeUndefined();
      expect(result.provisioning).toEqual({ status: "pending", reason: "publish-not-run" });
      expect(result.target).toBe("azure");
      expect(Object.isFrozen(result)).toBe(true);
    },
    BAKE_TIMEOUT_MS,
  );

  it(
    "reports the REAL deployment URL once the (env-gated) publish has surfaced one",
    async () => {
      const t = new AzureDeployTarget({ cwd });
      process.env[AZURE_DEPLOY_URL_ENV] = "my-app.azurefd.net";
      const result = await t.deploy(fakeContext());
      expect(result.provisioning).toEqual({
        status: "provisioned",
        url: "https://my-app.azurefd.net",
      });
      expect(result.url).toBe("https://my-app.azurefd.net");
    },
    BAKE_TIMEOUT_MS,
  );

  it(
    "treats a set-but-unusable AZURE_DEPLOY_URL as typed 'publish-failed', not a fabricated URL",
    async () => {
      const t = new AzureDeployTarget({ cwd });
      process.env[AZURE_DEPLOY_URL_ENV] = "localhost";
      const result = await t.deploy(fakeContext());
      expect(result.url).toBeUndefined();
      expect(result.provisioning).toEqual({ status: "pending", reason: "publish-failed" });
    },
    BAKE_TIMEOUT_MS,
  );

  it(
    "treats an UNPARSEABLE AZURE_DEPLOY_URL as 'publish-failed' (URL constructor throws → catch)",
    async () => {
      const t = new AzureDeployTarget({ cwd });
      process.env[AZURE_DEPLOY_URL_ENV] = "https://exa mple .com/space"; // spaces → invalid URL
      const result = await t.deploy(fakeContext());
      expect(result.url).toBeUndefined();
      expect(result.provisioning).toEqual({ status: "pending", reason: "publish-failed" });
    },
    BAKE_TIMEOUT_MS,
  );

  it(
    "the public bake() method bakes a real container context via the shared helper (creds-free)",
    async () => {
      const t = new AzureDeployTarget({ cwd });
      const baked = await t.bake(fakeArtifact(), { outputDir: join(cwd, "out") });
      expect(baked).toBeDefined();
      expect(typeof baked).toBe("object");
    },
    BAKE_TIMEOUT_MS,
  );

  it("refuses an artifact not built from the repo alone — FR-013 (before any bake)", async () => {
    const t = new AzureDeployTarget({ cwd });
    await expect(
      t.deploy(fakeContext({ artifact: fakeArtifact({ builtFromRepoOnly: false as unknown as true }) })),
    ).rejects.toThrow(/builtFromRepoOnly|production DB|FR-013/i);
  });

  it("rejects the deno-deploy (edge) preset on the azure container target", async () => {
    const t = new AzureDeployTarget({ cwd });
    await expect(t.deploy(fakeContext({ preset: "deno-deploy" }))).rejects.toBeInstanceOf(
      DeployGuardError,
    );
  });
});
