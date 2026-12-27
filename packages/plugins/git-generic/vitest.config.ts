import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // `tsc` compiles the tests next to the sources too; run only the sources.
    exclude: ['dist/**', 'node_modules/**'],
    // FLAKE FIX: several suites here drive a REAL isomorphic-git data plane against a live local
    // bare remote (clone/commit/push/pull round-trips + real pack writes). With default file parallelism
    // those round-trips overlap and contend for disk/handles — surfacing as intermittent 5s-timeout overruns
    // (e.g. coverage-closure.test.ts + integration.iso-git.test.ts both timing out under full-suite load).
    // Run test FILES serially in a single fork so the real-git backends never contend. This mirrors the
    // sibling git-gitlab package's config and the monorepo's turbo `--concurrency=1` policy, and changes NO
    // assertion — it only serializes execution (the per-block 30s timeouts add further headroom).
    fileParallelism: false,
    pool: 'forks',
    maxWorkers: 1,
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
