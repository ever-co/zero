/**
 * Tests for @ever-zero/render-react — the OPT-IN React renderer for `output: app:rsc` (spec 004 + 018).
 *
 * Coverage:
 *   - DETERMINISTIC golden snapshot of `lower()` HTML for a FIXED UIPlan (NFR-001): two lowerings of
 *     the same plan are byte-identical, and the markup matches the recorded golden string.
 *   - Island refs ONLY for plan-marked interactive nodes (NFR-006), each with an `ever-island:`
 *     moduleId from the SAME `synthesizeIslandModuleId` seam the inert renderer + runtime key on.
 *   - NO `<iframe>` and NO inline executable `<script>` on the React surface (Constitution P6).
 *   - PARITY: the React HTML carries the SAME `data-ever-*` identity (component/node ids + island
 *     hook attrs + data-prop-*) as the kit-html inert site lowering of the same plan.
 *   - The renderer registers on a registry and `registry.lookup('app','rsc')` returns it.
 *   - HONEST maturity: the plugin reports `experimental` with a description that says full RSC is v2.
 *
 * react / react-dom are installed as DEV deps here, so `lower()` actually runs end-to-end.
 */

import { describe, expect, it } from "vitest";
import {
  createRendererRegistry,
  renderHtml,
  type LowerInput,
  type ResolvedRoute,
  type UIPlan,
} from "@ever-zero/kit-html";
import {
  createReactRendererPlugin,
  reactRendererPlugin,
  RENDER_REACT_DESCRIPTION,
} from "../src/render-react.js";

/** A FIXED plan exercising heading/list/button/link/figure templates + an interactive island. */
const FIXED_PLAN: UIPlan = {
  catalogId: "default",
  catalogVersion: "1.0.0",
  root: {
    component: "Main",
    props: {},
    children: [
      {
        component: "Hero",
        props: { title: "Welcome to Ever Zero", subtitle: "ignored-by-priority" },
      },
      {
        component: "List",
        props: { heading: "Features" },
        children: [
          { component: "Card", props: { title: "Fast", text: "Cache-first." } },
          { component: "Card", props: { title: "Safe", text: "Inert by default." } },
        ],
      },
      {
        component: "Button",
        props: { label: "Subscribe", count: 3, enabled: true },
        interactivity: [{ kind: "event", action: "subscribe" }],
      },
      {
        component: "Link",
        props: { text: "Docs", href: "https://ever.co/docs" },
      },
      {
        component: "Link",
        // A dangerous scheme MUST be neutralized to "#" by the safeHref gate.
        props: { text: "Evil", href: "javascript:alert(1)" },
      },
      {
        component: "Image",
        props: { title: "Logo", url: "/logo.png" },
      },
      {
        // An unknown component falls back to the generic <section> lowering.
        component: "WidgetXYZ",
        props: { text: "fallback" },
      },
    ],
  },
};

const ROUTE: ResolvedRoute = {
  url: "/",
  globalMode: "app",
  effectiveMode: "app",
  subMode: "rsc",
};

const INPUT: LowerInput = { plan: FIXED_PLAN, route: ROUTE };

async function lowerFixed(): Promise<{ html: string; islands: readonly { nodeId: string; moduleId: string }[] }> {
  const result = await reactRendererPlugin.lower(INPUT);
  return { html: result.html ?? "", islands: result.islands ?? [] };
}

describe("createReactRendererPlugin — RendererPlugin shape + honest maturity", () => {
  it("serves (app, rsc) at full hydration with HONEST experimental maturity", () => {
    expect(reactRendererPlugin.mode).toBe("app");
    expect(reactRendererPlugin.subMode).toBe("rsc");
    expect(reactRendererPlugin.hydration).toBe("full");
    expect(reactRendererPlugin.maturity).toBe("experimental");
  });

  it("describes itself honestly: React SSR works, full RSC deferred to v2", () => {
    expect(RENDER_REACT_DESCRIPTION).toMatch(/React SSR/i);
    expect(RENDER_REACT_DESCRIPTION).toMatch(/deferred to v2/i);
  });
});

describe("lower() — deterministic golden snapshot (NFR-001)", () => {
  it("is byte-identical across two lowerings of the same fixed plan", async () => {
    const a = await lowerFixed();
    const b = await lowerFixed();
    expect(a.html).toBe(b.html);
  });

  it("matches the recorded golden HTML for the fixed plan", async () => {
    const { html } = await lowerFixed();
    expect(html).toMatchInlineSnapshot(
      `"<main data-ever-component="Main" data-ever-node="0"><header data-ever-component="Hero" data-ever-node="0-0" data-prop-subtitle="ignored-by-priority" data-prop-title="Welcome to Ever Zero"><h1 data-ever-text="">Welcome to Ever Zero</h1></header><ul data-ever-component="List" data-ever-node="0-1" data-prop-heading="Features"><li data-ever-text="">Features</li><li data-ever-item=""><article data-ever-component="Card" data-ever-node="0-1-0" data-prop-text="Cache-first." data-prop-title="Fast"><h3 data-ever-text="">Fast</h3></article></li><li data-ever-item=""><article data-ever-component="Card" data-ever-node="0-1-1" data-prop-text="Inert by default." data-prop-title="Safe"><h3 data-ever-text="">Safe</h3></article></li></ul><button type="button" data-ever-component="Button" data-ever-node="0-2" data-ever-island="" data-ever-hydrate="event" data-ever-action="subscribe" data-prop-count="3" data-prop-enabled="true" data-prop-label="Subscribe"><span data-ever-text="">Subscribe</span></button><a data-ever-link="" href="https://ever.co/docs" data-ever-component="Link" data-ever-node="0-3" data-prop-href="https://ever.co/docs" data-prop-text="Docs">Docs</a><a data-ever-link="" href="#" data-ever-component="Link" data-ever-node="0-4" data-prop-href="javascript:alert(1)" data-prop-text="Evil">Evil</a><figure data-ever-component="Image" data-ever-node="0-5" data-prop-title="Logo" data-prop-url="/logo.png"><figcaption data-ever-text="">Logo</figcaption><a data-ever-link="" href="/logo.png">/logo.png</a></figure><section data-ever-component="WidgetXYZ" data-ever-node="0-6" data-prop-text="fallback"><span data-ever-text="">fallback</span></section></main>"`,
    );
  });
});

