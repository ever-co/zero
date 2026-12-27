/**
 * Tests for @ever-zero/render-mobile — the OPT-IN mobile renderer for `output: mobile` (spec 018, FR-006).
 *
 * Coverage:
 *   - RendererPlugin shape: serves `mobile` at hydration `none` with HONEST `pragmatic-first` maturity.
 *   - lower('mobile') returns { html, shell: { platform, webBuildRef } } (the mobile output contract).
 *   - REUSE + DETERMINISM: the lowered HTML is BYTE-IDENTICAL to the kit-html `site` web lowering
 *     (renderHtml) of the same plan (the mobile page content IS the inert web build, FR-006), and two
 *     lowerings of a fixed input are byte-identical (NFR-001).
 *   - The Capacitor scaffold is emitted with the CORRECT webBuildRef (capacitor.config.json +
 *     www/index.html both reference the artifact's webBuildRef), deterministically.
 *   - A registry with the mobile plugin injected returns it from lookup('mobile'); the kit-html DEFAULT
 *     registry still has NO mobile (only the injected registry gets it).
 */

import { describe, expect, it } from "vitest";
import {
  createRendererRegistry,
  createSiteRendererPlugin,
  renderHtml,
  type LowerInput,
  type NativeShellArtifact,
  type ResolvedRoute,
  type UIPlan,
} from "@ever-zero/kit-html";
import {
  createMobileRendererPlugin,
  emitCapacitorScaffold,
  emitScaffoldForArtifact,
  mobileRendererPlugin,
  RENDER_MOBILE_DESCRIPTION,
  synthesizeWebBuildRef,
  WEB_BUILD_REF_PREFIX,
} from "../src/render-mobile.js";

/** A FIXED plan exercising heading/list/card/button/link templates. */
const FIXED_PLAN: UIPlan = {
  catalogId: "default",
  catalogVersion: "1.0.0",
  root: {
    component: "Main",
    props: {},
    children: [
      { component: "Hero", props: { title: "Welcome to Ever Zero" } },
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
        props: { label: "Subscribe" },
        interactivity: [{ kind: "event", action: "subscribe" }],
      },
      { component: "Link", props: { text: "Docs", href: "https://ever.co/docs" } },
    ],
  },
};

const ROUTE: ResolvedRoute = {
  url: "/",
  globalMode: "mobile",
  effectiveMode: "mobile",
};

const INPUT: LowerInput = { plan: FIXED_PLAN, route: ROUTE };

describe("createMobileRendererPlugin — RendererPlugin shape + honest maturity", () => {
  it("serves `mobile` at hydration `none` with HONEST pragmatic-first maturity", () => {
    expect(mobileRendererPlugin.mode).toBe("mobile");
    expect(mobileRendererPlugin.subMode).toBeUndefined();
    expect(mobileRendererPlugin.hydration).toBe("none");
    expect(mobileRendererPlugin.maturity).toBe("pragmatic-first");
  });

  it("describes itself honestly: Capacitor wrap, first-class native deferred", () => {
    expect(RENDER_MOBILE_DESCRIPTION).toMatch(/Capacitor/i);
    expect(RENDER_MOBILE_DESCRIPTION).toMatch(/deferred/i);
  });
});

describe("lower('mobile') — returns { html, shell:{platform,webBuildRef} }", () => {
  it("returns both the web-build HTML and the native shell artifact", async () => {
    const result = await mobileRendererPlugin.lower(INPUT);
    expect(typeof result.html).toBe("string");
    expect(result.shell).toBeDefined();
    expect(result.shell?.platform).toBe("android"); // default platform
    expect(result.shell?.webBuildRef).toMatch(/^ever-web-build:index@[0-9a-f]{12}$/);
  });

  it("targets the platform the renderer was built with (ios opt-in)", async () => {
    const ios = createMobileRendererPlugin({ platform: "ios" });
    const result = await ios.lower(INPUT);
    expect(result.shell?.platform).toBe("ios");
  });
});

describe("lower('mobile') — REUSE: html byte-identical to the kit-html web lowering (FR-006)", () => {
  it("is byte-identical to renderHtml(plan) — the mobile page content IS the inert web build", async () => {
    const result = await mobileRendererPlugin.lower(INPUT);
    const { html: webBuild } = renderHtml(FIXED_PLAN);
    expect(result.html).toBe(webBuild);
  });

  it("is byte-identical to the kit-html `site` RendererPlugin lowering of the same plan", async () => {
    const mobile = await mobileRendererPlugin.lower(INPUT);
    const site = await createSiteRendererPlugin().lower(INPUT);
    expect(mobile.html).toBe(site.html);
  });

  it("is deterministic: two lowerings of the same fixed input are byte-identical (NFR-001)", async () => {
    const a = await mobileRendererPlugin.lower(INPUT);
    const b = await mobileRendererPlugin.lower(INPUT);
    expect(a.html).toBe(b.html);
    expect(a.shell?.webBuildRef).toBe(b.shell?.webBuildRef);
  });

  it("never emits an <iframe> on the mobile shell content (Constitution P6)", async () => {
    const result = await mobileRendererPlugin.lower(INPUT);
    expect(result.html ?? "").not.toMatch(/<iframe/i);
  });
});

