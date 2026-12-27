/**
 * @ever-zero/deploy-digitalocean — tests over the PLUGIN ENTRYPOINT surface (src/index.ts), pricing §5.1.
 *
 * Exercises only the wiring: the shared `runDeploy` entrypoint (FR-012), the `DeployTargetRef` socket
 * the plugin provides (§32), and the sequential `deploy` lifecycle hook (§31). The container bake is
 * MOCKED for the WHOLE file so no real Nitro build escapes the wiring tests.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BuildArtifact, DeployContext, TrafficSummary } from "@ever-zero/core";

vi.mock("@ever-zero/deploy-container", () => ({
  bakeContainerContext: vi.fn(async () => ({
    bundle: { runtimeBundleRef: "/tmp/fake/server/index.mjs", outputDir: "/tmp/fake" },
    contextDir: "/tmp/fake",
    dockerfilePath: "/tmp/fake/Dockerfile",
    dockerignorePath: "/tmp/fake/.dockerignore",
    baseImage: "node:26-slim",
    port: 3000,
    dockerfileBytes: 256,
  })),
}));

import { bakeContainerContext } from "@ever-zero/deploy-container";
import plugin, { runDeploy } from "./index.js";
import { digitalOceanTarget, DIGITALOCEAN_DEPLOY_URL_ENV } from "./target.js";
import { DeployTargetRef } from "@ever-zero/plugin";

const bake = bakeContainerContext as ReturnType<typeof vi.fn>;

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
    grants: { secrets: ["DIGITALOCEAN_ACCESS_TOKEN"] },
    traffic,
    source: "cli",
    ...overrides,
  };
}

describe("runDeploy — shared CLI/console entrypoint (FR-012)", () => {
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env[DIGITALOCEAN_DEPLOY_URL_ENV];
    delete process.env[DIGITALOCEAN_DEPLOY_URL_ENV];
  });
  afterEach(() => {
    if (saved === undefined) delete process.env[DIGITALOCEAN_DEPLOY_URL_ENV];
    else process.env[DIGITALOCEAN_DEPLOY_URL_ENV] = saved;
  });

  it("ships through the target + surfaces typed pending provisioning (NFR-006)", async () => {
    bake.mockClear();
    const result = await runDeploy(digitalOceanTarget(), fakeContext({ env: "staging" }));
    expect(result.target).toBe("digitalocean");
    expect(result.url).toBeUndefined();
    expect(result.provisioning).toEqual({ status: "pending", reason: "publish-not-run" });
    expect(bake).toHaveBeenCalledTimes(1);
  });

  it("refuses a non-repo-only artifact before any bake (FR-013)", async () => {
    bake.mockClear();
    await expect(
      runDeploy(
        digitalOceanTarget(),
        fakeContext({ artifact: fakeArtifact({ builtFromRepoOnly: false as unknown as true }) }),
      ),
    ).rejects.toThrow(/builtFromRepoOnly|production DB|FR-013/i);
    expect(bake).not.toHaveBeenCalled();
  });
});

describe("default plugin definition (§31/§32)", () => {
  it("declares the @ever-zero/deploy-digitalocean identity and applies in deploy mode", () => {
    expect(plugin.name).toBe("@ever-zero/deploy-digitalocean");
    expect(plugin.apply).toBe("deploy");
  });

  it("provides exactly one DeployTarget behind DeployTargetRef (one winner per ref)", () => {
    expect(plugin.provides).toHaveLength(1);
    expect(plugin.provides?.[0]?.ref).toBe(DeployTargetRef);
  });

  it("the provider impl IS the rich digitalOceanTarget() directly (no loose-placeholder adapter)", () => {
    const impl = plugin.provides?.[0]?.impl as { name: string; tiers: unknown; cacheDriver: string };
    expect(impl.name).toBe("digitalocean");
    expect(impl.tiers).toBeDefined();
    expect(typeof impl.cacheDriver).toBe("string");
  });
});

describe("hooks.deploy — sequential deploy lifecycle (§31 Listing 14)", () => {
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env[DIGITALOCEAN_DEPLOY_URL_ENV];
    delete process.env[DIGITALOCEAN_DEPLOY_URL_ENV];
  });
  afterEach(() => {
    if (saved === undefined) delete process.env[DIGITALOCEAN_DEPLOY_URL_ENV];
    else process.env[DIGITALOCEAN_DEPLOY_URL_ENV] = saved;
  });

  it("ships when the ctx carries a fully-formed, repo-only artifact", async () => {
    bake.mockClear();
    const ctx = fakeContext() as unknown as Record<string, unknown>;
    await expect(plugin.hooks?.deploy?.(ctx as never)).resolves.toBeUndefined();
    expect(bake).toHaveBeenCalledTimes(1);
  });

  it("throws (loud, not silent) when no artifact is present — malformed ctx (NFR-008)", async () => {
    bake.mockClear();
    await expect(plugin.hooks?.deploy?.({ env: "production" } as never)).rejects.toThrow(
      /no deploy context/i,
    );
    expect(bake).not.toHaveBeenCalled();
  });
});