describe("lower() — islands only for interactive nodes (NFR-006)", () => {
  it("emits exactly one island ref for the one interactive node, with an ever-island: id", async () => {
    const { islands } = await lowerFixed();
    expect(islands).toHaveLength(1);
    expect(islands[0]?.nodeId).toBe("0-2"); // the Button
    expect(islands[0]?.moduleId).toMatch(/^ever-island:Button-0-2@[0-9a-f]{12}$/);
  });

  it("a plan with NO interactive nodes yields zero islands", async () => {
    const inert: UIPlan = {
      catalogId: "default",
      catalogVersion: "1.0.0",
      root: { component: "Section", props: { heading: "Static" } },
    };
    const result = await reactRendererPlugin.lower({ plan: inert, route: ROUTE });
    expect(result.islands).toEqual([]);
  });
});

describe("lower() — inert contract: no iframe, no executable script (Constitution P6)", () => {
  it("never emits an <iframe> or an inline executable <script>", async () => {
    const { html } = await lowerFixed();
    expect(html).not.toMatch(/<iframe/i);
    expect(html).not.toMatch(/<script/i);
  });

  it("neutralizes a dangerous href scheme to '#' (safeHref gate)", async () => {
    const { html } = await lowerFixed();
    // The Evil link's LIVE anchor href must be neutralized to "#" — the live `<a … href="#">`.
    expect(html).toContain('href="#" data-ever-component="Link" data-ever-node="0-4"');
    // No LIVE href (one preceded by `<a` / a space, not the inert `data-prop-href`) carries the scheme.
    expect(html).not.toMatch(/[^-]href="javascript:/);
    // The raw value survives ONLY as an inert data-prop-* attribute (React-escaped), never a live href.
    expect(html).toContain('data-prop-href="javascript:alert(1)"');
  });
});

describe("PARITY — React identity matches the kit-html inert site lowering", () => {
  it("carries the SAME data-ever-* identity attributes as kit-html for every node", async () => {
    const { html: reactHtml } = await lowerFixed();
    const { html: kitHtml } = renderHtml(FIXED_PLAN);

    // Extract every data-ever-component="X" data-ever-node="Y" identity pair from a markup string.
    const identitySet = (markup: string): Set<string> => {
      const re = /data-ever-component="([^"]*)" data-ever-node="([^"]*)"/g;
      const set = new Set<string>();
      for (const m of markup.matchAll(re)) set.add(`${m[1]}#${m[2]}`);
      return set;
    };

    const reactIds = identitySet(reactHtml);
    const kitIds = identitySet(kitHtml);
    expect([...reactIds].sort()).toEqual([...kitIds].sort());
    // Every node in the fixed plan is present (root + 7 children + 2 grandchildren = 10).
    expect(reactIds.size).toBe(10);
  });

  it("marks the SAME node as an island hook point on both surfaces", async () => {
    const { html: reactHtml } = await lowerFixed();
    const { html: kitHtml, hydrate } = renderHtml(FIXED_PLAN);
    // kit-html records the interactive node id; the React surface carries the island hook attrs on it.
    expect(hydrate).toEqual(["0-2"]);
    expect(reactHtml).toContain('data-ever-node="0-2" data-ever-island=""');
    expect(kitHtml).toContain('data-ever-island');
    expect(reactHtml).toContain('data-ever-hydrate="event"');
    expect(reactHtml).toContain('data-ever-action="subscribe"');
  });
});

describe("registry — lookup('app','rsc') resolves the React renderer after register", () => {
  it("returns the plugin from the registry once registered", () => {
    const registry = createRendererRegistry();
    expect(registry.lookup("app", "rsc")).toBeUndefined();
    registry.register(reactRendererPlugin);
    const resolved = registry.lookup("app", "rsc");
    expect(resolved).toBe(reactRendererPlugin);
    expect(resolved?.mode).toBe("app");
    expect(resolved?.subMode).toBe("rsc");
  });

  it("surfaces the honest maturity in the registry read-out", () => {
    const registry = createRendererRegistry();
    registry.register(reactRendererPlugin);
    const entry = registry.rendererMaturity().find((e) => e.mode === "app" && e.subMode === "rsc");
    expect(entry?.maturity).toBe("experimental");
    expect(entry?.hydration).toBe("full");
  });
});

describe("createReactRendererPlugin — custom component overlay (additive)", () => {
  it("lets a host override a catalog component's React lowering", async () => {
    const plugin = createReactRendererPlugin({
      components: {
        Hero: (ctx) => ctx.h("section", { ...ctx.identity, "data-custom": "yes" }, ctx.text),
      },
    });
    const plan: UIPlan = {
      catalogId: "default",
      catalogVersion: "1.0.0",
      root: { component: "Hero", props: { title: "Custom" } },
    };
    const result = await plugin.lower({ plan, route: ROUTE });
    expect(result.html).toContain('data-custom="yes"');
    expect(result.html).toContain('data-ever-component="Hero"');
    expect(result.html).toContain("Custom");
  });
});
