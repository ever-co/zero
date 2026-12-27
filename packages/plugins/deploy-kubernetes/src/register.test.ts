/**
 * @ever-zero/deploy-kubernetes — tests over the plugin `register(reg)` wiring (src/index.ts lines 64-78,
 * §32) AND the explicit `bake()` target method (src/target.ts 96-101), both previously uncovered.
 *
 * The plugin registers the SHARED `deploy` CLI command on `CommandPoint` (the SAME entrypoint the
 * `/deploy` console action calls — FR-012). This file drives that registered command's `run` through
 * a minimal REAL `Registrar` fake (capturing the contribution), asserting:
 *   - exactly one `deploy` command is contributed on `CommandPoint`;
 *   - `run(ctx)` ships through the target + returns the honest pending `DeployResult` (FR-012/NFR-006);
 *   - `run()` with NO context throws loudly, naming the cloud/k8s targets (NFR-008) — never silent.
 *
 * It also pins the public `bake()` METHOD — the explicit "bake the container context only" entrypoint,
 * distinct from `deploy()` which inlines its own `bakeContainerContext` call (a caller may want the
 * build context without running the env-gated publish leg).
 *
 * Mirrors the proven deploy-aws/azure/digitalocean register tests; the shared container bake is MOCKED
 * module-wide so no real Nitro build escapes these wiring tests.
 */

import { describe, expect, it, vi } from "vitest";

import type { BuildArtifact, CommandContribution, DeployContext, DeployResult, TrafficSummary } from "@ever-zero/core";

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
import plugin from "./index.js";
import { KubernetesDeployTarget, kubernetesTarget, KUBERNETES_DEPLOY_URL_ENV } from "./target.js";
import { CommandPoint, type Registrar } from "@ever-zero/plugin";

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
    grants: { secrets: ["KUBECONFIG"] },
    traffic,
    source: "cli",
    ...overrides,
  };
}

/**
 * A minimal but REAL Registrar: only `CommandPoint` is supported (the single point this plugin uses);
 * `.add` captures the contribution so the test can drive its `run`. Any other point fails loudly so a
 * future contribution can't be silently dropped by this fake.
 */
function captureRegistrar(): { reg: Registrar; commands: CommandContribution[] } {
  const commands: CommandContribution[] = [];
  const reg: Registrar = {
    get<T>(point: { id: string }): { add(item: T): void } {
      if (point.id === CommandPoint.id) {
        return { add: (item: T): void => void commands.push(item as CommandContribution) };
      }
      throw new Error(`captureRegistrar: unexpected extension point '${point.id}'`);
    },
  };
  return { reg, commands };
}

function envSandbox<T>(fn: () => Promise<T>): Promise<T> {
  const saved = process.env[KUBERNETES_DEPLOY_URL_ENV];
  delete process.env[KUBERNETES_DEPLOY_URL_ENV];
  return fn().finally(() => {
    if (saved === undefined) delete process.env[KUBERNETES_DEPLOY_URL_ENV];
    else process.env[KUBERNETES_DEPLOY_URL_ENV] = saved;
  });
}

describe("register — shared deploy command on CommandPoint (FR-012/§32, index.ts 64-78)", () => {
  it("contributes exactly one `deploy` command", () => {
    const { reg, commands } = captureRegistrar();
    plugin.register?.(reg);
    expect(commands).toHaveLength(1);
    expect(commands[0]?.name).toBe("deploy");
    expect(typeof commands[0]?.run).toBe("function");
  });

  it("run(ctx) ships through the target and returns the honest pending DeployResult (FR-012/NFR-006)", async () => {
    await envSandbox(async () => {
      bake.mockClear();
      const { reg, commands } = captureRegistrar();
      plugin.register?.(reg);
      const run = commands[0]?.run as (...a: unknown[]) => Promise<DeployResult>;

      const result = await run(fakeContext({ env: "staging" }));
      expect(result.target).toBe("kubernetes");
      expect(result.url).toBeUndefined();
      expect(result.provisioning).toEqual({ status: "pending", reason: "publish-not-run" });
      expect(bake).toHaveBeenCalledTimes(1);
    });
  });

  it("run() with NO context throws loudly, naming the cloud/k8s targets (NFR-008)", () => {
    bake.mockClear();
    const { reg, commands } = captureRegistrar();
    plugin.register?.(reg);
    const run = commands[0]?.run as (...a: unknown[]) => Promise<DeployResult>;

    expect(() => run(undefined)).toThrow(/no deploy context/i);
    expect(() => run(undefined)).toThrow(/aws, azure, digitalocean, kubernetes/);
    // The malformed call never reaches a bake.
    expect(bake).not.toHaveBeenCalled();
  });
});

describe("KubernetesDeployTarget.bake — the explicit container-context entrypoint (target.ts 96-101)", () => {
  it("delegates to the shared @ever-zero/deploy-container bake and returns its on-disk context", async () => {
    bake.mockClear();
    const t = kubernetesTarget();
    const baked = await t.bake(fakeArtifact(), { outputDir: "/tmp/ctx-k8s" });
    expect(bake).toHaveBeenCalledTimes(1);
    expect(baked.contextDir).toBe("/tmp/ctx-k8s");
    expect(baked.dockerfilePath).toBe("/tmp/ctx-k8s/Dockerfile");
    expect(baked.baseImage).toBe("node:26-slim");
    // The outputDir the caller asked for is forwarded into the shared helper.
    expect(bake.mock.calls[0]?.[1]).toMatchObject({ outputDir: "/tmp/ctx-k8s" });
  });

  it("forwards the target's configured cwd into the shared bake (least-surprise option passthrough)", async () => {
    bake.mockClear();
    const t = new KubernetesDeployTarget({ cwd: "/work/here" });
    await t.bake(fakeArtifact());
    expect(bake).toHaveBeenCalledTimes(1);
    expect(bake.mock.calls[0]?.[1]).toMatchObject({ cwd: "/work/here" });
  });

  it("omits outputDir/cwd entirely when neither is supplied (no undefined leakage)", async () => {
    bake.mockClear();
    const t = kubernetesTarget();
    await t.bake(fakeArtifact());
    const opts = bake.mock.calls[0]?.[1] as Record<string, unknown>;
    expect("outputDir" in opts).toBe(false);
    expect("cwd" in opts).toBe(false);
  });
});
