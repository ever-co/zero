#!/usr/bin/env node
/**
 * create-ever-zero — the `npx create-ever-zero [name]` entry (contract `cli-surface.md §1`, FR-001).
 *
 * Parses the optional project name, runs the scaffolder, and exits 0 after a single reviewable
 * commit (Principle 10). A cancelled prompt exits 130 (SIGINT convention); any other failure exits
 * non-zero with the message (fail-fast on duplicate config names, etc. — FR-021).
 *
 * The argument parser is intentionally dependency-free (no oclif/yargs) for a fast cold start and a
 * tiny install footprint. It supports the historically-documented surface (`<name>`, `--yes`/`-y`/
 * `--non-interactive`) plus additive conveniences (`--name`, `--target-dir`, `--help`, `--version`,
 * and the POSIX `--` end-of-options marker). Every addition defaults to the prior behavior.
 */

import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { runScaffolder } from "./scaffolder.js";
import { PromptCancelledError } from "./prompts.js";
import { VERSION } from "./version.js";

/** The fully-parsed CLI invocation. `help`/`version` short-circuit before any scaffolding runs. */
export interface ParsedArgs {
  /** Positional project name, or `--name <value>` / `--name=<value>` (positional wins ties for back-compat). */
  name?: string;
  /** `--yes` / `-y` / `--non-interactive`: skip the TTY and use documented defaults. */
  nonInteractive: boolean;
  /** `--target-dir <dir>` / `--target-dir=<dir>`: override `<cwd>/<name>` (advanced / CI). */
  targetDir?: string;
  /** `--help` / `-h`: print usage and exit 0 without scaffolding. */
  help?: boolean;
  /** `--version` / `-V`: print the package version and exit 0 without scaffolding. */
  version?: boolean;
}

/** Human-readable usage, kept in sync with the README and `cli-surface.md §1`. */
export const USAGE = `create-ever-zero — scaffold an Ever Zero data repo (ever.yml + .ever/, zero app code)

Usage:
  npx create-ever-zero [name] [options]

Arguments:
  name                     Project name; pre-fills the prompt and names the new folder.

Options:
  --name <name>            Alternative to the positional name (positional wins if both are given).
  --target-dir <dir>       Write into <dir> instead of <cwd>/<name> (advanced / CI).
  -y, --yes,
      --non-interactive    Skip prompts and use documented defaults (seed: blank, git: github,
                           model: hosted).
  -h, --help               Show this help and exit.
  -V, --version            Print the create-ever-zero version and exit.

Examples:
  npx create-ever-zero acme
  npx create-ever-zero acme --yes
  npx create-ever-zero --name acme --target-dir ./sites/acme --yes`;

/**
 * Read the value for a flag that takes an argument, supporting both `--flag value` and
 * `--flag=value`. Returns the value and the number of argv tokens consumed (1 for the `=` form,
 * 2 for the separated form). Throws a clear error if a separated flag is missing its value.
 */
function readFlagValue(
  argv: string[],
  index: number,
  flag: string,
  inlineValue: string | undefined,
): { value: string; consumed: number } {
  if (inlineValue !== undefined) return { value: inlineValue, consumed: 1 };
  const next = argv[index + 1];
  if (next === undefined || next.startsWith("-")) {
    throw new Error(`Option "${flag}" requires a value (e.g. "${flag} <value>").`);
  }
  return { value: next, consumed: 2 };
}

/**
 * Parse `argv` into a {@link ParsedArgs}. Minimal, dependency-free, and additive:
 * unknown `--flags` are ignored (never throws) so future flags stay forward-compatible, while
 * known value-taking flags fail fast if their value is missing. Everything after a bare `--` is
 * treated as a positional (POSIX end-of-options), so a name that begins with `-` is still reachable.
 */
