/**
 * END-TO-END: the OPT-IN additional render targets serve through the runtime (specs 004 + 018).
 *
 * Boots the REAL kernel + runtime + kit-html (mocking ONLY the model + retrieval, like the FR-010
 * output-mode e2e) but constructs the kit's output-mode RenderEngine with a CUSTOM renderer registry
 * carrying the two opt-in targets:
 *   - @ever-zero/render-react  → `output: { mode: 'app', subMode: 'rsc' }` (spec 004 React SSR, experimental)
 *   - @ever-zero/render-mobile → `output: { mode: 'mobile' }`            (spec 018 Capacitor, pragmatic-first)
 *
 * It proves the WHOLE serve path end-to-end:
 *   (a) `app:rsc` → runtime.handle serves the React lowering (React markup + island hook points,
 *       distinct from the inert render-html `site`/`app` path, which carries a JSON-LD <script>).
 *   (b) `mobile`  → the renderer returns html + a NativeShellArtifact (platform + webBuildRef), and the
 *       served HTML is byte-identical to the inert web (site) lowering (FR-006), zero hydration.
 *   (c) a BOGUS unregistered mode → the engine WARNS via onUnshippedMode and the runtime falls back
 *       SAFELY to the inert `project` lowering (the prereq's warn-on-fallback honesty, FR-014/Q1).
 *
 * Also asserts the `0 targets` author-visible read-out (registry.rendererMaturity()) lists app:rsc as
 * experimental and mobile as pragmatic-first — the honest maturity surface (FR-013).
 *
 * Creds-free: deterministic mock agent + grounding (no model key). React/react-dom are devDeps of this
 * package so the lazy loader resolves them here; the default `0` boot still never pulls React in.
 */

import { describe, expect, it, vi } from "vitest";

import {
  AgentProviderRef,
  GroundingProviderRef,
  makeOutput,
  makeSourceRef,
  type AgentProvider,
  type GroundingProvider,
  type Output,
  type PlanNode,
  type SourceRef,
  type StandardSchema,
} from "@ever-zero/core";
import { definePlugin, type EverPlugin } from "@ever-zero/plugin";
import { bootFromPlugins } from "@ever-zero/kernel";
import {
  createRuntime,
  createDefaultCache,
  type RenderEngine,
  type RenderPlan,
  type ResolvedProviders,
  type RouteManifest,
  type Transformer,
} from "@ever-zero/runtime";
import {
  createOutputModeRenderEngine,
  createDefaultRendererRegistry,
  createRendererRegistry,
  nodeFromCore,
  type RendererRegistry,
} from "@ever-zero/kit-html";
import { createReactRendererPlugin } from "@ever-zero/render-react";
import { createMobileRendererPlugin } from "@ever-zero/render-mobile";

const FACT_URI = "datarepo:content/careers/staff-eng.md";
const GROUNDED_TITLE = "Staff Software Engineer";

/** A core IR carrying an INTERACTIVE button so `app:rsc` has a marked node to expose as an island. */
function interactiveIr(): PlanNode {
  return {
    type: "Page",
    props: { label: "careers-detail" },
    children: [
      { type: "Heading", props: { title: GROUNDED_TITLE } },
      {
        type: "Button",
        props: { title: "Apply" },
        interactivity: [{ kind: "event", action: "submit" }],
      } as PlanNode,
    ],
  };
}

function groundedPlan(): RenderPlan {
  return { ir: interactiveIr(), provenance: [{ uri: FACT_URI, kind: "collection" }], links: [] };
}

const passthroughSchema: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e2e-test", validate: (value: unknown) => ({ value }) },
};

function makeMockAgent(onGenerate: () => void): AgentProvider {
  const output: Output = makeOutput({ plan: interactiveIr(), schema: passthroughSchema });
  return {
    async generate() {
      onGenerate();
      return output;
    },
    async *stream() {
      onGenerate();
      yield "<section>" as unknown as never;
      yield groundedPlan() as unknown as never;
    },
  };
}

function makeMockGrounding(): GroundingProvider {
  return {
    async retrieve(): Promise<SourceRef[]> {
      return [makeSourceRef({ id: FACT_URI, uri: FACT_URI, snippet: "Lead the team." })];
    },
  };
}

function makeE2ePlugin(onGenerate: () => void): EverPlugin {
  return definePlugin({
    name: "@ever-zero/e2e-render-targets-fixture",
    provides: [
      { ref: AgentProviderRef, impl: makeMockAgent(onGenerate) },
      { ref: GroundingProviderRef, impl: makeMockGrounding() },
    ],
  });
}

const CATALOG_ID = "ever.kit-html.default";
const CATALOG_VERSION = "1.0.0";

function stubTransformer(): Transformer {
  return {
    async compile(source: string) {
      return { module: source, integrity: `sha256-${source.length}` };
    },
  };
}

