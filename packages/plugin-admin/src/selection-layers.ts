/**
 * selectionKeyFor — resolve WHICH `ever.yml` key activates a plugin
 * (053-plugin-management FR-004; census GAP 5/GAP 8).
 *
 * Precedence (the shipped default of the selection-key clarification, routed to Governance):
 *   0. an AUTHORED `ever.kind` of `library`/`docs` ⇒ not selectable ⇒ `undefined` (invariant I5);
 *   1. an AUTHORED `ever.selectionKey` wins verbatim;
 *   2. a `provides` ref id matched against the kernel {@link SELECTION_LAYERS} registry's `refId`
 *      — with the five COSMETIC-MIRROR `@ever-zero/plugin` ids explicitly SKIPPED as a source (GAP 8:
 *      the layer key ≠ token id; a mirror id is never string-derived into a key);
 *   3. a recognizable package-name prefix ({@link selectionKeyFromNamePrefix});
 *   4. any `contributes` ⇒ the accumulating `extensions` gate;
 *   5. `undefined` (not selectable / unknown).
 *
 * PURE — no I/O, no plugin execution.
 */

import {
  SELECTION_LAYERS,
  isCosmeticMirrorTokenId,
  type EverManifest,
  type SelectionLayer,
} from '@ever-zero/kernel';

export type { SelectionLayer };

/**
 * The recognizable first-party name-prefix → selection-layer-key table (FR-016 inference; the
 * census's category axes). Matching runs on the package BASE name (`@ever-zero/git-github` →
 * `git-github`), first match wins. Third-party plugins fall through to `contributes`/undefined.
 */
const NAME_PREFIX_KEYS: ReadonlyArray<readonly [prefix: string, key: string]> = [
  ['git-', 'git'],
  ['deploy-', 'deploy'],
  ['provider-secrets-', 'secrets'],
  ['provider-ai-', 'agent'],
  ['provider-', 'agent'],
  ['plugin-runtime-', 'runtime'],
  ['runtime-', 'runtime'],
  ['proto-', 'extensions'],
  ['export-', 'extensions'],
  ['kit-', 'render'],
  ['render-', 'render'],
  ['channel-', 'channel'],
  ['llms-', 'extensions'],
];

/** The base (scope-stripped) package name an `ever.yml` value/discriminator derives from. */
export function packageBaseName(pluginName: string): string {
  return pluginName.split('/').pop() ?? pluginName;
}

/** Resolve a selection-layer key from a recognizable package-name prefix, or `undefined`. */
export function selectionKeyFromNamePrefix(pluginName: string): string | undefined {
  const base = packageBaseName(pluginName);
  for (const [prefix, key] of NAME_PREFIX_KEYS) {
    if (base.startsWith(prefix)) return key;
  }
  return undefined;
}

/**
 * Resolve the selection key for a manifest (FR-004; invariants I8/I9 — a cosmetic-mirror id is
 * NEVER a key source). Returns `undefined` for a `library`/`docs` plugin or when nothing matches.
 */
export function selectionKeyFor(
  manifest: EverManifest,
  layers: readonly SelectionLayer[] = SELECTION_LAYERS,
): string | undefined {
  // 0. An authored non-selectable kind carries NO selection key (invariant I5).
  if (manifest.kind === 'library' || manifest.kind === 'docs') return undefined;
  // 1. The authored field is authoritative when present.
  if (manifest.selectionKey !== undefined) return manifest.selectionKey;
  // 2. Match provides ref ids against the registry — mirrors explicitly excluded (GAP 8). The one
  //    kernel-resolved mirror (`ever.materialize`) still maps through the REGISTRY entry, so the
  //    key comes from the registry, never from transforming the token id string.
  for (const refId of manifest.provides ?? []) {
    if (isCosmeticMirrorTokenId(refId) && refId !== 'ever.materialize') continue;
    const layer = layers.find((l) => l.kind === 'provider' && l.refId === refId);
    if (layer !== undefined) return layer.key;
  }
  // 3. A recognizable first-party name prefix.
  const fromName = selectionKeyFromNamePrefix(manifest.name);
  if (fromName !== undefined) return fromName;
  // 4. Pure contributions accumulate under the `extensions:` gate.
  if ((manifest.contributes ?? []).length > 0) return 'extensions';
  return undefined;
}
