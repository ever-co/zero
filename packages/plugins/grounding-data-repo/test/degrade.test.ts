/**
 * degrade.test.ts — the DEGRADATION + malformed-input branches of the data-repo GroundingProvider.
 *
 * `retrieve.test.ts` proves the happy + no-match contract; this file pins the ERROR/degradation
 * branches that a hostile or broken repo exercises — all reached via REAL on-disk fixtures the
 * provider reads over `node:fs` (no mocks of the seam under test; the fs IS the injected boundary):
 *
 *   - a MALFORMED `.json` record → `parseJsonRecord` swallows the `JSON.parse` throw and the record
 *     grounds with an EMPTY field bag (a pointer is still returned; it just matches no scalar filter);
 *   - a `.json` record that is a JSON ARRAY / bare scalar (not an object) → empty field bag (same);
 *   - non-object `filters` (an array / a scalar / null) → `asFilterBag` yields `{}` so the filter is
 *     IGNORED and every record survives (degrade-open on a malformed filter, never a crash);
 *   - a non-scalar filter VALUE (an array/object) → that key is dropped from the bag (the others apply);
 *   - a filter on a field a record LACKS → `matchesFilters` drops that record (the missing-key branch);
 *   - the preferred `content/<c>` layout WINS over a flat `<c>` duplicate (the `refs.length > 0` break)
 *     — only the content-layout refs are returned, never double-counted;
 *   - a directory entry that *looks* like a record (`.md`) but is itself a DIRECTORY → `readFile`
 *     throws → `readTextIfPresent` returns `undefined` → the entry is SKIPPED (never crashes the scan);
 *   - frontmatter that is a block header / a comment / an indented child → skipped for filtering
 *     (parseFrontmatterScalars degradation), so a filter on such a "field" finds no match.
 *
 * No network, no model, no credential — every branch is driven by what is on disk.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { unwrap, type Json, type SourceRef } from '@ever-zero/core';

import groundingDataRepoPlugin, { localDataRepoGrounding } from '../src/index.js';

let root: string;

async function write(rel: string, content: string): Promise<void> {
  const abs = path.join(root, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content, 'utf8');
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'ever-grounding-degrade-'));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

function provider(rootDir = root) {
  return localDataRepoGrounding({ root: rootDir });
}

function uris(refs: SourceRef[]): string[] {
  return refs.map((r) => unwrap(r).uri ?? '').sort();
}

describe('localDataRepoGrounding — malformed records degrade, never throw (Principle 5)', () => {
  it('a MALFORMED .json record still grounds with an EMPTY field bag (parse-throw swallowed)', async () => {
    // Invalid JSON — `parseJsonRecord` catches the throw and returns `{}` (no fields).
    await write('content/jobs/broken.json', '{ not: valid json, ');
    const refs = await provider().retrieve('jobs');
    // The record is still a returned pointer (the file exists), so the scan never crashed.
    expect(uris(refs)).toEqual(['datarepo:content/jobs/broken.json']);
    // With no scalar fields, ANY field filter excludes it (the empty-bag degradation is observable).
    expect(await provider().retrieve('jobs', { team: 'ml' })).toEqual([]);
  });

  it('a .json record that is a JSON ARRAY (not an object) yields an empty field bag', async () => {
    await write('content/jobs/arr.json', JSON.stringify(['ml', 'design']));
    const refs = await provider().retrieve('jobs');
    expect(uris(refs)).toEqual(['datarepo:content/jobs/arr.json']);
    expect(await provider().retrieve('jobs', { team: 'ml' })).toEqual([]);
  });

  it('a .json record that is a bare scalar (a string) yields an empty field bag', async () => {
    await write('content/jobs/scalar.json', JSON.stringify('just-a-string'));
    const refs = await provider().retrieve('jobs');
    expect(uris(refs)).toEqual(['datarepo:content/jobs/scalar.json']);
  });

  it('a .json record drops NON-scalar fields but keeps scalar ones (filterable)', async () => {
    // `tags` (array) + `meta` (object) are dropped; `team` (string) survives + matches.
    await write(
      'content/jobs/mixed.json',
      JSON.stringify({ team: 'ml', tags: ['a', 'b'], meta: { x: 1 }, remote: true }),
    );
    expect(uris(await provider().retrieve('jobs', { team: 'ml' }))).toEqual([
      'datarepo:content/jobs/mixed.json',
    ]);
    // A filter on the dropped non-scalar field finds nothing (the field is not in the bag).
    expect(await provider().retrieve('jobs', { tags: 'a' })).toEqual([]);
  });
});

describe('localDataRepoGrounding — malformed filters degrade-open (asFilterBag)', () => {
  beforeEach(async () => {
    await write('content/jobs/a.md', '---\nteam: ml\n---\n\nA.');
    await write('content/jobs/b.md', '---\nteam: design\n---\n\nB.');
  });

  it('an ARRAY filters payload is ignored → every record survives (degrade-open, no crash)', async () => {
    const refs = await provider().retrieve('jobs', ['team', 'ml'] as unknown as Json);
    expect(uris(refs)).toEqual(['datarepo:content/jobs/a.md', 'datarepo:content/jobs/b.md']);
  });

  it('a SCALAR filters payload (a string) is ignored → every record survives', async () => {
    const refs = await provider().retrieve('jobs', 'team=ml' as unknown as Json);
    expect(refs).toHaveLength(2);
  });

  it('a null filters payload is ignored → every record survives', async () => {
    const refs = await provider().retrieve('jobs', null as unknown as Json);
    expect(refs).toHaveLength(2);
  });

  it('a NON-scalar filter VALUE is dropped from the bag; the remaining scalar filters still apply', async () => {
    // `tags` (an array value) is dropped; `team: ml` still narrows to one record.
    const refs = await provider().retrieve('jobs', {
      team: 'ml',
      tags: ['x'],
    } as unknown as Json);
    expect(uris(refs)).toEqual(['datarepo:content/jobs/a.md']);
  });
});

describe('localDataRepoGrounding — matchesFilters missing-key + frontmatter degradation', () => {
  it('a filter on a field the record LACKS drops that record (the missing-key branch)', async () => {
    await write('content/jobs/a.md', '---\nteam: ml\n---\n\nA.'); // has `team`, lacks `location`
    expect(await provider().retrieve('jobs', { location: 'remote' })).toEqual([]);
  });

  it('block-header / comment / indented frontmatter lines are NOT filterable fields (skipped)', async () => {
    // `tags:` heads a block (bare key, no value); `# note` is a comment; the indented `- a` is a child.
    await write(
      'content/jobs/blocky.md',
      ['---', '# note: a comment', 'tags:', '  - a', '  - b', 'team: ml', '---', '', 'Body.'].join('\n'),
    );
    // `team` (a real scalar) matches; the block-header `tags` is NOT a scalar field, so a filter on it
    // finds nothing (it was skipped by parseFrontmatterScalars).
    expect(uris(await provider().retrieve('jobs', { team: 'ml' }))).toEqual([
      'datarepo:content/jobs/blocky.md',
    ]);
    expect(await provider().retrieve('jobs', { tags: 'a' })).toEqual([]);
    expect(await provider().retrieve('jobs', { note: 'a comment' })).toEqual([]);
  });

  it('a Markdown record with NO frontmatter still grounds (whole body is the snippet)', async () => {
    await write('content/notes/plain.md', 'Just a body, no frontmatter.');
    const refs = await provider().retrieve('notes');
    expect(uris(refs)).toEqual(['datarepo:content/notes/plain.md']);
    expect(unwrap(refs[0] as SourceRef).snippet).toContain('Just a body');
  });
});

describe('localDataRepoGrounding — layout precedence + unreadable entries', () => {
  it('the preferred content/<c> layout WINS over a flat <c> duplicate (the refs.length break)', async () => {
    // BOTH layouts present for the same collection: content/jobs AND a flat jobs/.
    await write('content/jobs/staff.md', '---\nteam: ml\n---\n\nFrom content layout.');
    await write('jobs/staff.md', '---\nteam: ml\n---\n\nFrom flat layout.');
    const refs = await provider().retrieve('jobs');
    // Only the content-layout ref is returned — the flat duplicate is NOT double-counted (break hit).
    expect(uris(refs)).toEqual(['datarepo:content/jobs/staff.md']);
  });

  it('a directory that LOOKS like a record file (.md) is skipped (readFile throws → undefined)', async () => {
    // A real `.md` record + a sibling entry named like a record but that is a DIRECTORY: reading it as
    // a file throws (EISDIR), so readTextIfPresent returns undefined and the entry is SKIPPED — the
    // scan still returns the real record (degradation, never a crash).
    await write('content/jobs/real.md', '---\nteam: ml\n---\n\nReal.');
    await fs.mkdir(path.join(root, 'content', 'jobs', 'trap.md'), { recursive: true });
    const refs = await provider().retrieve('jobs');
    expect(uris(refs)).toEqual(['datarepo:content/jobs/real.md']);
  });

  it('a non-record extension in the collection dir is ignored (only .md/.mdx/.json count)', async () => {
    await write('content/jobs/real.md', '---\nteam: ml\n---\n\nReal.');
    await write('content/jobs/notes.txt', 'ignored, wrong extension');
    await write('content/jobs/data.yaml', 'team: ml'); // .yaml is NOT a record extension here
    const refs = await provider().retrieve('jobs');
    expect(uris(refs)).toEqual(['datarepo:content/jobs/real.md']);
  });

  it('parses QUOTED frontmatter scalar values (strips the surrounding quotes)', async () => {
    // A quoted value exercises parseScalar's quote-stripping branch; the unquoted body verifies the
    // scalar was read as the bare string (so a filter on it matches).
    await write(
      'content/jobs/quoted.md',
      ['---', 'team: "ml"', "location: 'remote'", '---', '', 'Quoted frontmatter.'].join('\n'),
    );
    const refs = await provider().retrieve('jobs', { filters: { team: 'ml', location: 'remote' } });
    expect(uris(refs)).toEqual(['datarepo:content/jobs/quoted.md']);
  });

  it('a collection PATH that is a FILE (not a dir) degrades to no facts (listDir catch)', async () => {
    // `content/jobs` exists as a FILE, so readdir on it throws → listDir returns [] → empty grounding.
    await fs.mkdir(path.join(root, 'content'), { recursive: true });
    await fs.writeFile(path.join(root, 'content', 'jobs'), 'I am a file, not a directory', 'utf8');
    const refs = await provider().retrieve('jobs');
    expect(refs).toEqual([]); // never throws, never fabricates
  });

  it('resolves a RELATIVE root against cwd (the non-absolute path.resolve branch)', async () => {
    // A relative `root` is resolved against the injected `cwd` (here the temp dir), so the same
    // records are found via `cwd + relative-root` rather than an absolute root.
    await write('content/jobs/rel.md', '---\nteam: ml\n---\n\nVia relative root.');
    const rel = localDataRepoGrounding({ cwd: root, root: '.' }); // relative → resolve(cwd, '.')
    const refs = await rel.retrieve('jobs');
    expect(uris(refs)).toEqual(['datarepo:content/jobs/rel.md']);
  });

  it('the plugin default-export grounds against ctx.boot.dir when present, else cwd (FR-007)', async () => {
    // The default provider resolves root = `<cwd>/data`; with cwd = boot.dir the records live under
    // `<boot.dir>/data/content/<collection>`.
    await write('data/content/jobs/boot.md', '---\nteam: ml\n---\n\nVia boot dir.');
    const reg = groundingDataRepoPlugin.provides![0]!;
    const impl = reg.impl as (ctx: unknown) => { retrieve: (q: string) => Promise<SourceRef[]> };
    // boot.dir present → grounds against `<boot.dir>/data`-resolved root (cwd = boot.dir).
    const withBoot = impl({ boot: { dir: root } });
    const refs = await withBoot.retrieve('jobs');
    expect(uris(refs)).toEqual(['datarepo:content/jobs/boot.md']);
    // No boot substrate → the `./data` cwd default (a directory that does not exist here → empty).
    const noBoot = impl({});
    expect(await noBoot.retrieve('jobs')).toEqual([]);
  });
});