const MANIFEST: RouteManifest = {
  version: "1",
  routes: [{ pattern: "/careers/:id", parameterized: true }],
};

/**
 * Build the registry the kit ships by default (site + app-islands) PLUS the two OPT-IN render targets
 * — exactly the wiring kit-html's plugin assembly does when an author runs `0 add render-react` /
 * `0 add render-mobile`. This is the seam the whole feature plugs into: NO core/kernel change.
 */
function registryWithExtraTargets(): RendererRegistry {
  const registry = createDefaultRendererRegistry();
  registry.register(createReactRendererPlugin());
  registry.register(createMobileRendererPlugin());
  return registry;
}

/** Boot the runtime with the output-mode RenderEngine over the EXTRA-targets registry. */
async function bootRuntime(
  output: { mode: string; subMode?: string } | undefined,
  opts?: { onUnshippedMode?: (w: { mode: string; subMode?: string; audience: string }) => void },
) {
  const onGenerate = vi.fn();
  const plugin = makeE2ePlugin(onGenerate);
  const resolved = await bootFromPlugins(
    { root: ".", env: {}, selection: { providers: {}, extensions: [] } },
    [plugin] as unknown as Parameters<typeof bootFromPlugins>[1],
  );
  const agent = resolved.registry.resolve(AgentProviderRef) as AgentProvider;
  const grounding = resolved.registry.resolve(GroundingProviderRef) as GroundingProvider;

  const registry = registryWithExtraTargets();
  const render = createOutputModeRenderEngine({
    kitVersion: CATALOG_VERSION,
    catalogId: CATALOG_ID,
    catalogVersion: CATALOG_VERSION,
    registry,
    ...(opts?.onUnshippedMode
      ? {
          onUnshippedMode: (w) =>
            opts.onUnshippedMode!({
              mode: w.mode,
              ...(w.subMode ? { subMode: w.subMode } : {}),
              audience: w.audience,
            }),
        }
      : {}),
  }) as unknown as RenderEngine;

  const providers: ResolvedProviders = {
    agent,
    grounding,
    cache: createDefaultCache(),
    render,
    transformer: stubTransformer(),
  };
  const runtime = createRuntime(providers, {
    manifest: MANIFEST,
    ...(output ? { output } : {}),
  });
  return { runtime, onGenerate, registry };
}

