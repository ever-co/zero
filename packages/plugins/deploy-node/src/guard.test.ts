/**
 * @ever-zero/deploy-node — WASM-fallback allow-list derivation (NFR-008, Appendix L.5).
 *
 * The deploy guard refuses a NAPI-only dependency on an edge/Workers target unless the dep is
 * known to ship a WASM fallback. The legacy source of that knowledge is a static allow-list
 * ({@link DEFAULT_WASM_FALLBACK_DEPS}); the M3 enhancement DERIVES it from each dependency's own
 * `package.json` ("exports"/"browser"/"module"/"main" `.wasm` entry) through an INJECTED manifest
 * reader, keeping this path `node:fs`-free and unit-testable.
 *
 * These tests prove: (1) the no-reader path returns the static default UNCHANGED (no regression),
 * and (2) the derived path includes exactly the deps whose fixture manifest advertises a `.wasm`
 * fallback — across `exports` strings, conditional `exports` maps, the `browser` substitution map,
 * the `module` field, and rejects deps with no WASM entry.
 *
 * Trace: NFR-008, Appendix L.5, contracts/deploy-cli-surface.md "Guards".
 */

import { describe, expect, it } from "vitest";

import {
  DEFAULT_WASM_FALLBACK_DEPS,
  deriveWasmFallbackDeps,
  manifestAdvertisesWasmFallback,
  type DependencyManifest,
  type DependencyManifestReader,
} from "./guard.js";

/** Fixture manifests keyed by package name — fed through the injected reader (no disk IO). */
const FIXTURES: Record<string, DependencyManifest> = {
  // A dep that advertises a `.wasm` fallback via a conditional `exports` map.
  "wasm-via-exports-map": {
    exports: {
      ".": {
        workerd: "./dist/index.wasm",
        node: "./dist/index.node.js",
        default: "./dist/index.js",
      },
    },
  },
  // A dep that points `exports` straight at a `.wasm` string (with a query suffix).
  "wasm-via-exports-string": {
    exports: "./browser/lib.wasm?module",
  },
  // A dep that uses the legacy `browser` substitution map to swap in a `.wasm`.
  "wasm-via-browser-map": {
    browser: { "./native.node": "./fallback.wasm" },
  },
  // A dep whose ESM `module` entry is a `.wasm`-backed build.
  "wasm-via-module": {
    module: "./esm/index.wasm",
  },
  // A NAPI-only dep with no WASM entry anywhere — must be refused at the edge.
  "napi-only": {
    exports: { ".": { node: "./index.node.js", default: "./index.js" } },
    main: "./index.js",
  },
};

const readFixture: DependencyManifestReader = (dep) => FIXTURES[dep];

describe("deriveWasmFallbackDeps — derive the allow-list from dependency package.json (M3, NFR-008)", () => {
  it("returns the static default UNCHANGED when no manifest reader is supplied (no regression)", () => {
    const result = deriveWasmFallbackDeps();
    expect(result).toBe(DEFAULT_WASM_FALLBACK_DEPS);
    expect([...result].sort()).toEqual(["@oxc-project/runtime", "oxc-transform"]);
  });

  it("includes a dep whose conditional `exports` map advertises a `.wasm` entry", async () => {
    const derived = await deriveWasmFallbackDeps(["wasm-via-exports-map"], readFixture);
    expect([...derived]).toEqual(["wasm-via-exports-map"]);
  });

  it("derives across exports-string / browser-map / module, and EXCLUDES a NAPI-only dep", async () => {
    const derived = await deriveWasmFallbackDeps(
      [
        "wasm-via-exports-map",
        "wasm-via-exports-string",
        "wasm-via-browser-map",
        "wasm-via-module",
        "napi-only",
      ],
      readFixture,
    );
    expect([...derived].sort()).toEqual([
      "wasm-via-browser-map",
      "wasm-via-exports-map",
      "wasm-via-exports-string",
      "wasm-via-module",
    ]);
    expect(derived.has("napi-only")).toBe(false);
  });

  it("excludes a dep whose manifest cannot be located (reader returns undefined)", async () => {
    const derived = await deriveWasmFallbackDeps(["does-not-exist"], readFixture);
    expect(derived.size).toBe(0);
  });

  it("supports an async manifest reader", async () => {
    const asyncReader: DependencyManifestReader = async (dep) => FIXTURES[dep];
    const derived = await deriveWasmFallbackDeps(["wasm-via-module", "napi-only"], asyncReader);
    expect([...derived]).toEqual(["wasm-via-module"]);
  });

  it("returns the static default when the deps iterable is empty AND no reader is given", () => {
    expect(deriveWasmFallbackDeps()).toBe(DEFAULT_WASM_FALLBACK_DEPS);
  });
});

describe("manifestAdvertisesWasmFallback — single-manifest predicate", () => {
  it("is true for any inspected field that points at a `.wasm` target", () => {
    expect(manifestAdvertisesWasmFallback(FIXTURES["wasm-via-exports-map"])).toBe(true);
    expect(manifestAdvertisesWasmFallback(FIXTURES["wasm-via-exports-string"])).toBe(true);
    expect(manifestAdvertisesWasmFallback(FIXTURES["wasm-via-browser-map"])).toBe(true);
    expect(manifestAdvertisesWasmFallback(FIXTURES["wasm-via-module"])).toBe(true);
  });

  it("is false for a NAPI-only manifest and for undefined", () => {
    expect(manifestAdvertisesWasmFallback(FIXTURES["napi-only"])).toBe(false);
    expect(manifestAdvertisesWasmFallback(undefined)).toBe(false);
  });
});
