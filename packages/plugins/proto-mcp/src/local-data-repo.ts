/**
 * @ever-zero/proto-mcp — the creds-free DEFAULT {@link PlanResolver}: resolve an {@link Intent} to a
 * GROUNDED {@link ResponsePlan} by reading FACTS from a local data repo over `node:fs` (Principle 1;
 * §75.3 GROUND). This is the day-0 resolver the MCP surface uses out of the box — no model, no
 * network, no credential. The live runtime resolver (cache-first, Agent on miss) still overrides it
 * when the kernel injects one (`BuildMcpServerOptions.resolver`).
 *
 * Why fs, not a model: the MCP tool result is "the human path minus the lowering" (§65.1). A read
 * tool's plan is just the grounded records the GET would return; those records live in the data repo
 * as facts (`<collection>/<id>.{json,md,yml}` or a `<collection>.json` array). Reading them with the
 * Node fs IS the grounded resolve — every record carries the `datarepo:` provenance the
 * ProvenanceGuard asserts (FR-014), so nothing ungrounded is ever fabricated.
 *
 * The reader is deterministic and fails SAFE: an absent/empty repo yields an empty plan (the guard
 * then refuses an empty projection — never invents records), exactly as the old STUB did, but a repo
 * WITH facts now serves them for real.
 */

import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import * as path from "node:path";

import { findCollection, type DataDefinition } from "./data-definition.js";
import { parseFacts, type FactRecord } from "./facts.js";
import type { PlanResolver } from "./server.js";
import type { Intent, ResponsePlan } from "./types.js";

/** Options for {@link localDataRepoResolver} — all optional; sane creds-free defaults. */
export interface LocalDataRepoOptions {
  /**
   * The data-repo root the facts are read from. Defaults to `./data` resolved against
   * {@link LocalDataRepoOptions.cwd}. Repo-relative collection dirs/files live directly under it.
   */
  readonly root?: string;
  /** The base directory a relative {@link LocalDataRepoOptions.root} resolves against (default `process.cwd()`). */
  readonly cwd?: string;
  /**
   * The validated `DataDefinition`, when known at build time. When provided, the resolver verifies
   * the requested collection is declared before reading (FR-013 reject-unknown). Optional so the
   * resolver also works standalone (the surface already validated the collection via the schema).
   */
  readonly dataSchema?: DataDefinition;
}

/** The conventional fact-file extensions a collection record may use, in resolution order. */
const FACT_EXTENSIONS: readonly string[] = [".json", ".yml", ".yaml", ".md", ".mdx"] as const;

/** A short, stable content hash used as a deterministic `dataVersion` when git is not consulted. */
function contentDataVersion(bytes: string): string {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 12);
}

/**
 * A grounding `SourceRef` for a single data-repo record. It is a well-formed `SourceRef` payload —
 * carrying the REQUIRED string `id` `@ever-zero/core`'s `isSourceRefPayload` checks — so any consumer's
 * ProvenanceGuard (e.g. `@ever-zero/proto-rest`'s) admits it as grounding evidence. The `id` and `uri` are
 * the SAME `datarepo:<collection>/<id>` pointer the record cites, so a served `_source` traces to it
 * by either key. (Earlier this carried only `{ uri, dataVersion }`; without an `id` the REST guard's
 * `collectGroundingKeys` silently dropped every entry and refused otherwise-grounded plans — FR-014.)
 */
interface DataRepoSourceRef {
  readonly id: string;
  readonly uri: string;
  readonly dataVersion: string;
}

/** Build the canonical `datarepo:<collection>/<id>` `SourceRef` for one grounded record. */
function dataRepoSourceRef(collection: string, id: string, dataVersion: string): DataRepoSourceRef {
  const uri = `datarepo:${collection}/${id}`;
  return { id: uri, uri, dataVersion };
}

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

/**
 * Resolve the on-disk location of a collection's facts under `root`:
 *   - a directory `<root>/<collection>/`        — one record per `*.{json,yml,yaml,md,mdx}` file, or
 *   - a single file `<root>/<collection>.{ext}`  — a JSON array / YAML doc of records.
 * Returns the directory (for the per-file convention) or the file, plus which it is.
 */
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

/**
 * Read every record for `collection` from the per-file directory convention. Files are read in
 * sorted name order so the plan is deterministic (NFR-005). Each record is stamped with its `id`
 * (declared or filename stem) and a content `dataVersion`, and a `datarepo:` `SourceRef` is emitted
 * so the ProvenanceGuard can trace it (FR-014).
 */
