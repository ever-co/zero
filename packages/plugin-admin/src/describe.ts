/**
 * describeProjectPlugins — THE shared, host-agnostic, no-exec plugin enumerator
 * (053-plugin-management FR-001/FR-002/FR-003/FR-013/FR-030; §73.2; NFR-003/NFR-006).
 *
 * Assembles one {@link InstalledPlugin} per discovered plugin from:
 *   - `discoverPlugins({ root })` (manifest read WITHOUT importing the module — read-before-
 *     execute; a plugin whose module throws on import is still listed, invariant I1);
 *   - the `Selection` view (what is ACTUALLY active — `enabled` NEVER derives from the
 *     descriptive `plugins:` array, census GAP 3 / FR-003);
 *   - an OPTIONAL `ResolvedRuntime` (boot-once enrichment: grants, degraded reasons, and
 *     code-declared provides/contributes — omitting it yields `staticOnly` descriptors that MUST
 *     NOT drive enable/disable exclusion, FR-030).
 *
 * Both the CLI and the platform call THIS — there is no second copy (FR-025, NFR-006). The
 * synchronous twin ({@link describeProjectPluginsSync}) serves the dashboard's synchronous
 * request path over the same pure assembly.
 */

import {
  Selection,
  discoverPlugins,
  discoverPluginsSync,
  pluginNameDiscriminators,
  SELECTION_LAYERS,
  type SelectionLayer,
} from '@ever-zero/kernel';
import type {
  DiscoveredPluginView,
  InstalledPlugin,
  PluginGrant,
  ResolvedRuntimeView,
  SelectionView,
} from './types.js';
import { classifyCategory, classifyKind } from './classify.js';
import { normalizeNeeds } from './needs.js';
import { secretDescriptorsFor } from './secrets.js';
import { selectionKeyFor } from './selection-layers.js';
import { pluginsListOf, pluginOptionsOf, type EverYmlDoc } from './ever-yml.js';

/** Options for {@link describeProjectPlugins} (the contract's `DescribeOptions`). */
export interface DescribeOptions {
  /** project root containing `node_modules` (passed straight to `discoverPlugins({ root })`). */
  readonly root: string;
  /** the normalized selection surface (from the host's ever.yml parse). */
  readonly selection: SelectionView;
  /** the boot result, when available — enriches provides/contributes, grant, degraded (FR-030). */
  readonly resolved?: ResolvedRuntimeView;
  /** inject the discovered set (tests / a host that already discovered). NEVER `load()`ed. */
  readonly discovered?: readonly DiscoveredPluginView[];
  /** plugin names whose `plugins.<name>.options` block exists (drives the `unvalidated` flag). */
  readonly optionsConfigured?: readonly string[];
  /** override the selection-layer registry (tests); defaults to the kernel `SELECTION_LAYERS`. */
  readonly layers?: readonly SelectionLayer[];
}

/** Normalize the two observed `degraded` carriers (kernel `string[]` / contract map) to a reason. */
function degradedReasonFor(resolved: ResolvedRuntimeView | undefined, name: string): string | undefined {
  const degraded = resolved?.degraded;
  if (degraded === undefined) return undefined;
  if (Array.isArray(degraded)) {
    return degraded.includes(name) ? 'contained at boot (see kernel diagnostics)' : undefined;
  }
  return (degraded as ReadonlyMap<string, string>).get?.(name);
}

/** Normalize the kernel `ResourceGrant` / contract grant view into the descriptor's grant. */
function grantFor(resolved: ResolvedRuntimeView | undefined, name: string): PluginGrant | undefined {
  const grant = resolved?.grants?.get?.(name);
  if (grant === undefined) return undefined;
  return {
    net: [...grant.net],
    fs: [...grant.fs],
    secrets: grant.secrets.map((s) => (typeof s === 'string' ? s : s.name)),
  };
}

/** Whether `selection` names this plugin as the winner of `layer` (discriminator matching). */
function isSelectedWinner(selection: SelectionView, layer: string, pluginName: string): boolean {
  const chosen = selection.selectedFor(layer);
  if (chosen === undefined) return false;
  return pluginNameDiscriminators(pluginName).includes(chosen);
}

