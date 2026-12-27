/**
 * Shared test helpers for the layout-recognition recognizer suite (036-agent-layout-recognition;
 * native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/fs-reader-fake.ts
 *
 * The recognizer (`LayoutResolver.detect`) is the seam UNDER BUILD; we do NOT mock it. What we DO
 * supply is a scripted, OFFLINE, deterministic `LayoutFsReader` — the read-only fs seam the
 * recognizer CONSUMES (research Decision 1/8: IO-free core + injected reader). Two shapes:
 *
 *   1. `realFsReader(absRoot)` — a `node:fs`-backed READ-ONLY reader rooted at an on-disk fixture.
 *      It exposes ONLY read operations (the `LayoutFsReader` interface has no write/rename/delete),
 *      so by construction the recognizer cannot mutate the tree through it. Used by the recognizer
 *      tests + the non-destructive before/after hash test (T011) over the real fixture dirs.
 *
 *   2. `recordingFsReader(seed)` — a fully in-memory reader seeded from a path->content map, which
 *      also RECORDS every read and FAILS LOUDLY if any write-like access is ever attempted (there
 *      is no such method to call, but the recorder is the auditable witness T011/T022 assert on).
 *
 * PURE / offline / creds-free: no network, no live model, no secrets — only `node:fs` reads of the
 * vendored fixtures under `packages/core/test/fixtures/layout/`.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix, sep } from "node:path";
import { fileURLToPath } from "node:url";

import type { LayoutFsReader, LayoutFsStat } from "../../src/onramp/layout/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));

/** Absolute path to a fixture repo under `packages/core/test/fixtures/layout/<name>`. */
export function fixtureRoot(name: string): string {
  return join(HERE, "..", "fixtures", "layout", name);
}

/** Join a repo-root-relative POSIX path onto an absolute root, normalizing separators. */
function resolveUnder(absRoot: string, p: string): string {
  // The recognizer hands either an absolute path or a repo-root-relative POSIX path.
  if (p === absRoot || p.startsWith(absRoot + sep) || p.startsWith(absRoot + "/")) return p;
  const rel = p.replace(/^\.\//, "").split(posix.sep).join(sep);
  return join(absRoot, rel);
}

/**
 * A `node:fs`-backed READ-ONLY {@link LayoutFsReader} rooted at `absRoot`. Read-only by
 * construction: the interface exposes no write/rename/delete, so the recognizer physically cannot
 * mutate the fixture through it.
 */
export function realFsReader(absRoot: string): LayoutFsReader {
  return {
    async exists(p: string): Promise<boolean> {
      return existsSync(resolveUnder(absRoot, p));
    },
    async stat(p: string): Promise<LayoutFsStat | undefined> {
      const full = resolveUnder(absRoot, p);
      if (!existsSync(full)) return undefined;
      const s = statSync(full);
      return { isFile: s.isFile(), isDirectory: s.isDirectory() };
    },
    async readDir(p: string): Promise<readonly string[]> {
      const full = resolveUnder(absRoot, p);
      if (!existsSync(full)) return [];
      return readdirSync(full).sort();
    },
    async readFile(p: string): Promise<string> {
      return readFileSync(resolveUnder(absRoot, p), "utf8");
    },
  };
}

/** A reader that records every path it is asked to read (the auditable witness for T011/T022). */
export interface RecordingFsReader extends LayoutFsReader {
  /** Every path the recognizer touched, in call order (read-only by construction). */
  readonly reads: readonly string[];
  /** Sentinel — non-empty only if a write-like op is ever wired in (must always stay empty). */
  readonly writes: readonly string[];
}

/**
 * A fully in-memory READ-ONLY reader seeded from a `path -> content` map (POSIX paths, repo-root-
 * relative). Directories are inferred from the seeded file paths. Records reads; the `writes`
 * witness must remain empty for the lifetime of any recognition (T011/T022 read-as-data invariant).
 */
export function recordingFsReader(seed: Readonly<Record<string, string>>): RecordingFsReader {
  const files = new Map<string, string>();
  const dirs = new Set<string>([""]);
  for (const [raw, content] of Object.entries(seed)) {
    const key = raw.replace(/^\.\//, "").replace(/\/+$/, "");
    files.set(key, content);
    const parts = key.split("/");
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
  }
  const reads: string[] = [];
  const writes: string[] = [];
  const norm = (p: string): string => p.replace(/^\.\//, "").replace(/\/+$/, "");
  return {
    reads,
    writes,
    async exists(p: string): Promise<boolean> {
      const k = norm(p);
      reads.push(p);
      return files.has(k) || dirs.has(k);
    },
    async stat(p: string): Promise<LayoutFsStat | undefined> {
      const k = norm(p);
      reads.push(p);
      if (files.has(k)) return { isFile: true, isDirectory: false };
      if (dirs.has(k)) return { isFile: false, isDirectory: true };
      return undefined;
    },
    async readDir(p: string): Promise<readonly string[]> {
      const k = norm(p);
      reads.push(p);
      const prefix = k === "" ? "" : k + "/";
      const out = new Set<string>();
      for (const f of files.keys()) {
        if (k === "" ? !f.includes("/") : f.startsWith(prefix)) {
          const rest = f.slice(prefix.length).split("/")[0];
          if (rest) out.add(rest);
        }
      }
      for (const d of dirs) {
        if (d === "" || d === k) continue;
        if (k === "" ? !d.includes("/") : d.startsWith(prefix)) {
          const rest = d.slice(prefix.length).split("/")[0];
          if (rest) out.add(rest);
        }
      }
      return [...out].sort();
    },
    async readFile(p: string): Promise<string> {
      const k = norm(p);
      reads.push(p);
      const c = files.get(k);
      if (c === undefined) throw new Error(`recordingFsReader: no such file ${p}`);
      return c;
    },
  };
}
