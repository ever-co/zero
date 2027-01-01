/**
 * create-ever-zero — autodiscovery: infer a folder's role from its contents (FR-010/FR-022, D4; §13.1).
 *
 * Zero-config first: front-matter Markdown → `collection` (routed); prose/PDFs → `rag`; images →
 * `assets`. A per-folder marker (`ever.yml`/`.ever.yml`/…) OVERRIDES inference. This only
 * CLASSIFIES — it does NOT index or ground (that is specs 003/004).
 *
 * M2 (resolved — STAYS in create-ever-zero): the on-ramp ENGINE stays here; `@ever-zero/core` is IO-free by
 *   design. `autodiscover` READS the filesystem (it lists folders, stats them, and sniffs file
 *   heads for front-matter), so it belongs in this app, not in core. The shared CONTRACT it returns
 *   (`ContentSummary` / `FolderUse` / `InferredFrom`) lives in `@ever-zero/core/onramp` (via `./contract.js`).
 * TODO(CL-6): eager-at-startup vs. lazy-at-first-render indexing, and whether the user consents
 *   before Ever Zero reads existing files, is unresolved — see research.md CL-6. We read only enough to
 *   classify (extensions + first bytes for front-matter), never the full corpus.
 */

import { open, readdir, readFile, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { normalizeRepoPath } from "@ever-zero/core";
import type { ContentSummary, FolderUse, InferredFrom } from "./contract.js";
import { configFromEntries } from "./config-names.js";
import { parse as yamlParse } from "yaml";

/** Image extensions → `assets`. */
export const IMAGE_EXTS: ReadonlySet<string> = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".avif",
]);

/** Prose/document extensions → `rag`. */
export const PROSE_EXTS: ReadonlySet<string> = new Set([".pdf", ".txt", ".rtf", ".docx", ".doc"]);

/** Markdown extensions — front-matter routes them to `collection`, otherwise `rag`. */
export const MARKDOWN_EXTS: ReadonlySet<string> = new Set([".md", ".mdx", ".markdown"]);

/** Folders never treated as content (framework/VCS/build dirs). */
export const IGNORED_DIRS: ReadonlySet<string> = new Set([
  ".git",
  ".ever",
  "node_modules",
  "dist",
  ".next",
  ".astro",
  ".turbo",
  ".cache",
  "build",
  "out",
  "coverage",
]);

/**
 * Bytes read from the head of a Markdown file when sniffing for a `---` front-matter fence.
 * 64 covers a UTF-8 BOM plus leading whitespace before the opening fence; configurable so
 * unusually-indented files can still be detected without reading the whole corpus (CL-6).
 */
export const FRONT_MATTER_SNIFF_BYTES = 64;

interface PerFolderMarker {
  use?: FolderUse;
}

/** A folder use is valid iff it is one of the documented `FolderUse` tokens (marker hardening). */
const VALID_FOLDER_USES: ReadonlySet<string> = new Set<FolderUse>([
  "collection",
  "rag",
  "assets",
  "singleton",
  "ignore",
]);

/** Narrow an unknown marker `use` value to a `FolderUse`, ignoring malformed/unknown tokens. */
function asFolderUse(value: unknown): FolderUse | undefined {
  return typeof value === "string" && VALID_FOLDER_USES.has(value)
    ? (value as FolderUse)
    : undefined;
}

/** A Markdown file "has front-matter" if it begins with a `---` fence (YAML front-matter). */
async function hasFrontMatter(file: string, sniffBytes: number): Promise<boolean> {
  try {
    const handle = await open(file, "r");
    try {
      // Short reads can split the UTF-8 BOM or a whitespace character. Keep only a
      // possible fence prefix between reads, even with a large custom window.
      const decoder = new StringDecoder("utf8");
      const buffer = Buffer.alloc(Math.min(4096, sniffBytes));
      let remaining = sniffBytes;
      let prefix = "";
      while (remaining > 0) {
        const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, remaining), null);
        if (!bytesRead) break;
        remaining -= bytesRead;
        prefix = (prefix + decoder.write(buffer.subarray(0, bytesRead))).trimStart();
        if (prefix.startsWith("---")) return true;
        if (!"---".startsWith(prefix)) return false;
      }
      return false;
    } finally {
      await handle.close();
    }
  } catch {
    return false;
  }
}

/** Read a per-folder marker's `use:` override, if a marker is present. Fails fast on duplicates. */
async function readMarkerUse(folder: string, entries: readonly string[]): Promise<FolderUse | undefined> {
  const configPath = configFromEntries(folder, entries); // throws DuplicateConfigError (FR-021)
  if (!configPath) return undefined;
  try {
    const raw = await readFile(configPath, "utf8");
    const parsed = yamlParse(raw) as PerFolderMarker | null;
    return asFolderUse(parsed?.use);
  } catch {
    return undefined;
  }
}

