import { defineConfig } from "vitest/config";

/**
 * Vitest config for `0` (apps/cli). Tests live under `test/` and import the source directly
 * (no build step). They exercise the REAL exported surface (loop-budget, dispatch, repo-context,
 * ever.yml, journal, permission gate, slash registry, the streaming turn loop, and the
 * teaching-command base) against in-test fakes — no network, no real model, no real git.
 *
 * The gated LIVE suite under `test/live/**` (L5/L6/L7) drives the REAL `@ever-zero/provider-ai-sdk`
 * AgentProvider through the Vercel AI Gateway. Each LIVE spec is `it.skipIf(!hasCred(...))`, so the
 * suite GREEN-SKIPS creds-free and runs live with a key. To keep the free-tier gateway from being
 * stampeded by concurrent live FILES (which would force transient rate-limit skips), the live calls
 * serialize through a cross-worker file-lock + a throttle-resilient retry/backoff in
 * `test/live/agent.ts`. Each LIVE `it` carries its own long per-test timeout to cover real network
 * round-trips + that backoff. The creds-free suite allows 30 s per test (`testTimeout`), like the
 * sibling packages: under a loaded CI machine, many cold `await import(...)` command tests took
 * over 5 s (11 different tests across two runs), while each takes well under 1 s idle.
 *
 * `dangerouslyIgnoreUnhandledErrors`: the LIVE streaming path (L7) consumes `AgentProvider.stream`
 * through the real Ink console; when the free-tier gateway 429s mid-stream the SDK's TRAILING
 * `result.usage` / `result.output` promises can be left FLOATING and rejected (a `GatewayRateLimitError`
 * the test already handles on the AWAITED path by SKIPPING). That floating rejection is otherwise
 * surfaced by vitest's own `unhandledRejection` listener as a suite failure even though the test
 * itself correctly skipped. We ignore unhandled rejections so a transient free-tier throttle on a
 * floating SDK promise can't turn a correctly-skipped LIVE test red. The creds-free suite has NO
 * unhandled rejections (693 tests pass cleanly), so this is inert for it; a genuine logic error still
 * surfaces through the test's own AWAITED assertions, which fail loudly regardless of this flag.
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
    // Isolate every test from the operator's real Ever One login + env (a temp EVER_CONFIG_DIR, no
    // EVER_ONE_TOKEN / EVER_ONE_HOST) so a hosted verb never reads a real key or calls a real host.
    setupFiles: ["test/setup-ever-one-env.ts"],
    dangerouslyIgnoreUnhandledErrors: true,
    coverage: {
      // Scope coverage to the package source (mirrors the sibling-package convention).
      include: ["src/**"],
      // Package-local coverage excludes. Each entry is genuinely NON-EXECUTABLE or
      // structurally un-importable under the in-process test runner, so excluding it hides no
      // coverable line:
      //
      //   - bin/run.ts — the `0` binary shim. A side-effecting module with a TOP-LEVEL `await execute()`
      //     and a `#!/usr/bin/env node` shebang; it is the PROCESS entrypoint, not an importable unit.
      //     Importing it under vitest would run oclif's `execute()` (argv dispatch + process exit) at
      //     import time, so it cannot be exercised in-process. Its pure branch decision lives in
      //     dispatch.ts (`decideBareBranch`) and bare.ts (`runBare`), both REAL-tested.
      //   - ops/contracts.ts + console/contracts-v2.ts — pure TYPE/INTERFACE barrels (vendored spec
      //     contracts). Both compile to exactly `export {};` (zero executable JS), so there is no
      //     statement/function/branch to cover.
      exclude: ["src/bin/run.ts", "src/ops/contracts.ts", "src/console/contracts-v2.ts"],
    },
  },
});
