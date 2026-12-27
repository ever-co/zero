import { defineConfig } from "vitest/config";

/**
 * T005 — Vitest config for @ever-zero/shadow (014-shadow-mode). Tests live under `test/` and import the
 * source directly (no build step in dev). The suite drives the REAL code paths creds-free: an
 * in-memory unstorage driver for the corpus/parity store, a deterministic injected AgentProvider
 * for the learner (NO direct AI-SDK import — NFR-008), a deterministic RenderEngine for the
 * shadow-renderer (NFR-003), and a throwaway fake-origin http server (test/fixtures/fake-origin.mjs)
 * for the proxy/observer/parity/e2e legs. Any live-model leg gates on `it.skipIf(!hasCred(...))`.
 *
 * `testTimeout` is generous so the fake-origin standup + the whole-loop e2e (T022) never flake on a
 * cold CI box; the suite itself is fast.
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    testTimeout: 20000,
    hookTimeout: 20000,
  },
});