const MARKDOWN_BATCH = 4;

/** Classify a single content folder by the shape of its files (§13.1 inference table). */
async function classifyFolder(
  folder: string,
  sniffBytes: number,
): Promise<{ use: FolderUse; inferredFrom: InferredFrom }> {
  let entries: string[];
  try {
    entries = await readdir(folder);
  } catch {
    return { use: "ignore", inferredFrom: "prose-or-pdf" };
  }

  // Resolve the marker before opening any articles (FR-022).
  const marked = await readMarkerUse(folder, entries);
  if (marked) return { use: marked, inferredFrom: "marker" };

  const markdown: string[] = [];
  let prose = false;
  let images = false;

  for (const name of entries) {
    const ext = extname(name).toLowerCase();
    if (MARKDOWN_EXTS.has(ext)) {
      markdown.push(name);
      prose = true; // markdown without front-matter reads as prose for retrieval
    } else if (IMAGE_EXTS.has(ext)) {
      images = true;
    } else if (PROSE_EXTS.has(ext)) {
      prose = true;
    }
  }

  // A first-file fence is common for collections. After that probe, overlap a
  // bounded group of reads and wait for every handle to close before returning.
  for (let start = 0; start < markdown.length;) {
    const batch = markdown.slice(start, start + (start === 0 ? 1 : MARKDOWN_BATCH));
    const matches = await Promise.all(batch.map((name) => hasFrontMatter(join(folder, name), sniffBytes)));
    if (matches.includes(true)) return { use: "collection", inferredFrom: "front-matter-md" };
    start += batch.length;
  }

  // Precedence: a routed collection is the strongest signal, then assets, then a rag corpus.
  if (images && !prose) return { use: "assets", inferredFrom: "images" };
  if (prose) return { use: "rag", inferredFrom: "prose-or-pdf" };
  /* v8 ignore next -- defense-in-depth: provably unreachable. To reach here `images` must be true, but
     any `images === true` already returned at the `images && !prose` arm (when !prose) or the `prose`
     arm (when prose) above — so `images` is always false at this point. Kept as a belt-and-braces
     fallback so a future re-ordering of the precedence arms can never silently drop the assets case. */
  if (images) return { use: "assets", inferredFrom: "images" };
  return { use: "ignore", inferredFrom: "prose-or-pdf" };
}

/** Optional tuning for {@link autodiscover}. Every field defaults to the documented behavior. */
export interface AutodiscoverOptions {
  /** Folder names to skip in addition to the built-in VCS/build dirs (additive). */
  extraIgnoredDirs?: Iterable<string>;
  /** Extend the Markdown prefix read beyond {@link FRONT_MATTER_SNIFF_BYTES} with a larger byte count. */
  frontMatterSniffBytes?: number;
}

/**
 * FR-010/FR-022: scan the root for content folders and infer each one's role.
 * Returns a `ContentSummary`; does NOT read/index file contents beyond what classification needs.
 *
 * @param cwd  Directory to scan (read-only).
 * @param opts Optional additive tuning (see {@link AutodiscoverOptions}).
 */
export async function autodiscover(
  cwd: string,
  opts: AutodiscoverOptions = {},
): Promise<ContentSummary> {
  let entries: string[];
  try {
    entries = await readdir(cwd);
  } catch {
    return { folders: [] };
  }
  return discoverFromEntries(cwd, entries, opts);
}

/** Discover from the same directory listing used to classify this project. */
export async function discoverFromEntries(
  cwd: string,
  entries: readonly string[],
  opts: AutodiscoverOptions = {},
): Promise<ContentSummary> {
  const ignored = opts.extraIgnoredDirs
    ? new Set<string>([...IGNORED_DIRS, ...opts.extraIgnoredDirs])
    : IGNORED_DIRS;
  const requested = opts.frontMatterSniffBytes ?? FRONT_MATTER_SNIFF_BYTES;
  const sniffBytes = Number.isSafeInteger(requested) && requested > FRONT_MATTER_SNIFF_BYTES
    ? requested
    : FRONT_MATTER_SNIFF_BYTES;

  const folders: ContentSummary["folders"] = [];
  for (const name of entries) {
    if (ignored.has(name)) continue;
    const full = join(cwd, name);
    let isDir = false;
    try {
      isDir = (await stat(full)).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) continue;

    const { use, inferredFrom } = await classifyFolder(full, sniffBytes);
    if (use === "ignore") continue;
    // Record the folder as a repo-relative, POSIX-style path (the data-repo convention, §13.1).
    folders.push({ path: normalizeRepoPath(name), use, inferredFrom });
  }

  return { folders };
}
