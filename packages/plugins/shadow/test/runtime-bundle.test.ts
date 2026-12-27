/**
 * @ever-zero/shadow · test/runtime-bundle.test.ts — the token-resolvable shadow runtime bundle (T044/T043).
 *
 * The `0 shadow` verbs resolve the booted plugin's durable store + a tenant-scoped CutoverController
 * from the kernel registry via {@link ShadowRuntimeRef}. This pins the bundle's REAL behavior (no
 * mocks): one shared `ShadowStorage` over a single driver, a `cutoverController` factory that promotes/
 * demotes against THAT store, and the plugin's `provides` entry binding the ref so a registry resolve
 * returns a working bundle. Creds-free (in-memory unstorage), no model, no network.
 */

import { describe, expect, it } from "vitest";
import shadowPlugin, {
  ShadowRuntimeRef,
  createShadowRuntime,
  DEFAULT_SHADOW_TENANT,
} from "../src/index.js";
import { createStorage } from "unstorage";
import memoryDriver from "unstorage/drivers/memory";
import type { LearnedRoute } from "@ever-zero/core/shadow";

function route(routePattern: string, over: Partial<LearnedRoute> = {}): LearnedRoute {
  return {
    routePattern,
    tenantId: DEFAULT_SHADOW_TENANT,
    kind: "read",
    state: "eligible",
    extractedData: {},
    candidateKitSchemas: [],
    candidateTools: [],
    visitorClasses: [{ id: "anon", authenticated: false, tenantId: DEFAULT_SHADOW_TENANT }],
    ...over,
  };
}

describe("ShadowRuntime bundle (T044/T043)", () => {
  it("defaults to the 'default' tenant + a conservative cut-over bar (creds-free, in-memory)", () => {
    const rt = createShadowRuntime();
    expect(rt.tenantId).toBe(DEFAULT_SHADOW_TENANT);
    expect(rt.bar.minContentParity).toBeGreaterThan(0); // CUTOVER_BAR_DEFAULT floor
    expect(typeof rt.storage.getRoutes).toBe("function");
  });

  it("the cutoverController factory promotes against the bundle's OWN store (a shared store)", async () => {
    const rt = createShadowRuntime({ bar: { minContentParity: 0.9, requireBoundDataSource: false } });
    // Seed an eligible route + a passing parity score into the bundle's store.
    await rt.storage.putRoute(route("/products"));
    await rt.storage.appendParity({
      routePattern: "/products",
      tenantId: rt.tenantId,
      contentParity: 0.96,
      latencyVsOrigin: 0.4,
      scoredAt: "2026-06-16T00:00:00.000Z",
    });

    const controller = rt.cutoverController();
    const cutover = await controller.promote("/products", "owner@acme.example");
    expect(cutover.routePattern).toBe("/products");
    expect(cutover.originFallback).toBe(true);

    // The controller flipped the SAME store the bundle exposes (a genuine shared side effect).
    const after = (await rt.storage.getRoutes(rt.tenantId)).find((r) => r.routePattern === "/products")!;
    expect(after.state).toBe("cutover");

    // And demote reverses it on that same store.
    await rt.cutoverController().demote("/products");
    const reversed = (await rt.storage.getRoutes(rt.tenantId)).find((r) => r.routePattern === "/products")!;
    expect(reversed.state).toBe("eligible");
  });

  it("shares the corpus when the SAME driver is threaded to two bundles (the runtime-loop ↔ CLI seam)", async () => {
    // The proxy/observe loop and the CLI verbs share ONE corpus when both use the same unstorage driver.
    const driver = createStorage({ driver: memoryDriver() });
    const loopSide = createShadowRuntime({ driver, tenantId: "t1" });
    const cliSide = createShadowRuntime({ driver, tenantId: "t1" });

    await loopSide.storage.putRoute(route("/products", { tenantId: "t1" }));
    // The CLI-side bundle reads the route the loop-side persisted (same driver → same corpus).
    const seen = await cliSide.storage.getRoutes("t1");
    expect(seen.map((r) => r.routePattern)).toEqual(["/products"]);
  });

  it("an honors-override bar tightens eligibility for that controller only", async () => {
    const rt = createShadowRuntime({ bar: { minContentParity: 0.5, requireBoundDataSource: false } });
    await rt.storage.putRoute(route("/search"));
    await rt.storage.appendParity({
      routePattern: "/search",
      tenantId: rt.tenantId,
      contentParity: 0.71,
      latencyVsOrigin: 0.4,
      scoredAt: "2026-06-16T00:00:00.000Z",
    });
    // The bundle's default bar (0.5) would pass 0.71; a stricter per-call bar (0.9) refuses it.
    const strict = rt.cutoverController({ minContentParity: 0.9, requireBoundDataSource: false });
    await expect(strict.promote("/search", "owner")).rejects.toThrow(/bar|eligib/i);
  });
});

describe("@ever-zero/shadow plugin binds the ShadowRuntime bundle behind ShadowRuntimeRef (provides)", () => {
  it("declares a provides entry for ShadowRuntimeRef whose impl factory yields a working bundle", () => {
    const reg = (shadowPlugin.provides ?? []).find((p) => p.ref === ShadowRuntimeRef);
    expect(reg).toBeDefined();
    // The impl is a factory over PluginContext (the kernel calls it at boot). Drive it with a minimal
    // context to prove it yields a real, usable bundle (the same shape registry.resolve would return).
    const impl = reg!.impl;
    expect(typeof impl).toBe("function");
    const bundle = (impl as (ctx: unknown) => unknown)({ cache: { write() {} } });
    expect(bundle).toMatchObject({ tenantId: DEFAULT_SHADOW_TENANT });
    expect(typeof (bundle as { cutoverController: unknown }).cutoverController).toBe("function");
  });

  it("the ShadowRuntimeRef token id is the conventional dotted shadow namespace", () => {
    expect(ShadowRuntimeRef.id).toBe("ever.shadow.runtime");
  });
});
