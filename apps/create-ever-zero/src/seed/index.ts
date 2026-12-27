/**
 * create-ever-zero — seed resolution (FR-005/FR-006/FR-007, D9; §41A, §71.1).
 *
 * A `SeedSource` becomes a set of create-only content files that ground the first render:
 *   - "docs"   → copy the named folder's docs into the repo so the site is grounded in them (FR-005).
 *   - "prompt" → record the user's intent as a fact the agent grounds in (FR-006).
 *   - "blank"  → no seed content; still a valid committed repo (FR-007).
 *
 * Seed output is FACTS ONLY — never application code (Principle 1, FR-004).
 */

import { readdir, readFile, lstat } from "node:fs/promises";
import { extname, join, posix } from "node:path";
import type { SeedSource } from "../onramp/contract.js";
import type { PlannedFile } from "../templates/dotever.js";

/** Document extensions a docs-seed copies in. Anything else is ignored (no code into the repo). */
export const DOC_EXTS: ReadonlySet<string> = new Set([
  ".md",
  ".mdx",
  ".markdown",
  ".txt",
  ".json",
  ".yml",
  ".yaml",
  ".pdf",
  ".csv",
]);

/** Directories never copied from a docs seed (VCS/build/dependency cruft). */
const SEED_IGNORED_DIRS: ReadonlySet<string> = new Set([
  ".git",
  ".ever",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".astro",
  ".turbo",
]);

/** Guard against pathological/cyclic trees — far deeper than any real docs folder. */
const MAX_WALK_DEPTH = 32;

/** Optional tuning for the docs seed. Defaults reproduce the documented behavior. */
export interface CollectDocsOptions {
  /** Repo-relative subdirectory the docs are copied under (defaults to `"docs"`). */
  repoSubdir?: string;
  /** Maximum recursion depth (defaults to {@link MAX_WALK_DEPTH}). */
  maxDepth?: number;
}

/**
 * Recursively collect doc files under `folder`, returning planned files rooted at `repoSubdir`.
 * Uses `lstat` (never follows symlinks) and skips VCS/build dirs so a symlink cycle or a stray
 * `node_modules` inside the docs folder can never be walked or copied.
 */
async function collectDocs(folder: string, opts: CollectDocsOptions = {}): Promise<PlannedFile[]> {
  const repoSubdir = opts.repoSubdir ?? "docs";
  const maxDepth = opts.maxDepth ?? MAX_WALK_DEPTH;
  const out: PlannedFile[] = [];

  async function walk(dir: string, relParts: string[]): Promise<void> {
    if (relParts.length > maxDepth) return;
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      return;
    }
    for (const name of entries) {
      const full = join(dir, name);
      let isDir = false;
      try {
        // lstat (not stat): a symlink reports as a symlink, not its target, so cycles can't recurse.
        isDir = (await lstat(full)).isDirectory();
      } catch {
        continue;
      }
      if (isDir) {
        if (SEED_IGNORED_DIRS.has(name)) continue;
        await walk(full, [...relParts, name]);
      } else if (DOC_EXTS.has(extname(name).toLowerCase())) {
        const contents = await readFile(full, "utf8").catch(() => null);
        if (contents === null) continue;
        const path = posix.join(repoSubdir, ...relParts, name);
        out.push({ path, contents });
      }
    }
  }

  await walk(folder, []);
  return out;
}

/** A prompt seed becomes a single grounding fact file the agent reads (FR-006). */
function planPromptSeed(intent: string | undefined): PlannedFile[] {
  const body = [
    "# About",
    "",
    intent && intent.trim().length > 0
      ? intent.trim()
      : "_(Describe the business here — this is the intent Ever Zero grounds the first render in.)_",
    "",
  ].join("\n");
  return [{ path: posix.join("about", "index.md"), contents: body }];
}

/**
 * Resolve a `SeedSource` into the create-only content files it grounds the repo in.
 * Pure aside from reading the user-named docs folder (for the "docs" seed).
 */
export async function resolveSeed(seed: SeedSource): Promise<PlannedFile[]> {
  switch (seed.kind) {
    case "docs":
      return collectDocs(seed.folder);
    case "prompt":
      return planPromptSeed(seed.intent);
    case "blank":
      return [];
  }
}
