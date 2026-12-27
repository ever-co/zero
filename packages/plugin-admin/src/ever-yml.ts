/**
 * ever-yml — the ONE shared, pure, host-agnostic set of `ever.yml` read/edit helpers
 * (053-plugin-management FR-015, NFR-001, NFR-006; §70.4; Constitution Principles 1 & 9).
 *
 * EXTRACTED from `apps/cli/src/ever-yml.ts` ("reusable, pure functions a
 * SaaS server action should call") so the CLI, the plugin-admin write API, and the platform all
 * edit `ever.yml` through the SAME implementation — no second YAML writer/validator exists
 * (invariant I10). The CLI's module now DELEGATES here; behavior is byte-identical for every
 * existing caller.
 *
 * 053 additions (additive):
 *   - the `plugins:` key now supports BOTH shapes — the historical ARRAY of installed names and
 *     the MAP form `plugins: { <name>: { options: … } }` that carries the GENERIC per-plugin
 *     options block (FR-007; the canonical `plugins.<name>.options` location). `pluginsListOf` is
 *     the ONE reader; `withPlugin`/`withoutPlugin` handle both shapes;
 *   - `withPluginOptions` writes the canonical options block (converting an array `plugins:` to
 *     the map form deterministically, names preserved);
 *   - `withoutKey` removes a dot-path (the disable-a-provider-layer edit);
 *   - `readEverYmlSync` for synchronous hosts (the dashboard's request path).
 *
 * Secrets are referenced BY NAME, never stored as values here (Principle 9): `withSecretRef`
 * keeps its high-entropy-literal guard, exported as `looksLikeSecretValue` so the admin surface
 * can refuse a secret-shaped option value (NFR-002).
 */

import { promises as fs, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

/** The map-form value of one `plugins:` entry (the canonical options carrier, FR-007). */
export interface PluginEntry {
  /** the GENERIC options block bridged into `pluginOptions[<name>]` (FR-009). */
  options?: Record<string, unknown>;
  [key: string]: unknown;
}

/** The `plugins:` key — the historical installed-name array OR the options-carrying map. */
export type PluginsField = string[] | Record<string, PluginEntry | null>;

/** The declarative ever.yml shape (open record — plugins extend it; we type the parts we touch). */
export interface EverYmlDoc {
  [key: string]: unknown;
  /** installed plugins: the historical name array, or the map form carrying per-plugin options. */
  plugins?: PluginsField;
  /** secret REFERENCES by name (never values) — the env store holds the value (Principle 9). */
  env?: Record<string, string>;
}

/** Read ever.yml, or `{}` if absent. Never throws on a missing file. */
export async function readEverYml(cwd: string): Promise<EverYmlDoc> {
  const p = path.join(cwd, 'ever.yml');
  try {
    const raw = await fs.readFile(p, 'utf8');
    const parsed = parseYaml(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as EverYmlDoc) : {};
  } catch {
    return {};
  }
}

/** Synchronous twin of {@link readEverYml} (the dashboard's synchronous request path). */
export function readEverYmlSync(cwd: string): EverYmlDoc {
  const p = path.join(cwd, 'ever.yml');
  try {
    const parsed = parseYaml(readFileSync(p, 'utf8')) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as EverYmlDoc) : {};
  } catch {
    return {};
  }
}

/** Write ever.yml as a deterministic, reviewable YAML diff. Returns the serialized text. */
export async function writeEverYml(cwd: string, doc: EverYmlDoc): Promise<string> {
  const p = path.join(cwd, 'ever.yml');
  const text = stringifyYaml(doc);
  await fs.writeFile(p, text, 'utf8');
  return text;
}

/** Serialize a doc exactly as {@link writeEverYml} would (the reviewable-diff preview). */
export function serializeEverYml(doc: EverYmlDoc): string {
  return stringifyYaml(doc);
}

/** Whether the `plugins:` field is the map (options-carrying) form. */
export function isPluginsMap(
  plugins: PluginsField | undefined,
): plugins is Record<string, PluginEntry | null> {
  return plugins !== undefined && typeof plugins === 'object' && !Array.isArray(plugins);
}

/**
 * The ONE reader of the installed-plugins list (FR-003: `plugins:` is "what is installed", never
 * "what is active"). Handles both field shapes; absent ⇒ `[]`.
 */
export function pluginsListOf(doc: EverYmlDoc): string[] {
  const plugins = doc.plugins;
  if (Array.isArray(plugins)) return plugins.filter((p): p is string => typeof p === 'string');
  if (isPluginsMap(plugins)) return Object.keys(plugins);
  return [];
}

/** Read one plugin's GENERIC options block (`plugins.<name>.options`), or `undefined`. */
export function pluginOptionsOf(doc: EverYmlDoc, name: string): Record<string, unknown> | undefined {
  const plugins = doc.plugins;
  if (!isPluginsMap(plugins)) return undefined;
  const entry = plugins[name];
  if (entry === null || entry === undefined || typeof entry !== 'object') return undefined;
  const options = entry.options;
  return options !== null && typeof options === 'object' && !Array.isArray(options)
    ? (options as Record<string, unknown>)
    : undefined;
}

