/**
 * @ever-zero/deploy-node — REAL tests for the creds-free `DeployTargetOps` bridge (FR-001, FR-012,
 * FR-013, NFR-006; §37, §62).
 *
 * These assert the bridge is GENUINE, not a stub:
 *   - `createNodeDeployTargetOps().deploy(render)` bakes the render's committed Tier-0 heads into a
 *     REAL on-disk bundle and STARTS it as a real local process, returning the bound 127.0.0.1 URL;
 *   - that live URL answers a REAL HTTP request: a known route → 200, an UNKNOWN route → 404 (exact
 *     head match, NO `?? heads['/']` mask — mirrors the Nitro node-server's not-found contract);
 *   - promote/rollback re-point the production alias (no rebuild) + repointStatus reports the pending op;
 *   - logs/inspect/domains/alias report the local supervision state.
 *
 * They drive the dependency-free local-bundle path (`preferLocalBundle`) so the spawn/serve loop runs
 * fast WITHOUT the heavy Nitro Rollup bake — the full Nitro bake→serve path is covered in target.test.ts.
 * CREDS-FREE: a local fs build + a loopback listen, no remote token, no DB, no network egress.
 */

import { afterEach, describe, expect, it } from "vitest";

import {
  createNodeDeployTargetOps,
  type NodeDeployTargetOpsImpl,
  type OpsImmutableRender,
} from "./ops-target.js";

/** Build a render reference (the shape `0 build` emits + `0 deploy` ships). */
function render(id: string, env: OpsImmutableRender["env"] = "preview"): OpsImmutableRender {
  return { id, env, commit: "HEAD", output: "ever.output/", pinnedBy: { intent: "deploy", dataVersion: "7", seed: 0 } };
}

/** Two committed Tier-0 heads so the served route SET is deterministic (index + a named page). */
const TIER0 = [
  { route: "/", html: "<!doctype html><title>home</title>" },
  { route: "/about", html: "<!doctype html><title>about</title>" },
];

