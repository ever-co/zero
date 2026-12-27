/**
 * classifyCategory / classifyKind — infer the grouping + selectability axes when a manifest does
 * not author them (053-plugin-management FR-016/FR-022/FR-030; census GAPs 1/6/7).
 *
 * THE GUARD (FR-030 — the alignment-audit fix): ≈13 plugins (`git-github`, `proto-rest`/
 * `proto-mcp`/`proto-graphql`, …) declare their `provides`/`contributes` ONLY in code with a
 * `ever: null`/empty manifest, so a naive "empty ⇒ library/docs" rule would mis-infer them as
 * non-selectable and WRONGLY drop them from the enable/disable list. `classifyKind` therefore
 * infers `library`/`docs` ONLY when the manifest ALSO has no `configSchema` AND no recognizable
 * `selectionKey`/name-prefix match. A `staticOnly` descriptor NEVER drives enable/disable
 * exclusion (that rule lives in describe.ts/the admin surface).
 *
 * PURE, deterministic, no I/O.
 */

import type { EverManifest } from '@ever-zero/kernel';
import type { PluginKind } from './types.js';
import { packageBaseName, selectionKeyFromNamePrefix } from './selection-layers.js';

/** The recognizable first-party name-prefix → category table (first match wins). */
const NAME_PREFIX_CATEGORIES: ReadonlyArray<readonly [prefix: string, category: string]> = [
  ['git-', 'git'],
  ['deploy-', 'deploy'],
  ['provider-secrets-', 'secrets'],
  ['provider-ai-', 'provider-ai'],
  ['provider-', 'provider-ai'],
  ['plugin-runtime-', 'runtime'],
  ['runtime-', 'runtime'],
  ['proto-', 'proto'],
  ['export-', 'export'],
  ['kit-', 'render'],
  ['render-', 'render'],
  ['sandbox-', 'sandbox'],
  ['client-sandbox-', 'sandbox'],
  ['channel-', 'channel'],
  ['llms-', 'proto'],
];

/** Exact base-name → category pins for first-party names with no informative prefix. */
const NAME_CATEGORIES: Readonly<Record<string, string>> = {
  'plugin-ui': 'ui',
  ui: 'ui',
  logs: 'logs',
  catalog: 'library',
  shadow: 'runtime',
  'self-building': 'runtime',
};

/**
 * Infer the category when `ever.category` is absent (FR-016): authored field → name prefix →
 * a `provides` ref-id tail (`ever.deploy` → `deploy`) → the free-form fallback `'plugin'`.
 */
export function classifyCategory(manifest: EverManifest): string {
  if (manifest.category !== undefined) return manifest.category;
  const base = packageBaseName(manifest.name);
  const pinned = NAME_CATEGORIES[base];
  if (pinned !== undefined) return pinned;
  for (const [prefix, category] of NAME_PREFIX_CATEGORIES) {
    if (base.startsWith(prefix)) return category;
  }
  const firstProvide = (manifest.provides ?? [])[0];
  if (firstProvide !== undefined) {
    const tail = firstProvide.split(/[.:]/).pop();
    if (tail !== undefined && tail.length > 0) return tail;
  }
  return 'plugin';
}

/** Whether a package name reads as documentation-only. */
function looksLikeDocs(name: string): boolean {
  const base = packageBaseName(name);
  return base === 'docs' || base.endsWith('-docs') || base.startsWith('docs-');
}

/**
 * Infer the kind when `ever.kind` is absent (FR-022):
 *   - `provides` ⇒ `provider` (one wins per ref, §32);
 *   - only `contributes` ⇒ `extension` (accumulates, §32);
 *   - empty manifest ⇒ `library`/`docs` ONLY under the FR-030 guard: no `configSchema` AND no
 *     authored `selectionKey` AND no recognizable name-prefix match — otherwise the plugin is a
 *     code-only declarer and stays SELECTABLE (classified from its recognizable selection key).
 */
export function classifyKind(manifest: EverManifest): PluginKind {
  if (manifest.kind !== undefined) return manifest.kind;
  if ((manifest.provides ?? []).length > 0) return 'provider';
  if ((manifest.contributes ?? []).length > 0) return 'extension';

  // Empty provides+contributes — the code-only-declaration trap (FR-030). A recognizable
  // selection key / name prefix / config schema means "selectable, just under-declared".
  const key = manifest.selectionKey ?? selectionKeyFromNamePrefix(manifest.name);
  if (key !== undefined) return key === 'extensions' ? 'extension' : 'provider';
  if (manifest.configSchema !== undefined) return 'extension';

  // Truly non-selectable: a library (or docs when the name says so). (FR-022.)
  return looksLikeDocs(manifest.name) ? 'docs' : 'library';
}
