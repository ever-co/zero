/**
 * Read-only GitHub DataSource (FR-011, FR-012, AC-8) — fake RepoReader, no IO.
 *
 * `query` lists a collection at a ref and returns one row per BLOB to grounding, branded
 * `Untrusted<>` and carrying provenance — NEVER committed (FR-012). `import`/`subscribe` are typed
 * stubs that refuse so the contract stays total (the data repo is git-native, FR-016/FR-015).
 */
import { describe, expect, it, vi } from 'vitest';

import { isUntrusted, unwrap } from '@ever-zero/core';

import { GitHubDataSource } from '../src/data-source.js';
import type { RepoReader } from '../src/data-source.js';
import type { RepoTree } from '../src/contract.js';

function fakeReader(tree: RepoTree): RepoReader {
  return {
    readTree: vi.fn(async () => tree),
    readBlob: vi.fn(async (_ref: string, path: string) => ({
      path,
      bytes: new TextEncoder().encode(`bytes-of-${path}`),
    })),
  };
}

const tree: RepoTree = {
  ref: 'main',
  dataVersion: { ref: 'main', hash: 'c'.repeat(40) },
  entries: [
    { path: 'jobs/2026/a.md', type: 'blob', oid: 'oidA', mode: '100644' },
    { path: 'jobs/2026/b.md', type: 'blob', oid: 'oidB', mode: '100644' },
    { path: 'jobs/2026/nested', type: 'tree', oid: 'oidT', mode: '040000' },
  ],
};

describe('GitHubDataSource contract', () => {
  it('advertises only the query operation (not import/subscribe)', () => {
    const src = new GitHubDataSource({ reader: fakeReader(tree) });
    expect([...src.operations]).toEqual(['query']);
    expect(src.id).toBe('github');
  });
});

describe('GitHubDataSource.query (FR-012, AC-8)', () => {
  it('lists the collection at the ref and returns one row per BLOB (trees filtered out)', async () => {
    const reader = fakeReader(tree);
    const src = new GitHubDataSource({ reader, defaultRef: 'main' });

    const result = await src.query({ select: { path: 'jobs/2026', ref: 'main' } });

    expect(reader.readTree).toHaveBeenCalledWith('main', 'jobs/2026');
    expect(result.rows).toHaveLength(2); // the 'tree' entry is excluded
    expect(result.rows.map((r) => r['path'])).toEqual(['jobs/2026/a.md', 'jobs/2026/b.md']);
    expect(result.rows[0]).toMatchObject({ path: 'jobs/2026/a.md', type: 'blob', oid: 'oidA', mode: '100644' });
  });

  it('brands every row Untrusted<> (Principle 5 — repo content is never trusted/executable)', async () => {
    const src = new GitHubDataSource({ reader: fakeReader(tree) });
    const result = await src.query({ select: 'jobs/2026' });
    for (const row of result.rows) {
      expect(isUntrusted(row)).toBe(true);
      // structurally still a record (the brand is type-only, erased at runtime)
      expect(unwrap(row as never)).toMatchObject({ type: 'blob' });
    }
  });

  it('attaches provenance carrying the source id, ref, dataVersion and collection (NFR-006)', async () => {
    const src = new GitHubDataSource({ reader: fakeReader(tree) });
    const result = await src.query({ select: { path: 'jobs/2026' } });
    expect(result.provenance.source).toBe('github');
    expect(result.provenance.detail).toMatchObject({
      ref: 'main',
      dataVersion: 'c'.repeat(40),
      collection: 'jobs/2026',
    });
    expect(() => new Date(result.provenance.retrievedAt).toISOString()).not.toThrow();
  });

  it('accepts a bare string selector and defaults the ref', async () => {
    const reader = fakeReader(tree);
    const src = new GitHubDataSource({ reader, defaultRef: 'develop' });
    await src.query({ select: 'jobs/2026' });
    expect(reader.readTree).toHaveBeenCalledWith('develop', 'jobs/2026');
  });

  it('rejects a malformed selector', async () => {
    const src = new GitHubDataSource({ reader: fakeReader(tree) });
    await expect(src.query({ select: 123 })).rejects.toThrow(/collection path string/);
  });

  it('rejects a blank string selector and a blank { path }', async () => {
    const src = new GitHubDataSource({ reader: fakeReader(tree) });
    await expect(src.query({ select: '   ' })).rejects.toThrow(/non-empty/);
    await expect(src.query({ select: { path: '' } })).rejects.toThrow(/non-empty|collection path/);
  });

  it('stamps provenance.retrievedAt from an injectable clock (deterministic, NFR-006)', async () => {
    const fixed = new Date('2026-06-07T00:00:00.000Z');
    const src = new GitHubDataSource({ reader: fakeReader(tree), now: () => fixed });
    const result = await src.query({ select: 'jobs/2026' });
    expect(result.provenance.retrievedAt).toBe('2026-06-07T00:00:00.000Z');
  });
});

describe('GitHubDataSource.readText helper', () => {
  it('decodes a blob to untrusted text', async () => {
    const src = new GitHubDataSource({ reader: fakeReader(tree) });
    const text = await src.readText('jobs/2026/a.md', 'main');
    expect(isUntrusted(text)).toBe(true);
    expect(unwrap(text)).toBe('bytes-of-jobs/2026/a.md');
  });
});

describe('GitHubDataSource refused operations (FR-015, FR-016)', () => {
  it('import rejects — the data repo is git-native, nothing to import from', async () => {
    const src = new GitHubDataSource({ reader: fakeReader(tree) });
    await expect(src.import!({ assets: 'fetch-into-repo' })).rejects.toThrow(/does not advertise 'import'/);
  });

  it('subscribe rejects — repo push events are the GitProvider concern', async () => {
    const src = new GitHubDataSource({ reader: fakeReader(tree) });
    await expect(src.subscribe!({ headers: {}, body: new Uint8Array() })).rejects.toThrow(
      /does not advertise 'subscribe'/,
    );
  });
});