describe("createNodeDeployTargetOps — deploy bakes + serves a REAL local bundle (200 known / 404 unknown)", () => {
  const adapters: NodeDeployTargetOpsImpl[] = [];

  afterEach(async () => {
    // Tear down every spawned local server so a test never leaks a child process.
    await Promise.all(adapters.splice(0).map((a) => a.stopAll()));
  });

  function makeOps(): NodeDeployTargetOpsImpl {
    const ops = createNodeDeployTargetOps({
      preferLocalBundle: true, // dependency-free bundle path (fast; no Nitro Rollup toolchain).
      tier0RoutesFor: () => TIER0,
    });
    adapters.push(ops);
    return ops;
  }

  it("deploy() returns the REAL bound 127.0.0.1 URL of a started local server", async () => {
    const ops = makeOps();
    const out = await ops.deploy(render("r-1"), { prod: false });
    expect(out.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    // The adapter is supervising the live deploy keyed by render id.
    expect(ops.urlFor("r-1")).toBe(out.url);
  }, 60_000);

  it("the live server answers a known route 200 and an UNKNOWN route 404 (no home-head fallback)", async () => {
    const ops = makeOps();
    const { url } = await ops.deploy(render("r-2"), {});

    // Known routes → real 200s.
    const home = await fetch(`${url}/`);
    expect(home.status).toBe(200);
    expect(await home.text()).toBe("ok:index.html");

    const about = await fetch(`${url}/about`);
    expect(about.status).toBe(200);
    expect(await about.text()).toBe("ok:about/index.html");

    // An unknown route is an HONEST 404 — NOT the home head served with a misleading 200.
    const unknown = await fetch(`${url}/never-authored`);
    expect(unknown.status).toBe(404);
    expect(await unknown.text()).toBe("not found");
  }, 60_000);

  it("bakes a minimal single-route tree when no Tier-0 heads are resolvable (always exercised)", async () => {
    const ops = createNodeDeployTargetOps({ preferLocalBundle: true }); // no tier0RoutesFor
    adapters.push(ops);
    const { url } = await ops.deploy(render("r-empty"), {});
    const home = await fetch(`${url}/`);
    expect(home.status).toBe(200);
    expect(await home.text()).toBe("ok:index.html");
    const unknown = await fetch(`${url}/about`);
    expect(unknown.status).toBe(404);
  }, 60_000);
});

describe("createNodeDeployTargetOps — promote/rollback re-point the alias (no rebuild)", () => {
  it("promote sets the pending re-point + makes it the current production render", async () => {
    const ops = createNodeDeployTargetOps();
    expect(await ops.repointStatus()).toEqual({ pending: false });

    await ops.promote("prod-1");
    expect(await ops.repointStatus()).toMatchObject({ pending: true, to: "prod-1" });

    await ops.promote("prod-2");
    // promote prod-2: previous = prod-1, current = prod-2.
    expect(await ops.repointStatus()).toMatchObject({ pending: true, from: "prod-1", to: "prod-2" });
  });

  it("bare rollback reverts to the previous production render; an explicit id re-points to it", async () => {
    const ops = createNodeDeployTargetOps();
    await ops.promote("prod-1");
    await ops.promote("prod-2");

    // Bare rollback → revert to the previous (prod-1).
    await ops.rollback();
    expect(await ops.repointStatus()).toMatchObject({ pending: true, to: "prod-1" });

    // Explicit id rollback.
    await ops.rollback("prod-9");
    expect(await ops.repointStatus()).toMatchObject({ pending: true, to: "prod-9" });
  });

  it("bare rollback with no prior production render is a no-op (the CLI guard owns the user error)", async () => {
    const ops = createNodeDeployTargetOps();
    await ops.rollback(); // nothing to roll back to
    expect(await ops.repointStatus()).toEqual({ pending: false });
  });
});

describe("createNodeDeployTargetOps — logs/inspect/domains/alias report the local state", () => {
  const adapters: NodeDeployTargetOpsImpl[] = [];
  afterEach(async () => {
    await Promise.all(adapters.splice(0).map((a) => a.stopAll()));
  });

  it("logs streams one provenance-rich trace per live deploy; inspect reports its metadata", async () => {
    const ops = createNodeDeployTargetOps({ preferLocalBundle: true, tier0RoutesFor: () => TIER0 });
    adapters.push(ops);
    await ops.deploy(render("r-log", "production"), { prod: true });

    const traces = [];
    for await (const t of ops.logs({})) traces.push(t);
    expect(traces).toHaveLength(1);
    expect(traces[0]!.provenance.version).toBe("r-log");

    const report = await ops.inspect("r-log", { logs: false });
    expect(report.render.id).toBe("r-log");
    expect(report.render.env).toBe("production");
    expect(report.resolvedProviders.deploy).toBe("@ever-zero/deploy-node");
    expect(report.buildLog).toMatch(/^serving on http:\/\/127\.0\.0\.1:\d+$/);
  }, 60_000);

  it("inspect of an unknown id returns a default report (no live deploy)", async () => {
    const ops = createNodeDeployTargetOps();
    const report = await ops.inspect("nope", { logs: false });
    expect(report.render.id).toBe("nope");
    expect(report.render.env).toBe("production");
    expect(report.buildLog).toBeUndefined();
  });

  it("domains add/ls/rm + alias keep local bookkeeping (creds-free)", async () => {
    const ops = createNodeDeployTargetOps();
    expect(await ops.domains("add", "acme.com")).toEqual(["acme.com"]);
    expect(await ops.domains("add", "acme.com")).toEqual(["acme.com"]); // idempotent add
    expect(await ops.domains("ls")).toEqual(["acme.com"]);
    await ops.alias("prod-1", "acme.com");
    expect(await ops.domains("rm", "acme.com")).toEqual([]);
    expect(await ops.domains("rm", "missing.com")).toEqual([]); // rm of an absent domain is a no-op
  });
});
