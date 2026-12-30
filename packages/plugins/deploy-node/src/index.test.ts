/**
 * @ever-zero/deploy-node — tests over the PLUGIN ENTRYPOINT surface (src/index.ts).
 *
 * The sibling target.test.ts / presets.test.ts cover the target + presets directly; this file
 * exercises the wiring in index.ts that nothing else touches:
 *   - the shared `runDeploy` entrypoint that BOTH `0 deploy` and `/deploy` call (FR-012),
 *   - the `toSocket` adapter the plugin registers behind `DeployTargetRef` (§32),
 *   - the `register(reg)` CLI command path (CommandPoint),
 *   - the sequential `deploy` lifecycle hook (§31 Listing 14),
 *   - the cache-driver resolution edge cases (cf-kv rejection — §15.3 c/d),
 *   - acceptance scenarios #4 (node standalone), #6 (committed-prebake portability),
 *     and #9 (secrets-by-name) from docs/specs/010-deploy-targets/spec.md.
 *
 * Packaging writes real files under a temporary directory. No network or live DB is needed.
 */

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it, vi } from "vitest";

import { CommandPoint, DeployTargetRef } from "@ever-zero/plugin";
import type { ExtensionPoint, Registrar } from "@ever-zero/plugin";
import { DeployGuardError } from "./guard.js";
import { createNodeDeployTarget, NodeDeployTarget } from "./target.js";
import type {
  BuildArtifact,
  DeployContext,
  DeployResult,
  TrafficSummary,
} from "./deploy-target.js";

const cwd = await mkdtemp(join(tmpdir(), "ever-deploy-entry-"));
afterAll(() => rm(cwd, { recursive: true, force: true }));

// The plugin captures its shared target's working directory when the module loads.
// Give it a separate path so a direct runDeploy call cannot satisfy the plugin checks.
const pluginDir = join(cwd, "plugin");
async function loadPlugin() {
  const workingDir = vi.spyOn(process, "cwd").mockReturnValue(pluginDir);
  try {
    return await import("./index.js");
  } finally {
    workingDir.mockRestore();
  }
}
const { default: plugin, runDeploy, VERSION } = await loadPlugin();

// --- in-test fakes (no IO) ----------------------------------------------------

function fakeArtifact(overrides: Partial<BuildArtifact> = {}): BuildArtifact {
  return {
    tier0Routes: [
      { route: "/", html: "<!doctype html><title>home</title>" },
      { route: "/docs", html: "<!doctype html><title>docs</title>" },
    ],
    runtimeBundleRef: "nitro://.output/server/index.mjs",
    dataVersion: "data@abc",
    trafficVersion: "traffic@def",
    builtFromRepoOnly: true,
    ...overrides,
  };
}

const traffic: TrafficSummary = {
  version: "traffic@def",
  routes: [
    { route: "/", demand: 100, recency: 1, tierHits: 50, genCost: 2 },
    { route: "/docs", demand: 40, recency: 1, tierHits: 20, genCost: 3 },
  ],
  source: "in-repo-log",
};

function fakeContext(overrides: Partial<DeployContext> = {}): DeployContext {
  return {
    artifact: fakeArtifact(),
    env: "production",
    preset: "node-server",
    cache: { driver: "fs" },
    // A fake SecretsResolver — proves the by-name path without any real secret store.
    secrets: { resolve: vi.fn(async (name: string) => `value-of-${name}`) },
    grants: { filesystem: [".output"] },
    traffic,
    source: "cli",
    ...overrides,
  };
}

/**
 * A minimal in-memory Registrar fake. `reg.get(point)` returns an accumulator whose `.add`
 * records every contribution per point id, exactly like the kernel's accumulator but inert.
 */
function fakeRegistrar(): {
  reg: Registrar;
  added: Map<string, unknown[]>;
} {
  const added = new Map<string, unknown[]>();
  const reg: Registrar = {
    get<T>(point: ExtensionPoint<T>) {
      return {
        add(item: T): void {
          const list = added.get(point.id) ?? [];
          list.push(item);
          added.set(point.id, list);
        },
      };
    },
  };
  return { reg, added };
}

// --- runDeploy: the shared entrypoint (FR-012) --------------------------------