export function parseArgs(argv: string[]): ParsedArgs {
  let name: string | undefined;
  let nameFromPositional = false;
  let nonInteractive = false;
  let targetDir: string | undefined;
  let help = false;
  let version = false;
  let positionalOnly = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    /* v8 ignore next -- a real `string[]` argv never holds an `undefined` element for an in-bounds
       index; this guard exists only to satisfy `noUncheckedIndexedAccess` (which types `argv[i]` as
       `string | undefined`). The `continue` is a type-narrowing guard, not a reachable runtime path. */
    if (arg === undefined) continue;

    if (positionalOnly) {
      if (name === undefined) name = arg;
      continue;
    }

    if (arg === "--") {
      positionalOnly = true;
      continue;
    }

    const eq = arg.indexOf("=");
    const flag = arg.startsWith("--") && eq > -1 ? arg.slice(0, eq) : arg;
    const inline = arg.startsWith("--") && eq > -1 ? arg.slice(eq + 1) : undefined;

    if (flag === "--yes" || flag === "-y" || flag === "--non-interactive") {
      nonInteractive = true;
    } else if (flag === "--help" || flag === "-h") {
      help = true;
    } else if (flag === "--version" || flag === "-V") {
      version = true;
    } else if (flag === "--name") {
      const { value, consumed } = readFlagValue(argv, i, "--name", inline);
      // The positional form takes precedence (historical behavior); only fill from --name if unset.
      if (name === undefined && !nameFromPositional) name = value;
      i += consumed - 1;
    } else if (flag === "--target-dir" || flag === "--targetDir") {
      const { value, consumed } = readFlagValue(argv, i, "--target-dir", inline);
      targetDir = value;
      i += consumed - 1;
    } else if (!arg.startsWith("-") && name === undefined) {
      name = arg;
      nameFromPositional = true;
    }
    // Unknown flags are ignored (forward-compatible).
  }

  const result: ParsedArgs = { nonInteractive };
  if (name !== undefined) result.name = name;
  if (targetDir !== undefined) result.targetDir = targetDir;
  if (help) result.help = true;
  if (version) result.version = true;
  return result;
}

export async function main(
  argv: string[] = process.argv.slice(2),
  opts: { log?: (line: string) => void } = {},
): Promise<void> {
  const log = opts.log ?? ((line: string) => console.log(line));
  const parsed = parseArgs(argv);

  if (parsed.help) {
    log(USAGE);
    return;
  }
  if (parsed.version) {
    log(VERSION);
    return;
  }

  await runScaffolder({
    ...(parsed.name !== undefined ? { name: parsed.name } : {}),
    ...(parsed.targetDir !== undefined ? { targetDir: parsed.targetDir } : {}),
    nonInteractive: parsed.nonInteractive,
  });
}

/**
 * True iff this module is the Node entry point (run as a binary, not imported). Exported for test.
 *
 * The comparison MUST go through `pathToFileURL(argv1).href` — a hand-built `file://${argv1}` is WRONG
 * on Windows: a real file URL is `file:///E:/...` (three slashes, forward slashes, percent-encoded),
 * while `file://${'E:\\...'}` is `file://E:\...` (two slashes, backslashes), so they never match and
 * the scaffolder silently no-ops (exit 0, nothing created) when run as `npx create-ever-zero` / `node bin.js`.
 */
export function isBinaryEntry(importMetaUrl: string, argv1: string | undefined): boolean {
  if (!argv1) return false;
  if (importMetaUrl === pathToFileURL(argv1).href) return true;
  // pnpm can launch through a symlink or junction. Node resolves the module URL
  // to the actual file but leaves the linked path in process.argv[1].
  try {
    if (importMetaUrl === pathToFileURL(realpathSync(argv1)).href) return true;
    // On Windows a junction can retain a short (8.3) parent name in argv.
    // The native resolver expands it to the long path used by the module URL.
    return process.platform === "win32" && importMetaUrl === pathToFileURL(realpathSync.native(argv1)).href;
  } catch {
    return false;
  }
}

// Execute only when run as a binary (not when imported).
const isEntry =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  isBinaryEntry(import.meta.url, process.argv[1]);

/* v8 ignore start -- the process.exit handlers only run when this module IS the Node entry point.
   Under Vitest the file is always imported, never the entry, so the block cannot execute in-process;
   spawning the real bin as a subprocess would not contribute to in-process coverage. The exported
   main()/parseArgs/USAGE/isBinaryEntry are fully tested; this is the inert process wiring. */
if (isEntry) {
  main().then(
    () => process.exit(0),
    (err: unknown) => {
      if (err instanceof PromptCancelledError) {
        process.exit(130);
      }
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    },
  );
}
/* v8 ignore stop */
