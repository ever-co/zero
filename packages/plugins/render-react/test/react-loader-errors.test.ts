/**
 * Error-arm coverage for the lazy, install-safe React loader (./react-loader.ts).
 *
 * The happy path (react + react-dom present) is covered by react-loader.test.ts. Here we exercise the
 * HONEST-FAILURE arms — the four typed {@link ReactRendererError} throws that make a missing/degraded
 * optional peer a clear, actionable error instead of a cryptic ERR_MODULE_NOT_FOUND (FR-014):
 *   - `react` cannot be resolved;
 *   - `react-dom/server` cannot be resolved;
 *   - a loaded `react` has no `createElement`;
 *   - a loaded `react-dom/server` has no `renderToStaticMarkup`.
 *
 * Each uses `vi.doMock` to redirect the loader's dynamic `import()` (the loader resolves the peers
 * ONLY inside `loadReact`, so a per-test module mock is enough — no global state to reset).
 */

import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.resetModules();
  vi.doUnmock("react");
  vi.doUnmock("react-dom/server");
});

describe("loadReact — typed honest-failure arms", () => {
  it("throws ReactRendererError when react cannot be resolved", async () => {
    vi.doMock("react", () => {
      throw new Error("ERR_MODULE_NOT_FOUND: react");
    });
    const { loadReact, ReactRendererError } = await import("../src/react-loader.js");
    await expect(loadReact()).rejects.toBeInstanceOf(ReactRendererError);
    await expect(loadReact()).rejects.toThrow(/Cannot load "react"/);
  });

  it("preserves the underlying resolution error as the cause", async () => {
    vi.doMock("react", () => {
      throw new Error("native module missing");
    });
    const { loadReact, ReactRendererError } = await import("../src/react-loader.js");
    let caught: unknown;
    try {
      await loadReact();
      expect.fail("expected loadReact to reject");
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ReactRendererError);
    // The module-resolution failure is preserved as the typed error's cause (diagnostics).
    expect((caught as InstanceType<typeof ReactRendererError>).cause).toBeDefined();
  });

  it("throws ReactRendererError when react-dom/server cannot be resolved", async () => {
    // react resolves, but react-dom/server does not.
    vi.doMock("react", () => ({ default: { createElement: () => null } }));
    vi.doMock("react-dom/server", () => {
      throw new Error("ERR_MODULE_NOT_FOUND: react-dom/server");
    });
    const { loadReact } = await import("../src/react-loader.js");
    await expect(loadReact()).rejects.toThrow(/Cannot load "react-dom\/server"/);
  });

  it("throws when the loaded react has no createElement", async () => {
    vi.doMock("react", () => ({ default: {} }));
    vi.doMock("react-dom/server", () => ({ default: { renderToStaticMarkup: () => "" } }));
    const { loadReact } = await import("../src/react-loader.js");
    await expect(loadReact()).rejects.toThrow(/has no createElement/);
  });

  it("throws when the loaded react-dom/server has no renderToStaticMarkup", async () => {
    vi.doMock("react", () => ({ default: { createElement: () => null } }));
    vi.doMock("react-dom/server", () => ({ default: {} }));
    const { loadReact } = await import("../src/react-loader.js");
    await expect(loadReact()).rejects.toThrow(/has no renderToStaticMarkup/);
  });

});
