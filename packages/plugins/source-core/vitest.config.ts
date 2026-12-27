import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    coverage: {
      include: ['src/**'],
      exclude: [
        // `contract.ts` is a PURE type contract (only `export type`/`export interface`), fully erased
        // by TypeScript at compile time — no executable runtime statement to cover.
        'src/contract.ts',
      ],
    },
  },
});
