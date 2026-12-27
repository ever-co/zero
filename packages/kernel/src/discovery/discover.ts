/**
 * Plugin discovery (FR-011, FR-012, FR-013; D6).
 *
 * Scan the project's `node_modules` for packages named `@ever-zero/plugin-NAME` or
 * `ever-plugin-NAME` (and `@ever-zero/<NAME>` for first-party plugins), read each
 * one's `ever` manifest WITHOUT importing the module, and return a
 * `DiscoveredPlugin` carrying a LAZY `load()` that imports the plugin only when
 * the kernel decides to load it.
 *
 * Runtime-install seam (FR-013, quickstart §9): a fresh `npm i ever-plugin-X`
 * is picked up by simply calling `discover()` again — no core rebuild, no
 * build-graph entry. `discover()` is pure I/O over the live filesystem.
 */

import { readdir, readFile } from 'node:fs/promises';
import { readdirSync, readFileSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { EverPlugin } from '../types.js';
import {
  isPluginPackageName,
  parseManifest,
  readManifest,
  type EverManifest,
} from './manifest.js';

/** A plugin discovered on disk: its manifest, before any code runs. */
export interface DiscoveredPlugin {
  name: string;
  manifest: EverManifest;
  /**
   * Absolute package directory on disk, when the plugin was discovered from
   * `node_modules`. The base directory a relative `manifest.configSchema` path
   * resolves against (see `loadConfigSchema`). Absent for synthetic
   * `discoveredFromPlugins` entries, which carry no on-disk schema.
   */
  dir?: string;
  /** lazy loader — executes the plugin module only when the kernel loads it. */
  load(): Promise<EverPlugin>;
}

export interface DiscoverOptions {
  /** Project root containing `node_modules`. */
  root: string;
  /**
   * Optional override of the module loader (tests inject in-memory plugins).
   * Receives the resolved package directory; returns the plugin's default export.
   */
  importPackage?: (packageDir: string, manifest: EverManifest) => Promise<EverPlugin>;
}

/**
 * Default loader: resolve the package's entry point from its `package.json`
 * (`exports` → `module` → `main`, falling back to `index.js`) and dynamic-import
 * it via a file URL, unwrapping the default export. Importing by resolved entry
 * (rather than a bare directory) is what Node requires for an ESM package dir.
 */
async function defaultImport(packageDir: string): Promise<EverPlugin> {
  const entryFile = await resolveEntry(packageDir);
  const entryUrl = pathToFileURL(entryFile).href;
  const mod = (await import(entryUrl)) as { default?: EverPlugin } & EverPlugin;
  const plugin = mod.default ?? mod;
  if (
    plugin === null ||
    typeof plugin !== 'object' ||
    typeof (plugin as EverPlugin).name !== 'string'
  ) {
    throw new Error(
      `Package at ${packageDir} did not export a EverPlugin: expected an object with a string \`name\` ` +
        `(as the default export or module namespace).`,
    );
  }
  return plugin;
}

/** Resolve a package directory's main entry file path from its package.json. */
async function resolveEntry(packageDir: string): Promise<string> {
  const pkgPath = join(packageDir, 'package.json');
  let entry = 'index.js';
  try {
    const pkg = JSON.parse(await readFile(pkgPath, 'utf8')) as {
      exports?: unknown;
      module?: string;
      main?: string;
    };
    entry = pickExportEntry(pkg.exports) ?? pkg.module ?? pkg.main ?? 'index.js';
  } catch {
    // No/unreadable package.json — fall back to index.js under the package dir.
  }
  return isAbsolute(entry) ? entry : join(packageDir, entry);
}

/** Condition keys probed (in priority order) when resolving a conditional export. */
const EXPORT_CONDITIONS = ['import', 'module', 'default', 'require', 'node'] as const;

/**
 * Extract the default-condition entry from a package.json `exports` field.
 * Handles the string form (`"exports": "./index.js"`), the subpath form
 * (`"exports": { ".": … }`), and ESM-first conditional maps — recursing through
 * NESTED conditions (e.g. `{ ".": { "node": { "import": "./x.js" } } }`) which a
 * single-level scan would miss.
 */
function pickExportEntry(exports: unknown): string | undefined {
  if (typeof exports === 'string') return exports;
  if (typeof exports !== 'object' || exports === null) return undefined;
  const root = (exports as Record<string, unknown>)['.'] ?? exports;
  return resolveConditions(root);
}

/** Recursively resolve a conditional-exports value to a concrete entry path. */
function resolveConditions(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value !== 'object' || value === null) return undefined;
  const conds = value as Record<string, unknown>;
  for (const key of EXPORT_CONDITIONS) {
    if (key in conds) {
      const resolved = resolveConditions(conds[key]);
      if (resolved !== undefined) return resolved;
    }
  }
  return undefined;
}

/**
 * Discover all Ever Zero plugins under `root/node_modules`. Reads manifests
 * statically; the returned `load()` is lazy. Packages without an `ever` manifest
 * are skipped.
 */
