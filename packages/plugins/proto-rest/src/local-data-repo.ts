/**
 * @ever-zero/proto-rest — the creds-free DEFAULT {@link RestPipeline}: resolve a normalized {@link Intent}
 * to a GROUNDED plan by reading FACTS from a local data repo over `node:fs`, then project that plan
 * to the REST audience (`agent-json`) — no model, no network, no credential (Principle 1; §75.3
 * GROUND; FR-010/FR-011/FR-014).
 *
 * This is the day-0 pipeline the REST surface uses out of the box, the SAME creds-free fs default the
 * sibling surfaces already ship (proto-mcp's `localDataRepoResolver`, proto-graphql's
 * `localDataRepoReader`, llms-txt's `localDataRepoContentSource`). REST used to require a host/runtime
 * to inject a `pipeline` and otherwise 503'd; this purely-additive default lets the registered REST
 * surface serve REAL grounded JSON from `./data` out of the box, degrading to an empty plan
 * (fail-closed — the provenance guard then refuses an empty projection, never inventing data) when no
 * repo is present. The runtime-injected cache-first pipeline still overrides it whenever supplied
 * (`BuildRestOptions.pipeline`), so this is a better DEFAULT — no behavior is removed.
 *
 * Why fs, not a model: a REST list/read is "the human GET minus the lowering" (§42 p. 106). The plan
 * for `GET /api/jobs?team=robotics` is just the grounded records the GET would return; those records
 * live in the data repo as facts (`<collection>/<id>.{json,yml,md}` or a `<collection>.{ext}` array).
 * Reading them with the Node fs IS the grounded resolve — every served record cites its own source
 * via `_source`, and the plan's `provenance` carries the matching `datarepo:<collection>/<id>`
 * `SourceRef`, so {@link defaultProvenanceGuard.assertGrounded} admits the projection (FR-014).
 *
 * The reader is deterministic (files read in sorted name order, NFR-005) and shares the data-repo
 * convention + the tiny dependency-free FACTS parser with the sibling surfaces, so the SAME on-disk
 * facts ground every protocol the same way.
 */

import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import * as path from "node:path";

import { parseFacts, type FactRecord } from "./facts.js";
import {
  type Intent,
  type Projection,
  type ProjectionEngine,
  type RestAudience,
} from "./projection.js";
import type { RestPipeline } from "./contribution.js";

/** Options for {@link localDataRepoPipeline} — all optional; sane creds-free defaults. */
export interface LocalDataRepoOptions {
  /** The data-repo root facts are read from. Defaults to `./data` resolved against `cwd`. */
  readonly root?: string;
  /** The base directory a relative {@link LocalDataRepoOptions.root} resolves against (default `process.cwd()`). */
  readonly cwd?: string;
}

/**
 * A grounded plan the fs reader produces and the projection lowers. Structurally compatible with the
 * shared render IR's `provenance: SourceRef[]` the {@link defaultProvenanceGuard} narrows the plan to
 * (design §E.1) — `provenance[i].id`/`.uri` is the `datarepo:<collection>/<id>` key each served
 * record cites via `_source`. Kept local + minimal so this plugin depends on the seam, not a concrete
 * engine (FR-011).
 */
export interface LocalDataRepoPlan {
  /** The collection this plan lists (the `Intent.collection`). */
  readonly catalogId: string;
  /** A short, stable content hash over the served records (a deterministic data-version, NFR-005). */
  readonly dataVersion: string;
  /** The grounded records, each stamped with its `id` and a `_source` provenance pointer (FR-014). */
  readonly records: ReadonlyArray<Record<string, unknown>>;
  /** The grounding pointers each served record traces back to (design §E.1, §15.2; FR-014). */
  readonly provenance: ReadonlyArray<{ readonly id: string; readonly uri: string }>;
}

/** The conventional fact-file extensions a collection record may use, in resolution order. */
const FACT_EXTENSIONS: readonly string[] = [".json", ".yml", ".yaml", ".md", ".mdx"] as const;

/** A short, stable content hash used as a deterministic `dataVersion` (no git consulted). */
function contentDataVersion(bytes: string): string {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 12);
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

/** One read record carrying its grounded identity + the source it traces to (FR-014). */
interface ReadRecord {
  readonly record: Record<string, unknown>;
  readonly id: string;
  readonly uri: string;
  readonly dataVersion: string;
}

/** Read every record for `collection` from the per-file directory convention (sorted, NFR-005). */
async function readRecordsFromDir(collection: string, dir: string): Promise<ReadRecord[]> {
  const entries = (await fs.readdir(dir))
    // A dot-prefixed file (`.ever.yml` folder marker, `.git*`, an `item schema:` dotfile) is config,
    // NEVER a fact record — exclude it so the collection's folder marker stops appearing as a phantom
    // `.ever` record in `/api/<collection>` (mirrors the route-scan exclusions in ops/plan).
    .filter((name) => !name.startsWith(".") && FACT_EXTENSIONS.includes(path.extname(name).toLowerCase()))
    .sort();
  const out: ReadRecord[] = [];
  for (const name of entries) {
    const file = path.join(dir, name);
    const text = await readTextIfPresent(file);
    if (text === undefined) continue;
    const stem = name.slice(0, name.length - path.extname(name).length);
    const ext = path.extname(name).toLowerCase();
    for (const parsed of parseFacts(text, ext)) {
      const id = recordId(parsed, stem);
      out.push({
        record: { ...parsed, id },
        id,
        uri: `datarepo:${collection}/${id}`,
        dataVersion: contentDataVersion(`${collection}/${id}:${text}`),
      });
    }
  }
  return out;
}

