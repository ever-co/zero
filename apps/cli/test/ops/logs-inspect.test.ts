/**
 * `0 logs` streams RenderTraces carrying generation PROVENANCE (model/version/seed + cacheHit) —
 * strictly richer than `vercel logs`; `0 inspect` returns an InspectReport (T011, FR-009/-010,
 * NFR-003).
 */

import { describe, expect, it } from "vitest";
import { DeployOps } from "../../src/ops/deploy-ops.js";
import { makeFakeDeployTarget } from "../fixtures/034/fake-deploy-target.js";

describe("logs/inspect (FR-009/-010, NFR-003)", () => {
  it("logs streams RenderTraces with provenance (model/version/seed + cacheHit)", async () => {
    const target = makeFakeDeployTarget();
    const ops = new DeployOps({ cwd: ".", target });
    const traces = [];
    for await (const t of ops.logs({ follow: false })) traces.push(t);
    expect(traces).toHaveLength(1);
    expect(traces[0]!.provenance).toEqual({ model: "fake-model", version: "1.0.0", seed: 7 });
    expect(traces[0]!).toHaveProperty("cacheHit");
  });

  it("inspect returns routes, tierMix, resolvedProviders, the render commit; --logs adds buildLog", async () => {
    const target = makeFakeDeployTarget();
    const ops = new DeployOps({ cwd: ".", target });
    const report = await ops.inspect("rndr_001", { logs: true });
    expect(report.routes).toContain("/");
    expect(report.tierMix).toHaveProperty("synthesis");
    expect(report.resolvedProviders).toHaveProperty("agent");
    expect(report.render.commit).toBe("aaaa111");
    expect(report.buildLog).toBeDefined();
  });
});
