/**
 * package-manager — the install/uninstall half of `0 add` / `0 remove` (§70.4; FR-007, FR-028).
 *
 * `0 add <plugin>` writes the reviewable ever.yml `plugins:` diff (the DECLARATIVE half) AND installs
 * the package into node_modules so the kernel can discover its manifest on next load (the PACKAGE
 * half). `0 remove` reverses both. This module owns the package-manager spawn: it detects which PM
 * the repo uses from its lockfile, spawns it, and surfaces a structured result — never throwing on a
 * missing PM / offline box (a guarded `unavailable` result instead, so the ever.yml diff still lands
 * and the verb stays scriptable, FR-013).
 *
 * Creds-free: a local `npm/pnpm/yarn` invocation needs no credential. When the PM is absent or the
 * network is down the install is reported as skipped (`unavailable`) rather than failing the verb —
 * the kernel picks the package up once it is present. No vendor SDK, no registry token here.
 */

import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import * as path from "node:path";

/** The supported package managers, in lockfile-detection order. */
export type PackageManager = "pnpm" | "yarn" | "npm";

/** The outcome of a package-manager install/uninstall attempt. */
export interface PmResult {
  /** the package manager that was selected. */
  pm: PackageManager;
  /** the install | uninstall action requested. */
  action: "install" | "uninstall";
  /** the package the action targeted. */
  package: string;
  /**
   * `installed` / `uninstalled` — the PM ran and exited 0;
   * `unavailable` — the PM binary was not found (offline/no-PM box): the ever.yml diff still landed;
   * `failed` — the PM ran but exited non-zero (e.g. unknown package, no network).
   */
  status: "installed" | "uninstalled" | "unavailable" | "failed";
  /** the PM process exit code, when it ran (absent for `unavailable`). */
  exitCode?: number;
  /**
   * The PM's captured stderr (trimmed), present only when `captureStderr` was requested AND the PM
   * actually ran (so a `failed` install can surface WHY — e.g. `ECONNREFUSED`/`404 Not Found` — to the
   * operator instead of a silent success). Absent under the default `stdio:"inherit"` (the PM wrote
   * straight to the terminal) and for an `unavailable` result (the PM never produced output).
   */
  stderr?: string;
}

/** A map from a lockfile name to the package manager that writes it. Order = detection priority. */
const LOCKFILES: ReadonlyArray<readonly [string, PackageManager]> = [
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
];

/**
 * Detect the package manager a repo uses from its lockfile, defaulting to `npm` (the universal
 * floor — always present with Node). Walks upward to the nearest lockfile so a workspace member
 * picks up the monorepo's PM. Pure read; never writes.
 */
