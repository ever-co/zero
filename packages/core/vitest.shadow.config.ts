import { defineConfig } from "vitest/config";

/**
 * T005 — Vitest config for the @ever-zero/core shadow contract surface (014-shadow-mode).
 *
 * The shadow-contract tests live under `test/shadow/*` (NOT `src/`): the package-wide vendor-free
 * guard (test/edge-and-boundary.test.ts — D4s / FR-016) scans `src/` and forbids any non-relative
 * import there, so a `vitest`-importing test cannot live under `src/`. (Tasks T009/T010 sketched a
 * `src/shadow/test/*` path; the shipped core convention + the no-vendor guard win — the test is
 * relocated to `test/shadow/`, additively.) This
 * config is SEPARATE from the package default `vitest.config.ts` so the two suites never collide. The
 * literal-true (`piiStripped`/`originFallback`) + `RouteKind`-discriminant invariants are
 * compile-checked by `tsconfig.shadow.json`; the `@ts-expect-error` negative fixtures are validated
 * there.
 */
export default defineConfig({
  test: {
    include: ["test/shadow/**/*.test.ts"],
    environment: "node",
  },
});
