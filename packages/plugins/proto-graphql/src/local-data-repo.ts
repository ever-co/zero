/**
 * @ever-zero/proto-graphql — the creds-free DEFAULT {@link CollectionReader}: return GROUNDED rows for a
 * collection by reading FACTS from a local data repo over `node:fs` (Principle 1; §75.3 GROUND).
 *
 * This is the day-0 reader the GraphQL resolvers read through out of the box — no model, no network,
 * no credential. The live runtime grounded reader (cache-first) still overrides it whenever the host
 * supplies one (`BuildOptions.reader`). It never invents facts: an absent/empty repo yields no rows
 * (exactly like {@link emptyGroundedReader}), but a repo WITH facts now serves them for real (FR-014).
 *
 * Rows are read from the SAME data-repo convention every Ever Zero surface agrees on:
 *   - a directory `<root>/<collection>/` with one record per `*.{json,yml,yaml,md,mdx}` file, or
 *   - a single file `<root>/<collection>.{ext}` holding a JSON array / multi-doc YAML.
 * The optional `filter` is applied as REST-style equality (the SAME intent `?team=` resolves to —
 * FR-010), so `{ jobs(team:"robotics") }` returns only the matching grounded rows.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";

import { parseFacts, type FactRecord } from "./facts.js";
import type { CollectionReader } from "./schema-to-pothos.js";

/** Options for {@link localDataRepoReader} — all optional; sane creds-free defaults. */
export interface LocalDataRepoOptions {
  /** The data-repo root facts are read from. Defaults to `./data` resolved against `cwd`. */
  readonly root?: string;
  /** The base directory a relative {@link LocalDataRepoOptions.root} resolves against (default `process.cwd()`). */
  readonly cwd?: string;
}

/** The conventional fact-file extensions a collection record may use, in resolution order. */
const FACT_EXTENSIONS: readonly string[] = [".json", ".yml", ".yaml", ".md", ".mdx"] as const;

/** Does the path point at an existing directory? Never throws — returns false on any fs error. */
async function isDir(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

/** Read a UTF-8 file, returning `undefined` (never throwing) if it does not exist / is unreadable. */
async function readTextIfPresent(p: string): Promise<string | undefined> {
  try {
    return await fs.readFile(p, "utf8");
  } catch {
    return undefined;
  }
}

/** Resolve the on-disk location of a collection's facts under `root` (dir-of-files, or single file). */
async function locateCollection(
  root: string,
  collection: string,
): Promise<{ kind: "dir"; dir: string } | { kind: "file"; file: string } | undefined> {
  const dir = path.join(root, collection);
  if (await isDir(dir)) return { kind: "dir", dir };
  for (const ext of FACT_EXTENSIONS) {
    const file = path.join(root, `${collection}${ext}`);
    if ((await readTextIfPresent(file)) !== undefined) return { kind: "file", file };
  }
  return undefined;
}

/** The record id a fact file declares, or its filename stem when the body omits one. */
function recordId(record: FactRecord, stem: string): string {
  const declared = record.id ?? record._id ?? record.slug;
  return typeof declared === "string" && declared.length > 0 ? declared : stem;
}

/** Read every record for `collection` (sorted file order for determinism, NFR-005). */
async function readAllRecords(
  root: string,
  collection: string,
): Promise<FactRecord[]> {
  const located = await locateCollection(root, collection);
  if (located === undefined) return [];

  if (located.kind === "file") {
    // `locateCollection` only returns `kind:"file"` after it already confirmed the file is readable
    // (it calls `readTextIfPresent(file) !== undefined`). The `?? ""` is a TOCTOU-defensive fallback
    // for the file vanishing between locate and read — not triggerable in a deterministic test.
    /* v8 ignore next */
    const text = (await readTextIfPresent(located.file)) ?? "";
    const ext = path.extname(located.file).toLowerCase();
    return parseFacts(text, ext).map((rec, i) => ({ ...rec, id: recordId(rec, String(i)) }));
  }

  const names = (await fs.readdir(located.dir))
    .filter((name) => FACT_EXTENSIONS.includes(path.extname(name).toLowerCase()))
    .sort();
  const rows: FactRecord[] = [];
  for (const name of names) {
    const text = await readTextIfPresent(path.join(located.dir, name));
    if (text === undefined) continue;
    const stem = name.slice(0, name.length - path.extname(name).length);
    const ext = path.extname(name).toLowerCase();
    for (const rec of parseFacts(text, ext)) {
      rows.push({ ...rec, id: recordId(rec, stem) });
    }
  }
  return rows;
}

/** Keep only rows matching EVERY supplied equality filter (string-coerced, like REST `?k=v`). */
function applyFilter(
  rows: readonly FactRecord[],
  filter: Record<string, unknown> | undefined,
): FactRecord[] {
  if (filter === undefined) return rows.slice();
  const pairs = Object.entries(filter);
  return rows.filter((rec) =>
    pairs.every(([k, v]) => {
      const actual = rec[k];
      return actual === v || String(actual) === String(v);
    }),
  );
}

/**
 * Build the creds-free DEFAULT {@link CollectionReader} that reads grounded rows from a local data
 * repo over `node:fs`. Bound ONCE at build time; the request path never re-resolves the root (§75.3).
 *
 * `read(collection, filter)` returns the grounded rows for the collection, narrowed by the equality
 * `filter` (FR-010). An absent repo / unknown collection returns `[]` — fail-safe, never fabricated.
 */
export function localDataRepoReader(opts: LocalDataRepoOptions = {}): CollectionReader {
  const cwd = opts.cwd ?? process.cwd();
  const root = path.isAbsolute(opts.root ?? "")
    ? (opts.root as string)
    : path.resolve(cwd, opts.root ?? "data");

  return {
    async read(
      collection: string,
      filter?: Record<string, unknown>,
    ): Promise<ReadonlyArray<Record<string, unknown>>> {
      const rows = await readAllRecords(root, collection);
      return applyFilter(rows, filter);
    },
  };
}