/** The PURE per-plugin assembly both the async and sync paths share (one implementation). */
function assembleDescriptor(
  d: DiscoveredPluginView,
  selection: SelectionView,
  resolved: ResolvedRuntimeView | undefined,
  layers: readonly SelectionLayer[],
  optionsConfigured: ReadonlySet<string>,
  soleProviderForLayer: (layer: string, name: string) => boolean,
): InstalledPlugin {
  const manifest = d.manifest;
  const category = classifyCategory(manifest);
  const kind = classifyKind(manifest);
  const selectionKey = selectionKeyFor(manifest, layers);
  const needs = normalizeNeeds(manifest);
  const secretDescriptors = secretDescriptorsFor(manifest);
  const staticOnly = resolved === undefined;

  // Manifest-first provides/contributes; resolution-enriched when a boot result is supplied
  // (census GAP 3): an enabled provider whose layer ref actually BOUND gains that ref id.
  const provides = [...(manifest.provides ?? [])];
  const contributes = [...(manifest.contributes ?? [])];

  // `enabled` derives from the SELECTION surface — never from `plugins:` (FR-003, invariant I2).
  let enabled = false;
  const selectedForLayers: string[] = [];
  if (kind === 'provider' && selectionKey !== undefined) {
    if (isSelectedWinner(selection, selectionKey, d.name)) {
      enabled = true;
    } else if (
      selection.selectedFor(selectionKey) === undefined &&
      resolved !== undefined &&
      soleProviderForLayer(selectionKey, d.name) &&
      layerRefBound(resolved, layers, selectionKey)
    ) {
      // The kernel's unselected-ref path: the SOLE provider of an unselected layer binds. Only a
      // resolution-enriched census can assert this honestly (staticOnly never guesses a winner).
      enabled = true;
    }
    if (enabled) selectedForLayers.push(selectionKey);
  } else if (kind === 'extension') {
    enabled = selection.isExtensionEnabledForPlugin(d.name);
    if (enabled) selectedForLayers.push('extensions');
  }

  if (enabled && resolved !== undefined && kind === 'provider' && selectionKey !== undefined) {
    const layer = layers.find((l) => l.key === selectionKey);
    if (layer?.refId !== undefined && !provides.includes(layer.refId)) {
      const bound = resolved.registry?.boundIds?.() ?? [];
      if (bound.includes(layer.refId)) provides.push(layer.refId);
    }
  }

  const degraded = degradedReasonFor(resolved, d.name);
  const grant = grantFor(resolved, d.name);
  const unvalidated = optionsConfigured.has(d.name) && manifest.configSchema === undefined;

  return {
    name: d.name,
    manifest,
    category,
    kind,
    enabled,
    selectedForLayers,
    ...(selectionKey !== undefined ? { selectionKey } : {}),
    provides,
    contributes,
    needs,
    ...(grant !== undefined ? { grant } : {}),
    ...(manifest.configSchema !== undefined ? { configSchema: manifest.configSchema } : {}),
    ...(degraded !== undefined ? { degraded } : {}),
    secretDescriptors,
    staticOnly,
    ...(unvalidated ? { unvalidated: true } : {}),
  };
}

/** Whether an unselected provider layer's ref actually bound at boot. */
function layerRefBound(
  resolved: ResolvedRuntimeView,
  layers: readonly SelectionLayer[],
  layerKey: string,
): boolean {
  const refId = layers.find((l) => l.key === layerKey)?.refId;
  if (refId === undefined) return false;
  const bound = resolved.registry?.boundIds?.() ?? [];
  return bound.includes(refId);
}

/** Assemble the full descriptor list from an already-discovered set (the shared pure core). */
export function describeDiscoveredPlugins(
  discovered: readonly DiscoveredPluginView[],
  options: Omit<DescribeOptions, 'root' | 'discovered'>,
): InstalledPlugin[] {
  const layers = options.layers ?? SELECTION_LAYERS;
  const optionsConfigured = new Set(options.optionsConfigured ?? []);
  // Sole-provider detection for the kernel's unselected-ref path: count discovered plugins whose
  // resolved selection key names the same layer.
  const byLayer = new Map<string, string[]>();
  for (const d of discovered) {
    if (classifyKind(d.manifest) !== 'provider') continue;
    const key = selectionKeyFor(d.manifest, layers);
    if (key === undefined) continue;
    const list = byLayer.get(key) ?? [];
    list.push(d.name);
    byLayer.set(key, list);
  }
  const soleProviderForLayer = (layer: string, name: string): boolean => {
    const list = byLayer.get(layer) ?? [];
    return list.length === 1 && list[0] === name;
  };
  return discovered.map((d) =>
    assembleDescriptor(d, options.selection, options.resolved, layers, optionsConfigured, soleProviderForLayer),
  );
}

