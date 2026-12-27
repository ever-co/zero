#!/usr/bin/env node
/**
 * The `0` binary entrypoint (oclif v4). Bare `0` (no args) is handled directly via `runBare()` (the
 * agentic-console branch, §38); every other argv routes to a verb in the oclif command tree.
 *
 * Why bare is handled here and not as an oclif `index` command: a root command (id "") forces oclif
 * into single-command-CLI mode (`SINGLE_COMMAND_CLI_SYMBOL`), which mis-resolves the command file
 * under ESM and emits a spurious MODULE_NOT_FOUND warning on EVERY invocation. Dispatching empty
 * argv to `runBare()` keeps the multi-verb tree clean; the pure branch decision stays in
 * `dispatch.ts` (`decideBareBranch`, unit-tested).
 *
 * oclif resolves the command tree from the `oclif.commands` dir in package.json (./dist/commands).
 * `execute` runs the resolved command and maps its exit code to the process (FR-002).
 *
 * Robustness: oclif's `execute` already flushes on success and routes command-level errors through
 * its own `handle` (which sets the process exit code and pretty-prints CLIErrors). We additionally
 * guard the top-level `await` so that ANY error which escapes that internal handling — a boot
 * failure, a rejected loader, an unexpected throw — is still funneled through oclif's `handle`
 * (correct exit code + readable message) and the output streams are flushed before exit, instead of
 * surfacing as a bare unhandled-promise-rejection with exit code 1 and a confusing stack. The happy
 * path is unchanged: a normal run still resolves through `execute({ dir: import.meta.url })`.
 */

import { execute, flush, handle } from "@oclif/core";

try {
  if (process.argv.slice(2).length === 0) {
    // Bare `0` — no verb: run the directory-branch behavior directly (avoids oclif single-command mode).
    const { runBare } = await import("../bare.js");
    await runBare();
  } else {
    await execute({ dir: import.meta.url });
  }
} catch (error) {
  // oclif's `handle` accepts any Error (and enriches CLIError/parse errors); normalize first so a
  // thrown non-Error value (string, etc.) still produces a clean, exit-coded failure.
  await handle(error instanceof Error ? error : new Error(String(error)));
} finally {
  // Best-effort flush of buffered stdout/stderr; never let a flush hiccup mask the real exit code.
  await flush().catch(() => {});
}
