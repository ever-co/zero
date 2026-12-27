/**
 * @ever-zero/source-core — the facts-only importer (FR-013, FR-014, NFR-005, Principle 1, §24.3).
 *
 * Turns external entries (from a CMS / object store / any `import`-advertising source) into plain
 * FACT files in the data repo:
 *   - prose  → Markdown with a YAML front-matter block (`.md`)
 *   - records→ structured YAML (`.yaml`, default) or JSON (`.json`)
 *   - entry references → inter-file `[[links]]` (§24.3), recorded as `[fromPath, toPath]`
 *   - media  → fetched into the repo as an `asset`, OR referenced from a configured object store —
 *     the choice is EXPLICIT per `ImportOptions.assets` (FR-014)
 *
 * It NEVER emits code (FR-013, FR-022, Principle 1): `planImport` only ever produces the four fact
 * `kind`s, and `assertFactPath` fails closed on any code-shaped path (belt-and-suspenders). Serializing
 * (pure, `planImport`) is separated from committing (I/O, `commitImport`) so the no-code / link /
 * front-matter invariants are unit-testable without a Git remote.
 */

import { stringify as yamlStringify } from 'yaml';

import { placeAsset } from './assets.js';
import type { ImportOptions, ImportResult, ImportedFile } from './contract.js';

// ─────────────────────────────── the adapter's input model ───────────────────────────────

/** A structured field value an entry carries — facts only (no functions/code). */
export type FieldValue =
  | string
  | number
  | boolean
  | null
  | readonly FieldValue[]
  | { readonly [k: string]: FieldValue };

/** A media asset attached to an entry. */
export interface SourceAsset {
  /** File name (basename) the asset lands under (fetch-into-repo) or is referenced by (object store). */
  readonly filename: string;
  /** Raw bytes — required for `fetch-into-repo`; ignored for an object-store reference. */
  readonly bytes?: Uint8Array;
}

/** One external entry an `import`-advertising source produces, before serialization. */
export interface SourceEntry {
  /** Stable id — used for `[[links]]` resolution and the output filename. */
  readonly id: string;
  /** Target collection folder under the content root, e.g. `jobs` or `blog`. */
  readonly collection: string;
  /** Structured record fields (front-matter for prose; the whole body for records). */
  readonly fields: Record<string, FieldValue>;
  /** Optional prose body — present ⇒ Markdown (`.md`); absent ⇒ a record (`.yaml`/`.json`). */
  readonly body?: string;
  /** Ids of other entries this one references — resolved to inter-file `[[links]]` (§24.3). */
  readonly refs?: readonly string[];
  /** Output format for record entries (no body). Defaults to `yaml`. */
  readonly recordFormat?: 'yaml' | 'json';
  /** Media assets attached to this entry. */
  readonly assets?: readonly SourceAsset[];
}

export interface ImportInput {
  readonly entries: readonly SourceEntry[];
  readonly options: ImportOptions;
}

// ─────────────────────────────── the serialized plan (content + metadata) ───────────────────────────────

/** A serialized file WITH its content — the input to a commit. `bytes` for assets, `text` otherwise. */
export interface PlannedFile {
  readonly path: string;
  readonly kind: ImportedFile['kind'];
  readonly text?: string;
  readonly bytes?: Uint8Array;
}

export interface ImportPlan {
  readonly files: readonly PlannedFile[];
  readonly links: ReadonlyArray<readonly [string, string]>;
}

// ─────────────────────────────── the no-code guard (Principle 1) ───────────────────────────────

const CODE_EXT = [
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.rb',
  '.go',
  '.rs',
  '.java',
  '.php',
  '.sh',
];

/** Error thrown when an import would emit a code file into the facts-only data repo (FR-013). */
export class CodeFileRejectedError extends Error {
  readonly path: string;
  constructor(path: string) {
    super(`import refused: '${path}' is code — the data repo carries FACTS only (FR-013, Principle 1)`);
    this.name = 'CodeFileRejectedError';
    this.path = path;
  }
}

/** Fail closed on any code-shaped path or an `ever.config.*` (belt-and-suspenders over `planImport`). */
export function assertFactPath(path: string): void {
  const lower = path.toLowerCase();
  for (const ext of CODE_EXT) {
    if (lower.endsWith(ext)) throw new CodeFileRejectedError(path);
  }
  if (/(^|\/)ever\.config\.[a-z]+$/i.test(path)) throw new CodeFileRejectedError(path);
}

// ─────────────────────────────── serialization ───────────────────────────────

/** kebab-case an id into a filesystem-safe slug (deterministic, ASCII). */
function slug(id: string): string {
  return (
    id
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'entry'
  );
}

/** POSIX-join without leading/trailing slashes (portable repo-relative paths). */
function joinPath(...parts: string[]): string {
  return parts
    .map((p) => p.replace(/^\/+|\/+$/g, ''))
    .filter((p) => p.length > 0)
    .join('/');
}

function entryPath(entry: SourceEntry): string {
  const ext = entry.body !== undefined ? 'md' : (entry.recordFormat ?? 'yaml') === 'json' ? 'json' : 'yaml';
  return joinPath(entry.collection, `${slug(entry.id)}.${ext}`);
}

