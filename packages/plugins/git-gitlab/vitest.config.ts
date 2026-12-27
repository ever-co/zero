import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // `tsc` compiles the tests next to the sources too; run only the sources.
    exclude: ['dist/**', 'node_modules/**'],
    // Several suites drive a REAL local `git http-backend` over loopback (clone/push/fetch round-trips
    // spawning git CGI processes). Run test FILES serially (one fork) so concurrent real-git backends
    // never contend for ports/handles — that contention surfaces as flaky 5s-timeout overruns when two
    // round-trips overlap (and is amplified under coverage instrumentation). This mirrors the monorepo's
    // turbo-level `--concurrency=1` test policy and changes NO assertion — only serializes execution.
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
