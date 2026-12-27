/**
 * Read a plugin's `ever` manifest from package.json WITHOUT executing the plugin
 * (FR-012; §73.2, D6).
 *
 * The manifest is pure data: the model can reason about a capability — and
 * validate its `needs` against the environment — BEFORE install. We parse only
 * the JSON; the plugin module is never imported here.
 *
 * 053-plugin-management widening (ALL ADDITIVE — every pre-053 manifest stays valid, NFR-011):
 *   - `ResourceNeeds` now PRESERVES the raw alias/extra shapes the plugin corpus actually authors
 *     (`network` beside `net`, `filesystem` beside `fs`, object `{path,mode}` filesystem scopes,
 *     the non-standard `storage`, and per-leg extra blocks such as `publish`) so a census can
 *     normalize them in ONE place (053 FR-012/FR-021) — the canonical `net`/`secrets`/`fs` reads
 *     are unchanged for every existing consumer;
 *   - `EverManifest` gains the OPTIONAL enrichment fields `category` / `kind` / `selectionKey` /
 *     `secretDescriptors` (053 FR-016/FR-019/FR-022); absence degrades to inference downstream.
 */

import { readFile } from 'node:fs/promises';
import type { SecretDescriptor } from '../grants/secrets.js';

/** A filesystem scope in object form (e.g. `{ path: ".ever/output", mode: "ro" }`; 053 FR-012). */
export interface FsScope {
  path: string;
  /** read-only / read-write; absent ⇒ treat as read-write (the broadest declared intent). */
  mode?: 'ro' | 'rw';
}

/**
 * Least-privilege resource declaration (contracts/kernel-api.ts §25-29).
 *
 * The canonical keys are `net`/`secrets`/`fs`; the census found the corpus ALSO authors the
 * aliases `network`/`filesystem` (both string and `{path,mode}` forms), the non-standard
 * `storage`, and per-leg extra blocks (e.g. `publish`) — all preserved verbatim here so a host
 * reads them through ONE canonical normalization (053 FR-012/FR-021), never ad-hoc.
 */
export interface ResourceNeeds {
  net?: string[];
  /** secret NAMES only — never values (FR-015). */
  secrets?: string[];
  fs?: Array<string | FsScope>;
  /** the observed `network` alias of `net` (053 census GAP 2) — preserved, merged into grants. */
  network?: string[];
  /** the observed `filesystem` alias of `fs` (053 census GAP 2) — preserved, merged into grants. */
  filesystem?: Array<string | FsScope>;
  /** the non-standard `storage` backend hint — preserved verbatim (053 FR-012). */
  storage?: string;
  /** per-leg extra needs blocks (e.g. `publish`) — preserved verbatim (053 FR-021). */
  [leg: string]: unknown;
}

/** The selectability/affordance discriminator a manifest may declare (053 FR-016/FR-022). */
export type ManifestPluginKind = 'provider' | 'extension' | 'library' | 'docs';

/** The manifest kind values {@link validateManifest} accepts (053 FR-022). */
export const MANIFEST_PLUGIN_KINDS: readonly ManifestPluginKind[] = [
  'provider',
  'extension',
  'library',
  'docs',
];

/** The `ever` field of a plugin's package.json (parsed without loading the plugin). */
export interface EverManifest {
  name: string;
  provides?: string[];
  contributes?: string[];
  needs?: ResourceNeeds;
  /** path to a Standard-Schema of the plugin's options (§73.2). */
  configSchema?: string;
  /** OPTIONAL (053 FR-016): the grouping axis a list UI groups by (e.g. `"git"`, `"deploy"`). */
  category?: string;
  /** OPTIONAL (053 FR-016/FR-022): `provider` | `extension` | `library` | `docs`. */
  kind?: ManifestPluginKind;
  /** OPTIONAL (053 FR-004/FR-016): which `ever.yml` key activates this plugin (`"git"`, …). */
  selectionKey?: string;
  /** OPTIONAL (053 FR-019): per-secret descriptors (names + label/required/group/help — no value). */
  secretDescriptors?: SecretDescriptor[];
}

/** Discovery recognizes these package-name shapes (FR-011, §31). */
const PLUGIN_NAME_RE = /^(@ever-zero\/plugin-[a-z0-9-]+|@ever-zero\/[a-z0-9-]+|ever-plugin-[a-z0-9-]+)$/;

/** Whether a package name is a recognizable Ever Zero plugin (FR-011). */
export function isPluginPackageName(name: string): boolean {
  return PLUGIN_NAME_RE.test(name);
}