/**
 * THE shared enumerator (FR-001, FR-025). Discovers under `root` when no `discovered` set is
 * injected; NEVER calls a plugin's `load()` (§73.2, invariant I1).
 */
export async function describeProjectPlugins(options: DescribeOptions): Promise<InstalledPlugin[]> {
  const discovered = options.discovered ?? (await discoverPlugins({ root: options.root }));
  return describeDiscoveredPlugins(discovered, options);
}

/** Synchronous twin over `discoverPluginsSync` (the dashboard's synchronous request path). */
export function describeProjectPluginsSync(options: DescribeOptions): InstalledPlugin[] {
  const discovered = options.discovered ?? discoverPluginsSync({ root: options.root });
  return describeDiscoveredPlugins(discovered, options);
}

// ---------------------------------------------------------------------------
// Selection from a parsed ever.yml doc — the ONE host-side reader (FR-003).
// ---------------------------------------------------------------------------

/**
 * Build the kernel `Selection` view from a parsed ever.yml doc: the `providers:` map, the
 * recognized TOP-LEVEL layer keys (`git: github`, `deploy: node`, `runtime: eve`, … — string
 * values only; `deploy.target` block form accepted), the `secrets.provider:` backend selection
 * (051), the `extensions:` opt-in list, and the by-name `env:` reference map. The descriptive
 * `plugins:` array is deliberately NOT consulted (FR-003).
 */
export function selectionFromDoc(
  doc: EverYmlDoc,
  layers: readonly SelectionLayer[] = SELECTION_LAYERS,
): Selection {
  const providers: Record<string, string> = {};
  const rawProviders = doc.providers;
  if (rawProviders !== null && typeof rawProviders === 'object' && !Array.isArray(rawProviders)) {
    for (const [layer, token] of Object.entries(rawProviders as Record<string, unknown>)) {
      if (typeof token === 'string' && token.length > 0) providers[layer] = token;
    }
  }
  for (const layer of layers) {
    if (layer.kind !== 'provider' || layer.key in providers) continue;
    const value = doc[layer.key];
    if (typeof value === 'string' && value.length > 0) {
      providers[layer.key] = value;
    } else if (
      layer.key === 'deploy' &&
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      typeof (value as { target?: unknown }).target === 'string'
    ) {
      providers[layer.key] = (value as { target: string }).target;
    } else if (
      // 054: the `sandbox:` object form — `sandbox: { provider: agentos, config: …, tokenName: … }`
      // (the managed-mode selection shape; the token is BY NAME, never read here). The bare-string
      // form (`sandbox: agentos`) already flowed through the generic string branch above.
      layer.key === 'sandbox' &&
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      typeof (value as { provider?: unknown }).provider === 'string'
    ) {
      providers[layer.key] = (value as { provider: string }).provider;
    }
  }
  // The 051 `secrets.provider:` backend selection (a selection token, not a secret reference).
  const secretsBlock = doc.secrets;
  if (
    !('secrets' in providers) &&
    secretsBlock !== null &&
    typeof secretsBlock === 'object' &&
    !Array.isArray(secretsBlock) &&
    typeof (secretsBlock as { provider?: unknown }).provider === 'string'
  ) {
    providers['secrets'] = (secretsBlock as { provider: string }).provider;
  }
  const extensions = Array.isArray(doc.extensions)
    ? (doc.extensions as unknown[]).filter((e): e is string => typeof e === 'string')
    : [];
  const secrets = doc.env !== null && typeof doc.env === 'object' ? { ...doc.env } : undefined;
  return new Selection({
    providers,
    extensions,
    ...(secrets !== undefined ? { secrets } : {}),
  });
}

/** The plugin names carrying a `plugins.<name>.options` block (drives `unvalidated`). */
export function optionsConfiguredIn(doc: EverYmlDoc): string[] {
  return pluginsListOf(doc).filter((name) => pluginOptionsOf(doc, name) !== undefined);
}
