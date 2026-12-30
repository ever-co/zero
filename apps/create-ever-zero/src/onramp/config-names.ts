/**
 * create-ever-zero — config-name resolution rules (§13.1, FR-020/FR-021, D5/D6).
 *
 * Accepted config names are fixed; at the repo ROOT only `ever.yml` is valid (a bare `.ever`
 * *file* would collide with the `.ever/` directory). If two accepted names appear in one folder,
 * resolution FAILS FAST rather than guessing which to use.
 *
 * M2 (resolved by SPLIT): the PURE contract — the accepted-name constants and the two typed
 * failures (`DuplicateConfigError` / `RootConfigCollisionError`) — now lives in `@ever-zero/core/onramp`
 * and is re-exported below, so the names + `instanceof` checks stay byte-identical (plan D10). The
 * IO-bound resolver `resolveFolderConfig` (it READS a directory listing) stays HERE: `@ever-zero/core`
 * is IO-free by design, so the filesystem-reading engine belongs in this app, not in core.
 */

import { readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  ACCEPTED_CONFIG_NAMES,
  ROOT_CONFIG_NAME,
  DuplicateConfigError,
  RootConfigCollisionError,
} from "@ever-zero/core/onramp";

export {
  ACCEPTED_CONFIG_NAMES,
  ROOT_CONFIG_NAME,
  DuplicateConfigError,
  RootConfigCollisionError,
};

/** A bare `.ever` *file* may only appear inside subfolders, never at the repo root (FR-020). */
const ROOT_DISALLOWED_FILE_NAMES = new Set<string>([".ever"]);

const ACCEPTED = new Set<string>(ACCEPTED_CONFIG_NAMES);

/**
 * Resolve the single config file in a folder.
 *
 * @returns the absolute path to the one accepted config, or `null` if the folder has none.
 * @throws {DuplicateConfigError}      if two accepted names coexist (FR-021).
 * @throws {RootConfigCollisionError}  if `isRoot` and a colliding bare `.ever` file is present (FR-020).
 */
export async function resolveFolderConfig(
  folder: string,
  opts: { isRoot?: boolean } = {},
): Promise<string | null> {
  let entries: string[];
  try {
    entries = await readdir(folder);
  } catch {
    return null;
  }
  return configFromEntries(folder, entries, opts);
}

/** Use the same listing for marker selection and content inference (FR-021/022). */
export function configFromEntries(
  folder: string,
  entries: readonly string[],
  opts: { isRoot?: boolean } = {},
): string | null {
  // Sort so a DuplicateConfigError lists names deterministically regardless of OS readdir order.
  const found = entries.filter((name) => ACCEPTED.has(name)).sort();

  // Root collision (FR-020) is checked BEFORE the duplicate check so the more specific, actionable
  // error wins when a disallowed root file is among several accepted names.
  if (opts.isRoot) {
    for (const name of found) {
      if (ROOT_DISALLOWED_FILE_NAMES.has(name)) {
        throw new RootConfigCollisionError(name);
      }
    }
  }

  if (found.length === 0) return null;
  if (found.length > 1) throw new DuplicateConfigError(folder, found);

  // Exactly one — `found[0]` is defined here (noUncheckedIndexedAccess-safe via the length guard).
  const [only] = found;
  /* v8 ignore next -- the `: null` arm is unreachable: the two length guards above prove `found` has
     exactly one element, so `only` is always a truthy string here. The ternary exists only to satisfy
     `noUncheckedIndexedAccess` (which types `found[0]` as `string | undefined`); the null arm is a type
     guard, not a runtime path. */
  return only ? join(folder, only) : null;
}
