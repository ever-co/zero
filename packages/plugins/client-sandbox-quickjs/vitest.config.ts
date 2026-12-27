import { defineConfig } from "vitest/config";

/**
 * Vitest config for @ever-zero/plugin-client-sandbox-quickjs (016 FR-015/016/018; 026 FR-008/009/016).
 * Tests live under `test/` and import the source directly. The suite drives the REAL QuickJS-in-WASM
 * VM (NOT a mock): it instantiates the actual `quickjs-emscripten` module, runs a benign script and
 * reads the result, runs a hostile script and asserts it is denied/terminated, and proves the guest
 * has ZERO ambient authority (no fetch/process/globalThis-host-leak, FR-009). Creds-free — the WASM
 * module runs locally in Node. `testTimeout` is generous so the first WASM instantiation (which loads
 * + compiles the ~1MB module) never flakes on a cold CI box; the interrupt-deadline tests are fast.
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
