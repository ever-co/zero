/**
 * The OSS, creds-free node `DeployTargetOps` best-effort fallback in `DeployOps.resolveTarget` (the
 * REF-MISMATCH fix). Asserts:
 *   - when the booted registry binds NO `DeployTargetOpsRef`, `DeployOps` falls back to the injected
 *     `nodeFallback` ops bridge (so `0 deploy` works out-of-box creds-free, OSS-only defaults);
 *   - the typed `DeployTargetNotProvisionedError` is STILL thrown when nothing binds AND no fallback
 *     is supplied (no regression to the existing not-provisioned contract);
 *   - `resolveNodeDeployOps()` resolves a REAL node ops bridge from the bundled `@ever-zero/deploy-node`
 *     (now a workspace dependency of `0`) — proving the OSS node target ships discoverable creds-free.
 */

import { afterEach, describe, expect, it } from "vitest";
import {
  DeployOps,
  DeployTargetNotProvisionedError,
  renderForDeploy,
  resolveNodeDeployOps,
} from "../../src/ops/deploy-ops.js";
import type { DeployTargetOps, ImmutableRender, DeployFlags } from "../../src/ops/contracts.js";

/** A minimal recording DeployTargetOps so we can assert the fallback was the one that received the ship. */
function recordingTarget(): DeployTargetOps & { shipped: ImmutableRender[] } {
  const shipped: ImmutableRender[] = [];
  return {
    shipped,
    async deploy(render: ImmutableRender, _flags: DeployFlags) {
      shipped.push(render);
      return { url: `https://node.local/${render.env}/${render.id}` };
    },
    async promote() {},
    async rollback() {},
    async repointStatus() {
      return { pending: false };
    },
    async *logs() {},
    async inspect(id: string) {
      return { render: { id, env: "production", commit: "x", output: "ever.output/", pinnedBy: { intent: "d", dataVersion: "0", seed: 0 } }, routes: [], tierMix: {}, resolvedProviders: {} };
    },
    async domains() {
      return [];
    },
    async alias() {},
  };
}

describe("DeployOps — OSS node best-effort fallback (REF-MISMATCH fix)", () => {
  it("falls back to the node ops bridge when the registry binds no target", async () => {
    const node = recordingTarget();
    // No injected `target`, no `resolved` registry — only the OSS node fallback.
    const ops = new DeployOps({ cwd: ".", resolved: null, nodeFallback: node });
    const render = await renderForDeploy(".", "preview");
    const out = await ops.deploy(render, { prod: false });
    expect(out.url).toMatch(/^https:\/\/node\.local\/preview\//);
    expect(node.shipped).toHaveLength(1); // the node fallback received the ship
  });

  it("STILL throws the typed not-provisioned error when nothing binds AND no node fallback", async () => {
    const ops = new DeployOps({ cwd: ".", resolved: null }); // no target, no fallback
    const render = await renderForDeploy(".", "preview");
    await expect(ops.deploy(render, { prod: false })).rejects.toBeInstanceOf(
      DeployTargetNotProvisionedError,
    );
  });

  it("an injected/resolved target takes precedence over the node fallback (fallback is last resort)", async () => {
    const primary = recordingTarget();
    const node = recordingTarget();
    const ops = new DeployOps({ cwd: ".", resolved: null, target: primary, nodeFallback: node });
    const render = await renderForDeploy(".", "preview");
    await ops.deploy(render, {});
    expect(primary.shipped).toHaveLength(1); // the primary target won
    expect(node.shipped).toHaveLength(0); // the fallback was never reached
  });
});

describe("resolveNodeDeployOps — the bundled OSS node ops bridge is discoverable creds-free", () => {
  const stops: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(stops.splice(0).map((s) => s()));
  });

  it("resolves a REAL node DeployTargetOps from @ever-zero/deploy-node (now a workspace dep of `0`)", async () => {
    const node = await resolveNodeDeployOps({ tier0RoutesFor: () => [{ route: "/", html: "<!doctype html>" }] });
    expect(node).toBeDefined();
    // It implements the full DeployTargetOps surface.
    expect(typeof node!.deploy).toBe("function");
    expect(typeof node!.promote).toBe("function");
    expect(typeof node!.rollback).toBe("function");
    // promote/rollback are creds-free re-points (no rebuild) — exercise one to prove it is the real impl.
    await node!.promote("r-1");
    expect(await node!.repointStatus()).toMatchObject({ pending: true, to: "r-1" });
    // Register teardown in case a later test deploys + starts a process via this bridge.
    const stoppable = node as unknown as { stopAll?: () => Promise<void> };
    if (typeof stoppable.stopAll === "function") stops.push(() => stoppable.stopAll!());
  });
});
