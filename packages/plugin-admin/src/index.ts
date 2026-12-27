/**
 * @ever-zero/plugin-admin — the single importable surface of the shared plugin-management seam
 * (053-plugin-management FR-025, NFR-006: ONE implementation backs the CLI, the dashboard, and
 * the platform — no second drifting copy of the enumeration or selection-write logic).
 *
 * Exports:
 *   - the enumerator: `describeProjectPlugins` (+ the sync twin and the pure core), the
 *     `selectionFromDoc` reader, and the classification/normalization pure functions;
 *   - the admin surface: `createLocalPluginAdmin` (the creds-free local default) behind
 *     `PluginAdminProviderRef`;
 *   - the ONE shared pure ever.yml helper set (§70.4 — reviewable data diffs, secrets BY NAME);
 *   - the GENERIC options bridge (`pluginOptionsFromEverYml`, `PLUGIN_OPTIONS_PATH`).
 */

// Types (the vendored-contract working shapes).
export {
  PluginAdminError,
  isPluginAdminError,
  type AdminWriteResult,
  type CanonicalLegNeeds,
  type CanonicalNeeds,
  type EverManifest,
  type DiscoveredPluginView,
  type EnableSelection,
  type FsScope,
  type InstalledPlugin,
  type PluginAdminErrorReason,
  type PluginAdminIssue,
  type PluginAdminProvider,
  type PluginGrant,
  type PluginKind,
  type RegistryView,
  type ResolvedRuntimeView,
  type ResourceNeeds,
  type RestartRequirement,
  type SecretDescriptor,
  type SelectionView,
} from './types.js';

// The enumerator + the selection reader (FR-001/FR-002/FR-003).
export {
  describeDiscoveredPlugins,
  describeProjectPlugins,
  describeProjectPluginsSync,
  optionsConfiguredIn,
  selectionFromDoc,
  type DescribeOptions,
} from './describe.js';

// Pure classification / normalization (FR-012, FR-016, FR-019, FR-022, FR-030).
export { classifyCategory, classifyKind } from './classify.js';
export { normalizeNeeds } from './needs.js';
export { secretDescriptorsFor } from './secrets.js';
export {
  packageBaseName,
  selectionKeyFor,
  selectionKeyFromNamePrefix,
  type SelectionLayer,
} from './selection-layers.js';

// The admin surface (FR-005..FR-009, FR-014, FR-023, FR-028).
export {
  createLocalPluginAdmin,
  type LocalPluginAdmin,
  type LocalPluginAdminOptions,
} from './admin/provider.js';
export { restartRequirement, RENDER_AFFECTING_LAYERS } from './admin/restart.js';
export { PluginAdminProviderRef } from './tokens.js';

// The ONE shared pure ever.yml helper set (FR-015, NFR-001/NFR-006; §70.4).
export {
  isPluginsMap,
  looksLikeSecretValue,
  pluginOptionsOf,
  pluginsListOf,
  readEverYml,
  readEverYmlSync,
  serializeEverYml,
  setDeep,
  withoutKey,
  withoutPlugin,
  withPlugin,
  withPluginOptions,
  withSecretRef,
  writeEverYml,
  type EverYmlDoc,
  type PluginEntry,
  type PluginsField,
} from './ever-yml.js';

// The GENERIC options bridge (FR-009/FR-017; census GAP 4).
export { pluginOptionsFromEverYml, PLUGIN_OPTIONS_PATH } from './options-bridge.js';