async function readRecordsFromDir(
  collection: string,
  dir: string,
): Promise<{ records: FactRecord[]; provenance: DataRepoSourceRef[] }> {
  const entries = (await fs.readdir(dir)).filter(
    // A dot-prefixed file (`.ever.yml` folder marker, `.git*`) is config, never a fact record — exclude
    // it so the collection's folder marker never surfaces as a phantom `.ever` record/resource.
    (name) => !name.startsWith(".") && FACT_EXTENSIONS.includes(path.extname(name).toLowerCase()),
  );
  entries.sort();

  const records: FactRecord[] = [];
  const provenance: DataRepoSourceRef[] = [];
  for (const name of entries) {
    const file = path.join(dir, name);
    const text = await readTextIfPresent(file);
    if (text === undefined) continue;
    const stem = name.slice(0, name.length - path.extname(name).length);
    const ext = path.extname(name).toLowerCase();
    for (const parsed of parseFacts(text, ext)) {
      const id = recordId(parsed, stem);
      const dataVersion = contentDataVersion(`${collection}/${id}:${text}`);
      // The record cites its own identity; the provenance entry grounds that identity (FR-014).
      records.push({ ...parsed, id });
      provenance.push(dataRepoSourceRef(collection, id, dataVersion));
    }
  }
  return { records, provenance };
}

/** Read every record for `collection` from a single `<collection>.{ext}` file (array/doc form). */
async function readRecordsFromFile(
  collection: string,
  file: string,
): Promise<{ records: FactRecord[]; provenance: DataRepoSourceRef[] }> {
  const text = (await readTextIfPresent(file)) ?? "";
  const ext = path.extname(file).toLowerCase();
  const records: FactRecord[] = [];
  const provenance: DataRepoSourceRef[] = [];
  let i = 0;
  for (const parsed of parseFacts(text, ext)) {
    const id = recordId(parsed, String(i));
    const dataVersion = contentDataVersion(`${collection}/${id}:${JSON.stringify(parsed)}`);
    records.push({ ...parsed, id });
    provenance.push(dataRepoSourceRef(collection, id, dataVersion));
    i++;
  }
  return { records, provenance };
}

/** Keep only records that match EVERY supplied equality filter (string-coerced, like REST `?k=v`). */
function applyFilter(
  records: readonly FactRecord[],
  filter: Record<string, unknown> | undefined,
): FactRecord[] {
  if (filter === undefined) return records.slice();
  const pairs = Object.entries(filter);
  return records.filter((rec) =>
    pairs.every(([k, v]) => {
      const actual = rec[k];
      // Equality is value-or-string-coerced so `?remote=true` matches a boolean `true` fact.
      return actual === v || String(actual) === String(v);
    }),
  );
}

/**
 * Build the creds-free DEFAULT {@link PlanResolver} that reads grounded records from a local data
 * repo over `node:fs`. Bound ONCE at build time (the request path never re-resolves the root, §75.3).
 *
 * Resolution per {@link Intent}:
 *   - `{ collection }`            -> every record in the collection,
 *   - `{ collection, filter }`    -> the records matching the equality filter (FR-010),
 *   - `{ collection, id }`        -> the single record with that id (or none).
 *
 * The returned plan is GROUNDED: each served record cites its own `id`, and the plan's `provenance`
 * carries the matching `datarepo:<collection>/<id>` `SourceRef`, so the ProvenanceGuard projects it
 * (FR-014). An absent repo / unknown collection yields an empty plan — fail-safe, never fabricated.
 */
export function localDataRepoResolver(opts: LocalDataRepoOptions = {}): PlanResolver {
  const cwd = opts.cwd ?? process.cwd();
  const root = path.isAbsolute(opts.root ?? "")
    ? (opts.root as string)
    : path.resolve(cwd, opts.root ?? "data");
  const schema = opts.dataSchema;

  return {
    async resolve(intent: Intent): Promise<ResponsePlan> {
      // Reject a collection the definition does not describe (FR-013), when a schema is bound.
      if (schema && findCollection(schema, intent.collection) === undefined) {
        return { meta: { intent: JSON.stringify(intent) } };
      }
      const located = await locateCollection(root, intent.collection);
      if (located === undefined) {
        // No facts on disk for this collection — empty (the guard refuses it; nothing invented).
        return { meta: { intent: JSON.stringify(intent) } };
      }

      const { records, provenance } =
        located.kind === "dir"
          ? await readRecordsFromDir(intent.collection, located.dir)
          : await readRecordsFromFile(intent.collection, located.file);

      // A single-record fetch narrows to the cited id; a list applies the equality filter (FR-010).
      let selected = records;
      let selectedProvenance = provenance;
      if (intent.id !== undefined) {
        const idx = records.findIndex((r) => r.id === intent.id);
        selected = idx === -1 ? [] : [records[idx]!];
        selectedProvenance = idx === -1 ? [] : [provenance[idx]!];
      } else {
        const keep = new Set<string>();
        const filtered = applyFilter(records, intent.filter);
        for (const r of filtered) if (typeof r.id === "string") keep.add(r.id);
        selected = filtered;
        selectedProvenance = provenance.filter((p) => {
          const tail = p.uri.split("/").pop();
          return tail !== undefined && keep.has(tail);
        });
      }

      return {
        catalogId: intent.collection,
        meta: { intent: JSON.stringify(intent) },
        records: selected,
        provenance: selectedProvenance,
      };
    },
  };
}
