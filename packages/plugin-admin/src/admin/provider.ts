/**
 * createLocalPluginAdmin — the CREDS-FREE local-filesystem `PluginAdminProvider`
 * (053-plugin-management FR-005..FR-009, FR-014/FR-015, FR-023/FR-028; §70.4; NFR-001/NFR-002).
 *
 * The default impl bound behind `PluginAdminProviderRef`: it reads/writes the project's
 * `ever.yml` through the ONE shared pure helper set (`setDeep`/`withoutKey`/`withPluginOptions` —
 * no second YAML writer, invariant I10) and enumerates through the ONE shared
 * `describeProjectPlugins` (no second census). ZERO cloud credentials; a fresh project lists `[]`
 * honestly — never a "not provisioned" error (FR-028).
 *
 * Write semantics (§32):
 *   - `enable` on a PROVIDER writes the plugin's selection-layer key so exactly ONE provider wins
 *     — replacing (and reporting) any prior winner (FR-005, invariant I3);
 *   - `enable` on an EXTENSION adds the plugin's discriminating token to `extensions:`, leaving
 *     other enabled extensions intact (FR-006);
 *   - `disable` removes activation from the SELECTION surface only — the package stays in
 *     `node_modules` and the `plugins:` installed-list is untouched (deactivate ≠ uninstall,
 *     FR-014, invariant I4);
 *   - `configure` validates against `configSchema` BEFORE writing the canonical
 *     `plugins.<name>.options` block; invalid options throw a typed error and NOTHING persists
 *     (FR-007/FR-008, invariant I5); a secret-shaped VALUE is refused — bind by NAME (NFR-002).
 *
 * Every write returns a `RestartRequirement` (`reboot: true` always) — no hot-toggle (§75.3).
 */

import {
  discoverPlugins,
  discoverPluginsSync,
  loadConfigSchema,
  pluginNameDiscriminators,
  validateOptions,
  SELECTION_LAYERS,
  type DiscoveredPlugin,
  type SelectionLayer,
} from '@ever-zero/kernel';
import {
  PluginAdminError,
  type AdminWriteResult,
  type EnableSelection,
  type InstalledPlugin,
  type PluginAdminProvider,
  type ResolvedRuntimeView,
} from '../types.js';
import {
  looksLikeSecretValue,
  readEverYml,
  readEverYmlSync,
  withoutKey,
  withPluginOptions,
  writeEverYml,
  setDeep,
  type EverYmlDoc,
} from '../ever-yml.js';
import {
  describeDiscoveredPlugins,
  describeProjectPluginsSync,
  optionsConfiguredIn,
  selectionFromDoc,
} from '../describe.js';
import { restartRequirement } from './restart.js';

/** Options for {@link createLocalPluginAdmin}. */
export interface LocalPluginAdminOptions {
  /** the project root (contains `ever.yml` + `node_modules`). */
  readonly root: string;
  /**
   * the boot result, when the host booted once (FR-030 — the toggle path supplies a
   * `ResolvedRuntime` so code-declaring plugins stay selectable). Optional: the census stays
   * valid (staticOnly) without it.
   */
  readonly resolved?: ResolvedRuntimeView;
  /** override the selection-layer registry (tests). */
  readonly layers?: readonly SelectionLayer[];
}

/** The local provider type — `PluginAdminProvider` + the dashboard's sync snapshot seam. */
export interface LocalPluginAdmin extends PluginAdminProvider {
  /**
   * SYNCHRONOUS census over the same shared assembly (the Domains/Secrets `listSnapshot`
   * precedent) — the dashboard's synchronous request path renders REAL data through this.
   * Fail-soft: any I/O failure yields `[]` (the honest empty state, FR-026/FR-028).
   */
  listSnapshot(): InstalledPlugin[];
}

/** The provider layers `enable`/`disable` write at the TOP LEVEL (`git: github`) by default. */
function layerWriteLocation(doc: EverYmlDoc, layer: string): 'providers-map' | 'top-level' {
  const providers = doc.providers;
  if (
    providers !== null &&
    typeof providers === 'object' &&
    !Array.isArray(providers) &&
    layer in (providers as Record<string, unknown>)
  ) {
    return 'providers-map'; // keep editing where the operator already selects this layer.
  }
  return 'top-level';
}

/** The `ever.yml` value naming a plugin: its trailing dash segment (`git-github` → `github`). */
function selectionTokenFor(pluginName: string): string {
  const base = pluginName.split('/').pop() ?? pluginName;
  const stripped = base.replace(/^(ever-)?plugin-/, '');
  return stripped.split('-').pop() ?? stripped;
}

/** Read the current winner token of a layer (both authoring locations). */
function currentLayerValue(doc: EverYmlDoc, layer: string): string | undefined {
  const providers = doc.providers;
  if (providers !== null && typeof providers === 'object' && !Array.isArray(providers)) {
    const v = (providers as Record<string, unknown>)[layer];
    if (typeof v === 'string') return v;
  }
  const top = doc[layer];
  if (typeof top === 'string') return top;
  if (layer === 'deploy' && top !== null && typeof top === 'object' && !Array.isArray(top)) {
    const t = (top as { target?: unknown }).target;
    if (typeof t === 'string') return t;
  }
  return undefined;
}

