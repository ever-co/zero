/**
 * @ever-zero/plugin-opengap — the opt-in selection matcher (045, FR-001, FR-017; Principle 8).
 *
 * The plugin is OFF unless its name-tokens appear in the ever.yml `extensions:` selection. This is a
 * SELF-CONTAINED mirror of the kernel's `Selection.isExtensionEnabledForPlugin` name-token gate —
 * the plugin's `apply` predicate uses it so the plugin can decide opt-in without importing the kernel
 * (no cycle: the kernel LOADS plugins). The canonical tokens are the same ones ever.yml names:
 * `@ever-zero/plugin-opengap`, `ever-plugin-opengap`, `plugin-opengap`, and `opengap`.
 *
 * NOTE: unlike the kernel gate (which treats an EMPTY `extensions:` list as "all enabled"), this
 * narrow matcher returns `false` for an empty list — it answers "did the operator NAME this plugin?".
 * The host still applies the kernel's all-enabled default; this matcher is the plugin's own opt-in
 * test for its `apply` predicate (additive; the kernel remains the authority at boot).
 */

/** The canonical name-tokens ever.yml may use to select this plugin. */
export const OPENGAP_NAME_TOKENS: readonly string[] = [
  "@ever-zero/plugin-opengap",
  "ever-plugin-opengap",
  "plugin-opengap",
  "opengap",
];

/** Whether the operator NAMED this plugin in `extensions:` (any canonical token). */
export function isOpenGapSelected(extensions: readonly string[] | undefined): boolean {
  if (!extensions || extensions.length === 0) return false;
  const set = new Set(extensions);
  return OPENGAP_NAME_TOKENS.some((t) => set.has(t));
}
