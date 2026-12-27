import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // `tsc` compiles the tests next to the sources too; run only the sources.
    exclude: ['dist/**', 'node_modules/**'],
    coverage: {
      include: ['src/**'],
      exclude: [
        // `contract.ts` is a PURE type re-export barrel (only `export type { … }` from @ever-zero/git-core),
        // fully erased by TypeScript at compile time — no executable runtime statement to cover (v8
        // still instruments it and reports 0%). Excluded as genuinely non-executable.
        'src/contract.ts',
      ],
    },
  },
});