describe("synthesizeWebBuildRef — deterministic, content-stable, cache-busting", () => {
  it("is deterministic for a fixed plan + route and carries the ever-web-build: prefix", () => {
    const a = synthesizeWebBuildRef(FIXED_PLAN, "/");
    const b = synthesizeWebBuildRef(FIXED_PLAN, "/");
    expect(a).toBe(b);
    expect(a.startsWith(WEB_BUILD_REF_PREFIX)).toBe(true);
  });

  it("changes when the catalog version (the build inputs) change", () => {
    const v1 = synthesizeWebBuildRef(FIXED_PLAN, "/");
    const v2 = synthesizeWebBuildRef({ ...FIXED_PLAN, catalogVersion: "2.0.0" }, "/");
    expect(v1).not.toBe(v2);
  });

  it("produces a distinct ref per route", () => {
    expect(synthesizeWebBuildRef(FIXED_PLAN, "/")).not.toBe(
      synthesizeWebBuildRef(FIXED_PLAN, "/about"),
    );
  });
});

describe("Capacitor scaffold — emitted with the correct webBuildRef", () => {
  const artifact: NativeShellArtifact = {
    platform: "android",
    webBuildRef: "ever-web-build:index@abc123def456",
  };

  it("emits capacitor.config.json + www/index.html + a README", () => {
    const files = emitCapacitorScaffold(artifact);
    const paths = files.map((f) => f.path).sort();
    expect(paths).toEqual([
      "capacitor.config.json",
      "www/EVER_MOBILE_README.md",
      "www/index.html",
    ]);
  });

  it("capacitor.config.json references the artifact webBuildRef + platform", () => {
    const files = emitCapacitorScaffold(artifact);
    const config = files.find((f) => f.path === "capacitor.config.json");
    const parsed = JSON.parse(config?.content ?? "{}");
    expect(parsed.server.webBuildRef).toBe(artifact.webBuildRef);
    expect(parsed.platform).toBe("android");
    expect(parsed.webDir).toBe("www");
  });

  it("www/index.html carries the webBuildRef + platform as inert data attributes (no iframe/script)", () => {
    const files = emitCapacitorScaffold(artifact);
    const index = files.find((f) => f.path === "www/index.html");
    expect(index?.content).toContain(`data-ever-web-build="${artifact.webBuildRef}"`);
    expect(index?.content).toContain(`data-ever-platform="android"`);
    expect(index?.content).not.toMatch(/<iframe/i);
    expect(index?.content).not.toMatch(/<script/i);
  });

  it("honors additive app-identity options (appId/appName/webDir)", () => {
    const files = emitCapacitorScaffold(artifact, {
      appId: "com.example.demo",
      appName: "Demo",
      webDir: "public",
    });
    const config = JSON.parse(
      files.find((f) => f.path === "capacitor.config.json")?.content ?? "{}",
    );
    expect(config.appId).toBe("com.example.demo");
    expect(config.appName).toBe("Demo");
    expect(config.webDir).toBe("public");
    // the wrapper html now lives under the custom webDir
    expect(files.some((f) => f.path === "public/index.html")).toBe(true);
  });

  it("is deterministic: emitting twice yields byte-identical files", () => {
    const a = emitCapacitorScaffold(artifact);
    const b = emitCapacitorScaffold(artifact);
    expect(a).toEqual(b);
  });

  it("emitScaffoldForArtifact is the same emitter (build-step convenience)", () => {
    expect(emitScaffoldForArtifact(artifact)).toEqual(emitCapacitorScaffold(artifact));
  });

  it("the scaffold wraps the EXACT webBuildRef the renderer's shell announced (end-to-end)", async () => {
    const result = await mobileRendererPlugin.lower(INPUT);
    const ref = result.shell?.webBuildRef ?? "";
    const files = emitScaffoldForArtifact(result.shell as NativeShellArtifact);
    const config = JSON.parse(
      files.find((f) => f.path === "capacitor.config.json")?.content ?? "{}",
    );
    expect(config.server.webBuildRef).toBe(ref);
    const index = files.find((f) => f.path === "www/index.html");
    expect(index?.content).toContain(`data-ever-web-build="${ref}"`);
  });
});

describe("registry — lookup('mobile') resolves the mobile renderer ONLY when injected", () => {
  it("returns the plugin from an injected registry once registered", () => {
    const registry = createRendererRegistry();
    expect(registry.lookup("mobile")).toBeUndefined();
    registry.register(mobileRendererPlugin);
    const resolved = registry.lookup("mobile");
    expect(resolved).toBe(mobileRendererPlugin);
    expect(resolved?.mode).toBe("mobile");
  });

  it("surfaces the honest pragmatic-first maturity in the registry read-out", () => {
    const registry = createRendererRegistry();
    registry.register(mobileRendererPlugin);
    const entry = registry.rendererMaturity().find((e) => e.mode === "mobile");
    expect(entry?.maturity).toBe("pragmatic-first");
    expect(entry?.hydration).toBe("none");
  });

  it("a registry with only the kit-html `site` provider has NO mobile (default registry unchanged)", () => {
    const registry = createRendererRegistry();
    registry.register(createSiteRendererPlugin());
    expect(registry.lookup("mobile")).toBeUndefined();
  });
});

describe("createMobileRendererPlugin — custom web lowering options forward to kit-html", () => {
  it("forwards web options (encapsulate: shadow) to the delegated kit-html lowering", async () => {
    const plugin = createMobileRendererPlugin({ web: { encapsulate: "shadow" } });
    const result = await plugin.lower(INPUT);
    expect(result.html).toContain('data-ever-encapsulated="shadow"');
    // still attaches the native shell
    expect(result.shell?.platform).toBe("android");
  });
});
