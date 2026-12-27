import { defineConfig } from "vitest/config";

/**
 * Vitest config for @ever-zero/proto-graphql. Runs the runtime behavior tests in `test/`.
 *
 * The suite exercises the REAL lowering (`schemaToPothos`), the real Fetch handler built by
 * `buildGraphQLSurface`/`graphqlContribution.build` (graphql-yoga is the only "external" dep, and
 * it is Fetch-native so it runs fully in-process — no network), and the plugin's registration
 * against a FAKE `Registrar`. No real model/LLM, git remote, or filesystem writes are involved.
 */
export default defineConfig({
  test: {
    globals: true,
    include: ["test/**/*.test.ts"],
  },
});
