/**
 * Tests for the @ever-zero/render-mobile plugin entry (./plugin.ts).
 *
 * Coverage:
 *   - createMobileRendererEverPlugin() is a EverPlugin named "@ever-zero/render-mobile" that registers ONE
 *     render-kit contribution carrying the mobile RendererPlugin on the RenderKitPoint (§32/§48).
 *   - collectRenderKitRenderers() picks the mobile renderer back off the accumulated contributions —
 *     the helper kit-html's assembly uses to feed `createKitHtmlPlugin({ renderers })` (no core change).
 *   - isRendererKitContribution() distinguishes a renderer-bearing contribution from a bare kit one.
 *   - A custom renderer can be injected.
 */

import { describe, expect, it } from "vitest";
import {
  RenderKitPoint,
  type ContributionAccumulator,
  type ExtensionPoint,
  type Registrar,
  type RenderKitContribution,
} from "@ever-zero/plugin";
import {
  collectRenderKitRenderers,
  createMobileRendererEverPlugin,
  isRendererKitContribution,
  mobileRendererEverPlugin,
} from "../src/plugin.js";
import { createMobileRendererPlugin } from "../src/render-mobile.js";

/**
 * A minimal in-memory Registrar that accumulates contributions per extension-point id, plus a reader
 * to inspect what landed on the RenderKitPoint after `register()` runs.
 */
function makeRegistrar(): {
  reg: Registrar;
  renderKitContributions(): RenderKitContribution[];
} {
  const buckets = new Map<string, unknown[]>();
  const reg: Registrar = {
    get<T>(point: ExtensionPoint<T>): ContributionAccumulator<T> {
      const items = buckets.get(point.id) ?? [];
      buckets.set(point.id, items);
      return { add: (item: T) => void (items as T[]).push(item) };
    },
  };
  return {
    reg,
    renderKitContributions: () =>
      (buckets.get(RenderKitPoint.id) as RenderKitContribution[] | undefined) ?? [],
  };
}

describe("createMobileRendererEverPlugin — registers the mobile renderer on RenderKitPoint", () => {
  it("is a EverPlugin named @ever-zero/render-mobile", () => {
    expect(mobileRendererEverPlugin.name).toBe("@ever-zero/render-mobile");
    expect(typeof mobileRendererEverPlugin.register).toBe("function");
  });

  it("register() adds a render-kit contribution carrying the mobile renderer", () => {
    const { reg, renderKitContributions } = makeRegistrar();
    mobileRendererEverPlugin.register?.(reg);

    const contributions = renderKitContributions();
    expect(contributions).toHaveLength(1);
    expect(contributions[0]?.name).toBe("mobile");

    const renderers = collectRenderKitRenderers(contributions);
    expect(renderers).toHaveLength(1);
    expect(renderers[0]?.mode).toBe("mobile");
    expect(renderers[0]?.subMode).toBeUndefined();
    expect(renderers[0]?.maturity).toBe("pragmatic-first");
  });
});

describe("isRendererKitContribution / collectRenderKitRenderers", () => {
  it("identifies a renderer-bearing contribution and ignores a bare kit announcement", () => {
    const bare: RenderKitContribution = { name: "kit-html" };
    const withRenderer = { name: "mobile", renderer: createMobileRendererPlugin() };
    expect(isRendererKitContribution(bare)).toBe(false);
    expect(isRendererKitContribution(withRenderer)).toBe(true);

    const renderers = collectRenderKitRenderers([bare, withRenderer]);
    expect(renderers).toHaveLength(1);
    expect(renderers[0]?.mode).toBe("mobile");
  });
});

describe("createMobileRendererEverPlugin — inject a custom renderer", () => {
  it("registers the provided renderer instead of the default", () => {
    const custom = createMobileRendererPlugin({ platform: "ios" });
    const plugin = createMobileRendererEverPlugin({ renderer: custom });
    const { reg, renderKitContributions } = makeRegistrar();
    plugin.register?.(reg);
    const renderers = collectRenderKitRenderers(renderKitContributions());
    expect(renderers[0]).toBe(custom);
  });
});