export async function detectPackageManager(cwd: string): Promise<PackageManager> {
  let dir = path.resolve(cwd);
  // Walk up to the filesystem root looking for the nearest lockfile.
  for (;;) {
    for (const [lockfile, pm] of LOCKFILES) {
      try {
        await fs.access(path.join(dir, lockfile));
        return pm;
      } catch {
        /* not this lockfile; try the next. */
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break; // reached the root.
    dir = parent;
  }
  // No lockfile anywhere up the tree → npm, the universal floor.
  return "npm";
}

/**
 * Pin a bare package spec to the `latest` dist-tag so `0 add` UPGRADES a stale already-installed
 * copy (FR-007). Without an explicit tag, npm/pnpm/yarn treat an existing satisfying install as
 * "up to date" and leave the old version in place — e.g. a previously-installed
 * `@ever-zero/provider-claude-code@0.1.0` (whose AgentProvider registered under the wrong token id and
 * never resolved) would survive a re-run of `0 add claude-code`, leaving bare `0` on the offline
 * floor. Appending `@latest` forces a resolve-and-upgrade to the newest published version.
 *
 * Idempotent + version-aware: if the spec already carries an explicit version or tag
 * (`@ever-zero/foo@1.2.3`, `foo@next`), it is returned unchanged. The leading `@` of a SCOPED name
 * (`@ever-zero/foo`) is the scope, not a version separator, so detection looks for a `@` AFTER the
 * scope sigil (index ≥ 1 for scoped, ≥ 0 for unscoped) at a position past the start.
 */
export function withLatestTag(pkg: string): string {
  const scoped = pkg.startsWith("@");
  // For a scoped name the scope's own `@` is at 0; a version separator would be the NEXT `@`.
  const versionAt = pkg.indexOf("@", scoped ? 1 : 0);
  if (versionAt > 0) return pkg; // already version/tag-pinned — leave as the caller specified.
  return `${pkg}@latest`;
}

/** Build the `[command, ...args]` a PM uses to ADD a package (non-interactive, save to deps). */
export function installArgs(pm: PackageManager, pkg: string): string[] {
  // Pin `@latest` so a re-run UPGRADES a stale already-installed copy instead of reporting
  // "up to date" and keeping the old version (the ever.yml `plugins:` entry stays the bare name).
  const spec = withLatestTag(pkg);
  switch (pm) {
    case "pnpm":
      return ["add", spec];
    case "yarn":
      return ["add", spec];
    case "npm":
      return ["install", spec];
  }
}

/** Build the `[command, ...args]` a PM uses to REMOVE a package. */
export function uninstallArgs(pm: PackageManager, pkg: string): string[] {
  switch (pm) {
    case "pnpm":
      return ["remove", pkg];
    case "yarn":
      return ["remove", pkg];
    case "npm":
      return ["uninstall", pkg];
  }
}

/** Options for {@link runPackageManager} (all optional; omitting them preserves historical behavior). */
export interface RunPackageManagerOptions {
  /**
   * When `true`, the PM is spawned with a PIPED stderr that is CAPTURED and returned on the result
   * (`PmResult.stderr`) so a `failed` install can surface the underlying reason (a dead registry's
   * `ECONNREFUSED`, a `404 Not Found`, …) to the operator — the honesty fix for `0 add` (which used to
   * report a silent success on a failed install). stdout still inherits the terminal (the PM's live
   * progress is unchanged). Omitted ⇒ the historical full `stdio:"inherit"` (no capture).
   */
  readonly captureStderr?: boolean;
}

/**
 * Spawn the package manager and resolve to a structured {@link PmResult}. NEVER rejects — a missing
 * PM binary resolves to `unavailable` (the verb's ever.yml diff already landed) and a non-zero exit
 * resolves to `failed`. On Windows the PM is a `.cmd` shim, so `shell:true` is used to resolve it
 * from PATH; the args are fixed tokens (a PM name + a resolved package name), not operator free-text.
 *
 * With `opts.captureStderr`, the PM's stderr is PIPED + captured onto `PmResult.stderr` (stdout still
 * inherits the terminal) so a `failed` install surfaces WHY — the `0 add` honesty fix. Omitted keeps
 * the full `stdio:"inherit"` behavior (additive).
 */
export function runPackageManager(
  cwd: string,
  pm: PackageManager,
  action: "install" | "uninstall",
  pkg: string,
  // `spawnImpl` is injectable so tests drive the result without a real network install.
  spawnImpl: typeof spawn = spawn,
  opts: RunPackageManagerOptions = {},
): Promise<PmResult> {
  const args = action === "install" ? installArgs(pm, pkg) : uninstallArgs(pm, pkg);
  const okStatus = action === "install" ? "installed" : "uninstalled";
  const capture = opts.captureStderr === true;
  return new Promise<PmResult>((resolve) => {
    const child = spawnImpl(pm, args, {
      cwd,
      // Capture stderr (pipe) while letting stdout inherit the terminal when asked, so a failed install
      // can be reported HONESTLY with its cause; otherwise the historical full inherit (no capture).
      stdio: capture ? ["inherit", "inherit", "pipe"] : "inherit",
      // Windows resolves `pnpm`/`npm`/`yarn` as `.cmd` shims only through the shell.
      shell: process.platform === "win32",
    });
    let stderr = "";
    if (capture && child.stderr) {
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
      });
    }
    child.on("error", () => {
      // ENOENT etc. — the PM binary is not on PATH (offline/no-PM box). The ever.yml diff still
      // landed; report the install as skipped rather than failing the verb (FR-013).
      resolve({ pm, action, package: pkg, status: "unavailable" });
    });
    child.on("close", (code) => {
      const exitCode = code ?? 0;
      const trimmed = stderr.trim();
      resolve({
        pm,
        action,
        package: pkg,
        status: exitCode === 0 ? okStatus : "failed",
        exitCode,
        ...(capture && trimmed.length > 0 ? { stderr: trimmed } : {}),
      });
    });
  });
}