/**
 * Any structurally valid npm package name: an optional `@scope/` followed by a
 * name segment, each lowercase and starting with an alphanumeric (or `~`),
 * allowing `-._~` thereafter, total length ≤ 214.
 *
 * This is DELIBERATELY more permissive than {@link isPluginPackageName}. The
 * strict `PLUGIN_NAME_RE` gate exists for DISCOVERY: when scanning
 * `node_modules` we must not mistake an unrelated package for an Ever Zero plugin, so
 * only `@ever-zero/…` / `ever-plugin-…` qualify. But plugins handed to the kernel
 * PROGRAMMATICALLY (`bootFromPlugins` / `discoveredFromPlugins` — the documented
 * test/embedding path) never went through that scan: the developer supplied the
 * object directly, so the node_modules naming CONVENTION does not apply. Such a
 * plugin only needs a usable package identifier (e.g. an example fixture named
 * `@ever-zero-example/hello-ever-fixture`, or an app-local `my-app-plugin`). Manifest
 * validation therefore accepts any valid npm name and rejects only names that
 * could never be a package at all (spaces, uppercase, empty, leading `.`/`_`).
 */
const NPM_PACKAGE_NAME_RE = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

/**
 * Whether `name` is a structurally valid plugin/package identifier — the lenient
 * gate the LOAD phase uses (see {@link validateManifest}). Accepts every name a
 * developer could publish to npm; rejects only malformed ones. Distinct from the
 * discovery-only {@link isPluginPackageName}.
 */
export function isValidPluginName(name: string): boolean {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 214 &&
    NPM_PACKAGE_NAME_RE.test(name)
  );
}

/** Keep only the string entries of an unknown array (drops non-strings defensively). */
function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((x): x is string => typeof x === 'string');
}

/**
 * Parse a `package.json` text blob into a `EverManifest`. Returns `undefined`
 * when the package has no `ever` field (it is not an Ever Zero plugin manifest).
 * Throws an Error on malformed JSON — annotated so discovery can attribute the
 * offending file — so a single bad package never silently disappears.
 */
export function parseManifest(packageJsonText: string): EverManifest | undefined {
  let pkg: Record<string, unknown>;
  try {
    pkg = JSON.parse(packageJsonText) as Record<string, unknown>;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`Malformed package.json: ${detail}`, { cause: err });
  }
  const name = typeof pkg.name === 'string' ? pkg.name : undefined;
  const ever = pkg.ever;
  if (name === undefined || typeof ever !== 'object' || ever === null) {
    return undefined;
  }
  const c = ever as Record<string, unknown>;
  const manifest: EverManifest = { name };
  const provides = stringArray(c.provides);
  if (provides !== undefined) manifest.provides = provides;
  const contributes = stringArray(c.contributes);
  if (contributes !== undefined) manifest.contributes = contributes;
  if (typeof c.configSchema === 'string') manifest.configSchema = c.configSchema;
  if (typeof c.needs === 'object' && c.needs !== null) {
    manifest.needs = normalizeNeeds(c.needs as Record<string, unknown>);
  }
  // --- 053 additive enrichment fields (optional; absence degrades to inference downstream) ---
  if (typeof c.category === 'string' && c.category.length > 0) manifest.category = c.category;
  // The kind is kept when it is any string so validateManifest can FLAG an unknown value (053
  // FR-022) instead of the parse silently erasing the author's intent.
  if (typeof c.kind === 'string' && c.kind.length > 0) {
    manifest.kind = c.kind as ManifestPluginKind;
  }
  if (typeof c.selectionKey === 'string' && c.selectionKey.length > 0) {
    manifest.selectionKey = c.selectionKey;
  }
  const descriptors = secretDescriptorArray(c.secretDescriptors);
  if (descriptors !== undefined) manifest.secretDescriptors = descriptors;
  return manifest;
}

/** The needs keys the parser types explicitly; every OTHER object-valued key is a per-leg block. */
const KNOWN_NEED_KEYS = new Set(['net', 'network', 'secrets', 'fs', 'filesystem', 'storage']);

function normalizeNeeds(raw: Record<string, unknown>): ResourceNeeds {
  const needs: ResourceNeeds = {};
  const net = stringArray(raw.net);
  if (net !== undefined) needs.net = net;
  const network = stringArray(raw.network);
  if (network !== undefined) needs.network = network;
  const secrets = stringArray(raw.secrets);
  if (secrets !== undefined) needs.secrets = secrets;
  const fs = fsEntryArray(raw.fs);
  if (fs !== undefined) needs.fs = fs;
  const filesystem = fsEntryArray(raw.filesystem);
  if (filesystem !== undefined) needs.filesystem = filesystem;
  if (typeof raw.storage === 'string') needs.storage = raw.storage;
  // Per-leg extra blocks (e.g. `publish`) ride verbatim so a host can show that a secret/host is
  // required only on an opt-in leg (053 FR-021). Only plain-object values qualify as a leg.
  for (const [key, value] of Object.entries(raw)) {
    if (KNOWN_NEED_KEYS.has(key)) continue;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      needs[key] = value;
    }
  }
  return needs;
}

