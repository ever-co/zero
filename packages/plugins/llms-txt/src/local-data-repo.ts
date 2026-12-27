/**
 * @ever-zero/llms-txt — the creds-free DEFAULT {@link RepoContentSource}: build the `RepoContent` view by
 * reading FACTS from a local data repo over `node:fs` (Principle 1; the §36 "content → index" input).
 *
 * This is the day-0 content source the contribution reads through out of the box — no network, no
 * credential, no model. The provider-backed loader (the resolved `GitProvider`/`GroundingProvider`)
 * still overrides it whenever the host supplies one. It introduces NO model assertion: every title,
 * route, and body is a mechanical function of a fact file on disk (§5, FR-014).
 *
 * The data-repo convention it reads (the same shape `hello-ever/data` ships):
 *   - `<root>/home.yml` | `site.yml` | `site.json`  — site meta (`site.name`+`site.tagline`, or
 *     top-level `title`+`description`); heads the index (`# <Site title>` / `> <desc>`).
 *   - `<root>/pages/*.md`                            — standalone pages (`kind:'page'`), title from
 *     frontmatter, body inlined into `/llms-full.txt`.
 *   - `<root>/<collection>/*.md|json`                — per-item records (`kind:'item'`) under each
 *     declared collection, plus a synthesized `kind:'collection'` landing entry.
 *
 * Any declared collection with no facts on disk still appears (schema-derived landing entry), so the
 * concise index always lists every collection (FR-001/FR-006). An absent repo degrades to exactly the
 * {@link deriveRepoContentFromSchema} day-0 default — fail-safe, never fabricated.
 */

import { promises as fs } from 'node:fs';
import * as path from 'node:path';

import { collectionNames, collectionRoute, titleCaseName } from './data-definition.js';
import { deriveRepoContentFromSchema, type RepoContentSource } from './contribution.js';
import {
  getString,
  parseJsonDoc,
  parseYamlDoc,
  splitFrontmatter,
  type FactDoc,
} from './facts.js';
import type { ContentSource, DataDefinition, RepoContent, SiteMeta } from './types.js';

/** Options for {@link localDataRepoContentSource} — all optional; sane creds-free defaults. */
export interface LocalDataRepoOptions {
  /** The data-repo root facts are read from. Defaults to `./data` resolved against `cwd`. */
  readonly root?: string;
  /** The base directory a relative {@link LocalDataRepoOptions.root} resolves against (default `process.cwd()`). */
  readonly cwd?: string;
}

/** Markdown-ish fact extensions a page/item record may use. */
const PAGE_EXTENSIONS: readonly string[] = ['.md', '.mdx'] as const;
const RECORD_EXTENSIONS: readonly string[] = ['.md', '.mdx', '.json'] as const;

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
  } catch {
    // Defense-in-depth: every caller guards `listDir` with an `isDir(p)` check first, so `readdir`
    // only runs on a path already confirmed to be a directory. A throw here would require a TOCTOU
    // race (the dir vanishing/becoming unreadable between the check and the read) — not reproducible
    // in a deterministic creds-free test. Returns [] so a transient race degrades to "no items".
    /* v8 ignore next */
    return [];
  }
}

