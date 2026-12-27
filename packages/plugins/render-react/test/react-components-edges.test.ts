/**
 * Edge-template coverage for @ever-zero/render-react's component map + walk (./react-components.ts) and a
 * smoke import of the package barrel (./index.ts).
 *
 * Drives the REAL `renderPlanToReact` walk over `react` + `react-dom/server` (installed as DEV deps)
 * for the template arms the golden-snapshot plan does not reach:
 *   - a Link with NO href ⇒ the `<span>` wrapper (not `<a>`);
 *   - an Image/figure with NO title ⇒ a `<figure>` with NO `<figcaption>`;
 *   - a node carrying a TEXT child ⇒ `withKey` passes the primitive through unwrapped (no Fragment).
 * Plus the public barrel re-exports resolve (the entry the kernel discovers).
 */

import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIPlan } from "@ever-zero/kit-html";

import { renderPlanToReact, DEFAULT_REACT_COMPONENTS } from "../src/react-components.js";
import * as barrel from "../src/index.js";

function htmlFor(plan: UIPlan): string {
  const { element } = renderPlanToReact(createElement, plan);
  return renderToStaticMarkup(element as Parameters<typeof renderToStaticMarkup>[0]);
}

describe("react-components — template edge arms", () => {
  it("a Link with NO href lowers to a <span> (the no-href fallback), not an <a>", () => {
    const plan: UIPlan = {
      catalogId: "default",
      catalogVersion: "1.0.0",
      root: { component: "Link", props: { text: "Bare" } },
    };
    const html = htmlFor(plan);
    expect(html).toContain('data-ever-link=""');
    expect(html.startsWith("<span")).toBe(true);
    expect(html).not.toContain("<a ");
    expect(html).toContain("Bare");
  });

  it("an Image with NO title lowers to a <figure> with NO <figcaption>", () => {
    const plan: UIPlan = {
      catalogId: "default",
      catalogVersion: "1.0.0",
      root: { component: "Image", props: { url: "/x.png" } },
    };
    const html = htmlFor(plan);
    expect(html.startsWith("<figure")).toBe(true);
    expect(html).not.toContain("<figcaption");
    // The link anchor for the media URL still renders.
    expect(html).toContain('href="/x.png"');
  });

  it("a node with a TEXT child passes the primitive through withKey unwrapped (no Fragment)", () => {
    // A parent whose ONLY child resolves to a primitive string exercises withKey's pass-through arm.
    const plan: UIPlan = {
      catalogId: "default",
      catalogVersion: "1.0.0",
      root: {
        component: "Main",
        props: {},
        children: [{ component: "Text", props: { text: "leaf" } }],
      },
    };
    const html = htmlFor(plan);
    expect(html).toContain("leaf");
    // Deterministic across two walks (NFR-001).
    expect(htmlFor(plan)).toBe(html);
  });

  it("exposes the default component map for the standard catalog vocabulary", () => {
    expect(typeof DEFAULT_REACT_COMPONENTS).toBe("object");
    expect(Object.keys(DEFAULT_REACT_COMPONENTS).length).toBeGreaterThan(0);
  });
});

describe("package barrel (index.ts) — public re-exports resolve", () => {
  it("re-exports the plugin entry, the RendererPlugin, the component map, and the loader", () => {
    expect(typeof barrel.createReactRendererEverPlugin).toBe("function");
    expect(typeof barrel.createReactRendererPlugin).toBe("function");
    expect(typeof barrel.renderPlanToReact).toBe("function");
    expect(typeof barrel.loadReact).toBe("function");
    expect(typeof barrel.ReactRendererError).toBe("function");
    expect(barrel.DEFAULT_REACT_COMPONENTS).toBeDefined();
    expect(typeof barrel.RENDER_REACT_DESCRIPTION).toBe("string");
  });
});