describe("runDeploy (shared CLI + console entrypoint, FR-012)", () => {
  it("packages a node deploy and returns a stable, crawlable URL (acceptance #4, NFR-006)", async () => {
    const target = createNodeDeployTarget({ cwd, serveUrl: "https://app.example.com" });
    const result = await runDeploy(target, fakeContext());
    expect(await readFile(join(cwd, ".output", "public", "index.html"), "utf8")).toBe(
      "<!doctype html><title>home</title>",
    );
    expect(result).toEqual<DeployResult>({
      url: "https://app.example.com",
      target: "node",
      tierMapping: {
        tier0: { kind: "node-static-dir" },
        tier1: { kind: "disk" },
        pipeline: "long-running-process",
      },
    });
  });

  it("re-derives Tier-1 from the per-deploy cache choice, not the constructed default", async () => {
    // Target built with fs default, but this deploy overrides to redis → tier1 must follow ctx.
    const target = createNodeDeployTarget({ cwd, cacheDriver: "fs" });
    const result = await runDeploy(target, fakeContext({ cache: { driver: "redis" } }));
    expect(result.tierMapping.tier1).toEqual({ kind: "redis" });
  });

  it("rejects an unknown resolved target name before doing any packaging (FR-002)", async () => {
    // A hand-rolled target whose name is not a first-party token — runDeploy must refuse it.
    const rogue = { ...createNodeDeployTarget({ cwd }), name: "railway" } as unknown as NodeDeployTarget;
    await expect(runDeploy(rogue, fakeContext())).rejects.toBeInstanceOf(DeployGuardError);
    await expect(runDeploy(rogue, fakeContext())).rejects.toThrow(/node, vercel, cloudflare/);
  });

  it("runs the shared preset guard surface uniformly (NFR-008): bun on node is allowed", async () => {
    const target = createNodeDeployTarget({ cwd });
    // bun is a valid Nitro preset on the node package (FR-007); it must NOT be rejected here.
    const result = await runDeploy(target, fakeContext({ preset: "bun" }));
    expect(result.target).toBe("node");
  });

  it("refuses an artifact that touched a live DB (acceptance, FR-013) — no fs write happens", async () => {
    const target = createNodeDeployTarget({ cwd });
    const ctx = fakeContext({
      artifact: fakeArtifact({ builtFromRepoOnly: false as unknown as true }),
    });
    await expect(runDeploy(target, ctx)).rejects.toThrow(/MUST NOT reach a production DB|repo alone/i);
  });

  it("refuses a non-absolute prebaked Tier-0 route rather than mis-mapping it to a static path", async () => {
    const target = createNodeDeployTarget({ cwd });
    const ctx = fakeContext({
      artifact: fakeArtifact({ tier0Routes: [{ route: "docs", html: "<p>oops</p>" }] }),
    });
    await expect(runDeploy(target, ctx)).rejects.toThrow(/not absolute/i);
  });

  it("refuses a duplicated prebaked Tier-0 route rather than letting two static heads collide", async () => {
    const target = createNodeDeployTarget({ cwd });
    const ctx = fakeContext({
      artifact: fakeArtifact({
        tier0Routes: [
          { route: "/docs", html: "<p>one</p>" },
          { route: "/docs", html: "<p>two</p>" },
        ],
      }),
    });
    await expect(runDeploy(target, ctx)).rejects.toThrow(/duplicat/i);
  });
});

// --- acceptance #9: secrets by name only --------------------------------------

describe("secrets-by-name (acceptance #9, FR-014)", () => {
  it("never resolves a literal value for the node target (it declares no secrets)", async () => {
    const resolve = vi.fn(async (name: string) => `value-of-${name}`);
    const target = createNodeDeployTarget({ cwd });
    await runDeploy(target, fakeContext({ secrets: { resolve } }));
    // The node standalone server needs no host secrets, so the resolver is never invoked.
    expect(resolve).not.toHaveBeenCalled();
    expect(target.needs.secrets).toEqual([]);
  });
});

// --- acceptance #6: committed-prebake portability -----------------------------

describe("committed traffic-aware prebake (acceptance #6, FR-010)", () => {
  it("treats the in-repo traffic summary as read-only and never mutates the artifact head", async () => {
    const target = createNodeDeployTarget({ cwd });
    const ctx = fakeContext();
    const routesBefore = JSON.stringify(ctx.artifact.tier0Routes);
    const trafficBefore = JSON.stringify(ctx.traffic);
    await runDeploy(target, ctx);
    // The target reads the committed prebake + summary; it must not own/rewrite the decision.
    expect(JSON.stringify(ctx.artifact.tier0Routes)).toBe(routesBefore);
    expect(JSON.stringify(ctx.traffic)).toBe(trafficBefore);
    expect(ctx.traffic.source).toBe("in-repo-log");
  });
});

// --- the default plugin object: provides / register / hooks -------------------