/** Walk an options object rejecting any secret-shaped string VALUE (NFR-002, invariant I6). */
function assertNoSecretValues(plugin: string, value: unknown, path: Array<string | number> = []): void {
  if (typeof value === 'string') {
    if (looksLikeSecretValue(value)) {
      throw new PluginAdminError(
        'secret-value-rejected',
        plugin,
        `option ${path.join('.') || '<root>'} looks like a literal secret value — reference secrets BY NAME ` +
          '(`env:` / `0 secret set <NAME> …`) and put the NAME here instead (Principle 9).',
      );
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertNoSecretValues(plugin, v, [...path, i]));
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) assertNoSecretValues(plugin, v, [...path, k]);
  }
}

/** Construct the default LOCAL-filesystem admin provider over a project root (FR-028). */
export function createLocalPluginAdmin(options: LocalPluginAdminOptions): LocalPluginAdmin {
  const { root } = options;
  const layers = options.layers ?? SELECTION_LAYERS;

  /** One boot-independent describe over the CURRENT doc (the shared enumerator, FR-025). */
  async function describeNow(doc: EverYmlDoc): Promise<InstalledPlugin[]>;
  async function describeNow(
    doc: EverYmlDoc,
    withDiscovered: true,
  ): Promise<{ plugins: InstalledPlugin[]; discovered: DiscoveredPlugin[] }>;
  async function describeNow(
    doc: EverYmlDoc,
    withDiscovered?: true,
  ): Promise<InstalledPlugin[] | { plugins: InstalledPlugin[]; discovered: DiscoveredPlugin[] }> {
    const discovered = await discoverPlugins({ root });
    const plugins = describeDiscoveredPlugins(discovered, {
      selection: selectionFromDoc(doc, layers),
      ...(options.resolved !== undefined ? { resolved: options.resolved } : {}),
      optionsConfigured: optionsConfiguredIn(doc),
      layers,
    });
    return withDiscovered ? { plugins, discovered } : plugins;
  }

  /** Find the target descriptor by exact name, else by a unique discriminator match. */
  function findTarget(plugins: readonly InstalledPlugin[], name: string): InstalledPlugin | undefined {
    const exact = plugins.find((p) => p.name === name);
    if (exact !== undefined) return exact;
    const matches = plugins.filter((p) => pluginNameDiscriminators(p.name).includes(name));
    return matches.length === 1 ? matches[0] : undefined;
  }

  return {
    async list(): Promise<InstalledPlugin[]> {
      const doc = await readEverYml(root);
      return describeNow(doc);
    },

    listSnapshot(): InstalledPlugin[] {
      try {
        const syncDoc = readEverYmlSync(root);
        return describeProjectPluginsSync({
          root,
          selection: selectionFromDoc(syncDoc, layers),
          ...(options.resolved !== undefined ? { resolved: options.resolved } : {}),
          optionsConfigured: optionsConfiguredIn(syncDoc),
          layers,
          discovered: discoverPluginsSync({ root }),
        });
      } catch {
        return []; // the honest empty state — never a hard error (FR-026/FR-028).
      }
    },

    async enable(name: string, selection?: EnableSelection): Promise<AdminWriteResult> {
      const doc = await readEverYml(root);
      const plugins = await describeNow(doc);
      const target = findTarget(plugins, name);
      if (target === undefined) {
        throw new PluginAdminError('unknown-plugin', name, `no installed plugin matches "${name}" (run \`0 add ${name}\` first — enable ≠ install, FR-014).`);
      }
      if (target.kind === 'library' || target.kind === 'docs') {
        throw new PluginAdminError('not-selectable', target.name, `${target.name} is a ${target.kind} package — it is not user-selectable (FR-022).`);
      }

      if (target.kind === 'provider') {
        const layer = selection?.layer ?? target.selectionKey;
        if (layer === undefined) {
          throw new PluginAdminError('not-selectable', target.name, `${target.name} resolves no selection layer — pass { layer } explicitly (FR-005).`);
        }
        const prior = currentLayerValue(doc, layer);
        const token = selectionTokenFor(target.name);
        const location = layerWriteLocation(doc, layer);
        const next =
          location === 'providers-map'
            ? setDeep(doc, `providers.${layer}`, token)
            : setDeep(doc, layer, token);
        const everYml = await writeEverYml(root, next);
        const replaced =
          prior !== undefined && prior !== token
            ? (findTarget(plugins, prior)?.name ?? prior)
            : undefined;
        return {
          plugin: target.name,
          everYml,
          changed: `${layer}: ${token} (provider single-select — exactly one wins per ref, §32)${replaced !== undefined ? `; replaced ${replaced}` : ''}`,
          restart: restartRequirement({ op: 'enable', plugin: target.name, layer }),
          ...(replaced !== undefined ? { replacedWinner: replaced } : {}),
        };
      }

      // Extension: ADD the discriminating token to `extensions:` (accumulate, §32 / FR-006).
      const token = selectionTokenFor(target.name);
      const existing = Array.isArray(doc.extensions)
        ? (doc.extensions as unknown[]).filter((e): e is string => typeof e === 'string')
        : [];
      const already = existing.some((e) => pluginNameDiscriminators(target.name).includes(e));
      const next = already ? { ...doc } : { ...doc, extensions: [...existing, token] };
      const everYml = await writeEverYml(root, next);
      return {
        plugin: target.name,
        everYml,
        changed: already
          ? `extensions: already enables ${target.name} (no-op)`
          : `extensions: + ${token} (accumulating — other extensions untouched, §32)`,
        restart: restartRequirement({ op: 'enable', plugin: target.name, layer: 'extensions' }),
      };
    },

    async disable(name: string): Promise<AdminWriteResult> {
      const doc = await readEverYml(root);
      const plugins = await describeNow(doc);
      const target = findTarget(plugins, name);
      if (target === undefined) {
        throw new PluginAdminError('unknown-plugin', name, `no installed plugin matches "${name}".`);
      }
      if (target.kind === 'library' || target.kind === 'docs') {
        throw new PluginAdminError('not-selectable', target.name, `${target.name} is a ${target.kind} package — nothing to disable (FR-022).`);
      }

      // deactivate ≠ uninstall (FR-014): only the SELECTION surface is edited below — the
      // `plugins:` installed-list and node_modules are untouched by construction.
      if (target.kind === 'provider' && target.selectionKey !== undefined) {
        const layer = target.selectionKey;
        const winner = currentLayerValue(doc, layer);
        const isWinner =
          winner !== undefined && pluginNameDiscriminators(target.name).includes(winner);
        let next = doc;
        if (isWinner) {
          next = withoutKey(withoutKey(doc, layer), `providers.${layer}`);
        }
        const everYml = await writeEverYml(root, next);
        return {
          plugin: target.name,
          everYml,
          changed: isWinner
            ? `${layer}: cleared (the package stays installed — deactivate ≠ uninstall, FR-014)`
            : `${layer}: ${target.name} was not the selected winner (no-op)`,
          restart: restartRequirement({ op: 'disable', plugin: target.name, layer }),
        };
      }

      // Extension: remove every token that matches this plugin's discriminators.
      const existing = Array.isArray(doc.extensions)
        ? (doc.extensions as unknown[]).filter((e): e is string => typeof e === 'string')
        : [];
      const discriminators = pluginNameDiscriminators(target.name);
      const kept = existing.filter((e) => !discriminators.includes(e));
      const next = { ...doc, extensions: kept };
      const everYml = await writeEverYml(root, next);
      return {
        plugin: target.name,
        everYml,
        changed:
          kept.length === existing.length
            ? `extensions: ${target.name} was not explicitly enabled (no-op — with no narrowing, all contributions register by default)`
            : `extensions: - ${target.name} (other enabled extensions intact; the package stays installed, FR-014)`,
        restart: restartRequirement({ op: 'disable', plugin: target.name, layer: 'extensions' }),
      };
    },

    async configure(name: string, opts: Record<string, unknown>): Promise<AdminWriteResult> {
      const doc = await readEverYml(root);
      const { plugins, discovered } = await describeNow(doc, true);
      const target = findTarget(plugins, name);
      if (target === undefined) {
        throw new PluginAdminError('unknown-plugin', name, `no installed plugin matches "${name}".`);
      }
      // Secrets stay BY NAME — a literal secret value never lands in ever.yml (NFR-002, I6).
      assertNoSecretValues(target.name, opts);

      // Validate against the plugin's configSchema BEFORE anything persists (FR-008, I5).
      let unvalidated = true;
      const d = discovered.find((p) => p.name === target.name);
      if (d?.manifest.configSchema !== undefined && d.dir !== undefined) {
        const schema = await loadConfigSchema(d.manifest.configSchema, { baseDir: d.dir });
        if (schema !== undefined) {
          const result = await validateOptions(schema, opts);
          if (!result.ok) {
            throw new PluginAdminError(
              'invalid-options',
              target.name,
              `options failed ${d.manifest.configSchema} validation — nothing was written (FR-008).`,
              result.issues.map((i) => ({
                message: i.message,
                ...(i.path !== undefined ? { path: i.path.map((p) => (typeof p === 'symbol' ? String(p) : p)) } : {}),
              })),
            );
          }
          unvalidated = false;
        }
      }

      const next = withPluginOptions(doc, target.name, opts);
      const everYml = await writeEverYml(root, next);
      return {
        plugin: target.name,
        everYml,
        changed:
          `plugins.${target.name}.options written` +
          (unvalidated
            ? ' UNVALIDATED (the plugin ships no configSchema — the shipped accept-and-flag default)'
            : ` (validated against ${target.configSchema})`),
        restart: restartRequirement({
          op: 'configure',
          plugin: target.name,
          ...(target.selectionKey !== undefined ? { layer: target.selectionKey } : {}),
        }),
      };
    },
  };
}
