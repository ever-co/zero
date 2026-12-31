/**
 * Shared plugin-install core: wire a plugin package into `ever.yml` `plugins:` (the reviewable data
 * diff, FR-007) AND install it into `node_modules` so the kernel discovers its manifest on next load.
 *
 * Extracted so BOTH `0 add <name>` and `0 ui`'s offer-to-install path install identically (same ever.yml
 * wiring, same guarded package-manager run, same honesty about a failed install). The install is GUARDED:
 * a missing PM / offline box reports `unavailable` (the ever.yml diff still landed) rather than failing
 * (FR-013); a PM that RAN but exited non-zero is a real `failed` the caller must surface (the silent-
 * success bug). Never throws.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { pluginsListOf, readEverYml, writeEverYml, withPlugin } from "./ever-yml.js";
import { resolvePluginPackage } from "./package-name.js";
import {
  detectPackageManager,
  runPackageManager,
  type PmResult,
} from "./package-manager.js";

/**
 * Ensure `cwd` is its OWN npm install root so a plugin install lands in `cwd/node_modules` — the ONLY
 * place the kernel discovers plugins (discovery scans `root/node_modules`, never ancestors). npm /
 * pnpm / yarn choose the install root by walking UP to the nearest `package.json`; without a LOCAL one,
 * an Ever Zero repo nested under an unrelated parent `package.json` (a monorepo, or a `0 init` run inside an
 * existing project) installs into the PARENT's `node_modules`, leaving the project's own empty → the
 * kernel finds no plugins → bare `0` stays on the OFFLINE floor even though the package "installed"
 * (npm reported success against the parent). Writing a minimal private `package.json` — ONLY when none
 * exists in `cwd` — pins the install root to the project. We do this lazily at install time (not at
 * `0 init`) so a pure-data repo that never adds a plugin stays manifest-free, matching the code-free
 * data-repo principle. Idempotent: an existing `cwd/package.json` is left untouched.
 *
 * Returns `true` when it created the manifest, `false` when one already existed.
 */
export async function ensureLocalInstallRoot(cwd: string): Promise<boolean> {
  const pkgPath = path.join(cwd, "package.json");
  try {
    await fs.access(pkgPath);
    return false; // already an install root — leave the user's manifest untouched.
  } catch {
    /* no local package.json — create a minimal one below so the install roots HERE. */
  }
  // Derive an npm-legal name from the directory (lowercase, url-safe, no leading dot/underscore),
  // falling back to a stable default for odd directory names (e.g. ".", drive roots).
  const base = path.basename(path.resolve(cwd)).toLowerCase();
  const name = base.replace(/[^a-z0-9._-]+/g, "-").replace(/^[._-]+/, "") || "ever-data-repo";
  const manifest = { name, private: true, version: "0.0.0" };
  await fs.writeFile(pkgPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return true;
}

/** The outcome of an install: the resolved package, the post-wire `plugins:` list, and the PM result. */
export interface PluginInstallOutcome {
  /** The catalog-resolved package name actually wired + installed (e.g. `@ever-zero/plugin-ui`). */
  readonly package: string;
  /** The `plugins:` list AFTER wiring (the reviewable data diff that landed). */
  readonly plugins: readonly string[] | undefined;
  /** The package-manager run result (status `installed` | `unavailable` | `failed`). */
  readonly install: PmResult;
  /** True unless the PM RAN and exited non-zero — i.e. the package is (or will be) resolvable. */
  readonly ok: boolean;
  /** True when a minimal local `package.json` was created to root the install at the project. */
  readonly manifestCreated: boolean;
}

/**
 * Wire `name` (resolved to its real package) into `ever.yml` then install it. Returns the structured
 * outcome; the ever.yml diff lands BEFORE the install so a later `0 remove` reverses it / a retry re-runs
 * the install. `ok` is false ONLY when the PM ran and failed (a real install failure) — an `unavailable`
 * PM stays `ok` per FR-013.
 */
export async function installPluginPackage(
  cwd: string,
  name: string,
): Promise<PluginInstallOutcome> {
  const pkg = resolvePluginPackage(name);
  const doc = await readEverYml(cwd);
  const next = withPlugin(doc, pkg);
  await writeEverYml(cwd, next);
  const outcome = await installResolvedPlugin(cwd, pkg);
  return { ...outcome, plugins: pluginsListOf(next) };
}

/** Install without changing ever.yml. Startup offers only select a provider after installation. */
export async function installResolvedPlugin(
  cwd: string,
  pkg: string,
): Promise<Omit<PluginInstallOutcome, "plugins">> {
  // Root the install at THIS project so the package lands in `cwd/node_modules` where the kernel
  // discovers it — never silently into an ancestor's node_modules (which the kernel never scans).
  const manifestCreated = await ensureLocalInstallRoot(cwd);
  const pm = await detectPackageManager(cwd);
  const install = await runPackageManager(cwd, pm, "install", pkg, undefined, {
    captureStderr: true,
  });
  return { package: pkg, install, ok: install.status !== "failed", manifestCreated };
}
