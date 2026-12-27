/**
 * @ever-zero/deploy-digitalocean — supplementary target tests pinning two genuinely-uncovered paths in
 * src/target.ts (pricing §5.1, NFR-006):
 *   - the public `bake()` METHOD (lines 87-91): the explicit "bake the container context only"
 *     entrypoint, distinct from `deploy()` which inlines its own `bakeContainerContext` call. A cloud
 *     caller may want the build context without running the (env-gated) publish leg.
 *   - the `resolveProvisioning` / `readPublishedDeployUrl` CATCH branch (lines 146-147): a
 *     `DIGITALOCEAN_DEPLOY_URL` that is syntactically UN-parseable (throws inside `new URL`) must be
 *     surfaced as a typed `pending`/`publish-failed`, NEVER coerced into a fabricated URL (NFR-006).
 *
 * The shared container bake is MOCKED module-wide so neither path runs a real Nitro build.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BuildArtifact, DeployContext, TrafficSummary } from "@ever-zero/core";

vi.mock("@ever-zero/deploy-container", () => ({
  bakeContainerContext: vi.fn(async (_artifact: unknown, opts: { outputDir?: string } = {}) => ({
    bundle: { runtimeBundleRef: "/tmp/fake/server/index.mjs", outputDir: opts.outputDir ?? "/tmp/fake" },
    contextDir: opts.outputDir ?? "/tmp/fake",
    dockerfilePath: `${opts.outputDir ?? "/tmp/fake"}/Dockerfile`,
    dockerignorePath: `${opts.outputDir ?? "/tmp/fake"}/.dockerignore`,
    baseImage: "node:26-slim",
    port: 3000,
    dockerfileBytes: 256,
  })),
}));

import { bakeContainerContext } from "@ever-zero/deploy-container";
import { DigitalOceanDeployTarget, digitalOceanTarget, DIGITALOCEAN_DEPLOY_URL_ENV } from "./target.js";

const bake = bakeContainerContext as ReturnType<typeof vi.fn>;

const traffic: TrafficSummary = {
  version: "traffic@def",
  routes: [{ route: "/", demand: 10, recency: 1, tierHits: 5, genCost: 2 }],
  source: "in-repo-log",
};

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

describe("DigitalOceanDeployTarget.bake — the explicit container-context entrypoint (target.ts 87-91)", () => {
  beforeEach(() => bake.mockClear());

  it("delegates to the shared @ever-zero/deploy-container bake and returns its on-disk context", async () => {
    const t = digitalOceanTarget();
    const baked = await t.bake(fakeArtifact(), { outputDir: "/tmp/ctx-a" });
    expect(bake).toHaveBeenCalledTimes(1);
    expect(baked.contextDir).toBe("/tmp/ctx-a");
    expect(baked.dockerfilePath).toBe("/tmp/ctx-a/Dockerfile");
    expect(baked.baseImage).toBe("node:26-slim");
    // The outputDir the caller asked for is forwarded into the shared helper.
    expect(bake.mock.calls[0]?.[1]).toMatchObject({ outputDir: "/tmp/ctx-a" });
  });

  it("forwards the target's configured cwd into the shared bake (least-surprise option passthrough)", async () => {
    const t = new DigitalOceanDeployTarget({ cwd: "/work/here" });
    await t.bake(fakeArtifact());
    expect(bake).toHaveBeenCalledTimes(1);
    expect(bake.mock.calls[0]?.[1]).toMatchObject({ cwd: "/work/here" });
  });

  it("omits outputDir/cwd entirely when neither is supplied (no undefined leakage)", async () => {
    const t = digitalOceanTarget();
    await t.bake(fakeArtifact());
    const opts = bake.mock.calls[0]?.[1] as Record<string, unknown>;
    expect("outputDir" in opts).toBe(false);
    expect("cwd" in opts).toBe(false);
  });
});

describe("deploy() provisioning — an UN-parseable DIGITALOCEAN_DEPLOY_URL is honest pending (target.ts 146-147)", () => {
  let saved: string | undefined;
  beforeEach(() => {
    bake.mockClear();
    saved = process.env[DIGITALOCEAN_DEPLOY_URL_ENV];
  });
  afterEach(() => {
    if (saved === undefined) delete process.env[DIGITALOCEAN_DEPLOY_URL_ENV];
    else process.env[DIGITALOCEAN_DEPLOY_URL_ENV] = saved;
  });

  it("treats a value that THROWS inside new URL() as publish-failed — never fabricates a URL (NFR-006)", async () => {
    // `http://[` already carries a scheme so it is not re-prefixed; `new URL("http://[")` throws
    // ERR_INVALID_URL, exercising the catch that returns undefined -> typed pending/publish-failed.
    process.env[DIGITALOCEAN_DEPLOY_URL_ENV] = "http://[";
    const t = digitalOceanTarget();
    const result = await t.deploy(fakeContext({ env: "staging" }));
    expect(result.url).toBeUndefined();
    expect(result.provisioning).toEqual({ status: "pending", reason: "publish-failed" });
    expect(bake).toHaveBeenCalledTimes(1);
  });

  it("treats a set-but-host-less value (no dot in hostname) as publish-failed too", async () => {
    // Parses fine but `hostname.includes('.')` is false -> readPublishedDeployUrl returns undefined.
    process.env[DIGITALOCEAN_DEPLOY_URL_ENV] = "https://localhost";
    const t = digitalOceanTarget();
    const result = await t.deploy(fakeContext({ env: "staging" }));
    expect(result.url).toBeUndefined();
    expect(result.provisioning).toEqual({ status: "pending", reason: "publish-failed" });
  });

  it("surfaces a REAL published host (scheme added + dotted host) as provisioned", async () => {
    process.env[DIGITALOCEAN_DEPLOY_URL_ENV] = "my-app.ondigitalocean.app";
    const t = digitalOceanTarget();
    const result = await t.deploy(fakeContext({ env: "production" }));
    expect(result.provisioning).toEqual({
      status: "provisioned",
      url: "https://my-app.ondigitalocean.app",
    });
    expect(result.url).toBe("https://my-app.ondigitalocean.app");
  });
});
