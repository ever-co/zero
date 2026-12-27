import { defineConfig } from "vitest/config";

/**
 * Vitest config for @ever-zero/core. Tests live under `test/` and import the source directly
 * (no build step needed in dev). The conformance runners in `test/conformance.ts` are the
 * importable spec features 007+ adapters re-run to self-certify (FR-017).
 *
 * The governance slice (039-risk-tiers) authors its suites COLOCATED beside the contract under
 * `src/governance/__tests__/` per the spec's Project Structure; the include glob is widened
 * additively to pick those up alongside the existing `test/**` tree.
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts", "src/**/*.test.ts"],
    environment: "node",
  },
});
