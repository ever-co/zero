/**
 * content-ops — the REAL bulk DATA import + read-only schema validation behind `0 content` (FR-009).
 *
 * `0 content import <source>` bulk-imports DATA records (markdown / yaml / json / csv) into `content/`
 * and commits them as ONE reviewable DATA diff through the Git data-plane (the local floor by default).
 * `0 content validate` runs a READ-ONLY schema check over `content/` — it writes nothing.
 *
 * Both are DATA ops (Principle 1): every imported file is a `content/*.md|json|yaml` FACT path, asserted
 * not-code by the facts-only commit gate. There is intentionally NO `content update` direct-write — to
 * edit durable guidance directly use `0 memory <edit>` (FR-009, FR-025).
 *
 * Creds-free: a local file/dir source is read off disk; a remote URL source is the env-gated leg
 * (declared, not fetched, when no network fetcher is injected). All logic here is local fs + Node.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { parse as parseYaml } from "yaml";
import type { ProjectedFile } from "./projection.js";
import type { TeachingGitProvider } from "./git-bridge.js";
import { resolveAuthor } from "./author.js";

/** The content roots a schema check / import target (FACT paths, never code — Principle 1). */
export const CONTENT_DIR = "content";

/** One imported record landing as a content file (provenance: the source it came from). */
export interface ImportedRecord {
  /** repo-relative path under content/ (always a FACT path). */
  readonly path: string;
  /** the source path/row the record came from (provenance). */
  readonly source: string;
  /** the record format. */
  readonly format: "markdown" | "yaml" | "json" | "csv-row";
}

/** The result of a bulk import. */
export interface ContentImportResult {
  readonly phase: "content";
  readonly action: "import";
  /** the imported records (one content file each). */
  readonly imported: readonly ImportedRecord[];
  /** the repo-relative content paths written. */
  readonly files: readonly string[];
  /** the real commit sha the import landed as (empty when nothing was imported). */
  readonly commit: string;
  /** INVARIANT: bulk import writes DATA, never code. */
  readonly wroteCode: false;
}

/** One schema error found by the read-only validate pass. */
export interface ContentSchemaError {
  readonly path: string;
  readonly message: string;
}

/** The result of a read-only schema validation over content/. */
export interface ContentValidateResult {
  readonly phase: "content";
  readonly action: "validate";
  /** how many content files were checked. */
  readonly checked: number;
  /** the schema errors found (empty when content/ is well-formed). */
  readonly errors: readonly ContentSchemaError[];
  /** true iff no schema errors were found. */
  readonly ok: boolean;
  /** INVARIANT: validate is read-only — it never mutates the repo. */
  readonly mutated: false;
}

/** A network fetcher for a remote source (the env-gated leg). Absent → a local-only import. */
export interface ContentFetcher {
  fetch(url: string): Promise<string>;
}

/** Options for a bulk import. */
export interface ContentImportOptions {
  readonly cwd: string;
  readonly git: TeachingGitProvider;
  /** the source path (a file, a dir, or — env-gated — a URL). */
  readonly source: string;
  /** the optional network fetcher for a URL source (the env-gated leg). */
  readonly fetcher?: ContentFetcher;
}

/** Slugify a name for a content path (lowercase, hyphenated, ≤ 48 chars; never empty). */
export function contentSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "record"
  );
}

/** Read a UTF-8 file, or null if absent. */
async function readMaybe(abs: string): Promise<string | null> {
  try {
    return await fs.readFile(abs, "utf8");
  } catch {
    return null;
  }
}

/** Whether a source string is a remote URL (the env-gated leg). */
function isUrl(source: string): boolean {
  return /^https?:\/\//i.test(source);
}

/** The record format inferred from a file extension. */
function formatFor(file: string): ImportedRecord["format"] | null {
  if (/\.(md|mdx)$/i.test(file)) return "markdown";
  if (/\.(ya?ml)$/i.test(file)) return "yaml";
  if (/\.json$/i.test(file)) return "json";
  if (/\.csv$/i.test(file)) return "csv-row";
  return null;
}

