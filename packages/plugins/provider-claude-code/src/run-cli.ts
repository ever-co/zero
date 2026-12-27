/**
 * @ever-zero/provider-claude-code · run-cli.ts — the DEFAULT real {@link RunCli} spawn over `execFile`.
 *
 * Separated from `cli-agent.ts` so the agent core is pure + spawn-free (every test injects a fake
 * `runCli`). This module is the ONLY place a real child process is started. It NEVER rejects: a
 * spawn-level failure (ENOENT, etc.) resolves with `{ error }` so the agent degrades deterministically
 * instead of throwing. The prompt is passed as an ARGV element by the caller (never a shell string),
 * so `execFile` (no shell) is used — there is no command interpolation surface.
 */

import { execFile } from "node:child_process";
import type { CliRunResult, RunCli } from "./cli-agent.js";

/** A generous cap on captured output so a runaway CLI can't exhaust memory (10 MiB). */
const MAX_BUFFER = 10 * 1024 * 1024;

/** A wall-clock cap so a hung CLI can't stall a turn forever (2 minutes). */
const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * The real spawn: run `command args` with NO shell (so the prompt arg is never interpreted), capturing
 * stdout/stderr. Resolves with the exit code + captured streams, or `{ error }` on a spawn-level
 * failure. Honors an optional `AbortSignal` (cancellation). `windowsHide` keeps a console window from
 * flashing on Windows (the primary dev environment).
 */
export const defaultRunCli: RunCli = (command, args, opts) =>
  new Promise<CliRunResult>((resolve) => {
    execFile(
      command,
      [...args],
      {
        maxBuffer: MAX_BUFFER,
        timeout: DEFAULT_TIMEOUT_MS,
        windowsHide: true,
        ...(opts?.signal ? { signal: opts.signal } : {}),
      },
      (error, stdout, stderr) => {
        if (error) {
          // A non-zero exit also arrives here as an Error carrying `.code` (the numeric exit) — but a
          // numeric `.code` means the process RAN and exited non-zero (not a spawn failure), so report
          // it as a normal result with that exit code; only a non-numeric `.code` (e.g. "ENOENT") is a
          // spawn-level error.
          const code = (error as NodeJS.ErrnoException).code;
          if (typeof (error as { code?: unknown }).code === "number") {
            resolve({
              code: (error as { code: number }).code,
              stdout: String(stdout),
              stderr: String(stderr),
            });
            return;
          }
          resolve({
            code: null,
            stdout: String(stdout),
            stderr: String(stderr),
            error: { ...(code !== undefined ? { code } : {}), message: error.message },
          });
          return;
        }
        resolve({ code: 0, stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
