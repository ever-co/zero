/**
 * @ever-zero/plugin-grounding-data-repo — the built-in DEFAULT {@link GroundingProvider}.
 *
 * `@ever-zero/core`'s grounding seam (`grounding/grounding-provider.ts`) promises a *built-in retriever
 * over the data repo, so grounding works with NO external backend installed* (002 FR-009; §34
 * Table 16; §75.3 GROUND) — but core ships only the interface, and no plugin shipped a concrete
 * default. This plugin is that default: a creds-free {@link GroundingProvider} whose
 * `retrieve(query, filters)` reads FACTS from a local data repo over `node:fs` (Constitution
 * Principle 1 — the repo holds facts, never code) and returns `Untrusted<>` {@link SourceRef}
 * POINTERS, never asserted/fabricated facts.
 *
 * Contract honored to the letter:
 *   - returns `SourceRef[]`, each branded {@link makeSourceRef Untrusted} (grounding data is hostile
 *     input — the runtime never trusts/executes it; NFR-007, Principle 5);
 *   - each ref carries a conventional `datarepo:<path>` URI ({@link dataRepoUri}) + the per-file
 *     content `dataVersion` that feeds the deterministic cache key (§10; §75.3 GROUND);
 *   - on NO match (unknown collection, no records, or none surviving `filters`) it resolves to a
 *     WELL-FORMED EMPTY array — NEVER a fabricated fact (002 FR-007 edge; Principle 5);
 *   - it exposes NO `embed` — a backend that cannot embed is STILL a valid `GroundingProvider`
 *     (002 FR-007 / Acceptance B3). It imports NO vector DB / retrieval engine (FR-016).
 *
 * The repo conventions it reads (the same `content/<collection>/*` shape E-F8 / `hello-ever/data`
 * use — and the `<collection>/*` shape too, so a flat repo also grounds):
 *   - `<root>/content/<collection>/<id>.{md,mdx,json}`  — per-record facts (preferred layout);
 *   - `<root>/<collection>/<id>.{md,mdx,json}`          — flat per-record facts.
 * A `query` is a collection name or a route (`/careers/staff-eng` → collection `careers`); the
 * leading path segment names the collection to ground. Markdown records carry YAML frontmatter +
 * a body (the grounding snippet); JSON records are read as a flat field bag (the snippet is omitted).
 *
 * Runtime deps are exactly `@ever-zero/core` + `@ever-zero/plugin` — no third-party retrieval library.
 * Constitution Principles 1, 4, 5.
 */

import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import * as path from 'node:path';

import { definePlugin, type EverPlugin } from '@ever-zero/plugin';
import {
  GroundingProviderRef,
  dataRepoUri,
  normalizeRepoPath,
  makeSourceRef,
  type GroundingProvider,
  type Json,
  type PluginContext,
  type SourceRef,
} from '@ever-zero/core';

/* ------------------------------------------------------------------ options + small fs helpers */

/** Options for {@link localDataRepoGrounding} — all optional; sane creds-free defaults. */
export interface LocalDataRepoGroundingOptions {
  /** The data-repo root facts are read from. Defaults to `./data` resolved against {@link cwd}. */
  readonly root?: string;
  /** The base directory a relative {@link root} resolves against (default `process.cwd()`). */
  readonly cwd?: string;
  /**
   * Length of the grounding `snippet` excerpt taken from a Markdown record body. The full body is
   * never asserted as a fact — the snippet is provenance, the URI is the pointer. Default 280.
   */
  readonly snippetChars?: number;
}

/** Record/fact file extensions a data-repo collection item may use. */
const RECORD_EXTENSIONS: readonly string[] = ['.md', '.mdx', '.json'] as const;

/** Default grounding-snippet length (chars) lifted from a Markdown record body. */
const DEFAULT_SNIPPET_CHARS = 280;

async function readTextIfPresent(p: string): Promise<string | undefined> {
  try {
    return await fs.readFile(p, 'utf8');
  } catch {
    return undefined;
  }
}

async function listDir(p: string): Promise<string[]> {
  try {
    return (await fs.readdir(p)).slice().sort();
    /* v8 ignore start -- the only caller guards with isDir(p) first (index.ts ~L252), so readdir here
       can only throw on a TOCTOU race (dir removed between stat and readdir) or a permission revocation
       — neither reproducible in a creds-free deterministic test runtime. */
  } catch {
    return [];
  }
  /* v8 ignore stop */
}