/** Append a plugin to `plugins:` idempotently (both shapes). Returns the updated doc. */
export function withPlugin<T extends EverYmlDoc>(doc: T, name: string): T {
  const plugins = doc.plugins;
  if (isPluginsMap(plugins)) {
    if (name in plugins) return { ...doc };
    return { ...doc, plugins: { ...plugins, [name]: null } };
  }
  const set = new Set(Array.isArray(plugins) ? plugins : []);
  set.add(name);
  return { ...doc, plugins: [...set].sort() };
}

/** Remove a plugin from `plugins:` (both shapes). Returns the updated doc. */
export function withoutPlugin<T extends EverYmlDoc>(doc: T, name: string): T {
  const plugins = doc.plugins;
  if (isPluginsMap(plugins)) {
    const { [name]: _removed, ...rest } = plugins;
    return { ...doc, plugins: rest };
  }
  return { ...doc, plugins: (Array.isArray(plugins) ? plugins : []).filter((p) => p !== name) };
}

/**
 * Write one plugin's GENERIC options block to the canonical `plugins.<name>.options` location
 * (FR-007, NFR-001 — a reviewable data diff). An array-form `plugins:` is converted to the map
 * form DETERMINISTICALLY (original order preserved; existing names keep a bare `null` entry), so
 * the installed list survives byte-for-byte as map keys. The input doc is never mutated.
 */
export function withPluginOptions<T extends EverYmlDoc>(
  doc: T,
  name: string,
  options: Record<string, unknown>,
): T {
  const plugins = doc.plugins;
  let map: Record<string, PluginEntry | null>;
  if (isPluginsMap(plugins)) {
    map = { ...plugins };
  } else {
    map = {};
    for (const entry of Array.isArray(plugins) ? plugins : []) map[entry] = null;
  }
  const existing = map[name];
  const entry: PluginEntry =
    existing !== null && existing !== undefined && typeof existing === 'object'
      ? { ...existing, options }
      : { options };
  map[name] = entry;
  return { ...doc, plugins: map };
}

/**
 * Set a value at a dot-path into the config, creating intermediate object blocks as needed, and
 * return a NEW doc (the input is never mutated — a reviewable data diff, Principle 1). A single
 * segment (`agent`) sets a shallow key; a nested path (`build.css.minify`) descends into/creates
 * the blocks. Numeric-looking segments are still object KEYS (ever.yml blocks are records). A
 * segment whose existing value is a non-object scalar is overwritten so the deeper path can land
 * — the last write wins, exactly like editing the YAML by hand.
 */
export function setDeep<T extends EverYmlDoc>(doc: T, dotPath: string, value: unknown): T {
  const segments = dotPath.split('.').filter((s) => s.length > 0);
  if (segments.length === 0) return { ...doc };
  if (segments.length === 1) return { ...doc, [segments[0]!]: value };

  const next: EverYmlDoc = { ...doc };
  let cursor: Record<string, unknown> = next;
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i]!;
    const existing = cursor[key];
    const child: Record<string, unknown> =
      existing !== null && typeof existing === 'object' && !Array.isArray(existing)
        ? { ...(existing as Record<string, unknown>) }
        : {};
    cursor[key] = child;
    cursor = child;
  }
  cursor[segments[segments.length - 1]!] = value;
  return next as T;
}

/**
 * Remove the key at a dot-path, returning a NEW doc (the disable-a-provider-layer edit, FR-014).
 * A missing path is a no-op (the doc is returned shallow-copied). Untouched siblings are
 * preserved — a minimal, reviewable diff.
 */
export function withoutKey<T extends EverYmlDoc>(doc: T, dotPath: string): T {
  const segments = dotPath.split('.').filter((s) => s.length > 0);
  if (segments.length === 0) return { ...doc };
  const next: EverYmlDoc = { ...doc };
  let cursor: Record<string, unknown> = next;
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i]!;
    const existing = cursor[key];
    if (existing === null || typeof existing !== 'object' || Array.isArray(existing)) {
      return next as T; // the path does not exist — nothing to remove.
    }
    const child = { ...(existing as Record<string, unknown>) };
    cursor[key] = child;
    cursor = child;
  }
  delete cursor[segments[segments.length - 1]!];
  return next as T;
}

/**
 * Reject any attempt to write a secret VALUE into ever.yml (Principle 9 / NFR-002). Only a
 * reference by name is permitted. Returns the updated `env:` map.
 */
export function withSecretRef<T extends EverYmlDoc>(doc: T, name: string, ref: string): T {
  if (looksLikeSecretValue(ref)) {
    throw new Error(
      `Refusing to store a secret value in ever.yml: env "${name}" must reference a secret by name (Principle 9).`,
    );
  }
  const env = { ...(doc.env ?? {}), [name]: ref };
  return { ...doc, env };
}

/** Heuristic guard: a reference should be a name, not a high-entropy literal (Principle 9). */
export function looksLikeSecretValue(ref: string): boolean {
  // Long, mixed-case, no-spaces blobs are likely literal secrets, not names.
  return ref.length > 40 && /[A-Za-z0-9+/_=-]{40,}/.test(ref) && !ref.includes(' ');
}
