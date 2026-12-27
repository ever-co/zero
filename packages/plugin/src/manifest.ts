/**
 * @ever-zero/plugin — the `EverManifest` carried in a plugin package's `package.json` "ever" field
 * (§73.2, data-model "PluginManifest"). It is READ-ONLY metadata, parseable WITHOUT executing the
 * plugin module, so the Agent can reason about a capability before install (FR-012).
 *
 * The kernel reads this; @ever-zero/plugin owns only the type (and re-exports it for tooling). The
 * authoritative JSON Schema is contracts/manifest.schema.json.
 */

/**
 * Least-privilege resource declaration (§33, FR-014). The kernel grants exactly these and no
 * more. Secrets are NAMES only — values are resolved later through a secrets provider, never
 * read from `ever.yml` (FR-015).
 */
export interface ResourceNeeds {
  /** Allowed network hosts, e.g. ["api.acme-shop.com"]. */
  net?: string[];
  /** Secret NAMES only, e.g. ["ACME_SHOP_KEY"] — never values (FR-015). */
  secrets?: string[];
  /** Filesystem paths/scopes the plugin may touch (a string path or `{path, mode}` scope). */
  fs?: Array<string | { path: string; mode?: 'ro' | 'rw' }>;
  /** The observed `network` alias of `net` (053 census GAP 2) — normalized by the census reader. */
  network?: string[];
  /** The observed `filesystem` alias of `fs` (053 census GAP 2). */
  filesystem?: Array<string | { path: string; mode?: 'ro' | 'rw' }>;
  /** The non-standard `storage` backend hint — preserved verbatim (053 FR-012). */
  storage?: string;
  /** Per-leg extra needs blocks (e.g. `publish`) — required only on an opt-in leg (053 FR-021). */
  [leg: string]: unknown;
}

/**
 * The `ever` field of a plugin's `package.json`. Parsed statically, without loading the plugin
 * (§73.2). `name` mirrors the package name for convenience; `provides`/`contributes` are token
 * id STRINGS (the manifest is data, not typed code) the model uses to reason pre-install.
 */
export interface EverManifest {
  /** The plugin's package name (mirrors `package.json` "name"). */
  name: string;
  /** Provider token ids this plugin can answer, e.g. ["ever.datasource"]. */
  provides?: string[];
  /** Extension-point ids this plugin contributes to, e.g. ["ever.protocol"]. */
  contributes?: string[];
  /** Least-privilege resource declaration (§33). */
  needs?: ResourceNeeds;
  /** Path to a Standard Schema of the plugin's options, e.g. "./ever.schema.json" (§73.2). */
  configSchema?: string;
  // --- 053-plugin-management ADDITIVE enrichment (FR-016, NFR-011) — every field OPTIONAL; a
  // --- manifest with none of them stays valid and the census infers sensible defaults. ---
  /** The grouping axis a plugin-list UI groups by (e.g. "git", "deploy", "runtime"). */
  category?: string;
  /** The selectability discriminator: provider | extension | library | docs (053 FR-022). */
  kind?: 'provider' | 'extension' | 'library' | 'docs';
  /** Which `ever.yml` key activates this plugin ("git", "deploy", "extensions", …; 053 FR-004). */
  selectionKey?: string;
  /** Per-secret form descriptors — NAMES + label/required/group/help; never a value (053 FR-019). */
  secretDescriptors?: Array<{
    name: string;
    label?: string;
    required?: boolean;
    group?: string;
    help?: string;
    optional?: boolean;
  }>;
}