/** Convert a flat record (yaml/json object) to a markdown file with frontmatter. */
function recordToMarkdown(record: Record<string, unknown>): string {
  const lines = ["---"];
  for (const [k, v] of Object.entries(record)) {
    if (k === "body" || k === "content") continue;
    lines.push(`${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
  }
  lines.push("---", "");
  const body = record["body"] ?? record["content"];
  if (typeof body === "string") lines.push(body);
  return lines.join("\n") + "\n";
}

/** Parse a CSV string into header + rows (a small, dependency-free reader for the bulk import). */
export function parseCsv(text: string): { headers: string[]; rows: string[][] } {
  const lines = text.replace(/\r\n/g, "\n").split("\n").filter((l) => l.trim() !== "");
  if (lines.length === 0) return { headers: [], rows: [] };
  const split = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        out.push(cur);
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out.map((c) => c.trim());
  };
  const headers = split(lines[0]!);
  const rows = lines.slice(1).map(split);
  return { headers, rows };
}

/** Lower one source file's bytes to the content record(s) it produces (markdown/yaml/json/csv). */
function recordsFromFile(
  source: string,
  format: ImportedRecord["format"],
  bytes: string,
): Array<{ rel: string; text: string; format: ImportedRecord["format"]; source: string }> {
  const base = contentSlug(path.basename(source));
  if (format === "markdown") {
    return [{ rel: `${CONTENT_DIR}/${base}.md`, text: bytes, format, source }];
  }
  if (format === "yaml" || format === "json") {
    let parsed: unknown;
    try {
      parsed = format === "yaml" ? parseYaml(bytes) : JSON.parse(bytes);
    } catch {
      // an unparseable record is kept verbatim as a data file (no code path, still a fact).
      const ext = format === "yaml" ? "yaml" : "json";
      return [{ rel: `${CONTENT_DIR}/${base}.${ext}`, text: bytes, format, source }];
    }
    const records = Array.isArray(parsed) ? parsed : [parsed];
    return records.map((rec, i) => {
      const obj: Record<string, unknown> =
        rec !== null && typeof rec === "object" ? (rec as Record<string, unknown>) : { value: rec };
      const slug = contentSlug(String(obj["slug"] ?? obj["title"] ?? obj["id"] ?? `${base}-${i}`));
      return { rel: `${CONTENT_DIR}/${slug}.md`, text: recordToMarkdown(obj), format, source };
    });
  }
  // csv → one markdown record per row, keyed by the header columns.
  const { headers, rows } = parseCsv(bytes);
  return rows.map((row, i) => {
    const obj: Record<string, unknown> = {};
    headers.forEach((h, c) => (obj[h] = row[c] ?? ""));
    const slug = contentSlug(String(obj["slug"] ?? obj["title"] ?? obj["id"] ?? `${base}-${i}`));
    return { rel: `${CONTENT_DIR}/${slug}.md`, text: recordToMarkdown(obj), format: "csv-row" as const, source };
  });
}

/** Recursively gather importable source files under a dir. */
async function gatherSourceFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const abs = path.join(root, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await gatherSourceFiles(abs)));
    } else if (formatFor(entry.name) !== null) {
      out.push(abs);
    }
  }
  return out;
}

/**
 * BULK-IMPORT data records from `source` into `content/` and commit them as ONE reviewable DATA diff.
 * The source may be a single file, a directory (every importable file under it), or — env-gated — a
 * URL (only when a {@link ContentFetcher} is injected; otherwise an absent fetcher makes it a no-op
 * import that surfaces the env-gated leg rather than hitting the network). Every produced file is a
 * FACT path under `content/` (Principle 1).
 */
export async function importContent(opts: ContentImportOptions): Promise<ContentImportResult> {
  const { cwd, source } = opts;
  const produced: Array<{ rel: string; text: string; format: ImportedRecord["format"]; source: string }> = [];

  if (isUrl(source)) {
    // The LIVE remote fetch is the env-gated leg: only run when a fetcher is wired (creds-free default
    // imports nothing from the network). The fetched bytes are still imported as a FACT, never code.
    if (opts.fetcher) {
      const bytes = await opts.fetcher.fetch(source);
      const format = formatFor(source) ?? "markdown";
      produced.push(...recordsFromFile(source, format, bytes));
    }
  } else {
    const abs = path.isAbsolute(source) ? source : path.join(cwd, source);
    let stat: import("node:fs").Stats | null = null;
    try {
      stat = await fs.stat(abs);
    } catch {
      stat = null;
    }
    const files = stat?.isDirectory() ? await gatherSourceFiles(abs) : stat?.isFile() ? [abs] : [];
    for (const file of files) {
      const format = formatFor(file);
      if (format === null) continue;
      const bytes = await readMaybe(file);
      if (bytes === null) continue;
      const rel = path.relative(cwd, file).replace(/\\/g, "/");
      produced.push(...recordsFromFile(rel, format, bytes));
    }
  }

  // Deterministic order so the import diff is reproducible.
  produced.sort((a, b) => a.rel.localeCompare(b.rel));

  let commit = "";
  if (produced.length > 0) {
    const files: ProjectedFile[] = produced.map((p) => ({ path: p.rel, text: p.text, append: false }));
    const result = await opts.git.commitProjection(files, `content import: ${source} (${produced.length} record(s))`, {
      name: resolveAuthor(),
      email: `${resolveAuthor()}@ever-zero.local`,
    });
    commit = result.commit;
  }

  return {
    phase: "content",
    action: "import",
    imported: produced.map((p) => ({ path: p.rel, source: p.source, format: p.format })),
    files: produced.map((p) => p.rel),
    commit,
    wroteCode: false,
  };
}

/**
 * READ-ONLY schema validation over `content/`: every record file must PARSE for its format (a yaml/json
 * record must be valid; a frontmatter block in a markdown file must be valid YAML). Reports a schema
 * error per malformed file. It MUST NOT mutate the repo (`mutated: false`, Principle 5). A missing
 * content/ dir is a vacuous pass (a fresh repo validates clean).
 */
export async function validateContent(cwd: string): Promise<ContentValidateResult> {
  const root = path.join(cwd, CONTENT_DIR);
  const errors: ContentSchemaError[] = [];
  let checked = 0;

  const files = await gatherSourceFiles(root);
  for (const abs of files) {
    const rel = path.relative(cwd, abs).replace(/\\/g, "/");
    const format = formatFor(abs);
    const bytes = await readMaybe(abs);
    if (bytes === null) continue;
    checked += 1;
    if (format === "yaml") {
      try {
        parseYaml(bytes);
      } catch (e) {
        errors.push({ path: rel, message: `not valid YAML: ${(e as Error).message}` });
      }
    } else if (format === "json") {
      try {
        JSON.parse(bytes);
      } catch (e) {
        errors.push({ path: rel, message: `not valid JSON: ${(e as Error).message}` });
      }
    } else if (format === "markdown") {
      // a leading `---\n…\n---` frontmatter block must be valid YAML.
      const fm = /^---\n([\s\S]*?)\n---/.exec(bytes);
      if (fm?.[1] !== undefined) {
        try {
          parseYaml(fm[1]);
        } catch (e) {
          errors.push({ path: rel, message: `invalid frontmatter (not valid YAML): ${(e as Error).message}` });
        }
      }
    } else if (format === "csv-row") {
      const { headers } = parseCsv(bytes);
      if (headers.length === 0) errors.push({ path: rel, message: "empty CSV (no header row)" });
    }
  }

  return {
    phase: "content",
    action: "validate",
    checked,
    errors,
    ok: errors.length === 0,
    mutated: false,
  };
}