async function isDir(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ query → collection + filters */

/**
 * Resolve the data-repo COLLECTION a `query` grounds. A query is either a bare collection name
 * (`jobs`) or a route (`/careers/staff-eng`); the FIRST path segment names the collection. Empty /
 * whitespace-only queries resolve to no collection (→ an empty grounding result, never a guess).
 */
export function collectionFromQuery(query: string): string | undefined {
  const segments = String(query)
    .split(/[/\\]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return segments[0];
}

/** Read a `filters?: Json` payload as a flat `{ field: scalar }` bag (the only shape we match on). */
function asFilterBag(filters?: Json): Record<string, string | number | boolean | null> {
  if (filters === null || typeof filters !== 'object' || Array.isArray(filters)) return {};
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(filters)) {
    if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[k] = v;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ tiny, dependency-free FACTS parse */

/** A parsed record: its filterable scalar fields + an optional body excerpt (the grounding snippet). */
interface ParsedRecord {
  readonly fields: Record<string, string | number | boolean | null>;
  readonly snippet?: string;
}

/** Coerce a bare YAML/JSON scalar token to its JS value (string fallback — never evaluated). */
function parseScalar(token: string): string | number | boolean | null {
  const t = token.trim();
  if (t.length === 0) return '';
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'null' || t === '~') return null;
  if (/^-?\d+$/.test(t)) return Number.parseInt(t, 10);
  if (/^-?\d*\.\d+$/.test(t)) return Number.parseFloat(t);
  return t;
}

/**
 * Parse the flat `key: value` scalar pairs out of a YAML frontmatter block (one level; the same
 * deliberately-small subset `@ever-zero/llms-txt`'s facts parser reads). Nested/sequence values are
 * skipped for filtering — facts are DATA, never instructions, and never evaluated (FR-014, §5).
 */
function parseFrontmatterScalars(text: string): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\t/g, '  ');
    if (line.trim().length === 0 || line.trim().startsWith('#')) continue;
    if (line.length - line.trimStart().length > 0) continue; // indented child of a block — skip
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim();
    const rest = line.slice(colon + 1).trim();
    if (key.length === 0 || rest.length === 0) continue; // a bare `key:` heads a block — skip for filters
    out[key] = parseScalar(rest);
  }
  return out;
}

/** Extract `{ frontmatter, body }` from a Markdown file with an optional leading `--- ... ---` block. */
function splitFrontmatter(text: string): { frontmatter: string; body: string } {
  const match = /^---\s*\n([\s\S]*?)\n---\s*(?:\n([\s\S]*))?$/.exec(text);
  if (match) return { frontmatter: match[1] ?? '', body: (match[2] ?? '').trim() };
  return { frontmatter: '', body: text.trim() };
}

