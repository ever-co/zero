import { defineConfig } from 'vitest/config';

/**
 * Vitest config for @ever-zero/plugin (T005). Runs the runtime behavior tests in `test/`.
 *
 * The negative TYPE fixtures (`test/*.test-d.ts`) are NOT executed by Vitest — they are checked
 * by `tsc --noEmit -p tsconfig.test.json` (the `typecheck` script). They are excluded here so
 * Vitest does not try to run a fixture that intentionally contains `@ts-expect-error` lines.
 */
export default defineConfig({
  test: {
    globals: true,
    include: ['test/**/*.test.ts'],
    exclude: ['test/**/*.test-d.ts'],
  },
});
