import { defineConfig } from 'vitest/config';

/**
 * Vitest config for @ever-zero/kernel (Appendix L.1: Vite-native runner for substrate
 * consistency). Unit + contract tests live under `test/` and exercise the
 * registry, lifecycle order, discovery, grants, and isolation (plan Project
 * Structure). Test authoring is tracked under tasks T009-T022.
 */
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
