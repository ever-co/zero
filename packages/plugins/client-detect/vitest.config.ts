import { defineConfig } from "vitest/config";

/**
 * Vitest config for @ever-zero/plugin-client-detect (026-client-execution-tier FR-007). Tests live under
 * `test/` and import the source directly (no build step in dev). The suite drives the REAL probe
 * creds-free: it constructs explicit `EnvironmentView` fixtures (a Chromium-like view, a Firefox-like
 * view, a server/no-runtime view) and asserts the derived `ClientRuntimeCapabilities` exactly — no
 * mock of the probe itself, the actual detection logic runs. Node environment; no DOM/jsdom needed
 * because the probe reads a passed-in view, never the ambient `globalThis`.
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    testTimeout: 10000,
  },
});