export async function discoverPlugins(options: DiscoverOptions): Promise<DiscoveredPlugin[]> {
  const { root } = options;
  const importPackage = options.importPackage ?? ((dir) => defaultImport(dir));
  const nodeModules = join(root, 'node_modules');

  const candidateDirs = await listCandidatePackageDirs(nodeModules);
  const discovered: DiscoveredPlugin[] = [];

  for (const { name, dir } of candidateDirs) {
    if (!isPluginPackageName(name)) continue;
    let manifest: EverManifest | undefined;
    try {
      manifest = await readManifest(join(dir, 'package.json'));
    } catch {
      // Malformed package.json — skip; discovery never executes plugin code.
      continue;
    }
    if (manifest === undefined) continue;

    const capturedManifest = manifest;
    discovered.push({
      name,
      manifest: capturedManifest,
      dir,
      load: () => importPackage(dir, capturedManifest),
    });
  }

  return discovered;
}

/**
 * SYNCHRONOUS twin of {@link discoverPlugins} (053-plugin-management, FR-001/FR-002): the same
 * manifest-only, read-before-execute census over `root/node_modules`, computable on a synchronous
 * request path (the local dashboard's `/plugins` page render). Identical recognition rules
 * ({@link isPluginPackageName}) and identical `EverManifest` parsing ({@link parseManifest});
 * `load()` stays LAZY — no plugin module is imported here (§73.2). Missing `node_modules` or a
 * malformed package.json degrade exactly as the async twin (skip; never execute, never throw).
 */
export function discoverPluginsSync(options: DiscoverOptions): DiscoveredPlugin[] {
  const { root } = options;
  const importPackage = options.importPackage ?? ((dir) => defaultImport(dir));
  const nodeModules = join(root, 'node_modules');

  const discovered: DiscoveredPlugin[] = [];
  for (const { name, dir } of listCandidatePackageDirsSync(nodeModules)) {
    if (!isPluginPackageName(name)) continue;
    let manifest: EverManifest | undefined;
    try {
      manifest = parseManifest(readFileSync(join(dir, 'package.json'), 'utf8'));
    } catch {
      continue; // malformed package.json — skip; discovery never executes plugin code.
    }
    if (manifest === undefined) continue;
    const capturedManifest = manifest;
    discovered.push({
      name,
      manifest: capturedManifest,
      dir,
      load: () => importPackage(dir, capturedManifest),
    });
  }
  return discovered;
}

/** Synchronous twin of {@link listCandidatePackageDirs} (same skip rules). */
function listCandidatePackageDirsSync(nodeModules: string): Array<{ name: string; dir: string }> {
  const out: Array<{ name: string; dir: string }> = [];
  let entries: string[];
  try {
    entries = readdirSync(nodeModules);
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.startsWith('.')) continue;
    if (entry === '@ever-zero') {
      const scopeDir = join(nodeModules, entry);
      let scoped: string[];
      try {
        scoped = readdirSync(scopeDir);
      } catch {
        continue;
      }
      for (const pkg of scoped) {
        if (pkg.startsWith('.')) continue;
        out.push({ name: `@ever-zero/${pkg}`, dir: join(scopeDir, pkg) });
      }
      continue;
    }
    if (entry.startsWith('@')) continue;
    out.push({ name: entry, dir: join(nodeModules, entry) });
  }
  return out;
}

/**
 * Enumerate package directories in `node_modules`, expanding the `@ever-zero` scope
 * folder. Returns `{ name, dir }` for every top-level and `@ever-zero/*` package.
 * Missing `node_modules` yields an empty list (a fresh project may have none).
 */
async function listCandidatePackageDirs(
  nodeModules: string,
): Promise<Array<{ name: string; dir: string }>> {
  const out: Array<{ name: string; dir: string }> = [];
  let entries: string[];
  try {
    entries = await readdir(nodeModules);
  } catch {
    return out;
  }

  for (const entry of entries) {
    // Dot-directories (`.bin`, `.cache`, `.pnpm`, …) are tooling, never packages.
    if (entry.startsWith('.')) continue;
    if (entry === '@ever-zero') {
      const scopeDir = join(nodeModules, entry);
      let scoped: string[];
      try {
        scoped = await readdir(scopeDir);
      } catch {
        continue;
      }
      for (const pkg of scoped) {
        if (pkg.startsWith('.')) continue; // skip scope-level tooling dirs
        out.push({ name: `@ever-zero/${pkg}`, dir: join(scopeDir, pkg) });
      }
      continue;
    }
    if (entry.startsWith('@')) continue; // other scopes are not Ever Zero plugins
    out.push({ name: entry, dir: join(nodeModules, entry) });
  }

  return out;
}

/**
 * Wrap already-resolved plugins as `DiscoveredPlugin`s (tests / programmatic
 * registration). Each is given a synthetic manifest derived from its shape and a
 * `load()` that returns the plugin directly.
 */
export function discoveredFromPlugins(plugins: readonly EverPlugin[]): DiscoveredPlugin[] {
  return plugins.map((plugin) => ({
    name: plugin.name,
    manifest: synthManifest(plugin),
    load: async () => plugin,
  }));
}

function synthManifest(plugin: EverPlugin): EverManifest {
  const manifest: EverManifest = { name: plugin.name };
  const provides = (plugin.provides ?? []).map((p) => p.ref.id);
  if (provides.length > 0) manifest.provides = provides;
  return manifest;
}
