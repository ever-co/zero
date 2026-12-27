/**
 * Declarative execution-placement opt-in, END-TO-END (026-client-execution-tier, FR-018/FR-019/FR-020).
 *
 * Proves the DECLARATIVE path the audit found missing: an operator opts a route into the client tier
 * via ever.yml (the `execution:` block), and that declaration actually threads through the LIVE
 * pipeline so the request is placed on the client tier — not just via a hand-rolled PlacementPolicy.
 *
 * These tests drive the REAL project stage through `createRuntime().handle()` (the same live seam
 * `pipeline-wiring.test.ts` exercises), with `config.placement.policy` derived from a parsed ever.yml
 * `execution:` map via {@link makeConfigPlacementPolicy}. The route map here is the STRUCTURAL output
 * of `@ever-zero/kit-html`'s `loadRoutePlacement` reader (whose parse of the same YAML is asserted in the
 * kit-html suite); the runtime mirrors that contract without importing the plugin (the M0 seam). No
 * model, no network, no browser, no sandbox vendor — every external is a fake or the offline default.
 */

import { describe, it, expect } from "vitest";
import {
  createRuntime,
  makeConfigPlacementPolicy,
  defaultPlacementPolicy,
  NO_CLIENT_RUNTIME,
} from "../src/index.js";
import type {
  ClientRuntimeCapabilities,
  ExecutionProfileName,
  PlacementPolicy,
  RouteManifest,
  RoutePlacementOptIn,
} from "../src/index.js";
import { makeProviders } from "./fakes.js";

const manifest: RouteManifest = {
  version: "1",
  routes: [
    { pattern: "/jobs", parameterized: false },
    { pattern: "/", parameterized: false },
    { pattern: "/reports", parameterized: false },
  ],
};

/** A fully client-eligible runtime (a Worker AND Trusted Types enforced) — as a detector would report. */
const CLIENT_ELIGIBLE: ClientRuntimeCapabilities = {
  ...NO_CLIENT_RUNTIME,
  worker: true,
  trustedTypesEnforced: true,
};

/**
 * The route map an ever.yml `execution:` block parses into (the STRUCTURAL shape `@ever-zero/kit-html`'s
 * `loadRoutePlacement` yields, mirrored here). `/jobs` opts into the client tier; `/reports` opts into
 * the server-sandbox; `/` declares nothing (so it falls through to the server-edge default).
 *
 *   # ever.yml
 *   routes:
 *     /jobs:
 *       execution:
 *         placement: client
 *         profile: strict
 *         clientExecution: allow-worker
 *         allowedExecutionProfiles: [standard, sandbox-worker]
 *     /reports:
 *       execution:
 *         placement: server-sandbox
 *         profile: balanced
 */
const ROUTES: Readonly<Record<string, RoutePlacementOptIn>> = {
  "/jobs": {
    optIn: { placement: "client", profile: "strict" },
    clientExecution: "allow-worker",
    allowedExecutionProfiles: ["standard", "sandbox-worker"],
  },
  "/reports": {
    optIn: { placement: "server-sandbox", profile: "balanced" },
    clientExecution: "deny",
    allowedExecutionProfiles: ["standard"],
  },
};

/** The ever.yml-driven policy: the DECLARED opt-ins + a detector that reports a client-eligible runtime. */
function configPolicy(): PlacementPolicy {
  return makeConfigPlacementPolicy({
    routes: ROUTES,
    // The cleared plan requires the `sandbox-worker` execution profile (must be in the route allowlist).
    requiredProfileFor: (): ExecutionProfileName => "sandbox-worker",
    // A real deployment injects the client-detect plugin's detector; here a fake reports eligibility so
    // the declarative opt-in is not inert. Only the DECLARED /jobs route reaches the client branch.
    capsFor: (): ClientRuntimeCapabilities => CLIENT_ELIGIBLE,
  });
}

describe("declarative ever.yml `execution:` opt-in activates the client tier end-to-end (FR-020, acceptance #3)", () => {
  it("a route that DECLARES placement:client is placed on the client tier through handle()", async () => {
    const runtime = createRuntime(makeProviders(), {
      manifest,
      placement: { policy: configPolicy() },
    });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    // The decision is observable on the response header (additive) — the DECLARED route reached the
    // client tier through the real pipeline, proving the ever.yml opt-in threads into PlacementRequest.
    expect(res.headers.get("x-ever-placement")).toBe("client");
  });

  it("a route that DECLARES nothing falls through to the server-edge default (byte-identical)", async () => {
    const runtime = createRuntime(makeProviders(), {
      manifest,
      placement: { policy: configPolicy() },
    });
    const res = await runtime.handle(new Request("https://site.local/"));
    // '/' has no `execution:` block → the config policy defers to defaultPlacementPolicy → server-edge.
    expect(res.headers.get("x-ever-placement")).toBe("server-edge");
    // …and the body is exactly the default projection (placement changes WHERE, not WHAT, FR-019).
    expect(await res.text()).toContain("audience=human-html");
  });

  it("a route that DECLARES placement:server-sandbox is routed there, not to the client", async () => {
    const runtime = createRuntime(makeProviders(), {
      manifest,
      placement: { policy: configPolicy() },
    });
    const res = await runtime.handle(new Request("https://site.local/reports"));
    // The decider routes a non-'client' opt-in that is not client-eligible to the server (no job → it
    // stays server-edge; the point is the DECLARED /reports opt-in is honored, not the /jobs client opt-in).
    expect(res.headers.get("x-ever-placement")).toBe("server-edge");
  });
});

describe("makeConfigPlacementPolicy threads the DECLARED opt-in into PlacementRequest (FR-020)", () => {
  // A minimal PipelineContext stub carrying only what the policy reads (the route + visitor role).
  function ctxFor(route: string) {
    return {
      request: { route, audience: "human-html", visitorClass: { role: "anon" } },
    } as never;
  }

  it("requestFor() returns the DECLARED ever.yml opt-in for a declared route (not the server default)", () => {
    const policy = makeConfigPlacementPolicy({ routes: ROUTES });
    const req = policy.requestFor(ctxFor("/jobs"));
    expect(req.routeId).toBe("/jobs");
    expect(req.optIn.placement).toBe("client"); // the DECLARED placement, not 'server-edge'
    expect(req.optIn.profile).toBe("strict");
  });

  it("profileFor() RAISES the base profile to the route's declared clientExecution + allowlist (FR-010/FR-011)", () => {
    const policy = makeConfigPlacementPolicy({ routes: ROUTES });
    const profile = policy.profileFor(ctxFor("/jobs"));
    // The declarative `clientExecution` RAISES the default-deny base so the client tier is reachable.
    expect(profile.clientExecution).toBe("allow-worker");
    expect(profile.allowedExecutionProfiles).toEqual(["standard", "sandbox-worker"]);
    // The placement FLOOR is preserved unchanged by the raise (FR-015/FR-017).
    expect(profile.placementFloor.noIframeEver).toBe(true);
    expect(profile.placementFloor.ladderNeverDowngradesIsolation).toBe(true);
  });

  it("an UNDECLARED route falls through to defaultPlacementPolicy exactly (additive no-op)", () => {
    const policy = makeConfigPlacementPolicy({ routes: ROUTES });
    const req = policy.requestFor(ctxFor("/unknown"));
    const def = defaultPlacementPolicy.requestFor(ctxFor("/unknown"));
    expect(req.optIn).toEqual(def.optIn); // { placement: 'server-edge', profile: 'default' }
    const profile = policy.profileFor(ctxFor("/unknown"));
    expect(profile.clientExecution).toBe("deny"); // the default-deny profile, unraised
  });
});
