/**
 * Tests for the @ever-zero/render-react plugin entry (./plugin.ts).
 *
 * Coverage:
 *   - createReactRendererEverPlugin() is a EverPlugin named "@ever-zero/render-react" that registers ONE
 *     render-kit contribution carrying the React RendererPlugin on the RenderKitPoint (§32/§48).
 *   - collectRenderKitRenderers() picks the React renderer back off the accumulated contributions —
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
  createReactRendererEverPlugin,
  isRendererKitContribution,
  reactRendererEverPlugin,
} from "../src/plugin.js";
import { createReactRendererPlugin } from "../src/render-react.js";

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

describe("createReactRendererEverPlugin — registers the React renderer on RenderKitPoint", () => {
  it("is a EverPlugin named @ever-zero/render-react", () => {
    expect(reactRendererEverPlugin.name).toBe("@ever-zero/render-react");
    expect(typeof reactRendererEverPlugin.register).toBe("function");
  });

  it("register() adds a render-kit contribution carrying the React renderer", () => {
    const { reg, renderKitContributions } = makeRegistrar();
    reactRendererEverPlugin.register?.(reg);

    const contributions = renderKitContributions();
    expect(contributions).toHaveLength(1);
    expect(contributions[0]?.name).toBe("react");

    const renderers = collectRenderKitRenderers(contributions);
    expect(renderers).toHaveLength(1);
    expect(renderers[0]?.mode).toBe("app");
    expect(renderers[0]?.subMode).toBe("rsc");
    expect(renderers[0]?.maturity).toBe("experimental");
  });
});

describe("isRendererKitContribution / collectRenderKitRenderers", () => {
  it("identifies a renderer-bearing contribution and ignores a bare kit announcement", () => {
    const bare: RenderKitContribution = { name: "kit-html" };
    const withRenderer = { name: "react", renderer: createReactRendererPlugin() };
    expect(isRendererKitContribution(bare)).toBe(false);
    expect(isRendererKitContribution(withRenderer)).toBe(true);

    const renderers = collectRenderKitRenderers([bare, withRenderer]);
    expect(renderers).toHaveLength(1);
    expect(renderers[0]?.subMode).toBe("rsc");
  });
});

describe("createReactRendererEverPlugin — inject a custom renderer", () => {
  it("registers the provided renderer instead of the default", () => {
    const custom = createReactRendererPlugin({ walk: { maxDepth: 5 } });
    const plugin = createReactRendererEverPlugin({ renderer: custom });
    const { reg, renderKitContributions } = makeRegistrar();
    plugin.register?.(reg);
    const renderers = collectRenderKitRenderers(renderKitContributions());
    expect(renderers[0]).toBe(custom);
  });
});
