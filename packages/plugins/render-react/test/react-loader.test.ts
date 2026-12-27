/**
 * Tests for the lazy, install-safe React loader (./react-loader.ts).
 *
 * Coverage:
 *   - loadReact() resolves react + react-dom/server (installed here as DEV deps) and exposes the
 *     minimal `createElement` / `renderToStaticMarkup` surface this renderer uses.
 *   - ReactRendererError is a typed Error with the actionable install hint + a preserved `cause`.
 *   - Merely importing the renderer module never touches React (no top-level `import "react"`): the
 *     plugin's shape (mode/subMode/maturity) is readable without React resolving.
 */

import { describe, expect, it } from "vitest";
import { loadReact, ReactRendererError } from "../src/react-loader.js";
import { reactRendererPlugin } from "../src/render-react.js";

describe("loadReact — install-safe dynamic load (react present here)", () => {
  it("resolves the minimal react + react-dom/server surface", async () => {
    const { react, server } = await loadReact();
    expect(typeof react.createElement).toBe("function");
    expect(typeof server.renderToStaticMarkup).toBe("function");
  });

  it("the loaded runtime round-trips a trivial element to static markup", async () => {
    const { react, server } = await loadReact();
    const el = react.createElement("p", { "data-x": "1" }, "hi");
    expect(server.renderToStaticMarkup(el)).toBe('<p data-x="1">hi</p>');
  });
});

describe("ReactRendererError — the typed, actionable failure", () => {
  it("is an Error with the right name + an actionable install hint", () => {
    const err = new ReactRendererError('Cannot load "react". install hint here');
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("ReactRendererError");
    expect(err.message).toMatch(/react/i);
  });

  it("preserves the underlying cause when provided", () => {
    const cause = new Error("ERR_MODULE_NOT_FOUND");
    const err = new ReactRendererError("Cannot load react-dom/server.", cause);
    expect(err.cause).toBe(cause);
  });

  it("omits cause when not provided", () => {
    const err = new ReactRendererError("no cause");
    expect(err.cause).toBeUndefined();
  });
});

describe("OSS-only default — the plugin shape is readable without invoking lower()", () => {
  it("exposes mode/subMode/maturity without resolving React", () => {
    // Reading these touches no dynamic import; React resolves ONLY inside lower().
    expect(reactRendererPlugin.mode).toBe("app");
    expect(reactRendererPlugin.subMode).toBe("rsc");
    expect(reactRendererPlugin.maturity).toBe("experimental");
  });
});
