/**
 * Edge coverage for @ever-zero/render-mobile: the `lower()` no-html arm (./render-mobile.ts) and a smoke
 * import of the package barrel (./index.ts).
 *
 *   - When the delegated kit-html `site` lowering returns NO `html` (a degenerate/empty web build),
 *     `lower()` must OMIT `html` from its result and still attach the `shell` descriptor — the false
 *     arm of the `web.html !== undefined ? { html } : {}` guard. We exercise it by partially mocking
 *     `@ever-zero/kit-html` so its `createSiteRendererPlugin().lower()` yields `{}` (no html).
 *   - The public barrel re-exports (the entry the kernel discovers) all resolve.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import type { LowerInput, ResolvedRoute, UIPlan } from "@ever-zero/kit-html";

const PLAN: UIPlan = {
  catalogId: "default",
  catalogVersion: "1.0.0",
  root: { component: "Main", props: {} },
};
const ROUTE: ResolvedRoute = {
  url: "/",
  globalMode: "mobile",
  effectiveMode: "mobile",
};
const INPUT: LowerInput = { plan: PLAN, route: ROUTE };

afterEach(() => {
  vi.resetModules();
  vi.doUnmock("@ever-zero/kit-html");
});

describe("render-mobile lower() — the no-html arm", () => {
  it("OMITS html but still returns the shell when the web lowering produces no html", async () => {
    // Partially mock kit-html: keep everything real, but make the delegated site renderer return {}.
    vi.doMock("@ever-zero/kit-html", async (importOriginal) => {
      const actual = await importOriginal<typeof import("@ever-zero/kit-html")>();
      return {
        ...actual,
        createSiteRendererPlugin: () => ({
          mode: "app" as const,
          // The contract: lower returns a result; here it carries NO html.
          lower: async () => ({}),
        }),
      };
    });
    const { createMobileRendererPlugin } = await import("../src/render-mobile.js");
    const renderer = createMobileRendererPlugin({ platform: "ios" });
    const result = await renderer.lower(INPUT);
    expect("html" in result).toBe(false);
    expect(result.shell).toBeDefined();
    expect(result.shell?.platform).toBe("ios");
    expect(result.shell?.webBuildRef).toMatch(/^ever-web-build:/);
    // A fresh module graph (resetModules + doMock) re-imports kit-html cold: over 5 s when the
    // whole turbo test run shares the machine (as in CI).
  }, 30_000);
});

describe("package barrel (index.ts) — public re-exports resolve", () => {
  it("re-exports the plugin entry, the RendererPlugin, and the scaffold emitter", async () => {
    const barrel = await import("../src/index.js");
    expect(typeof barrel.createMobileRendererEverPlugin).toBe("function");
    expect(typeof barrel.createMobileRendererPlugin).toBe("function");
    expect(typeof barrel.emitScaffoldForArtifact).toBe("function");
    expect(typeof barrel.synthesizeWebBuildRef).toBe("function");
    expect(typeof barrel.emitCapacitorScaffold).toBe("function");
    expect(typeof barrel.capacitorConfig).toBe("function");
    expect(typeof barrel.RENDER_MOBILE_DESCRIPTION).toBe("string");
    expect(typeof barrel.WEB_BUILD_REF_PREFIX).toBe("string");
  }, 30_000);
});
