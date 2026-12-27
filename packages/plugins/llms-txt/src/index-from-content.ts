/**
 * @ever-zero/llms-txt — `content → index` (the §36 Table 18 lowering for this surface).
 *
 * `indexFromContent(repo)` builds the `LlmsTxtIndex { concise, full }` from repo facts + the one
 * data definition:
 *   - `/llms.txt`      (concise) — one `LlmsTxtEntry` per top-level collection/page (D8 default),
 *     headed by the site title + one-line description (contracts/llms-txt.surface.md).
 *   - `/llms-full.txt` (full)    — the same entries plus per-item entries, each with its
 *     `agent-markdown` body inlined, so a reading agent ingests the whole site in one fetch.
 *
 * Selection / ordering rule (PROPOSED DEFAULT — D8, routed to Governance):
 *   - concise: every declared collection (from the data definition) + every top-level `page`
 *     source. A collection with an authored landing fact uses that fact's title/description;
 *     a collection with none still appears (title-cased name, FR-001/FR-006).
 *   - full: the concise set followed by every `item` source, grouped under its collection.
 *   - ordering: by each source's declared navigation `order`, ties broken on `route`
 *     (deterministic, NFR-005). Derived ONLY from repo facts — **no model assertion** (§5).
 *
 * TODO(D8): the design doc specifies only "content → index"; the concise/full split, the
 * Collections-vs-Content sectioning, and the ordering above are proposed defaults to be ratified
 * by Governance (contracts/llms-txt.surface.md "[NEEDS CLARIFICATION]"; research D8).
 */

import { collectionNames, collectionRoute, titleCaseName } from './data-definition.js';
import { markdownProjection } from './projection.js';
import type {
  ContentSource,
  LlmsTxtEntry,
  LlmsTxtFullEntry,
  LlmsTxtIndex,
  RepoContent,
} from './types.js';

/** Deterministic order: declared nav `order` (absent sorts last), ties broken on `route`. */
function byNavOrder(a: ContentSource, b: ContentSource): number {
  const ao = a.order ?? Number.MAX_SAFE_INTEGER;
  const bo = b.order ?? Number.MAX_SAFE_INTEGER;
  if (ao !== bo) return ao - bo;
  return a.route < b.route ? -1 : a.route > b.route ? 1 : 0;
}

/**
 * Title-case a collection name for the synthesized entry of a collection with no landing fact.
 * Delegates to the shared {@link titleCaseName} so every surface synthesizes identical titles (DRY).
 */
function titleCase(name: string): string {
  return titleCaseName(name);
}

/** Options for {@link indexFromContent} — all additive; the default reproduces prior output. */
export interface IndexOptions {
  /**
   * When `true`, stamp each entry with its originating `kind` (`'collection'`/`'page'`/`'item'`)
   * so an opt-in sectioned render can split `## Collections` from `## Content`. Defaults to
   * `false`, which leaves the entry objects byte-identical to the historical output (NFR-005).
   */
  readonly withKind?: boolean;
}

/** A concise entry from a content source (facts only). `kind` is included only when requested. */
function entryFromSource(source: ContentSource, withKind: boolean): LlmsTxtEntry {
  const entry: LlmsTxtEntry = { title: source.title, url: source.route };
  if (source.description) entry.description = source.description;
  if (withKind) entry.kind = source.kind;
  return entry;
}

/**
 * Build the concise + full indexes from repo content (FR-006). Pure and deterministic: the same
 * `RepoContent` (and options) always yields the same index (NFR-005).
 *
 * @param repo the typed repo view (site meta + sources + the one data definition).
 * @param opts optional tunables (e.g. {@link IndexOptions.withKind}); default behavior is unchanged.
 */
export function indexFromContent(repo: RepoContent, opts: IndexOptions = {}): LlmsTxtIndex {
  const withKind = opts.withKind ?? false;
  const topLevel = repo.sources
    .filter((s) => s.kind === 'collection' || s.kind === 'page')
    .slice()
    .sort(byNavOrder);

  const items = repo.sources
    .filter((s) => s.kind === 'item')
    .slice()
    .sort(byNavOrder);

  // Index top-level collection sources by collection name so the data-definition pass can reuse a
  // collection's authored landing fact instead of synthesizing one.
  const collectionSourceByName = new Map<string, ContentSource>();
  for (const s of topLevel) {
    if (s.kind === 'collection') {
      const key = s.collection ?? s.title;
      if (!collectionSourceByName.has(key)) collectionSourceByName.set(key, s);
    }
  }

  // ---- concise (/llms.txt) ------------------------------------------------
  const concise: LlmsTxtEntry[] = [];
  const seenRoutes = new Set<string>();

  // 1) every declared collection from the ONE data definition (FR-001): authored landing fact if
  //    present, else a synthesized fact-only entry (title-cased name + conventional route).
  for (const name of repo.dataSchema ? collectionNames(repo.dataSchema) : []) {
    const authored = collectionSourceByName.get(name);
    const entry: LlmsTxtEntry = authored
      ? entryFromSource(authored, withKind)
      : withKind
        ? { title: titleCase(name), url: collectionRoute(name), kind: 'collection' }
        : { title: titleCase(name), url: collectionRoute(name) };
    if (!seenRoutes.has(entry.url)) {
      concise.push(entry);
      seenRoutes.add(entry.url);
    }
  }

  // 2) every top-level `page` source (and any `collection` source not already covered above).
  for (const s of topLevel) {
    const entry = entryFromSource(s, withKind);
    if (!seenRoutes.has(entry.url)) {
      concise.push(entry);
      seenRoutes.add(entry.url);
    }
  }

  // ---- full (/llms-full.txt) ----------------------------------------------
  // The concise set first (bodies inlined where the source provides one), then per-item entries.
  const fullSources: ContentSource[] = [
    ...topLevel,
    ...items,
  ];

  const full: LlmsTxtFullEntry[] = [];
  const seenFullRoutes = new Set<string>();
  for (const s of fullSources) {
    if (seenFullRoutes.has(s.route)) continue;
    seenFullRoutes.add(s.route);
    const base = entryFromSource(s, withKind);
    full.push({ ...base, markdown: markdownProjection(s).body });
  }

  return { site: repo.site, concise, full };
}