describe("E2E render targets — opt-in React (004) + mobile (018) serve through the runtime", () => {
  const URL = "https://acme.local/careers/staff-eng";

  it("(a) `output: app:rsc` serves the React SSR lowering — island hooks, no inert JSON-LD <script>", async () => {
    const { runtime, onGenerate } = await bootRuntime({ mode: "app", subMode: "rsc" });
    const res = await runtime.handle(new Request(URL));
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(onGenerate).toHaveBeenCalledTimes(1);
    // The grounded content is present…
    expect(html).toContain(GROUNDED_TITLE);
    // …and the React `app:rsc` lowering exposed the marked Button as an island hook point (NFR-006).
    expect(html).toContain("data-ever-island");
    expect(html).toContain('data-ever-action="submit"');
    expect(html).toContain('<button type="button"');
    // React SSR is renderToStaticMarkup → NO hydration markers, NO iframe, and (unlike the inert
    // render-html `app`/`site` path) NO JSON-LD <script>: this is the DISTINCT React lowering, not the
    // default inert one (proves the registry resolved app:rsc → @ever-zero/render-react end-to-end).
    expect(html).not.toContain("<script");
    expect(html).not.toContain("data-reactroot");
    expect(html).not.toContain("<iframe");

    // Cross-check: the served body is byte-identical to the React renderer's OWN lower() of this plan
    // (so the runtime genuinely dispatched through @ever-zero/render-react, not a look-alike).
    const reactPlugin = createReactRendererPlugin();
    const direct = await reactPlugin.lower({
      plan: { root: bridgeRoot(), catalogId: CATALOG_ID, catalogVersion: CATALOG_VERSION },
      route: { url: "/", globalMode: "app", effectiveMode: "app", subMode: "rsc" },
    });
    expect(direct.html).toBeDefined();
    expect(html).toBe(direct.html);
    expect((direct.islands ?? []).length).toBe(1);
  });

  it("(b) `output: mobile` serves html + a NativeShellArtifact, byte-identical to the inert web build (FR-006)", async () => {
    const { runtime } = await bootRuntime({ mode: "mobile" });
    const res = await runtime.handle(new Request(URL));
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(html).toContain(GROUNDED_TITLE);
    expect(html).toContain("Apply");
    expect(html).not.toContain("<iframe");

    // The mobile renderer DELEGATES the page HTML to kit-html's `site` web lowering (FR-006) and
    // reports ZERO islands (hydration: none) → the engine strips the declarative hook attributes so the
    // served body is GENUINELY static. Assert the served body equals the mobile renderer's OWN html
    // AFTER that documented site-mode strip — proving the runtime dispatched through @ever-zero/render-mobile.
    const mobilePlugin = createMobileRendererPlugin();
    const direct = await mobilePlugin.lower({
      plan: { root: bridgeRoot(), catalogId: CATALOG_ID, catalogVersion: CATALOG_VERSION },
      route: { url: "/", globalMode: "mobile", effectiveMode: "mobile" },
    });
    expect(direct.html).toBeDefined();
    expect((direct.islands ?? []).length).toBe(0); // mobile hydrates nothing → engine ships static HTML.
    const stripped = direct.html!.replace(/\s+data-ever-(?:island|hydrate|action)(?:="[^"]*")?/g, "");
    expect(html).toBe(stripped);
    // The native shell wrap descriptor — platform + a deterministic webBuildRef (the Capacitor handle).
    expect(direct.shell).toBeDefined();
    expect(direct.shell?.platform).toMatch(/^(ios|android)$/);
    expect(direct.shell?.webBuildRef).toBeTruthy();
    // Mobile page content IS the inert web build → zero hydration hook attributes survive (site-mode).
    expect(html).not.toContain("data-ever-island");
    expect(html).not.toContain("data-ever-hydrate");
  });

  it("(c) a BOGUS unregistered mode WARNS via onUnshippedMode and falls back SAFELY to inert (FR-014/Q1)", async () => {
    const warnings: Array<{ mode: string; subMode?: string; audience: string }> = [];
    // `site` IS a real kit mode but we deliberately drop it from the registry to force the warn path…
    // simpler: use a real kit mode with NO renderer. The default registry always has site/app, and our
    // extra-targets registry adds rsc/mobile — so to hit the warn path we ask for `app:rsc` after
    // building a registry that lacks it. Reuse a custom registry missing rsc:
    const onGenerate = vi.fn();
    const plugin = makeE2ePlugin(onGenerate);
    const resolved = await bootFromPlugins(
      { root: ".", env: {}, selection: { providers: {}, extensions: [] } },
      [plugin] as unknown as Parameters<typeof bootFromPlugins>[1],
    );
    const agent = resolved.registry.resolve(AgentProviderRef) as AgentProvider;
    const grounding = resolved.registry.resolve(GroundingProviderRef) as GroundingProvider;

    // A registry with ONLY mobile registered — so `app:rsc` resolves to the bare `app` default (still
    // present from createDefaultRendererRegistry), but `mobile:bogus`… instead: drop app/site entirely
    // by starting empty so a `mobile` request with NO mobile renderer warns. We register NOTHING.
    const emptyRegistry = createRendererRegistry();
    emptyRegistry.register(createMobileRendererPlugin()); // only mobile

    const render = createOutputModeRenderEngine({
      kitVersion: CATALOG_VERSION,
      catalogId: CATALOG_ID,
      catalogVersion: CATALOG_VERSION,
      registry: emptyRegistry,
      onUnshippedMode: (w) =>
        warnings.push({ mode: w.mode, ...(w.subMode ? { subMode: w.subMode } : {}), audience: w.audience }),
    }) as unknown as RenderEngine;

    const providers: ResolvedProviders = {
      agent,
      grounding,
      cache: createDefaultCache(),
      render,
      transformer: stubTransformer(),
    };
    // Ask for `app` — NOT in this registry (only mobile is) → engine declines, warns, runtime falls back.
    const runtime = createRuntime(providers, { manifest: MANIFEST, output: { mode: "app" } });
    const res = await runtime.handle(new Request(URL));
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-error")).toBeNull();
    // Grounded content still served via the safe inert fallback…
    expect(html).toContain(GROUNDED_TITLE);
    // …and the honest warn-on-fallback fired naming the unshipped target (the prereq's seam).
    expect(warnings.length).toBeGreaterThanOrEqual(1);
    expect(warnings[0]?.mode).toBe("app");
  });

  it("the `0 targets` author read-out lists app:rsc experimental + mobile pragmatic-first (FR-013)", async () => {
    const { registry } = await bootRuntime({ mode: "site" });
    const maturity = registry.rendererMaturity();
    const find = (mode: string, subMode?: string) =>
      maturity.find((m) => m.mode === mode && (m.subMode ?? undefined) === subMode);

    expect(find("app", "rsc")?.maturity).toBe("experimental");
    expect(find("app", "rsc")?.hydration).toBe("full");
    expect(find("mobile")?.maturity).toBe("pragmatic-first");
    expect(find("mobile")?.hydration).toBe("none");
    // The default targets are still present alongside the opt-in ones (additive, never removed).
    expect(find("site")).toBeDefined();
    expect(find("app", "islands")).toBeDefined();
  });
});

/** Bridge the core IR to the kit UIPlan root the renderer plugins consume (same bridge the engine uses). */
function bridgeRoot() {
  return nodeFromCore(interactiveIr());
}