function frontMatter(fields: Record<string, FieldValue>): string {
  // `yaml.stringify` on an empty object yields "{}\n"; emit an empty block instead so the file reads clean.
  if (Object.keys(fields).length === 0) return '---\n---\n';
  return `---\n${yamlStringify(fields)}---\n`;
}

/**
 * Rewrite `[[<id>]]` tokens in prose to `[[<toPath>]]` using the id→path map, and collect the
 * resolved `[fromPath, toPath]` links. Unknown ids are left verbatim (never invent a target).
 */
function rewriteBodyLinks(
  body: string,
  fromPath: string,
  idToPath: ReadonlyMap<string, string>,
  links: Array<readonly [string, string]>,
): string {
  return body.replace(/\[\[([^\]]+)\]\]/g, (whole, rawId: string) => {
    const toPath = idToPath.get(rawId.trim());
    if (toPath === undefined) return whole;
    links.push([fromPath, toPath]);
    return `[[${toPath}]]`;
  });
}

/**
 * Serialize entries into a facts-only `ImportPlan` — pure, no I/O. Prose → Markdown+front-matter,
 * records → YAML/JSON, refs → `[[links]]`, assets honor `options.assets` (fetch-into-repo emits an
 * `asset` file; an object store is referenced, not written). Every emitted path is guarded fact-only.
 */
export function planImport(input: ImportInput): ImportPlan {
  const idToPath = new Map<string, string>();
  for (const entry of input.entries) idToPath.set(entry.id, entryPath(entry));

  const files: PlannedFile[] = [];
  const links: Array<readonly [string, string]> = [];

  for (const entry of input.entries) {
    const path = entryPath(entry);
    assertFactPath(path);

    // Explicit refs → resolved links (in addition to any `[[id]]` tokens in the body).
    for (const refId of entry.refs ?? []) {
      const toPath = idToPath.get(refId);
      if (toPath !== undefined) links.push([path, toPath]);
    }

    if (entry.body !== undefined) {
      const body = rewriteBodyLinks(entry.body, path, idToPath, links);
      files.push({ path, kind: 'markdown', text: `${frontMatter(entry.fields)}\n${body.replace(/^\n+/, '')}` });
    } else if ((entry.recordFormat ?? 'yaml') === 'json') {
      files.push({ path, kind: 'json', text: `${JSON.stringify(entry.fields, null, 2)}\n` });
    } else {
      files.push({ path, kind: 'yaml', text: yamlStringify(entry.fields) });
    }

    // Assets: fetch-into-repo → an `asset` file; object store → referenced, never written (FR-014).
    for (const asset of entry.assets ?? []) {
      const placed = placeAsset(entry.collection, asset, input.options.assets);
      if (placed.kind === 'file') {
        assertFactPath(placed.file.path);
        files.push(placed.file);
      } else {
        links.push([path, placed.ref]);
      }
    }
  }

  return { files, links };
}

/** The metadata-only `ImportResult` view of a plan (what the DataSource contract returns). */
export function toImportResult(plan: ImportPlan): ImportResult {
  return {
    files: plan.files.map((f): ImportedFile => ({ path: f.path, kind: f.kind })),
    links: plan.links,
  };
}

// ─────────────────────────────── committing (I/O) ───────────────────────────────

/** A committed file (bytes or a delete) — structurally compatible with the runtime's `CommitFile`. */
export type CommitFile = { path: string; bytes: Uint8Array } | { path: string; delete: true };

export interface CommitInput {
  readonly files: readonly CommitFile[];
  readonly message: string;
  readonly author: { name: string; email: string };
  readonly branch?: string;
}

export interface CommitResult {
  readonly sha: string;
  readonly dataVersion?: unknown;
}

/** The commit port an adapter passes (the resolved GitProvider's data-plane write, FR-009). */
export type CommitPort = (input: CommitInput) => Promise<CommitResult>;

const encoder = new TextEncoder();

/**
 * Commit a plan as ONE reviewable commit through the injected `CommitPort` (FR-009, FR-013). Text
 * files are UTF-8 encoded; asset files carry their bytes. Returns the `ImportResult` metadata plus
 * the real commit. Object-store-referenced assets emit no file, so a plan with only such assets and
 * no entries commits nothing and returns `commit: undefined`.
 */
export async function commitImport(
  plan: ImportPlan,
  commit: CommitPort,
  opts: {
    readonly message: string;
    readonly author?: { name: string; email: string };
    readonly branch?: string;
  },
): Promise<{ result: ImportResult; commit?: CommitResult }> {
  const files: CommitFile[] = plan.files.map((f) => {
    assertFactPath(f.path);
    return { path: f.path, bytes: f.bytes ?? encoder.encode(f.text ?? '') };
  });
  const result = toImportResult(plan);
  if (files.length === 0) return { result };
  const committed = await commit({
    files,
    message: opts.message,
    author: opts.author ?? { name: 'ever', email: 'ever@localhost' },
    ...(opts.branch !== undefined ? { branch: opts.branch } : {}),
  });
  return { result, commit: committed };
}