/* ------------------------------------------------------------------ serializers (the artifacts) */

/** Escape nothing structural — titles/descriptions are plain repo text; newlines are collapsed. */
function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, ' ').trim();
}

/**
 * Make link text safe inside a Markdown `[...]` span: a literal `]` would close the span early and
 * a newline would break the line. Backslash-escapes `]` and collapses whitespace. Pure + additive —
 * link text with no `]` is unchanged, so existing output is byte-identical (NFR-005).
 */
function linkText(text: string): string {
  return oneLine(text).replace(/]/g, '\\]');
}

/** One Markdown list line: `- [Title](/url): description`. */
function entryLine(entry: LlmsTxtEntry): string {
  const link = `- [${linkText(entry.title)}](${entry.url})`;
  return entry.description ? `${link}: ${oneLine(entry.description)}` : link;
}

/** Options for {@link renderLlmsTxt} — all additive; the default reproduces prior output. */
export interface RenderOptions {
  /**
   * When `true`, split the concise list into a `## Collections` section (entries with
   * `kind === 'collection'`) followed by a `## Content` section (everything else), per
   * contracts/llms-txt.surface.md. Requires the index to have been built with
   * `indexFromContent(repo, { withKind: true })`; without per-entry kinds it degrades to the flat
   * `## Content` list. Defaults to `false` — the historical single-section output is unchanged.
   */
  readonly sections?: boolean;
}

/** Append a `## <heading>` section with one list line per entry (skips an empty section). */
function pushSection(out: string[], heading: string, entries: readonly LlmsTxtEntry[]): void {
  if (entries.length === 0) return;
  out.push('', `## ${heading}`);
  for (const entry of entries) out.push(entryLine(entry));
}

/**
 * Render the `/llms.txt` artifact (concise). Shape per contracts/llms-txt.surface.md:
 *   `# <Site title>` / `> <description>` / `## Collections` … / `## Content` …
 * Deterministic for a given index + options (NFR-005). Built to cache, never the data repo
 * (Principle 1).
 *
 * @param index the built two-part index.
 * @param opts optional render tunables (e.g. {@link RenderOptions.sections}); default is the flat
 *   `## Content` list, byte-identical to prior output.
 */
export function renderLlmsTxt(index: LlmsTxtIndex, opts: RenderOptions = {}): string {
  const out: string[] = [`# ${oneLine(index.site.title)}`];
  if (index.site.description) {
    out.push(`> ${oneLine(index.site.description)}`);
  }

  if (opts.sections === true) {
    const collections = index.concise.filter((e) => e.kind === 'collection');
    const content = index.concise.filter((e) => e.kind !== 'collection');
    pushSection(out, 'Collections', collections);
    pushSection(out, 'Content', content);
    return out.join('\n') + '\n';
  }

  if (index.concise.length > 0) {
    out.push('', '## Content');
    for (const entry of index.concise) out.push(entryLine(entry));
  }
  return out.join('\n') + '\n';
}

/**
 * Render the `/llms-full.txt` artifact (expanded): each entry followed by its `agent-markdown`
 * body (FR-012), so a reading agent ingests the whole site in one fetch. Deterministic; built to
 * cache, never the data repo (Principle 1).
 */
export function renderLlmsFullTxt(index: LlmsTxtIndex): string {
  const out: string[] = [`# ${oneLine(index.site.title)}`];
  if (index.site.description) {
    out.push(`> ${oneLine(index.site.description)}`);
  }
  for (const entry of index.full) {
    out.push('', '---', '', `## [${linkText(entry.title)}](${entry.url})`);
    if (entry.description) out.push('', `> ${oneLine(entry.description)}`);
    if (entry.markdown.trim().length > 0) out.push('', entry.markdown.trim());
  }
  return out.join('\n') + '\n';
}