/** Read every record for `collection` from a single `<collection>.{ext}` file (array/doc form). */
async function readRecordsFromFile(collection: string, file: string): Promise<ReadRecord[]> {
  // `readRecordsFromFile` is only reached after `locateCollection` already confirmed the file is
  // readable, so the `?? ""` is a TOCTOU-defensive fallback (file vanishing between locate and read)
  // not triggerable in a deterministic test.
  /* v8 ignore next */
  const text = (await readTextIfPresent(file)) ?? "";
  const ext = path.extname(file).toLowerCase();
  const out: ReadRecord[] = [];
  let i = 0;
  for (const parsed of parseFacts(text, ext)) {
    const id = recordId(parsed, String(i));
    out.push({
      record: { ...parsed, id },
      id,
      uri: `datarepo:${collection}/${id}`,
      dataVersion: contentDataVersion(`${collection}/${id}:${JSON.stringify(parsed)}`),
    });
    i++;
  }
  return out;
}

/** Keep only records matching EVERY supplied equality filter (string-coerced, like REST `?k=v`). */
function applyFilter(
  records: readonly ReadRecord[],
  filters: Record<string, string> | undefined,
): ReadRecord[] {
  if (filters === undefined) return records.slice();
  const pairs = Object.entries(filters);
  return records.filter(({ record }) =>
    pairs.every(([k, v]) => {
      const actual = record[k];
      // Equality is value-or-string-coerced so `?remote=true` matches a boolean `true` fact (FR-010).
      return actual === v || String(actual) === String(v);
    }),
  );
}

/**
 * The default {@link ProjectionEngine} the fs pipeline lowers through: serialize the grounded plan's
 * records to `agent-json`, stamping each with a `_source` pointer to the `SourceRef` that grounds it
 * so {@link defaultProvenanceGuard.assertGrounded} traces it (FR-011, FR-014). Deterministic and pure
 * (NFR-005): the same plan always yields the same body. Re-usable as the REST projection seam — it is
 * the SAME `RenderEngine.project(plan, audience)` shape the runtime supplies, never a mock.
 */
export const localDataRepoProjection: ProjectionEngine = {
  project(plan: unknown, audience: RestAudience): Projection {
    const records = (plan as LocalDataRepoPlan | undefined)?.records ?? [];
    // Each served record cites the `datarepo:<collection>/<id>` source it came from (its own id),
    // exactly what the guard checks against the plan's `provenance` (FR-014).
    const body = JSON.stringify(
      records.map((rec) => ({ ...rec, _source: `datarepo:${(plan as LocalDataRepoPlan).catalogId}/${String(rec.id)}` })),
    );
    return { audience, contentType: "application/json", body };
  },
};

/**
 * Build the creds-free DEFAULT {@link RestPipeline} that reads grounded records from a local data
 * repo over `node:fs` and projects them to `agent-json`. Bound ONCE (the request path never
 * re-resolves the root, §75.3).
 *
 * `resolve(intent)` returns the grounded plan for the normalized intent:
 *   - `{ collection }`            -> every record in the collection,
 *   - `{ collection, filters }`   -> the records matching the equality filter (FR-010).
 *
 * The returned plan is GROUNDED: each served record cites its own `id`, and the plan's `provenance`
 * carries the matching `datarepo:<collection>/<id>` `SourceRef`, so {@link defaultProvenanceGuard}
 * admits the projection (FR-014). An absent repo / unknown collection yields an empty plan — the
 * guard then refuses the empty projection (503-free fail-closed), never fabricating records.
 *
 * The `render` seam defaults to {@link localDataRepoProjection}; a host may swap ONLY the projection
 * while keeping this fs resolver (the field is additive and optional).
 */
export function localDataRepoPipeline(
  opts: LocalDataRepoOptions = {},
  render: ProjectionEngine = localDataRepoProjection,
): RestPipeline {
  const cwd = opts.cwd ?? process.cwd();
  const root = path.isAbsolute(opts.root ?? "")
    ? (opts.root as string)
    : path.resolve(cwd, opts.root ?? "data");

  return {
    async resolve(intent: Intent): Promise<LocalDataRepoPlan> {
      const located = await locateCollection(root, intent.collection);
      if (located === undefined) {
        // No facts on disk for this collection — empty plan (the guard refuses an empty projection;
        // nothing is invented). FR-014 fail-closed.
        return { catalogId: intent.collection, dataVersion: "", records: [], provenance: [] };
      }

      const read =
        located.kind === "dir"
          ? await readRecordsFromDir(intent.collection, located.dir)
          : await readRecordsFromFile(intent.collection, located.file);

      const selected = applyFilter(read, intent.filters);
      return {
        catalogId: intent.collection,
        dataVersion: contentDataVersion(selected.map((r) => `${r.id}:${r.dataVersion}`).join("|")),
        records: selected.map((r) => r.record),
        provenance: selected.map((r) => ({ id: r.uri, uri: r.uri })),
      };
    },
    render,
  };
}
