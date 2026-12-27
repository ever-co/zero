/**
 * @ever-zero/deploy-aws — behavioural tests over the deploy() pipeline + plugin wiring (pricing §5.1).
 *
 * Asserts the REAL target: identity/tiers/needs; the honesty-gated provisioning (no fabricated URL
 * creds-free → typed `pending`; a real published URL once `AWS_DEPLOY_URL` is set; a set-but-unusable
 * value → `publish-failed`); the FR-013 no-production-DB refusal; the preset guard; and the plugin
 * default-export surface (DeployTargetRef provider + sequential `deploy` hook). The deploy() path
 * runs the SHARED container bake (real Nitro `node-server`), so those tests carry a generous timeout.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { BuildArtifact, DeployContext, TrafficSummary } from "@ever-zero/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AwsDeployTarget, awsTarget, AWS_DEPLOY_URL_ENV } from "./target.js";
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

function fakeContext(cwd: string, overrides: Partial<DeployContext> = {}): DeployContext {
  return {
    artifact: fakeArtifact(),
    env: "production",
    preset: "node-server",
    cache: { driver: "redis" },
    secrets: { resolve: vi.fn(async (name: string) => `value-of-${name}`) },
    grants: { secrets: ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"] },
    traffic,
    source: "cli",
    ...overrides,
  };
}

describe("AwsDeployTarget — identity, tier mapping, least-privilege needs", () => {
  it("exposes the aws identity, container tier mapping, redis cache pref, and NAME-only secrets", () => {
    const t = awsTarget();
    expect(t.name).toBe("aws");
    expect(t.tiers.tier0).toEqual({ kind: "node-static-dir" });
    expect(t.tiers.tier1).toEqual({ kind: "redis" });
    expect(t.tiers.pipeline).toBe("long-running-process");
    expect(t.cacheDriver).toBe("redis");
    // Secrets are NAMES only, never values (FR-014, Principle 9).
    expect(t.needs.secrets).toEqual(["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"]);
  });
});

describe("AwsDeployTarget.deploy — bakes a container context + honest provisioning (NFR-006)", () => {
  let cwd: string;
  let saved: string | undefined;
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), "ever-aws-"));
    saved = process.env[AWS_DEPLOY_URL_ENV];
    delete process.env[AWS_DEPLOY_URL_ENV];
  });
  afterEach(async () => {
    await rm(cwd, { recursive: true, force: true });
    if (saved === undefined) delete process.env[AWS_DEPLOY_URL_ENV];
    else process.env[AWS_DEPLOY_URL_ENV] = saved;
  });

  it(
    "never fabricates a host URL creds-free — reports typed pending + omits url",
    async () => {
      const t = new AwsDeployTarget({ cwd });
      const result = await t.deploy(fakeContext(cwd));
      expect(result.url).toBeUndefined();
      expect(result.provisioning).toEqual({ status: "pending", reason: "publish-not-run" });
      expect(result.target).toBe("aws");
      expect(result.tierMapping.pipeline).toBe("long-running-process");
      expect(Object.isFrozen(result)).toBe(true);
    },
    BAKE_TIMEOUT_MS,
  );

  it(
    "reports the REAL deployment URL once the (env-gated) publish has surfaced one",
    async () => {
      const t = new AwsDeployTarget({ cwd });
      process.env[AWS_DEPLOY_URL_ENV] = "d123.cloudfront.net";
      const result = await t.deploy(fakeContext(cwd));
      expect(result.provisioning).toEqual({
        status: "provisioned",
        url: "https://d123.cloudfront.net",
      });
      expect(result.url).toBe("https://d123.cloudfront.net");
    },
    BAKE_TIMEOUT_MS,
  );

  it(
    "treats a set-but-unusable AWS_DEPLOY_URL as typed 'publish-failed', not a fabricated URL",
    async () => {
      const t = new AwsDeployTarget({ cwd });
      process.env[AWS_DEPLOY_URL_ENV] = "localhost"; // no dotted host → not addressable
      const result = await t.deploy(fakeContext(cwd));
      expect(result.url).toBeUndefined();
      expect(result.provisioning).toEqual({ status: "pending", reason: "publish-failed" });
    },
    BAKE_TIMEOUT_MS,
  );

  it(
    "treats an UNPARSEABLE AWS_DEPLOY_URL as 'publish-failed' (URL constructor throws → catch)",
    async () => {
      const t = new AwsDeployTarget({ cwd });
      // A value that, once prefixed with https://, is not a parseable URL → `new URL` throws → caught
      // → readPublishedDeployUrl returns undefined → typed publish-failed (never a fabricated URL).
      process.env[AWS_DEPLOY_URL_ENV] = "https://exa mple .com/space"; // spaces → invalid URL
      const result = await t.deploy(fakeContext(cwd));
      expect(result.url).toBeUndefined();
      expect(result.provisioning).toEqual({ status: "pending", reason: "publish-failed" });
    },
    BAKE_TIMEOUT_MS,
  );

  it(
    "the public bake() method bakes a real container context via the shared helper (creds-free)",
    async () => {
      const t = new AwsDeployTarget({ cwd });
      const outputDir = join(cwd, "out");
      // The public bake() wrapper threads cwd + outputDir into the shared bakeContainerContext helper.
      const baked = await t.bake(fakeArtifact(), { outputDir });
      expect(baked).toBeDefined();
      expect(typeof baked).toBe("object");
    },
    BAKE_TIMEOUT_MS,
  );

  it("refuses an artifact not built from the repo alone — FR-013 (before any bake)", async () => {
    const t = new AwsDeployTarget({ cwd });
    const ctx = fakeContext(cwd, {
      artifact: fakeArtifact({ builtFromRepoOnly: false as unknown as true }),
    });
    await expect(t.deploy(ctx)).rejects.toThrow(/builtFromRepoOnly|production DB|FR-013/i);
  });

  it("rejects the deno-deploy (edge) preset on the aws container target", async () => {
    const t = new AwsDeployTarget({ cwd });
    await expect(t.deploy(fakeContext(cwd, { preset: "deno-deploy" }))).rejects.toBeInstanceOf(
      DeployGuardError,
    );
  });
});
