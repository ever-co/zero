/**
 * @ever-zero/deploy-cloudflare — focused tests over the `asDeployContext` narrowing INSIDE the plugin's
 * sequential `deploy` lifecycle hook (src/index.ts lines 33-42, NFR-008).
 *
 * The kernel hands the `deploy` hook an OPEN structural bag (`DeployCtx`); the plugin narrows it to the
 * rich `DeployContext`, validating the load-bearing `artifact` so a MALFORMED context fails loudly
 * HERE rather than deep inside Worker packaging. The existing suite drives the hook with a well-formed
 * ctx (running a real Nitro bake), so the narrowing's REJECTION branch (36-40) was never exercised.
 *
 * This file stubs ONLY `./target.js` so `cloudflareTarget.deploy` is an instrumented no-op — no real
 * Nitro/Rollup build runs — and then drives the REAL hook to assert:
 *   - a bag with NO artifact / a null artifact / a non-object artifact throws a clear, named error;
 *   - a well-formed bag is narrowed and delegated to the target's deploy(ctx) (the happy return, 41).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { BuildArtifact, DeployContext, DeployResult } from "./contract.js";

// Stub the cloudflare target so the hook delegates to an instrumented deploy() instead of a real bake.
const deployMock = vi.hoisted(() => vi.fn());
vi.mock("./target.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./target.js")>();
  return {
    ...actual,
    cloudflareTarget: {
      ...actual.cloudflareTarget,
      name: actual.CLOUDFLARE_TARGET_NAME,
      deploy: deployMock,
    },
  };
});

import plugin from "./index.js";

function fakeArtifact(overrides: Partial<BuildArtifact> = {}): BuildArtifact {
  return {
    tier0Routes: [{ route: "/", html: "<!doctype html><title>home</title>" }],
    runtimeBundleRef: "nitro://.output/server/index.mjs",
    dataVersion: "data@abc",
    trafficVersion: "traffic@def",
    builtFromRepoOnly: true,
    ...overrides,
  };
}

const okResult: DeployResult = {
  provisioning: { status: "pending", reason: "publish-not-run" },
  target: "cloudflare",
  tierMapping: { tier0: "static-assets", tier1: "workers-kv", semanticCache: "workers-kv" } as never,
};

describe("plugin deploy hook — asDeployContext narrowing (index.ts 33-42, NFR-008)", () => {
  beforeEach(() => {
    deployMock.mockReset();
    deployMock.mockResolvedValue(okResult);
  });

  it("throws loudly, naming the cloudflare seam, when the ctx carries NO artifact (index.ts 36-40)", async () => {
    await expect(plugin.hooks?.deploy?.({ env: "production" } as never)).rejects.toThrow(
      /\[deploy-cloudflare\] no deploy context/i,
    );
    await expect(plugin.hooks?.deploy?.({ env: "production" } as never)).rejects.toThrow(
      /cloudflare deploy seam/i,
    );
    // The malformed ctx never reaches the target's deploy().
    expect(deployMock).not.toHaveBeenCalled();
  });

  it("throws when the artifact is explicitly null (a null is not a valid built artifact)", async () => {
    await expect(
      plugin.hooks?.deploy?.({ env: "production", artifact: null } as never),
    ).rejects.toThrow(/no deploy context/i);
    expect(deployMock).not.toHaveBeenCalled();
  });

  it("throws when the artifact is a non-object (e.g. a string) — fails the typeof === 'object' guard", async () => {
    await expect(
      plugin.hooks?.deploy?.({ env: "production", artifact: "nope" } as never),
    ).rejects.toThrow(/no deploy context/i);
    expect(deployMock).not.toHaveBeenCalled();
  });

  it("throws on a wholly-empty / undefined bag (the `!bag` short-circuit)", async () => {
    await expect(plugin.hooks?.deploy?.(undefined as never)).rejects.toThrow(/no deploy context/i);
    await expect(plugin.hooks?.deploy?.({} as never)).rejects.toThrow(/no deploy context/i);
    expect(deployMock).not.toHaveBeenCalled();
  });

  it("narrows a well-formed bag and delegates to cloudflareTarget.deploy(ctx) — the happy return (line 41)", async () => {
    const ctx: DeployContext = {
      artifact: fakeArtifact(),
      env: "app.example.com",
      preset: "node-server",
      cache: { driver: "cf-kv" },
      secrets: { resolve: vi.fn(async (n: string) => `value-of-${n}`) },
      grants: { secrets: [] },
      traffic: { version: "traffic@def", routes: [], source: "in-repo-log" },
      source: "cli",
    } as unknown as DeployContext;

    await expect(plugin.hooks?.deploy?.(ctx as never)).resolves.toBeUndefined();
    // The hook narrowed the bag and passed the SAME context object straight through to the target.
    expect(deployMock).toHaveBeenCalledTimes(1);
    const passed = deployMock.mock.calls[0]?.[0] as DeployContext;
    expect(passed.artifact).toBe(ctx.artifact);
    expect(passed.env).toBe("app.example.com");
  });
});
