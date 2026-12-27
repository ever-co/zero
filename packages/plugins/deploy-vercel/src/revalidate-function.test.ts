/**
 * @ever-zero/deploy-vercel — CR-3: the Build Output revalidation FUNCTION is emitted + the framework
 * 401/400/200 receiver decision (031 FR-012/FR-013, §62).
 *
 * Asserts (no IO, no network):
 *   - `planBuildOutput` now emits `functions/__ever/revalidate.func/{.vc-config.json,index.mjs}` plus a
 *     route rule for `/__ever/revalidate` placed BEFORE the catch-all render route (else the POST would
 *     fall through to the render function);
 *   - the emitted handler source references the bypass-token header + the precise-body guard;
 *   - the pure `handleRevalidateRequest` returns 401 (wrong/absent token), 400 (empty purge), 200
 *     (precise body) — the same framework decision the node/cf receivers run.
 */

import { describe, expect, it } from "vitest";

import {
  planBuildOutput,
  renderRevalidateEntrySource,
  REVALIDATE_FUNCTION,
  REVALIDATE_ROUTE,
  REVALIDATE_BYPASS_TOKEN_ENV,
} from "./build-output.js";
import {
  handleRevalidateRequest,
  REVALIDATE_TOKEN_HEADER,
} from "./revalidate-receiver.js";
import { VERCEL_TIERS } from "./tiers.js";
import type { BuildArtifact } from "./contract.js";
import type { RevalidateAction } from "./watch-contract.js";

function artifact(): BuildArtifact {
  return {
    tier0Routes: [
      { route: "/", html: "<!doctype html><title>home</title>" },
      { route: "/docs", html: "<!doctype html><title>docs</title>" },
    ],
    runtimeBundleRef: "nitro://.vercel/output/functions/render.func/handler.mjs",
    dataVersion: "data@abc",
    trafficVersion: "traffic@def",
    builtFromRepoOnly: true,
  };
}

// --- the Build Output revalidation FUNCTION emission (CR-3) -------------------------

describe("planBuildOutput — emits the framework revalidation function (CR-3, §62)", () => {
  it("emits functions/__ever/revalidate.func/{.vc-config.json,index.mjs}", () => {
    const plan = planBuildOutput(artifact(), VERCEL_TIERS);
    const paths = plan.functionFiles.map((f) => f.path);
    expect(paths).toContain(`${REVALIDATE_FUNCTION}/.vc-config.json`);
    expect(paths).toContain(`${REVALIDATE_FUNCTION}/index.mjs`);

    // The revalidate function is a Node/Fluid-Compute function like the render one.
    const vc = JSON.parse(
      plan.functionFiles.find((f) => f.path === `${REVALIDATE_FUNCTION}/.vc-config.json`)!.contents,
    );
    expect(vc.launcherType).toBe("Nodejs");
    expect(vc.supportsResponseStreaming).toBe(true);
  });

  it("places the /__ever/revalidate route rule BEFORE the catch-all render route", () => {
    const plan = planBuildOutput(artifact(), VERCEL_TIERS);
    const idxRevalidate = plan.config.routes.findIndex((r) => r.src === `^${REVALIDATE_ROUTE}$`);
    const idxCatchAll = plan.config.routes.findIndex((r) => r.src === "^/(.*)$");
    expect(idxRevalidate).toBeGreaterThanOrEqual(0); // the rule exists
    expect(idxCatchAll).toBeGreaterThanOrEqual(0);
    // It must be matched before the catch-all, else the POST hits the render function (a 404 for it).
    expect(idxRevalidate).toBeLessThan(idxCatchAll);
    // The revalidate rule routes to its own dest and does not continue to the render route.
    const rule = plan.config.routes[idxRevalidate]!;
    expect(rule.dest).toBe(REVALIDATE_ROUTE);
    expect(rule.continue).toBe(false);
  });

  it("the emitted handler references the bypass-token header + the precise-body guard", () => {
    const src = renderRevalidateEntrySource();
    // Reads the bypass token BY NAME from the env (FR-014), never an inlined value.
    expect(src).toContain(REVALIDATE_BYPASS_TOKEN_ENV);
    expect(src).toContain(REVALIDATE_TOKEN_HEADER);
    // The precise-body guard (empty tags+paths → 400) and the 401/200 statuses are present.
    expect(src).toContain("empty-revalidate");
    expect(src).toContain("unauthorized");
    expect(src).toContain("revalidated");
    expect(src).toContain("export default");
  });

  it("the render function is still emitted unchanged (additive — existing callers unaffected)", () => {
    const plan = planBuildOutput(artifact(), VERCEL_TIERS);
    const paths = plan.functionFiles.map((f) => f.path);
    expect(paths).toContain("functions/render.func/.vc-config.json");
    expect(paths).toContain("functions/render.func/index.mjs");
    // Tier-0 static heads are still emitted (the revalidate function did not displace them).
    expect(plan.staticFiles.map((f) => f.path)).toContain("static/index.html");
  });
});

// --- the pure framework 401/400/200 decision (same as node/cf receivers) ------------

describe("handleRevalidateRequest — framework 401/400/200 (CR-3, FR-013/FR-007)", () => {
  const TOKEN = "bypass-secret-xyz";
  const precise: RevalidateAction = {
    kind: "revalidate",
    tags: ["data:content/about.md"],
    paths: ["/about"],
    dataVersion: "9f2ac1",
  };
  const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

  it("401 on an absent/wrong token (FR-013)", () => {
    expect(handleRevalidateRequest({}, bytes(precise), { expectedToken: TOKEN }).status).toBe(401);
    expect(
      handleRevalidateRequest({ [REVALIDATE_TOKEN_HEADER]: "x" }, bytes(precise), { expectedToken: TOKEN })
        .status,
    ).toBe(401);
  });

  it("400 on an empty/blanket purge (FR-007)", () => {
    const empty: RevalidateAction = { kind: "revalidate", tags: [], paths: [], dataVersion: "x" };
    expect(
      handleRevalidateRequest({ [REVALIDATE_TOKEN_HEADER]: TOKEN }, bytes(empty), { expectedToken: TOKEN })
        .status,
    ).toBe(400);
  });

  it("200 { revalidated: true, count } on a precise authenticated purge", () => {
    const d = handleRevalidateRequest({ [REVALIDATE_TOKEN_HEADER]: TOKEN }, bytes(precise), {
      expectedToken: TOKEN,
    });
    expect(d.status).toBe(200);
    expect(d.body).toEqual({ revalidated: true, count: 2 });
  });
});
