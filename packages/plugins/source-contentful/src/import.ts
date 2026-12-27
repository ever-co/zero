/**
 * @ever-zero/source-contentful — the `import` operation (spec 008, T041/T023; FR-013, FR-014, §24.3).
 *
 * Pulls the CMS's entries into the data repo as plain FACT files, delegating ALL serialization to
 * `@ever-zero/source-core` (`planImport` → `commitImport`): prose → Markdown+front-matter, records → YAML,
 * entry refs → inter-file `[[links]]`. Writes ONLY facts, never code (FR-013, Principle 1) — the
 * source-core importer's no-code guard enforces this. Commits the whole set as ONE reviewable commit
 * through the injected `CommitPort` (FR-009).
 */

import {
  commitImport,
  planImport,
  type CommitPort,
  type ImportOptions,
  type ImportResult,
  type SourceEntry,
} from '@ever-zero/source-core';

import type { CmsEntry } from './client.js';

/** Default assets policy when a caller omits `ImportOptions` (never silently overwrite owned facts). */
const DEFAULT_IMPORT_OPTIONS: ImportOptions = { assets: 'fetch-into-repo', onConflict: 'skip' };

/**
 * Map a CMS entry to a source-core {@link SourceEntry}. Field values are facts (data), so they pass
 * through to the importer which serializes them as YAML/JSON — `fields` is widened to the importer's
 * `FieldValue` record at this boundary (the importer never executes them; it stringifies).
 */
export function toSourceEntry(entry: CmsEntry): SourceEntry {
  return {
    id: entry.id,
    collection: entry.collection,
    fields: entry.fields as SourceEntry['fields'],
    ...(entry.body !== undefined ? { body: entry.body } : {}),
    ...(entry.refs !== undefined ? { refs: entry.refs } : {}),
  };
}

/**
 * Serialize `entries` into a facts-only plan and commit it as ONE commit through `commit`. Returns
 * the source-core `ImportResult` (files are markdown/yaml/json/asset only — never code — and links
 * are the resolved `[[links]]`). A caller may pass `ImportOptions` to pick the assets policy; the
 * default fetches assets into the repo and skips existing files (FR-014).
 */
export async function importEntries(
  entries: readonly CmsEntry[],
  commit: CommitPort,
  options: ImportOptions = DEFAULT_IMPORT_OPTIONS,
): Promise<ImportResult> {
  const plan = planImport({ entries: entries.map(toSourceEntry), options });
  const { result } = await commitImport(plan, commit, { message: 'import: contentful' });
  return result;
}