/** Keep string entries AND well-formed `{path, mode?}` scopes of an fs-needs array (053 FR-012). */
function fsEntryArray(value: unknown): Array<string | FsScope> | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: Array<string | FsScope> = [];
  for (const entry of value) {
    if (typeof entry === 'string') {
      out.push(entry);
      continue;
    }
    if (entry !== null && typeof entry === 'object' && typeof (entry as FsScope).path === 'string') {
      const mode = (entry as FsScope).mode;
      out.push(mode === 'ro' || mode === 'rw' ? { path: (entry as FsScope).path, mode } : { path: (entry as FsScope).path });
    }
  }
  return out;
}

/** Keep well-formed `{ name, label?, required?, group?, help?, optional? }` descriptors (053 FR-019). */
function secretDescriptorArray(value: unknown): SecretDescriptor[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: SecretDescriptor[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== 'object') continue;
    const d = entry as Record<string, unknown>;
    if (typeof d.name !== 'string' || d.name.length === 0) continue;
    out.push({
      name: d.name,
      ...(typeof d.label === 'string' ? { label: d.label } : {}),
      ...(typeof d.required === 'boolean' ? { required: d.required } : {}),
      ...(typeof d.group === 'string' ? { group: d.group } : {}),
      ...(typeof d.help === 'string' ? { help: d.help } : {}),
      ...(typeof d.optional === 'boolean' ? { optional: d.optional } : {}),
    });
  }
  return out;
}

/** Read + parse a manifest from a package.json on disk (no plugin execution). */
export async function readManifest(packageJsonPath: string): Promise<EverManifest | undefined> {
  const text = await readFile(packageJsonPath, 'utf8');
  return parseManifest(text);
}

/**
 * Validate a manifest's structural invariants (FR-015): the package name is a
 * structurally valid plugin/package identifier ({@link isValidPluginName} —
 * lenient, see its note on why this is NOT the strict discovery gate), secret
 * entries are NAMES (no `env:`/`=`/value markers, FR-015), and net hosts are
 * non-empty (FR-014). Returns the list of violations (empty = valid).
 *
 * This is the STRUCTURAL check the kernel runs in its load phase
 * (`KernelImpl.boot`): a plugin whose manifest violates these invariants is
 * contained + degraded, never loaded. The complementary VALUE check — validating
 * a plugin's options against the Standard Schema referenced by
 * `manifest.configSchema` — is done by the kernel via `loadConfigSchema` +
 * `validateOptions` (discovery/schema.ts), which needs the plugin's resolved
 * options and on-disk base directory, both available only at boot.
 */
export function validateManifest(manifest: EverManifest): string[] {
  const errors: string[] = [];
  if (!isValidPluginName(manifest.name)) {
    errors.push(`name "${manifest.name}" is not a valid plugin/package name (FR-011/FR-021).`);
  }
  for (const secret of manifest.needs?.secrets ?? []) {
    if (secret.includes(':') || secret.includes('=')) {
      errors.push(`needs.secrets entry "${secret}" looks like a value; secrets are NAMES only (FR-015).`);
    } else if (secret.trim().length === 0) {
      errors.push(`needs.secrets contains an empty secret name; entries must be non-empty NAMES (FR-015).`);
    }
  }
  for (const host of manifest.needs?.net ?? []) {
    if (host.trim().length === 0) {
      errors.push(`needs.net contains an empty host; entries must be non-empty hostnames (FR-014).`);
    }
  }
  // The `network` alias is validated with the SAME rule as `net` (053 FR-012 — one canonical read).
  for (const host of manifest.needs?.network ?? []) {
    if (host.trim().length === 0) {
      errors.push(`needs.network contains an empty host; entries must be non-empty hostnames (FR-014).`);
    }
  }
  // --- 053 enrichment fields: ACCEPTED (never required), flagged only when malformed (NFR-011) ---
  if (manifest.kind !== undefined && !MANIFEST_PLUGIN_KINDS.includes(manifest.kind)) {
    errors.push(
      `kind "${String(manifest.kind)}" is not one of ${MANIFEST_PLUGIN_KINDS.join('|')} (053 FR-022).`,
    );
  }
  for (const descriptor of manifest.secretDescriptors ?? []) {
    if (descriptor.name.includes(':') || descriptor.name.includes('=')) {
      errors.push(
        `secretDescriptors entry "${descriptor.name}" looks like a value; descriptors carry NAMES only (053 FR-019, FR-015).`,
      );
    }
  }
  return errors;
}