/** Read a JSON record into a flat scalar field bag (non-scalar fields are ignored for filtering). */
function parseJsonRecord(text: string): Record<string, string | number | boolean | null> {
  try {
    const value: unknown = JSON.parse(text);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
    const out: Record<string, string | number | boolean | null> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** Parse one record file's text by extension into filterable fields + an optional snippet. */
function parseRecord(text: string, ext: string, snippetChars: number): ParsedRecord {
  if (ext === '.json') return { fields: parseJsonRecord(text) };
  const { frontmatter, body } = splitFrontmatter(text);
  const fields = parseFrontmatterScalars(frontmatter);
  const snippet = body.length > 0 ? body.slice(0, snippetChars) : undefined;
  return snippet !== undefined ? { fields, snippet } : { fields };
}

/** Does a record satisfy EVERY filter (string-compared scalar equality)? Empty filters → always. */
function matchesFilters(
  fields: Record<string, string | number | boolean | null>,
  filters: Record<string, string | number | boolean | null>,
): boolean {
  for (const [k, want] of Object.entries(filters)) {
    if (!(k in fields)) return false;
    if (String(fields[k]) !== String(want)) return false;
  }
  return true;
}

/** A short, stable content `dataVersion` for a fact file (16-hex, mirrors the trace's hash width). */
function contentVersion(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/* ------------------------------------------------------------------ the provider */

/**
 * Build the creds-free DEFAULT {@link GroundingProvider}: `retrieve(query, filters)` reads matching
 * records for the query's collection from the local data repo over `node:fs` and returns one
 * `Untrusted` {@link SourceRef} per surviving record, with a `datarepo:` URI + content `dataVersion`.
 * It exposes NO `embed`. On any no-match (absent repo, unknown collection, none surviving filters) it
 * returns a well-formed EMPTY array — never a fabricated fact (002 FR-007; Principle 5).
 */
export function localDataRepoGrounding(
  opts: LocalDataRepoGroundingOptions = {},
): GroundingProvider {
  const cwd = opts.cwd ?? process.cwd();
  const root = path.isAbsolute(opts.root ?? '')
    ? (opts.root as string)
    : path.resolve(cwd, opts.root ?? 'data');
  const snippetChars = opts.snippetChars ?? DEFAULT_SNIPPET_CHARS;

  /** The candidate collection directories, preferred layout (`content/<c>`) first, then flat (`<c>`). */
  function collectionDirs(collection: string): { dir: string; repoRel: string }[] {
    return [
      { dir: path.join(root, 'content', collection), repoRel: `content/${collection}` },
      { dir: path.join(root, collection), repoRel: collection },
    ];
  }

  return {
    async retrieve(query: string, filters?: Json): Promise<SourceRef[]> {
      const collection = collectionFromQuery(query);
      // No resolvable collection (empty query) → empty, never a guess (Principle 5).
      if (collection === undefined) return [];

      const filterBag = asFilterBag(filters);
      const refs: SourceRef[] = [];

      for (const { dir, repoRel } of collectionDirs(collection)) {
        if (!(await isDir(dir))) continue;
        const names = (await listDir(dir)).filter((n) =>
          RECORD_EXTENSIONS.includes(path.extname(n).toLowerCase()),
        );
        for (const name of names) {
          const text = await readTextIfPresent(path.join(dir, name));
          if (text === undefined) continue;
          const ext = path.extname(name).toLowerCase();
          const record = parseRecord(text, ext, snippetChars);
          // Honor the filters — a record that does not match every filter is NOT a grounding hit.
          if (!matchesFilters(record.fields, filterBag)) continue;

          const repoPath = normalizeRepoPath(`${repoRel}/${name}`);
          const dataVersion = contentVersion(text);
          // A branded Untrusted SourceRef: a POINTER (datarepo: URI + version), never an asserted fact.
          const ref = makeSourceRef({
            id: repoPath,
            uri: dataRepoUri({ path: repoPath }),
            dataVersion,
            ...(record.snippet !== undefined ? { snippet: record.snippet } : {}),
          });
          refs.push(ref);
        }
        // The preferred `content/<c>` layout wins when present (don't double-count a flat duplicate).
        if (refs.length > 0) break;
      }

      // No surviving record → a WELL-FORMED EMPTY array (the runtime decides to fall back); FR-007.
      return refs;
    },
    // No `embed` — a valid no-embed GroundingProvider (FR-007 / Acceptance B3). Absence is intentional.
  };
}

/* ------------------------------------------------------------------ the plugin */

/**
 * The `@ever-zero/plugin-grounding-data-repo` plugin. `provides` binds the built-in data-repo retriever as
 * the winning {@link GroundingProviderRef} implementation (exactly one GroundingProvider wins per
 * environment), so an `ever.yml` that selects it — or a deployment with no other grounding backend —
 * gets the creds-free default retriever (002 FR-009). The impl is a factory over the plugin context:
 * it grounds against `<ctx.boot.dir>/data` (the host-resolved project root) when the boot substrate is
 * present, else the `./data` cwd default — so it works whether or not the host wired a boot context.
 */
export default definePlugin({
  name: '@ever-zero/plugin-grounding-data-repo',
  provides: [
    {
      ref: GroundingProviderRef,
      impl: (ctx: PluginContext): GroundingProvider =>
        localDataRepoGrounding(ctx.boot?.dir !== undefined ? { cwd: ctx.boot.dir } : {}),
    },
  ],
}) satisfies EverPlugin;