describe("default plugin definition (§31/§32)", () => {
  it("declares the @ever-zero/deploy-node identity and applies during deploy", () => {
    expect(plugin.name).toBe("@ever-zero/deploy-node");
    expect(plugin.apply).toBe("deploy");
    expect(VERSION).toBe("0.0.0");
  });

  it("provides the rich DeployTarget behind DeployTargetRef + the CLI ops bridge behind DeployTargetOpsRef", () => {
    // ADDITIVE (the REF-MISMATCH fix): the plugin now binds TWO refs — the rich `DeployTargetRef`
    // (deploy LIFECYCLE) AND the CLI's verb-facing `DeployTargetOpsRef` (`0 deploy`/promote/rollback),
    // so installing @ever-zero/deploy-node makes the OSS node target both lifecycle- and verb-resolvable.
    // Still one winner PER ref (§32) — there is exactly one binding for each of the two distinct refs.
    expect(plugin.provides).toHaveLength(2);
    const refs = (plugin.provides ?? []).map((p) => p.ref);
    expect(refs).toContain(DeployTargetRef);
    const opsReg = (plugin.provides ?? []).find((p) => p.ref !== DeployTargetRef);
    expect(opsReg?.ref).toBeDefined();
    // The ops binding's ref is the CLI's `@ever-zero/cli:deploy-target-ops` token (resolved by id).
    expect((opsReg?.ref as { id: string }).id).toBe("@ever-zero/cli:deploy-target-ops");
  });

  it("the provider impl IS the rich NodeDeployTarget directly (M3 — no loose-placeholder adapter)", () => {
    const registration = (plugin.provides ?? []).find((p) => p.ref === DeployTargetRef);
    // M3: `DeployTargetRef` is `ProviderRef<DeployTarget>` over the rich @ever-zero/core contract, so the
    // impl is the rich target itself — a NodeDeployTarget exposing the rich, typed surface — NOT a
    // loose `{ deploy(artifact, opts) }` socket wrapper.
    expect(registration?.impl).toBeInstanceOf(NodeDeployTarget);
    const target = registration?.impl as NodeDeployTarget;
    expect(target.name).toBe("node");
    // The rich contract carries the tier mapping + cache driver fields the loose placeholder lacked.
    expect(typeof target.tiers).toBe("object");
    expect(target.cacheDriver).toBe("fs");
  });

  it("the provider's deploy(ctx) takes ONE typed DeployContext and returns the rich DeployResult", async () => {
    const [registration] = plugin.provides ?? [];
    const target = registration?.impl as NodeDeployTarget;
    // Rich signature: deploy(ctx: DeployContext) — a single arg (arity 1), not deploy(artifact, opts).
    expect(target.deploy).toHaveLength(1);
    const result = await target.deploy(fakeContext());
    expect(result.target).toBe("node");
    expect(result.url).toBe("http://localhost:3000");
    expect(result.tierMapping).toBeDefined();
  });
});

// --- register(reg): the shared `deploy` CLI command ---------------------------

describe("register(reg) — the `deploy` CLI command (FR-012)", () => {
  it("adds a single `deploy` command onto CommandPoint", () => {
    const { reg, added } = fakeRegistrar();
    plugin.register?.(reg);
    const commands = added.get(CommandPoint.id) ?? [];
    expect(commands).toHaveLength(1);
    expect((commands[0] as { name: string }).name).toBe("deploy");
  });

  it("runs a deploy when the kernel supplies a resolved DeployContext as the single arg", async () => {
    const { reg, added } = fakeRegistrar();
    plugin.register?.(reg);
    const cmd = (added.get(CommandPoint.id) ?? [])[0] as {
      run: (...args: unknown[]) => Promise<DeployResult>;
    };
    const result = await cmd.run(fakeContext());
    expect(result.target).toBe("node");
    expect(result.url).toBe("http://localhost:3000");
  });

  it("errors with the first-party target list when no deploy context is supplied (acceptance #1)", () => {
    const { reg, added } = fakeRegistrar();
    plugin.register?.(reg);
    const cmd = (added.get(CommandPoint.id) ?? [])[0] as { run: (...args: unknown[]) => unknown };
    // `0 deploy` with no configured target → names node/vercel/cloudflare, never a silent miss.
    expect(() => cmd.run()).toThrow(/node, vercel, cloudflare/);
  });
});

// --- hooks.deploy: the sequential lifecycle hook ------------------------------

describe("hooks.deploy — sequential deploy lifecycle (§31 Listing 14)", () => {
  it("ships the artifact when the kernel fires the deploy hook with the deploy context", async () => {
    const html = "<title>hook deployment</title>";
    const ctx = fakeContext({ artifact: fakeArtifact({ tier0Routes: [{ route: "/", html }] }) });
    await expect(plugin.hooks?.deploy?.(ctx as never)).resolves.toBeUndefined();
    expect(await readFile(join(pluginDir, ".output", "public", "index.html"), "utf8")).toBe(html);
    // The fake secrets resolver was never asked (node declares no secrets) — by-name contract held.
    expect(ctx.secrets.resolve).not.toHaveBeenCalled();
  });

  it("propagates a guard failure out of the hook (loud failure, NFR-008)", async () => {
    const ctx = fakeContext({
      artifact: fakeArtifact({ builtFromRepoOnly: false as unknown as true }),
    });
    await expect(plugin.hooks?.deploy?.(ctx as never)).rejects.toThrow(/production DB|repo alone/i);
  });
});
