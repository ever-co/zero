/**
 * The GENERIC per-plugin options bridge (053-plugin-management FR-009/FR-017; census GAP 4).
 *
 * Projects the `ever.yml` `plugins.<name>.options` blocks into the kernel's per-plugin options
 * channel (`KernelOptions.pluginOptions`, keyed by plugin name) so ANY plugin's options flow
 * uniformly — generalizing the host's former single-plugin (`eve:`) threading. The kernel then
 * validates each `pluginOptions[name]` against that plugin's `manifest.configSchema` BEFORE
 * importing the module (`validateForLoad`), so a misconfigured plugin degrades — never loads,
 * never boots a broken kernel (FR-017).
 *
 * The canonical location is `plugins.<name>.options` (the shipped default of the options-location
 * clarification, routed to Governance); a TOP-LEVEL `<name>:` block is read as a BACK-COMPAT
 * alias for package-name-shaped keys only (`@scope/name` / `ever-plugin-*`) — the canonical block
 * wins on a collision. A project with no such block is a no-op (invariant I8, strictly additive).
 */

import { pluginOptionsOf, isPluginsMap, type EverYmlDoc } from './ever-yml.js';

/** The canonical dot-path a plugin's options live at in `ever.yml` (FR-007). */
export const PLUGIN_OPTIONS_PATH = (name: string): string => `plugins.${name}.options`;

/** Whether a top-level ever.yml key is package-name-shaped enough to be an options ALIAS. */
function isAliasKey(key: string): boolean {
  return key.includes('/') || key.startsWith('ever-plugin-');
}

/**
 * Project the generic options blocks of a parsed ever.yml into a `pluginOptions` map, or
 * `undefined` when nothing is configured (a no-op for every existing project, FR-009).
 */
export function pluginOptionsFromEverYml(
  config: Record<string, unknown> | null | undefined,
): Record<string, unknown> | undefined {
  if (config === null || config === undefined || typeof config !== 'object') return undefined;
  const doc = config as EverYmlDoc;
  const out: Record<string, unknown> = {};

  // Back-compat ALIAS first (so the canonical block below wins on a collision): a top-level
  // `<package-name>:` object block carries that plugin's options (the `eve:` precedent, read
  // generically only for unambiguous package-name-shaped keys).
  for (const [key, value] of Object.entries(doc)) {
    if (!isAliasKey(key)) continue;
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue;
    out[key] = { ...(value as Record<string, unknown>) };
  }

  // The canonical `plugins.<name>.options` blocks (FR-007).
  if (isPluginsMap(doc.plugins)) {
    for (const name of Object.keys(doc.plugins)) {
      const options = pluginOptionsOf(doc, name);
      if (options !== undefined) out[name] = { ...options };
    }
  }

  return Object.keys(out).length > 0 ? out : undefined;
}
