import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Several suites here drive a REAL on-disk git origin (clone → write → branch → commit → push →
    // rmdir of a temp working dir). Run test files SERIALLY (one fork, no file parallelism) so
    // concurrent workers never contend on the same filesystem — on Windows that contention surfaces
    // as flaky `EBUSY: resource busy or locked, rmdir` cleanup errors and 5s-timeout overruns when a
    // real clone/push happens to overlap another worker's. This mirrors the monorepo's turbo-level
    // `--concurrency=1` test policy; it changes NO assertion or test logic — only serializes execution.
    fileParallelism: false,
    pool: 'forks',
    maxWorkers: 1,
    // The package historically shipped COMPILED `src/*.js` artifacts alongside the `.ts` sources
    // (an older build emitted into `src/`; the current build emits to `./dist`). Without this, Vite
    // resolves an explicit relative `*.js` import (e.g. `./seams.js` inside src, or `../src/index.js`
    // from a test) to the STALE compiled file and shadows the real `.ts` under test. Rewrite every
    // RELATIVE `*.js` specifier back to its `.ts` sibling so the suite always exercises the live
    // TypeScript source. Scoped to relative specifiers (`./`, `../`) only — bare/package imports
    // (`@ever-zero/runtime`, `vitest`, `node:*`) never match, so resolution of dependencies is untouched.
    alias: [{ find: /^(\.\.?\/.*)\.js$/, replacement: '$1.ts' }],
  },
});
