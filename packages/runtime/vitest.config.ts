import { defineConfig } from "vitest/config";

/**
 * Vitest config for @ever-zero/runtime (038-channels T005). Runs the runtime behavior tests in `test/`,
 * including the new `test/channels-setup.test.ts` and the later Phase-B channel tests.
 *
 * Negative TYPE fixtures (`test/**\/*.test-d.ts`) are NOT executed by Vitest — they are checked by
 * `tsc --noEmit -p tsconfig.test.json` (the `typecheck` script) because they intentionally contain
 * `@ts-expect-error` lines (the provider-vs-contribution / `Untrusted`-gating compile checks). They
 * are excluded here so Vitest never tries to run a fixture. Plain `*.fixture.ts` helpers under
 * `test/fixtures/**` are import-only (no `*.test.ts` suffix) and are therefore not collected as
 * suites; they are imported by the tests that consume them.
 *
 * This config is additive: the default test glob is unchanged for the existing suites; it only adds
 * the explicit `*.test-d.ts` exclusion so the negative-type fixtures the channel surface introduces
 * are never executed.
 */
export default defineConfig({
  test: {
    globals: true,
    // Over 5 s under a loaded CI pod (cold imports, real temp dirs): two suites can time out there
    // while passing locally in well under a second. Same allowance as sibling packages.
    testTimeout: 30_000,
    // Match the prior default discovery: the `test/` suites PLUS the co-located `src/**` tests
    // (e.g. `src/watch/*.test.ts`). This config is additive — it only adds the explicit
    // `*.test-d.ts` exclusion so the negative-type fixtures the channel surface introduces are
    // never executed by Vitest (they are checked by `tsc -p tsconfig.test.json`).
    include: ["test/**/*.test.ts", "src/**/*.test.ts"],
    exclude: ["**/*.test-d.ts", "node_modules/**", "dist/**"],
    coverage: {
      // Measure the runtime source only. Co-located tests and the `live/` gated suites are not
      // part of the coverable surface.
      include: ["src/**"],
      exclude: [
        // Type-only contract barrels: each is `export type` / `export interface` ONLY, with ZERO
        // executable statements (the TypeScript compiler emits nothing for them). v8 reports a
        // single synthetic empty function/branch for each declaration-only module, which would
        // otherwise drag the function/branch metrics without representing any coverable runtime
        // logic. Same precedent as packages/plugins/plugin-runtime-eve/vitest.config.ts.
        "src/agentic/contracts.ts",
        "src/background-tail/contracts.ts",
        "src/materialize/contracts.ts",
        "src/personalization/contracts.ts",
        "src/tiers/synthesis/contracts.ts",
        // Co-located test files / live-only gated suites are not coverable source.
        "src/**/*.test.ts",
        "src/**/*.test-d.ts",
        "src/**/live/**",
      ],
    },
  },
});