async function isDir(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

/** Read site meta from `home.yml` / `site.yml` / `site.json`, or `undefined` when none is present. */
async function readSiteMeta(root: string): Promise<SiteMeta | undefined> {
  for (const file of ['home.yml', 'home.yaml', 'site.yml', 'site.yaml']) {
    const text = await readTextIfPresent(path.join(root, file));
    if (text !== undefined) return siteFromDoc(parseYamlDoc(text));
  }
  const json = await readTextIfPresent(path.join(root, 'site.json'));
  if (json !== undefined) return siteFromDoc(parseJsonDoc(json));
  return undefined;
}

/** Extract a {@link SiteMeta} from a config doc (nested `site.name`/`tagline` or flat `title`/`description`). */
function siteFromDoc(doc: FactDoc): SiteMeta | undefined {
  const title =
    getString(doc, 'site.name') ??
    getString(doc, 'site.title') ??
    getString(doc, 'title') ??
    getString(doc, 'name');
  if (title === undefined || title.length === 0) return undefined;
  const description =
    getString(doc, 'site.tagline') ??
    getString(doc, 'site.description') ??
    getString(doc, 'description') ??
    getString(doc, 'tagline');
  return description ? { title, description } : { title };
}

/** The record/page title a frontmatter doc declares, else the file stem title-cased. */
function titleFor(doc: FactDoc, stem: string): string {
  return getString(doc, 'title') ?? titleCaseName(stem);
}

/** The slug a frontmatter doc declares, else the file stem. */
function slugFor(doc: FactDoc, stem: string): string {
  return getString(doc, 'slug') ?? stem;
}

/** Read the standalone pages under `<root>/pages/` as `kind:'page'` content sources. */
async function readPages(root: string, startOrder: number): Promise<ContentSource[]> {
  const dir = path.join(root, 'pages');
  if (!(await isDir(dir))) return [];
  const names = (await listDir(dir)).filter((n) =>
    PAGE_EXTENSIONS.includes(path.extname(n).toLowerCase()),
  );
  const sources: ContentSource[] = [];
  let order = startOrder;
  for (const name of names) {
    const text = await readTextIfPresent(path.join(dir, name));
    if (text === undefined) continue;
    const stem = name.slice(0, name.length - path.extname(name).length);
    const { frontmatter, body } = splitFrontmatter(text);
    const slug = slugFor(frontmatter, stem);
    const source: ContentSource = {
      title: titleFor(frontmatter, stem),
      route: `/${slug}`,
      kind: 'page',
      order: order++,
    };
    const description = getString(frontmatter, 'description');
    if (description) source.description = description;
    if (body.length > 0) source.markdown = body;
    sources.push(source);
  }
  return sources;
}

/** Read the per-item records under `<root>/<collection>/` as `kind:'item'` content sources. */
async function readItems(
  root: string,
  collection: string,
  startOrder: number,
): Promise<ContentSource[]> {
  const dir = path.join(root, collection);
  if (!(await isDir(dir))) return [];
  const names = (await listDir(dir)).filter((n) =>
    RECORD_EXTENSIONS.includes(path.extname(n).toLowerCase()),
  );
  const sources: ContentSource[] = [];
  let order = startOrder;
  for (const name of names) {
    const text = await readTextIfPresent(path.join(dir, name));
    if (text === undefined) continue;
    const stem = name.slice(0, name.length - path.extname(name).length);
    const ext = path.extname(name).toLowerCase();
    let frontmatter: FactDoc = {};
    let body = '';
    if (ext === '.json') {
      frontmatter = parseJsonDoc(text);
    } else {
      const split = splitFrontmatter(text);
      frontmatter = split.frontmatter;
      body = split.body;
    }
    const slug = slugFor(frontmatter, stem);
    const source: ContentSource = {
      title: titleFor(frontmatter, stem),
      route: `${collectionRoute(collection)}/${slug}`,
      kind: 'item',
      collection,
      order: order++,
    };
    const description = getString(frontmatter, 'description');
    if (description) source.description = description;
    if (body.length > 0) source.markdown = body;
    sources.push(source);
  }
  return sources;
}

/**
 * Build the creds-free DEFAULT {@link RepoContentSource} that reads the repo content view from a
 * local data repo over `node:fs`. `load(dataSchema)` reads site meta + pages + per-collection items
 * and synthesizes a landing entry for every declared collection, so the concise index always lists
 * every collection (FR-006). An absent repo degrades to the schema-derived day-0 default.
 */
export function localDataRepoContentSource(opts: LocalDataRepoOptions = {}): RepoContentSource {
  const cwd = opts.cwd ?? process.cwd();
  const root = path.isAbsolute(opts.root ?? '')
    ? (opts.root as string)
    : path.resolve(cwd, opts.root ?? 'data');

  return {
    async load(dataSchema: DataDefinition): Promise<RepoContent> {
      const site = await readSiteMeta(root);
      // No repo on disk at all -> fall back to the schema-derived day-0 content (fail-safe).
      if (!(await isDir(root))) {
        return deriveRepoContentFromSchema(dataSchema, { titleCase: titleCaseName });
      }

      const sources: ContentSource[] = [];
      let order = 0;

      // One landing entry per declared collection (schema-derived), so every collection is listed
      // even when it has no item files yet (FR-001/FR-006).
      const names = collectionNames(dataSchema);
      for (const name of names) {
        sources.push({
          title: titleCaseName(name),
          route: collectionRoute(name),
          kind: 'collection',
          collection: name,
          order: order++,
        });
      }

      // Per-item records under each declared collection.
      for (const name of names) {
        const items = await readItems(root, name, order);
        order += items.length;
        sources.push(...items);
      }

      // Standalone pages under `<root>/pages/`.
      const pages = await readPages(root, order);
      order += pages.length;
      sources.push(...pages);

      return { site: site ?? { title: 'Ever Zero site' }, sources, dataSchema };
    },
  };
}
