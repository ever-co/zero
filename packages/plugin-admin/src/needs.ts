/**
 * normalizeNeeds — the ONE canonical read of a plugin's least-privilege `needs` declaration
 * (053-plugin-management FR-012/FR-021; §33; census GAP 2).
 *
 * The corpus authors ≥3 shapes: `net` vs `network`, `fs` vs `filesystem` (both `string[]` and
 * `{path,mode}[]`), the non-standard `storage`, and per-leg extra blocks (`publish`). A host MUST
 * display/grant from the {@link CanonicalNeeds} this returns — never from the raw block — so the
 * reconciliation lives in exactly one place. PURE + deterministic; the raw block rides alongside
 * for audit (never for display).
 */

import type { EverManifest, FsScope, ResourceNeeds } from '@ever-zero/kernel';
import type { CanonicalLegNeeds, CanonicalNeeds } from './types.js';

/** The needs keys that are NOT per-leg blocks. */
const KNOWN_NEED_KEYS = new Set(['net', 'network', 'secrets', 'fs', 'filesystem', 'storage']);

/** Dedupe + drop empties, preserving first-seen order (deterministic, invariant I10). */
function mergeHosts(...lists: Array<readonly string[] | undefined>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    for (const host of list ?? []) {
      if (typeof host !== 'string' || host.trim().length === 0 || seen.has(host)) continue;
      seen.add(host);
      out.push(host);
    }
  }
  return out;
}

/** Normalize fs entries to object form: a string becomes `{ path, mode: 'rw' }` (the broadest
 * declared intent); an object entry's absent mode is filled `'rw'` for the same reason. */
function mergeFs(...lists: Array<ReadonlyArray<string | FsScope> | undefined>): Required<FsScope>[] {
  const out: Required<FsScope>[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    for (const entry of list ?? []) {
      const scope: Required<FsScope> =
        typeof entry === 'string'
          ? { path: entry, mode: 'rw' }
          : { path: entry.path, mode: entry.mode ?? 'rw' };
      if (scope.path.trim().length === 0) continue;
      const key = `${scope.path} ${scope.mode}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(scope);
    }
  }
  return out;
}

/** Secret NAMES only — never values (§33, NFR-002). */
function secretNames(list: readonly string[] | undefined): string[] {
  return mergeHosts(list);
}

/** Normalize one per-leg block (e.g. `publish`) into its canonical slice (FR-021). */
function normalizeLeg(raw: Record<string, unknown>): CanonicalLegNeeds {
  const strings = (v: unknown): string[] | undefined =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined;
  const fsEntries = (v: unknown): Array<string | FsScope> | undefined =>
    Array.isArray(v)
      ? v.filter(
          (x): x is string | FsScope =>
            typeof x === 'string' ||
            (x !== null && typeof x === 'object' && typeof (x as FsScope).path === 'string'),
        )
      : undefined;
  return {
    network: mergeHosts(strings(raw.net), strings(raw.network)),
    filesystem: mergeFs(fsEntries(raw.fs), fsEntries(raw.filesystem)),
    secrets: secretNames(strings(raw.secrets)),
  };
}

/**
 * Normalize a manifest's raw `needs` into one {@link CanonicalNeeds}. Accepts EVERY observed
 * corpus shape (invariant I6). A manifest with no `needs` yields the empty canonical read.
 */
export function normalizeNeeds(manifest: Pick<EverManifest, 'needs'>): CanonicalNeeds {
  const raw: ResourceNeeds = manifest.needs ?? {};
  const legs: Record<string, CanonicalLegNeeds> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (KNOWN_NEED_KEYS.has(key)) continue;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      legs[key] = normalizeLeg(value as Record<string, unknown>);
    }
  }
  return {
    network: mergeHosts(raw.net, raw.network),
    filesystem: mergeFs(raw.fs, raw.filesystem),
    secrets: secretNames(raw.secrets),
    ...(typeof raw.storage === 'string' ? { storage: raw.storage } : {}),
    legs,
    raw,
  };
}
