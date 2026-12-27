/**
 * retrieve.test.ts — the built-in data-repo {@link GroundingProvider}, a REAL on-disk test.
 *
 * Writes a tmp data repo (the `content/<collection>/*.{md,json}` convention E-F8 uses), then drives
 * the REAL provider's `retrieve(query, filters)` over `node:fs` and proves the contract end-to-end:
 *   - a query returns one `Untrusted` {@link SourceRef} per matching record, each with a `datarepo:`
 *     URI + a content `dataVersion` + a body snippet (the POINTER, never an asserted fact);
 *   - `filters` are honored (only records whose scalar fields match survive);
 *   - an empty query, an unknown collection, and a no-match filter each resolve to `[]` — NEVER a
 *     fabricated fact (Constitution Principle 5; 002 FR-007 edge);
 *   - the provider exposes NO `embed` — still a valid GroundingProvider (FR-007 / Acceptance B3);
 *   - results are deterministic + branded `Untrusted` (the runtime cannot trust/execute them).
 *
 * No network, no model, no credential — a pure fs read.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  canEmbed,
  isDataRepoUri,
  isSourceRefPayload,
  isUntrusted,
  unwrap,
  type SourceRef,
} from '@ever-zero/core';

import {
  localDataRepoGrounding,
  collectionFromQuery,
  type LocalDataRepoGroundingOptions,
} from '../src/index.js';

let root: string;

/** Write `content` to `<root>/<rel>`, creating parent dirs. */
async function write(rel: string, content: string): Promise<void> {
  const abs = path.join(root, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content, 'utf8');
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'ever-grounding-data-repo-'));
  // A small jobs collection under the preferred `content/<collection>/` layout.
  await write(
    'content/jobs/staff-eng.md',
    ['---', 'title: Staff Software Engineer', 'team: ml', 'location: remote', '---', '', 'Lead our robotics platform team.'].join('\n'),
  );
  await write(
    'content/jobs/designer.md',
    ['---', 'title: Product Designer', 'team: design', '---', '', 'Shape the product surface.'].join('\n'),
  );
  await write('content/jobs/intern.json', JSON.stringify({ title: 'ML Intern', team: 'ml' }));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

function provider(extra: Partial<LocalDataRepoGroundingOptions> = {}) {
  return localDataRepoGrounding({ root, ...extra });
}

/** The `datarepo:` URIs of a result set (sorted for order-independent assertions). */
function uris(refs: SourceRef[]): string[] {
  return refs.map((r) => unwrap(r).uri ?? '').sort();
}

describe('localDataRepoGrounding.retrieve — REAL fs read, Untrusted SourceRef[]', () => {
  it('returns one Untrusted SourceRef per record in the collection, with datarepo: URIs + snippets', async () => {
    const refs = await provider().retrieve('jobs');

    // One ref per record file (two .md + one .json) — the matching SourceRef[] (FR-009).
    expect(refs).toHaveLength(3);
    expect(uris(refs)).toEqual([
      'datarepo:content/jobs/designer.md',
      'datarepo:content/jobs/intern.json',
      'datarepo:content/jobs/staff-eng.md',
    ]);

    // EVERY ref is a well-formed, Untrusted-branded pointer (Principle 5; NFR-007).
    for (const ref of refs) {
      expect(isUntrusted(ref)).toBe(true);
      const payload = unwrap(ref);
      expect(isSourceRefPayload(payload)).toBe(true);
      expect(isDataRepoUri(payload.uri ?? '')).toBe(true);
      // A content dataVersion is present (feeds the deterministic cache key, §10/§75.3).
      expect(payload.dataVersion).toMatch(/^[0-9a-f]{16}$/);
    }

    // The Markdown record carries its body as the grounding snippet; the JSON record omits it.
    const staff = refs.map(unwrap).find((p) => p.uri === 'datarepo:content/jobs/staff-eng.md')!;
    expect(staff.snippet).toContain('robotics platform');
    const json = refs.map(unwrap).find((p) => p.uri === 'datarepo:content/jobs/intern.json')!;
    expect(json.snippet).toBeUndefined();
  });

  it('honors filters — only records whose scalar fields match survive (across .md + .json)', async () => {
    const ml = await provider().retrieve('jobs', { team: 'ml' });
    expect(uris(ml)).toEqual([
      'datarepo:content/jobs/intern.json',
      'datarepo:content/jobs/staff-eng.md',
    ]);

    // A second, narrower filter intersects (AND semantics).
    const remoteMl = await provider().retrieve('jobs', { team: 'ml', location: 'remote' });
    expect(uris(remoteMl)).toEqual(['datarepo:content/jobs/staff-eng.md']);
  });

  it('a route query grounds the leading-segment collection (/jobs/staff-eng → jobs)', async () => {
    const refs = await provider().retrieve('/jobs/staff-eng');
    expect(refs.length).toBe(3); // the whole `jobs` collection is the grounding pool
    expect(uris(refs)).toContain('datarepo:content/jobs/staff-eng.md');
  });

  it('returns a WELL-FORMED EMPTY array on no match — NEVER fabricates (Principle 5)', async () => {
    // Unknown collection.
    expect(await provider().retrieve('nonexistent')).toEqual([]);
    // No record matches the filter.
    expect(await provider().retrieve('jobs', { team: 'finance' })).toEqual([]);
    // Empty / whitespace query → no resolvable collection → [].
    expect(await provider().retrieve('')).toEqual([]);
    expect(await provider().retrieve('   ')).toEqual([]);
  });

  it('returns [] when the data repo is absent entirely (fail-safe, never throws)', async () => {
    const missing = localDataRepoGrounding({ root: path.join(root, 'does-not-exist') });
    expect(await missing.retrieve('jobs')).toEqual([]);
  });

  it('also reads the FLAT `<collection>/*` layout when no `content/<collection>` exists', async () => {
    const flatRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ever-grounding-flat-'));
    try {
      const flatFile = path.join(flatRoot, 'posts', 'hello.md');
      await fs.mkdir(path.dirname(flatFile), { recursive: true });
      await fs.writeFile(flatFile, '---\ntitle: Hello\n---\n\nFirst post.', 'utf8');
      const refs = await localDataRepoGrounding({ root: flatRoot }).retrieve('posts');
      expect(uris(refs)).toEqual(['datarepo:posts/hello.md']);
    } finally {
      await fs.rm(flatRoot, { recursive: true, force: true });
    }
  });

  it('is DETERMINISTIC — the same query yields the same refs (snapshot-friendly, §10)', async () => {
    const a = await provider().retrieve('jobs', { team: 'ml' });
    const b = await provider().retrieve('jobs', { team: 'ml' });
    expect(a.map(unwrap)).toEqual(b.map(unwrap));
  });

  it('is a VALID no-embed GroundingProvider (no `embed` surface; FR-007 / Acceptance B3)', () => {
    const p = provider();
    expect(canEmbed(p)).toBe(false);
    expect((p as { embed?: unknown }).embed).toBeUndefined();
  });
});

describe('collectionFromQuery', () => {
  it('reads the leading path segment as the collection', () => {
    expect(collectionFromQuery('jobs')).toBe('jobs');
    expect(collectionFromQuery('/careers/staff-eng')).toBe('careers');
    expect(collectionFromQuery('careers/staff-eng')).toBe('careers');
    expect(collectionFromQuery('')).toBeUndefined();
    expect(collectionFromQuery('   ')).toBeUndefined();
  });
});
