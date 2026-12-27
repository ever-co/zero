/**
 * @ever-zero/deploy-vercel — tests over the PLUGIN ENTRYPOINT surface (src/index.ts).
 *
 * The sibling deploy.test.ts / units.test.ts cover the target + building blocks directly; this file
 * exercises only the wiring in index.ts:
 *   - `runVercelDeploy`, the shared entrypoint both `0 deploy` and `/deploy` call (FR-012),
 *   - the `DeployTargetRef` socket the plugin provides (§32 — one winner per ref),
 *   - the sequential `deploy` lifecycle hook and its "only ship a fully-formed repo-only artifact"
 *     gating (§31 Listing 14, FR-013).
 *
 * The index.ts singleton target writes through process.cwd(), so `emitBuildOutput` is MOCKED here
 * for the WHOLE file: no real fs write ever escapes the test. We assert the writer was driven with
 * the committed artifact + the Vercel tier mapping instead.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BuildArtifact, DeployContext, SecretsResolver, TrafficSummary } from "./contract.js";

// Replace the Build Output writer module-wide BEFORE importing index.ts (hoisted by vitest).
vi.mock("./build-output.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./build-output.js")>();
  return {
    ...actual,
    emitBuildOutput: vi.fn(async () => ({ outputDir: "/tmp/fake-output", plan: {} as never })),
  };
});

import { emitBuildOutput } from "./build-output.js";
import plugin, { runVercelDeploy } from "./index.js";
import { DeployTargetRef } from "@ever-zero/plugin";

const emit = emitBuildOutput as ReturnType<typeof vi.fn>;

// --- in-test fakes (no IO) ------------------------------------------------------

function fakeArtifact(overrides: Partial<BuildArtifact> = {}): BuildArtifact {
  return {
    tier0Routes: [{ route: "/", html: "<!doctype html><title>home</title>" }],
    runtimeBundleRef: "nitro://render.func/handler.mjs",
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

function fakeSecrets(): SecretsResolver {
  return { resolve: vi.fn(async (name: string) => `value-of-${name}`) };
}

function fakeContext(overrides: Partial<DeployContext> = {}): DeployContext {
  return {
    artifact: fakeArtifact(),
    env: "production",
    preset: "node-server",
    cache: { driver: "fs" },
    secrets: fakeSecrets(),
    grants: { network: ["api.vercel.com"], secrets: ["VERCEL_TOKEN"], filesystem: [".vercel/output"] },
    traffic,
    source: "cli",
    ...overrides,
  };
}

// --- runVercelDeploy: the shared CLI + console path (FR-012) ---------------------

describe("runVercelDeploy — shared CLI/console entrypoint (FR-012)", () => {
  let savedVercelUrl: string | undefined;
  beforeEach(() => {
    savedVercelUrl = process.env.VERCEL_URL;
    delete process.env.VERCEL_URL; // creds-free: no real upload has surfaced a host
  });
  afterEach(() => {
    if (savedVercelUrl === undefined) delete process.env.VERCEL_URL;
    else process.env.VERCEL_URL = savedVercelUrl;
  });

  it("ships through the resolved target and surfaces typed pending provisioning (NFR-006)", async () => {
    emit.mockClear();
    const result = await runVercelDeploy(fakeContext({ env: "staging" }));
    expect(result.target).toBe("vercel");
    // No fabricated URL creds-free: the env-gated upload has not run, so the URL is NotProvisioned.
    expect(result.url).toBeUndefined();
    expect(result.provisioning).toEqual({ status: "pending", reason: "upload-not-run" });
    expect(result.tierMapping.pipeline).toBe("fluid-compute");

    // The Build Output writer was driven with the committed artifact + the Vercel tier mapping.
    expect(emit).toHaveBeenCalledTimes(1);
    const [artifact, tiers] = emit.mock.calls[0] as [BuildArtifact, { pipeline: string }];
    expect(artifact.builtFromRepoOnly).toBe(true);
    expect(tiers.pipeline).toBe("fluid-compute");
  });

  it("refuses a non-repo-only artifact before any emission (FR-013)", async () => {
    emit.mockClear();
    await expect(
      runVercelDeploy(fakeContext({ artifact: fakeArtifact({ builtFromRepoOnly: false as unknown as true }) })),
    ).rejects.toThrow(/builtFromRepoOnly|production DB|FR-013/i);
    expect(emit).not.toHaveBeenCalled();
  });
});

// --- the default plugin definition: provides / hooks ----------------------------

describe("default plugin definition (§31/§32)", () => {
  it("declares the @ever-zero/deploy-vercel identity and applies in deploy mode", () => {
    expect(plugin.name).toBe("@ever-zero/deploy-vercel");
    expect(plugin.apply).toBe("deploy");
  });

  it("provides exactly one DeployTarget behind DeployTargetRef (one winner per ref)", () => {
    expect(plugin.provides).toHaveLength(1);
    expect(plugin.provides?.[0]?.ref).toBe(DeployTargetRef);
  });

  it("the provider impl IS the rich vercelTarget() directly (M0 — no loose-placeholder adapter)", () => {
    // M0: `DeployTargetRef` is `ProviderRef<DeployTarget>` over the rich @ever-zero/core contract, so the
    // impl is the rich target itself — exposing name/tiers/cacheDriver — NOT a loose
    // `{ deploy(artifact, opts) }` socket wrapper.
    const impl = plugin.provides?.[0]?.impl as {
      name: string;
      tiers: unknown;
      cacheDriver: string;
      deploy: (ctx: DeployContext) => Promise<unknown>;
    };
    expect(impl.name).toBe("vercel");
    expect(impl.tiers).toBeDefined();
    expect(typeof impl.cacheDriver).toBe("string");
  });

  it("the provider's deploy(ctx) takes ONE typed DeployContext and ships the rich result (§32)", async () => {
    emit.mockClear();
    const impl = plugin.provides?.[0]?.impl as {
      deploy: (ctx: DeployContext) => Promise<{ target: string }>;
    };
    // Rich signature: deploy(ctx: DeployContext) — a single arg (arity 1), not deploy(artifact, opts).
    expect(impl.deploy).toHaveLength(1);
    const result = await impl.deploy(fakeContext());
    expect(result.target).toBe("vercel");
    expect(emit).toHaveBeenCalledTimes(1);
  });
});

// --- hooks.deploy: the sequential lifecycle hook (§31 Listing 14) ----------------

describe("hooks.deploy — sequential deploy lifecycle (§31 Listing 14)", () => {
  it("ships when the ctx carries a fully-formed, repo-only artifact", async () => {
    emit.mockClear();
    const ctx = fakeContext() as unknown as Record<string, unknown>;
    await expect(plugin.hooks?.deploy?.(ctx as never)).resolves.toBeUndefined();
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("is a no-op tap when no artifact is present (another target won this env, §32)", async () => {
    emit.mockClear();
    await expect(plugin.hooks?.deploy?.({ env: "production" } as never)).resolves.toBeUndefined();
    expect(emit).not.toHaveBeenCalled();
  });

  it("is a no-op tap when the artifact is not repo-only (gate before shipping, FR-013)", async () => {
    emit.mockClear();
    const ctx = { artifact: fakeArtifact({ builtFromRepoOnly: false as unknown as true }) };
    // The hook's gate is `builtFromRepoOnly === true`; a false flag means it never ships here.
    await expect(plugin.hooks?.deploy?.(ctx as never)).resolves.toBeUndefined();
    expect(emit).not.toHaveBeenCalled();
  });
});
