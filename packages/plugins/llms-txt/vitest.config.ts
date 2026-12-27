import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    coverage: {
      include: ['src/**'],
      exclude: [
        // `types.ts` is a PURE type/interface module (only `export type`/`export interface`), fully
        // erased by TypeScript at compile time — no executable runtime statement to cover (v8 still
        // instruments it and reports 0%). Excluded as genuinely non-executable.
        'src/types.ts',
      ],
    },
  },
});
